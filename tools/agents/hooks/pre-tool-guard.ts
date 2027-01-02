import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  getChangedFiles,
  readJsonFromStdin,
  resolveWorkspaceRoot,
  writeJsonToStdout,
  type PreToolUseInput,
  type PreToolUseOutput,
} from './hook-io';

const FORBIDDEN_GIT_SUBCOMMANDS = new Set([
  'add',
  'am',
  'apply',
  'cherry-pick',
  'checkout',
  'clean',
  'commit',
  'fetch',
  'init',
  'merge',
  'mv',
  'pull',
  'push',
  'rebase',
  'reset',
  'rm',
  'stash',
  'switch',
  'tag',
]);

const GIT_FLAGS_WITH_VALUE = new Set(['-c', '--git-dir', '--work-tree']);
const JJ_FLAGS_WITH_VALUE = new Set([
  '-r',
  '--repository',
  '--at-op',
  '--color',
  '--config',
  '--config-file',
]);
const WRAPPER_COMMANDS = new Set(['env', 'command', 'exec', 'nohup', 'call']);
const POSIX_SHELL_COMMANDS = new Set(['sh', 'bash', 'zsh', 'dash']);
const PWSH_COMMANDS = new Set(['powershell', 'pwsh']);
const DELETE_OR_MOVE_COMMANDS = new Set([
  'rm',
  'unlink',
  'mv',
  'del',
  'erase',
  'rd',
  'rmdir',
  'move',
  'ren',
  'rename',
  'remove-item',
  'ri',
  'move-item',
  'mi',
  'rename-item',
  'rni',
  'clear-content',
  'clc',
]);
const PROTECTED_DB_EXTENSIONS = [
  '.db',
  '.db-wal',
  '.db-shm',
  '.sqlite',
  '.sqlite3',
  '.sqlite-wal',
  '.sqlite-shm',
  '.sqlite3-wal',
  '.sqlite3-shm',
];
const UNQUOTED_ESCAPABLE_CHARS = new Set([
  '"',
  "'",
  ';',
  '&',
  '|',
  '(',
  ')',
  '$',
  '`',
  '\\',
]);
const DOUBLE_QUOTED_ESCAPABLE_CHARS = new Set(['"', '\\', '$', '`']);
const MAX_RECURSION_DEPTH = 3;
const GH_RELEASE_FLAGS_WITH_VALUE = new Set([
  '--discussion-category',
  '--notes',
  '--notes-file',
  '--notes-start-tag',
  '--repo',
  '--target',
  '--title',
  '-f',
  '-n',
  '-r',
  '-t',
]);

/**
 * `gh release create` 実行前にリリース対象コミットの安全性を検証する外部依存。
 * 単体テストではモックを注入し、実フック実行時は git / gh CLI を呼び出す。
 */
export interface ReleasePreflightDeps {
  getChangedFiles: () => string[];
  readPackageVersion: () => string | null;
  resolveCommitSha: (ref: string) => string | null;
  hasPassedCiForCommit: (sha: string) => 'passed' | 'not_passed' | 'error';
}

export interface CommandGuardOptions {
  releasePreflight?: ReleasePreflightDeps;
}

/**
 * `gh release create` の引数からタグ名と `--target` 指定を抽出する。
 */
export function parseGhReleaseCreateArgs(args: readonly string[]): {
  tag: string | null;
  target: string | null;
} {
  let tag: string | null = null;
  let target: string | null = null;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const lowerArg = arg.toLowerCase();

    if (arg === '--') {
      if (tag === null && args[i + 1]) {
        tag = args[i + 1];
      }

      break;
    }

    if (lowerArg === '--target') {
      if (args[i + 1]) {
        target = args[i + 1];
        i += 1;
      }

      continue;
    }

    if (lowerArg.startsWith('--target=')) {
      target = arg.slice('--target='.length) || null;
      continue;
    }

    if (GH_RELEASE_FLAGS_WITH_VALUE.has(lowerArg)) {
      i += 1;
      continue;
    }

    if (arg.startsWith('-')) {
      continue;
    }

    if (tag === null) {
      tag = arg;
    }
  }

  return { tag, target };
}

function checkReleasePreflight(
  tag: string | null,
  target: string | null,
  deps: ReleasePreflightDeps,
): string | null {
  const dirtyFiles = deps.getChangedFiles();

  if (dirtyFiles.length > 0) {
    return `未コミットの変更（${dirtyFiles.slice(0, 3).join(', ')} 等）が残っている状態では \`gh release create\` を実行できません。先にコミット・push して CI 通過を確認してください。`;
  }

  if (tag && tag.startsWith('v')) {
    const expectedVersion = tag.slice(1);
    const pkgVersion = deps.readPackageVersion();

    if (!pkgVersion || pkgVersion !== expectedVersion) {
      return `タグ \`${tag}\` と package.json のバージョン（${pkgVersion ?? '不明'}）が一致していません。バージョン同期と \`bun run check:release\` を先に完了してください。`;
    }
  }

  const targetRef = target ?? 'main';
  const targetSha = deps.resolveCommitSha(targetRef);

  if (!targetSha) {
    return `リリース対象 \`${targetRef}\` のコミット SHA を解決できませんでした。`;
  }

  if (targetRef === 'main') {
    const originMainSha = deps.resolveCommitSha('origin/main');

    if (!originMainSha || targetSha !== originMainSha) {
      return '`main` が `origin/main` と一致していません。先に `jj git push` で反映し、GitHub Actions CI の通過を確認してからリリースしてください。';
    }
  }

  const shortSha = targetSha.slice(0, 8);
  const ciStatus = deps.hasPassedCiForCommit(targetSha);

  if (ciStatus === 'not_passed') {
    return `対象コミット \`${shortSha}\` の GitHub Actions CI (\`ci.yml\`) が成功していません。CI が緑になるまで \`gh release create\` は実行できません。`;
  }

  if (ciStatus === 'error') {
    return `対象コミット \`${shortSha}\` の GitHub Actions CI 結果を確認できませんでした（フェイルクローズ）。\`gh run list --workflow ci.yml --commit ${shortSha}\` で成功を確認できる状態で再実行してください。`;
  }

  return null;
}

/**
 * 実フック実行時に使用するリリース前検証アダプタを生成する。
 * `gh release create` を検出したときのみ呼ばれるため、通常コマンドの遅延には影響しない。
 */
export function createDefaultReleasePreflightDeps(
  workspaceRoot: string,
): ReleasePreflightDeps {
  return {
    getChangedFiles: () => getChangedFiles(workspaceRoot),
    readPackageVersion: () => {
      try {
        const raw = readFileSync(
          resolve(workspaceRoot, 'package.json'),
          'utf8',
        );
        const parsed = JSON.parse(raw) as { version?: unknown };

        return typeof parsed.version === 'string' ? parsed.version : null;
      } catch {
        return null;
      }
    },
    resolveCommitSha: (ref) => {
      try {
        const result = spawnSync(
          'git',
          ['rev-parse', '--verify', `${ref}^{commit}`],
          {
            cwd: workspaceRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            windowsHide: true,
          },
        );

        if (result.status !== 0 || typeof result.stdout !== 'string') {
          return null;
        }

        const sha = result.stdout.trim();

        return sha.length >= 7 ? sha : null;
      } catch {
        return null;
      }
    },
    hasPassedCiForCommit: (sha) => {
      try {
        const result = spawnSync(
          'gh',
          [
            'run',
            'list',
            '--workflow',
            'ci.yml',
            '--commit',
            sha,
            '--status',
            'completed',
            '--json',
            'conclusion',
            '--limit',
            '20',
          ],
          {
            cwd: workspaceRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            windowsHide: true,
          },
        );

        if (result.status !== 0 || typeof result.stdout !== 'string') {
          return 'error';
        }

        const parsed: unknown = JSON.parse(result.stdout);

        if (!Array.isArray(parsed)) {
          return 'error';
        }

        const passed = parsed.some(
          (item) =>
            typeof item === 'object' &&
            item !== null &&
            (item as { conclusion?: unknown }).conclusion === 'success',
        );

        return passed ? 'passed' : 'not_passed';
      } catch {
        return 'error';
      }
    },
  };
}

/**
 * Windows パス区切り（`\`）・大文字小文字・実行拡張子（`.exe` / `.cmd` 等）を正規化してコマンド名を返す。
 * POSIX 上で `node:path` の `basename()` を使うと `\` が区切り扱いされないため自前で処理する。
 */
function normalizeCommandName(rawToken: string): string {
  const normalized = rawToken.replace(/\\/g, '/').replace(/\/+$/, '');
  const lastSlash = normalized.lastIndexOf('/');
  const leaf = lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized;

  return leaf.toLowerCase().replace(/\.(exe|cmd|bat|ps1|com)$/, '');
}

/**
 * コマンドライン文字列からクォート外のコマンドセグメントを抽出する。
 * Windows パスのバックスラッシュ（例：`.\data\workout.db`、`C:\Program Files\Git\cmd\git.exe`）を壊さないよう、
 * エスケープ解除はシェルメタ文字・空白の前に限定する。
 */
export function extractCommandSegments(commandLine: string): string[][] {
  const segments: string[][] = [];
  let tokens: string[] = [];
  let current = '';
  let hasToken = false;
  let inSingle = false;
  let inDouble = false;

  const pushToken = (): void => {
    if (hasToken) {
      tokens.push(current);
      current = '';
      hasToken = false;
    }
  };

  const pushSegment = (): void => {
    pushToken();

    if (tokens.length > 0) {
      segments.push(tokens);
      tokens = [];
    }
  };

  for (let i = 0; i < commandLine.length; i += 1) {
    const ch = commandLine[i];
    const next = commandLine[i + 1];

    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      } else {
        current += ch;
      }

      hasToken = true;
      continue;
    }

    if (ch === '$' && next === '(') {
      const subshellEnd = findMatchingParen(commandLine, i + 2);

      if (subshellEnd !== -1) {
        const inner = commandLine.slice(i + 2, subshellEnd);

        segments.push(...extractCommandSegments(inner));
        current += `$(${inner})`;
        hasToken = true;
        i = subshellEnd;
        continue;
      }
    }

    if (inDouble) {
      if (
        ch === '\\' &&
        next !== undefined &&
        DOUBLE_QUOTED_ESCAPABLE_CHARS.has(next)
      ) {
        current += next;
        hasToken = true;
        i += 1;
        continue;
      }

      if (ch === '"') {
        inDouble = false;
      } else {
        current += ch;
      }

      hasToken = true;
      continue;
    }

    if (
      ch === '\\' &&
      next !== undefined &&
      (/\s/.test(next) || UNQUOTED_ESCAPABLE_CHARS.has(next))
    ) {
      current += next;
      hasToken = true;
      i += 1;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      hasToken = true;
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      hasToken = true;
      continue;
    }

    if (ch === ';' || ch === '\n' || ch === '\r') {
      pushSegment();
      continue;
    }

    if (ch === '&' && next === '&') {
      pushSegment();
      i += 1;
      continue;
    }

    if (ch === '|' && next === '|') {
      pushSegment();
      i += 1;
      continue;
    }

    if (ch === '&') {
      // PowerShell の呼び出し演算子（例：`& "C:\Program Files\Git\cmd\git.exe" commit`）を区切りにしない。
      if (tokens.length === 0 && !hasToken) {
        continue;
      }

      pushSegment();
      continue;
    }

    if (ch === '|') {
      pushSegment();
      continue;
    }

    if (/\s/.test(ch)) {
      pushToken();
      continue;
    }

    current += ch;
    hasToken = true;
  }

  pushSegment();

  return segments;
}

function findMatchingParen(input: string, startIndex: number): number {
  let depth = 1;
  let inSingle = false;
  let inDouble = false;

  for (let i = startIndex; i < input.length; i += 1) {
    const ch = input[i];
    const next = input[i + 1];

    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      }

      continue;
    }

    if (inDouble) {
      if (
        ch === '\\' &&
        next !== undefined &&
        DOUBLE_QUOTED_ESCAPABLE_CHARS.has(next)
      ) {
        i += 1;
        continue;
      }

      if (ch === '"') {
        inDouble = false;
      }

      continue;
    }

    if (
      ch === '\\' &&
      next !== undefined &&
      (/\s/.test(next) || UNQUOTED_ESCAPABLE_CHARS.has(next))
    ) {
      i += 1;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      continue;
    }

    if (ch === '(') {
      depth += 1;
      continue;
    }

    if (ch === ')') {
      depth -= 1;

      if (depth === 0) {
        return i;
      }
    }
  }

  return -1;
}

function unwrapCommand(tokens: readonly string[]): readonly string[] {
  let index = 0;

  while (index < tokens.length) {
    const token = tokens[index];

    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
      index += 1;
      continue;
    }

    const cmd = normalizeCommandName(token);

    if (WRAPPER_COMMANDS.has(cmd)) {
      index += 1;

      while (
        index < tokens.length &&
        tokens[index].startsWith('-') &&
        tokens[index] !== '--'
      ) {
        index += 1;
      }

      if (tokens[index] === '--') {
        index += 1;
      }

      continue;
    }

    break;
  }

  return tokens.slice(index);
}

function findSubcommand(
  args: readonly string[],
  flagsWithValue: ReadonlySet<string>,
): { value: string; index: number } | null {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const lowerArg = arg.toLowerCase();

    if (arg === '--') {
      const next = args[i + 1];

      return next ? { value: next.toLowerCase(), index: i + 1 } : null;
    }

    if (flagsWithValue.has(lowerArg)) {
      i += 1;
      continue;
    }

    if (arg.startsWith('-')) {
      continue;
    }

    return { value: lowerArg, index: i };
  }

  return null;
}

function extractTargetArgs(args: readonly string[]): string[] {
  const targets: string[] = [];

  for (const arg of args) {
    const namedPathMatch = /^-(?:literal)?path[=:](.+)$/i.exec(arg);

    if (namedPathMatch) {
      targets.push(namedPathMatch[1]);
      continue;
    }

    // cmd.exe の短いスイッチ（/f, /q, /s, /y など）は除外し、Unix 絶対パスは保持する。
    if (arg.startsWith('-') || /^\/[a-zA-Z?]$/.test(arg)) {
      continue;
    }

    targets.push(arg);
  }

  return targets;
}

function isProtectedDatabaseOrBackupTarget(rawTarget: string): boolean {
  const unquoted = rawTarget.replace(/^['"]|['"]$/g, '');
  const normalized = unquoted
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();
  const segments = normalized
    .split('/')
    .filter((segment) => segment.length > 0);

  if (segments.length === 0) {
    return false;
  }

  const lastSegment = segments[segments.length - 1];

  if (segments.includes('backups') || lastSegment === 'data') {
    return true;
  }

  if (!segments.includes('data')) {
    return false;
  }

  if (lastSegment.startsWith('browser-test.db')) {
    return false;
  }

  if (lastSegment.includes('*')) {
    return true;
  }

  return PROTECTED_DB_EXTENSIONS.some((ext) => lastSegment.endsWith(ext));
}

function hasShortFlag(args: readonly string[], flag: string): boolean {
  const lowerFlag = flag.toLowerCase();

  return args.some((arg) => {
    const lowerArg = arg.toLowerCase();

    return (
      lowerArg === `-${lowerFlag}` ||
      (lowerArg.startsWith('-') &&
        !lowerArg.startsWith('--') &&
        lowerArg.includes(lowerFlag))
    );
  });
}

function rejoinUnquotedWindowsCommandPath(
  tokens: readonly string[],
): readonly string[] {
  if (tokens.length < 2) {
    return tokens;
  }

  const first = tokens[0];

  if (
    !/^[A-Za-z]:[\\/]/.test(first) ||
    /\.(exe|cmd|bat|ps1|com)$/i.test(first)
  ) {
    return tokens;
  }

  for (let i = 1; i < tokens.length; i += 1) {
    if (/\.(exe|cmd|bat|ps1|com)$/i.test(tokens[i])) {
      return [tokens.slice(0, i + 1).join(' '), ...tokens.slice(i + 1)];
    }

    if (tokens[i].startsWith('-')) {
      break;
    }
  }

  return tokens;
}

function evaluateSingleSegment(
  rawTokens: readonly string[],
  depth: number,
  options?: CommandGuardOptions,
): PreToolUseOutput | null {
  const tokens = rejoinUnquotedWindowsCommandPath(unwrapCommand(rawTokens));

  if (tokens.length === 0) {
    return null;
  }

  const cmd = normalizeCommandName(tokens[0]);
  const args = tokens.slice(1);
  const lowerArgs = args.map((arg) => arg.toLowerCase());

  if (POSIX_SHELL_COMMANDS.has(cmd) && depth < MAX_RECURSION_DEPTH) {
    const cIndex = lowerArgs.findIndex(
      (arg) => arg === '-c' || arg === '-lc' || arg === '-ic',
    );

    if (cIndex !== -1 && args[cIndex + 1]) {
      return evaluateCommandGuardWithDepth(
        args[cIndex + 1],
        depth + 1,
        options,
      );
    }

    const scriptArg = args.find((arg) => !arg.startsWith('-'));

    if (
      scriptArg &&
      scriptArg.replace(/\\/g, '/').toLowerCase().endsWith('deploy-prod.sh')
    ) {
      return {
        decision: 'force_ask',
        reason:
          '本番デプロイ（deploy-prod.sh）は事前確認とユーザー承認が必須です。',
      };
    }
  }

  if (cmd === 'cmd' && depth < MAX_RECURSION_DEPTH) {
    const cIndex = lowerArgs.findIndex((arg) => arg === '/c' || arg === '/k');

    if (cIndex !== -1 && args.length > cIndex + 1) {
      const inner = args.slice(cIndex + 1).join(' ');

      return evaluateCommandGuardWithDepth(inner, depth + 1, options);
    }
  }

  if (PWSH_COMMANDS.has(cmd) && depth < MAX_RECURSION_DEPTH) {
    const cIndex = lowerArgs.findIndex(
      (arg) =>
        arg === '-c' ||
        arg === '-command' ||
        arg === '/c' ||
        arg === '/command',
    );

    if (cIndex !== -1 && args.length > cIndex + 1) {
      const inner = args.slice(cIndex + 1).join(' ');

      return evaluateCommandGuardWithDepth(inner, depth + 1, options);
    }
  }

  if (cmd === 'deploy-prod.sh' || cmd === 'deploy-prod') {
    return {
      decision: 'force_ask',
      reason:
        '本番デプロイ（deploy-prod.sh）は事前確認とユーザー承認が必須です。',
    };
  }

  if (cmd === 'git') {
    const sub = findSubcommand(args, GIT_FLAGS_WITH_VALUE);

    if (sub && FORBIDDEN_GIT_SUBCOMMANDS.has(sub.value)) {
      return {
        decision: 'deny',
        reason: `AGENTS.md の Jujutsu 規約により \`git ${sub.value}\` は禁止されています。\`jj describe\` / \`jj new\` 等を使用してください（参照系の \`git status\` / \`diff\` / \`log\` のみ許可）。`,
      };
    }
  }

  if (cmd === 'jj') {
    const sub = findSubcommand(args, JJ_FLAGS_WITH_VALUE);

    if (sub) {
      const nextSub = findSubcommand(
        args.slice(sub.index + 1),
        JJ_FLAGS_WITH_VALUE,
      );

      if (sub.value === 'git' && nextSub?.value === 'init') {
        return {
          decision: 'force_ask',
          reason:
            'リポジトリの再初期化（`jj git init`）はユーザー確認が必須です。',
        };
      }

      if (
        sub.value === 'abandon' ||
        (sub.value === 'op' && nextSub?.value === 'restore')
      ) {
        return {
          decision: 'force_ask',
          reason:
            '履歴の破棄・巻き戻し操作のため、実行前にユーザー確認が必要です。',
        };
      }

      if (
        sub.value === 'tag' &&
        (nextSub?.value === 'set' ||
          nextSub?.value === 's' ||
          nextSub?.value === 'delete' ||
          nextSub?.value === 'd')
      ) {
        return {
          decision: 'force_ask',
          reason:
            'リリースタグの作成・移動・削除は CI 通過確認とユーザー承認が必須です。',
        };
      }
    }
  }

  const isDockerCompose =
    cmd === 'docker-compose' ||
    (cmd === 'docker' && lowerArgs[0] === 'compose');

  if (isDockerCompose) {
    const composeArgs = cmd === 'docker' ? args.slice(1) : args;
    const lowerComposeArgs = cmd === 'docker' ? lowerArgs.slice(1) : lowerArgs;

    if (
      lowerComposeArgs.includes('down') &&
      (lowerComposeArgs.includes('--volumes') || hasShortFlag(composeArgs, 'v'))
    ) {
      return {
        decision: 'deny',
        reason:
          'SQLite 永続化ボリュームが削除されるため `docker compose down -v` は禁止されています。',
      };
    }

    if (lowerComposeArgs.some((arg) => arg.includes('compose.prod.yaml'))) {
      return {
        decision: 'force_ask',
        reason: '本番構成（`compose.prod.yaml`）の操作は事前承認が必須です。',
      };
    }
  }

  if (DELETE_OR_MOVE_COMMANDS.has(cmd)) {
    const targets = extractTargetArgs(args);

    if (targets.some(isProtectedDatabaseOrBackupTarget)) {
      return {
        decision: 'deny',
        reason:
          '通常利用の DB（`data/workout.db` 等）および `backups/` の削除・移動は禁止されています（`data/browser-test.db` のみ対象外）。',
      };
    }
  }

  if (
    cmd === 'tailscale' &&
    (lowerArgs[0] === 'serve' || lowerArgs[0] === 'funnel')
  ) {
    return {
      decision: 'force_ask',
      reason:
        '公開経路（`tailscale serve` / `funnel`）の変更は事前承認が必須です。',
    };
  }

  if (cmd === 'gh' && lowerArgs[0] === 'release') {
    const action = lowerArgs[1];

    if (action === 'create' || action === 'edit') {
      const hasInlineNotes = lowerArgs.some(
        (arg) =>
          arg === '--notes' || arg.startsWith('--notes=') || arg === '-n',
      );

      if (hasInlineNotes) {
        return {
          decision: 'deny',
          reason:
            '文字化け・制御文字混入を防ぐため、`gh release` では `--notes` ではなく UTF-8 ファイル経由の `--notes-file` を使用してください。',
        };
      }

      if (action === 'create' && options?.releasePreflight) {
        const { tag, target } = parseGhReleaseCreateArgs(args.slice(2));
        const blockReason = checkReleasePreflight(
          tag,
          target,
          options.releasePreflight,
        );

        if (blockReason) {
          return {
            decision: 'deny',
            reason: blockReason,
          };
        }
      }

      return {
        decision: 'force_ask',
        reason: 'GitHub Release の作成・更新はユーザー確認が必須です。',
      };
    }

    if (action === 'delete') {
      return {
        decision: 'force_ask',
        reason: 'GitHub Release の削除はユーザー確認が必須です。',
      };
    }
  }

  return null;
}

function evaluateCommandGuardWithDepth(
  commandLine: string,
  depth: number,
  options?: CommandGuardOptions,
): PreToolUseOutput {
  const segments = extractCommandSegments(commandLine);
  let forceAskResult: PreToolUseOutput | null = null;

  for (const segment of segments) {
    const result = evaluateSingleSegment(segment, depth, options);

    if (!result) {
      continue;
    }

    if (result.decision === 'deny') {
      return result;
    }

    if (result.decision === 'force_ask' && !forceAskResult) {
      forceAskResult = result;
    }
  }

  return forceAskResult ?? {};
}

/**
 * `run_command` へ渡されたコマンド文字列を検査し、危険操作を `deny` / `force_ask` 判定する。
 * 複数コマンドが連結されている場合は最も厳しい判定（`deny` > `force_ask` > 許可）を返す。
 */
export function evaluateCommandGuard(
  commandLine: string,
  options?: CommandGuardOptions,
): PreToolUseOutput {
  if (!commandLine.trim()) {
    return {};
  }

  return evaluateCommandGuardWithDepth(commandLine, 0, options);
}

if (import.meta.main) {
  const input = await readJsonFromStdin<PreToolUseInput>();
  const commandLine = input?.toolCall?.args?.CommandLine;

  if (
    input?.toolCall?.name === 'run_command' &&
    typeof commandLine === 'string'
  ) {
    const workspaceRoot = resolveWorkspaceRoot(input);

    writeJsonToStdout(
      evaluateCommandGuard(commandLine, {
        releasePreflight: createDefaultReleasePreflightDeps(workspaceRoot),
      }),
    );
  } else {
    writeJsonToStdout({});
  }
}
