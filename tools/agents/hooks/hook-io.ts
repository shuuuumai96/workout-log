import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Antigravity のライフサイクルフックへ stdin で渡される共通フィールド。
 * 厳格な protojson 規約に合わせ、すべて camelCase で定義する。
 */
export interface CommonHookInput {
  conversationId?: string;
  workspacePaths?: string[];
  artifactDirectoryPath?: string;
  cwd?: string;
  hookEventName?: string;
}

/**
 * PreToolUse フックの入力ペイロード。
 */
export interface PreToolUseInput extends CommonHookInput {
  toolCall?: {
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
  };
}

/**
 * PreToolUse フックの出力ペイロード。
 */
export interface PreToolUseOutput {
  decision?: 'allow' | 'deny' | 'ask' | 'force_ask';
  reason?: string;
}

/**
 * Stop フックの入力ペイロード。
 */
export interface StopHookInput extends CommonHookInput {
  executionNum?: number;
  terminationReason?: string;
  error?: string;
  fullyIdle?: boolean;
  continuationActive?: boolean;
}

/**
 * Stop フックの出力ペイロード。
 */
export interface StopHookOutput {
  decision: 'allow' | 'continue';
  reason?: string;
}

/**
 * stdin から JSON ペイロードを読み取る。
 * 空入力・破損 JSON の場合はフックを異常終了させず null を返す（fail-open）。
 */
export async function readJsonFromStdin<T>(): Promise<T | null> {
  try {
    const raw = await new Response(Bun.stdin.stream()).text();

    if (!raw.trim()) {
      return null;
    }

    const parsed: unknown = JSON.parse(raw);

    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return null;
    }

    return parsed as T;
  } catch {
    return null;
  }
}

/**
 * stdout へ厳格な JSON ペイロードを出力する。
 */
export function writeJsonToStdout(payload: object): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

/**
 * フック自身の cwd は `.agents/` になるため、ワークスペースルートを明示解決する。
 */
export function resolveWorkspaceRoot(input: CommonHookInput): string {
  if (typeof input.cwd === 'string' && input.cwd.trim().length > 0) {
    return resolve(input.cwd);
  }

  const firstWorkspace = input.workspacePaths?.[0];

  if (typeof firstWorkspace === 'string' && firstWorkspace.trim().length > 0) {
    return resolve(firstWorkspace);
  }

  return process.cwd();
}

function normalizePath(rawPath: string): string {
  return rawPath.trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * `jj --no-pager diff --summary` の出力から変更対象ファイルパスを抽出する。
 * リネーム表記（`R {old => new}` / `R dir/{a => b}.ts` / `R old => new`）は変更後パスへ展開する。
 */
export function parseJjDiffSummary(output: string): string[] {
  const files = new Set<string>();

  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();

    if (!line) {
      continue;
    }

    const match = /^[MADCR]\s+(.+)$/.exec(line);

    if (!match) {
      continue;
    }

    let pathPart = match[1].trim();

    if (line.startsWith('R ') || line.startsWith('C ')) {
      const braceMatch = /^(.*)\{[^{}]*=>\s*([^}]+)\}(.*)$/.exec(pathPart);

      if (braceMatch) {
        pathPart = `${braceMatch[1]}${braceMatch[2].trim()}${braceMatch[3]}`;
      } else if (pathPart.includes('=>')) {
        const parts = pathPart.split('=>');

        pathPart = parts[parts.length - 1].trim();
      }
    }

    const normalized = normalizePath(pathPart);

    if (normalized) {
      files.add(normalized);
    }
  }

  return [...files].sort();
}

/**
 * `git status --porcelain` の出力から変更対象ファイルパスを抽出する。
 * jj が利用できない環境向けのフォールバックとして使用する。
 */
export function parseGitStatusPorcelain(output: string): string[] {
  const files = new Set<string>();

  for (const rawLine of output.split(/\r?\n/)) {
    if (rawLine.length < 4) {
      continue;
    }

    let pathPart = rawLine.slice(3).trim();

    if (pathPart.includes(' -> ')) {
      const parts = pathPart.split(' -> ');

      pathPart = parts[parts.length - 1].trim();
    }

    const unquoted =
      pathPart.startsWith('"') && pathPart.endsWith('"')
        ? pathPart.slice(1, -1)
        : pathPart;
    const normalized = normalizePath(unquoted);

    if (normalized) {
      files.add(normalized);
    }
  }

  return [...files].sort();
}

/**
 * ワークツリー内の変更ファイル一覧を取得する。
 * `AGENTS.md` の VCS 規約に従い jj を優先し、失敗時のみ git にフォールバックする。
 */
export function getChangedFiles(workspaceRoot: string): string[] {
  try {
    const jjResult = Bun.spawnSync(['jj', '--no-pager', 'diff', '--summary'], {
      cwd: workspaceRoot,
      stdout: 'pipe',
      stderr: 'ignore',
    });

    if (jjResult.exitCode === 0) {
      return parseJjDiffSummary(jjResult.stdout.toString('utf8'));
    }
  } catch {
    // jj が存在しない環境では git へフォールバックする。
  }

  try {
    const gitResult = Bun.spawnSync(['git', 'status', '--porcelain'], {
      cwd: workspaceRoot,
      stdout: 'pipe',
      stderr: 'ignore',
    });

    if (gitResult.exitCode === 0) {
      return parseGitStatusPorcelain(gitResult.stdout.toString('utf8'));
    }
  } catch {
    // VCS 情報を取得できない場合は安全側（空扱い）で終了する。
  }

  return [];
}

/**
 * 変更ファイルのパス・サイズ・更新時刻から決定的な SHA-256 フィンガープリントを生成する。
 * Stop フックで「同じ差分に対して同じ差し戻しを無限に繰り返さない」ために使用する。
 */
export function computeFilesFingerprint(
  workspaceRoot: string,
  files: readonly string[],
): string {
  const hash = createHash('sha256');

  for (const file of [...files].sort()) {
    const fullPath = resolve(workspaceRoot, file);

    try {
      const stat = statSync(fullPath);

      hash.update(`${file}:${stat.size}:${Math.trunc(stat.mtimeMs)}\n`);
    } catch {
      hash.update(`${file}:missing\n`);
    }
  }

  return hash.digest('hex');
}
