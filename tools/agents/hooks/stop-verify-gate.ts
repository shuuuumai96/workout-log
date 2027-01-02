import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import {
  computeFilesFingerprint,
  getChangedFiles,
  readJsonFromStdin,
  resolveWorkspaceRoot,
  writeJsonToStdout,
  type StopHookInput,
  type StopHookOutput,
} from './hook-io';

const MAX_RETRIES_PER_FINGERPRINT = 2;
const MAX_OUTPUT_CHARS = 2000;
const NON_CODE_EXTENSIONS = new Set([
  '.md',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
]);

interface RetryEntry {
  fingerprint: string;
  count: number;
}

type RetryStateMap = Record<string, RetryEntry>;

interface PlaywrightLastRun {
  status?: unknown;
  failedTests?: unknown;
}

/**
 * Stop フックが実行する `check` コマンドの選択結果。
 */
export interface CheckCommandSpec {
  command: string;
  args: string[];
  mode: 'host' | 'docker';
}

/**
 * Stop フックの外部依存。単体テストから差し替えられるように分離する。
 */
export interface StopGateDeps {
  getChangedFiles: (workspaceRoot: string) => string[];
  computeFingerprint: (
    workspaceRoot: string,
    files: readonly string[],
  ) => string;
  runCheck: (workspaceRoot: string) => { exitCode: number; output: string };
  getFileMtimeMs: (fullPath: string) => number | null;
  readTextFile: (fullPath: string) => string | null;
  writeTextFile: (fullPath: string, content: string) => void;
}

/**
 * ホスト環境に `node_modules` があれば起動元ランタイム（`bun` / `bun.exe`）で直接実行し、
 * Docker Compose 完結環境（ホスト `node_modules` なし）では `api` コンテナへフォールバックする。
 */
export function selectCheckCommand(
  workspaceRoot: string,
  hasFile: (fullPath: string) => boolean = existsSync,
  bunExecPath: string = process.execPath,
): CheckCommandSpec {
  if (hasFile(resolve(workspaceRoot, 'node_modules'))) {
    return {
      command: bunExecPath,
      args: ['run', 'check'],
      mode: 'host',
    };
  }

  if (hasFile(resolve(workspaceRoot, 'compose.dev.yaml'))) {
    return {
      command: 'docker',
      args: [
        'compose',
        '-f',
        'compose.dev.yaml',
        'exec',
        '-T',
        'api',
        'bun',
        'run',
        'check',
      ],
      mode: 'docker',
    };
  }

  return {
    command: bunExecPath,
    args: ['run', 'check'],
    mode: 'host',
  };
}

function isNonCodeFile(filePath: string): boolean {
  return NON_CODE_EXTENSIONS.has(extname(filePath).toLowerCase());
}

function isUiRelevantFile(filePath: string): boolean {
  if (
    filePath === 'frontend/index.html' ||
    filePath === 'vite.config.ts' ||
    filePath === 'playwright.config.ts'
  ) {
    return true;
  }

  return (
    filePath.startsWith('frontend/src/') &&
    (filePath.endsWith('.ts') ||
      filePath.endsWith('.tsx') ||
      filePath.endsWith('.css'))
  );
}

function isOpenApiRelevantFile(filePath: string): boolean {
  return (
    filePath.startsWith('backend/routes/') ||
    filePath.startsWith('backend/schemas/') ||
    filePath === 'backend/openapi.ts'
  );
}

function resolveStateFilePath(input: StopHookInput): string {
  if (
    typeof input.artifactDirectoryPath === 'string' &&
    input.artifactDirectoryPath.trim().length > 0
  ) {
    return join(input.artifactDirectoryPath, 'scratch', '.goal_stop_gate.json');
  }

  return join(tmpdir(), 'workout-log-goal-stop-gate.json');
}

function readRetryState(
  stateFilePath: string,
  deps: StopGateDeps,
): RetryStateMap {
  const raw = deps.readTextFile(stateFilePath);

  if (!raw) {
    return {};
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return {};
    }

    return parsed as RetryStateMap;
  } catch {
    return {};
  }
}

function recordRetryAndContinue(
  stateFilePath: string,
  conversationKey: string,
  fingerprint: string,
  state: RetryStateMap,
  reason: string,
  deps: StopGateDeps,
): StopHookOutput {
  const current = state[conversationKey];
  const nextCount =
    current && current.fingerprint === fingerprint ? current.count + 1 : 1;

  state[conversationKey] = {
    fingerprint,
    count: nextCount,
  };

  deps.writeTextFile(stateFilePath, `${JSON.stringify(state, null, 2)}\n`);

  return {
    decision: 'continue',
    reason,
  };
}

function clearRetryState(
  stateFilePath: string,
  conversationKey: string,
  state: RetryStateMap,
  deps: StopGateDeps,
): void {
  if (!(conversationKey in state)) {
    return;
  }

  delete state[conversationKey];
  deps.writeTextFile(stateFilePath, `${JSON.stringify(state, null, 2)}\n`);
}

function getLatestMtimeMs(
  workspaceRoot: string,
  files: readonly string[],
  deps: StopGateDeps,
): number | null {
  let latest: number | null = null;

  for (const file of files) {
    const mtime = deps.getFileMtimeMs(resolve(workspaceRoot, file));

    if (mtime !== null && (latest === null || mtime > latest)) {
      latest = mtime;
    }
  }

  return latest;
}

function tailText(text: string, maxChars: number): string {
  const trimmed = text.trim();

  if (trimmed.length <= maxChars) {
    return trimmed;
  }

  return `...(先頭省略)...\n${trimmed.slice(trimmed.length - maxChars)}`;
}

/**
 * Stop イベントの検証ゲートを評価し、未検証のまま終了しそうな場合に `continue` で差し戻す。
 * 同一差分での差し戻し回数を制限し、異常終了・変更なし・ドキュメントのみ変更時は即座に `allow` を返す。
 */
export async function evaluateStopGate(
  input: StopHookInput,
  deps: StopGateDeps,
): Promise<StopHookOutput> {
  if (
    typeof input.terminationReason === 'string' &&
    input.terminationReason.length > 0 &&
    input.terminationReason !== 'NO_TOOL_CALL'
  ) {
    return { decision: 'allow' };
  }

  if (input.fullyIdle === false) {
    return { decision: 'allow' };
  }

  const workspaceRoot = resolveWorkspaceRoot(input);
  const changedFiles = deps.getChangedFiles(workspaceRoot);

  if (changedFiles.length === 0 || changedFiles.every(isNonCodeFile)) {
    return { decision: 'allow' };
  }

  const fingerprint = deps.computeFingerprint(workspaceRoot, changedFiles);
  const conversationKey =
    typeof input.conversationId === 'string' && input.conversationId.length > 0
      ? input.conversationId
      : workspaceRoot;
  const stateFilePath = resolveStateFilePath(input);
  const state = readRetryState(stateFilePath, deps);
  const existing = state[conversationKey];

  if (
    existing &&
    existing.fingerprint === fingerprint &&
    existing.count >= MAX_RETRIES_PER_FINGERPRINT
  ) {
    return { decision: 'allow' };
  }

  const checkResult = deps.runCheck(workspaceRoot);

  if (checkResult.exitCode !== 0) {
    const excerpt = tailText(checkResult.output, MAX_OUTPUT_CHARS);

    return recordRetryAndContinue(
      stateFilePath,
      conversationKey,
      fingerprint,
      state,
      `コード変更に対する \`bun run check\` が失敗しました。エラーを修正してから再実行してください。\n\n${excerpt}`,
      deps,
    );
  }

  const uiFiles = changedFiles.filter(isUiRelevantFile);

  if (uiFiles.length > 0) {
    const latestUiMtime = getLatestMtimeMs(workspaceRoot, uiFiles, deps);
    const lastRunPath = resolve(workspaceRoot, 'test-results/.last-run.json');
    const lastRunMtime = deps.getFileMtimeMs(lastRunPath);
    const lastRunRaw = deps.readTextFile(lastRunPath);
    let lastRunValid = false;

    if (lastRunRaw && lastRunMtime !== null) {
      try {
        const parsed = JSON.parse(lastRunRaw) as PlaywrightLastRun;

        lastRunValid =
          parsed.status === 'passed' &&
          Array.isArray(parsed.failedTests) &&
          parsed.failedTests.length === 0 &&
          (latestUiMtime === null || lastRunMtime >= latestUiMtime);
      } catch {
        lastRunValid = false;
      }
    }

    if (!lastRunValid) {
      return recordRetryAndContinue(
        stateFilePath,
        conversationKey,
        fingerprint,
        state,
        'UI・ルーティング・CSS に変更がありますが、最新変更後の `bun run test:ui` 通過証跡（`test-results/.last-run.json`）が不足・失敗・期限切れです。`bun run test:ui` を実行して全件通過を確認してください。',
        deps,
      );
    }
  }

  const apiFiles = changedFiles.filter(isOpenApiRelevantFile);

  if (apiFiles.length > 0) {
    const latestApiMtime = getLatestMtimeMs(workspaceRoot, apiFiles, deps);
    const openApiPath = resolve(workspaceRoot, 'docs/openapi.json');
    const openApiMtime = deps.getFileMtimeMs(openApiPath);

    if (
      openApiMtime === null ||
      (latestApiMtime !== null && openApiMtime < latestApiMtime)
    ) {
      return recordRetryAndContinue(
        stateFilePath,
        conversationKey,
        fingerprint,
        state,
        'API 定義またはルートに変更がありますが、`docs/openapi.json` が未生成または古くなっています。`bun run build` を実行して OpenAPI 定義を更新してください。',
        deps,
      );
    }
  }

  clearRetryState(stateFilePath, conversationKey, state, deps);

  return { decision: 'allow' };
}

function createDefaultDeps(): StopGateDeps {
  return {
    getChangedFiles,
    computeFingerprint: computeFilesFingerprint,
    runCheck(workspaceRoot) {
      const spec = selectCheckCommand(workspaceRoot);
      const result = spawnSync(spec.command, spec.args, {
        cwd: workspaceRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      const combined = [result.stdout ?? '', result.stderr ?? '']
        .filter((part) => part.trim().length > 0)
        .join('\n');

      if (result.error) {
        const guidance =
          spec.mode === 'docker'
            ? 'ホストに `node_modules` がなく、Docker の `api` コンテナでも `bun run check` を実行できませんでした。`bun install --frozen-lockfile` または `docker compose -f compose.dev.yaml up -d` を実行してください。'
            : `\`bun run check\` の起動に失敗しました: ${result.error.message}`;

        return {
          exitCode: 1,
          output: combined ? `${guidance}\n${combined}` : guidance,
        };
      }

      if ((result.status ?? 1) !== 0 && spec.mode === 'docker' && !combined) {
        return {
          exitCode: result.status ?? 1,
          output:
            'ホストに `node_modules` がなく、Docker の `api` コンテナでも `bun run check` を実行できませんでした。`bun install --frozen-lockfile` または `docker compose -f compose.dev.yaml up -d` を実行してください。',
        };
      }

      return {
        exitCode: result.status ?? 1,
        output: combined,
      };
    },
    getFileMtimeMs(fullPath) {
      try {
        return statSync(fullPath).mtimeMs;
      } catch {
        return null;
      }
    },
    readTextFile(fullPath) {
      try {
        return readFileSync(fullPath, 'utf8');
      } catch {
        return null;
      }
    },
    writeTextFile(fullPath, content) {
      try {
        mkdirSync(dirname(fullPath), { recursive: true });
        writeFileSync(fullPath, content, 'utf8');
      } catch {
        // 状態ファイル書込失敗時は検証自体を妨げず次回へ継続する。
      }
    },
  };
}

if (import.meta.main) {
  try {
    const input = await readJsonFromStdin<StopHookInput>();

    if (!input) {
      writeJsonToStdout({ decision: 'allow' });
    } else {
      const output = await evaluateStopGate(input, createDefaultDeps());

      writeJsonToStdout(output);
    }
  } catch {
    writeJsonToStdout({ decision: 'allow' });
  }
}
