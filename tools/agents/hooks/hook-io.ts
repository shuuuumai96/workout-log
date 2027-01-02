import { spawnSync } from 'node:child_process';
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
 * Windows PowerShell のパイプ経由で混入し得る UTF-8 BOM を除去し、
 * 空入力・破損 JSON の場合はフックを異常終了させず null を返す（fail-open）。
 */
export async function readJsonFromStdin<T>(): Promise<T | null> {
  try {
    const chunks: Buffer[] = [];

    for await (const chunk of process.stdin) {
      chunks.push(
        typeof chunk === 'string'
          ? Buffer.from(chunk, 'utf8')
          : Buffer.from(chunk),
      );
    }

    const raw = Buffer.concat(chunks)
      .toString('utf8')
      .replace(/^\uFEFF/, '');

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
  const unquoted =
    rawPath.startsWith('"') && rawPath.endsWith('"')
      ? rawPath.slice(1, -1)
      : rawPath;

  return unquoted.trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * `jj --no-pager diff --summary` の出力から変更対象ファイルパスを抽出する。
 * リネーム表記（`R {old => new}` / `R dir/{a => b}.ts` / `R old => new`）は変更後パスへ展開し、
 * Windows のバックスラッシュ区切りは POSIX 形式（`/`）へ正規化する。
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

    const normalized = normalizePath(pathPart);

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
    const jjResult = spawnSync('jj', ['--no-pager', 'diff', '--summary'], {
      cwd: workspaceRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });

    if (jjResult.status === 0 && typeof jjResult.stdout === 'string') {
      return parseJjDiffSummary(jjResult.stdout);
    }
  } catch {
    // jj が存在しない環境では git へフォールバックする。
  }

  try {
    const gitResult = spawnSync('git', ['status', '--porcelain'], {
      cwd: workspaceRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });

    if (gitResult.status === 0 && typeof gitResult.stdout === 'string') {
      return parseGitStatusPorcelain(gitResult.stdout);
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
