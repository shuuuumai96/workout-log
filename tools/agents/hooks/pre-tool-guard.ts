import {
  readJsonFromStdin,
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
      return evaluateCommandGuardWithDepth(args[cIndex + 1], depth + 1);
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

      return evaluateCommandGuardWithDepth(inner, depth + 1);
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

      return evaluateCommandGuardWithDepth(inner, depth + 1);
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

      if (sub.value === 'git' && nextSub?.value === 'push') {
        return {
          decision: 'force_ask',
          reason:
            'GitHub への push（`jj git push`）はユーザーの明示指示・確認が必須です。',
        };
      }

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
): PreToolUseOutput {
  const segments = extractCommandSegments(commandLine);
  let forceAskResult: PreToolUseOutput | null = null;

  for (const segment of segments) {
    const result = evaluateSingleSegment(segment, depth);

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
export function evaluateCommandGuard(commandLine: string): PreToolUseOutput {
  if (!commandLine.trim()) {
    return {};
  }

  return evaluateCommandGuardWithDepth(commandLine, 0);
}

if (import.meta.main) {
  const input = await readJsonFromStdin<PreToolUseInput>();
  const commandLine = input?.toolCall?.args?.CommandLine;

  if (
    input?.toolCall?.name === 'run_command' &&
    typeof commandLine === 'string'
  ) {
    writeJsonToStdout(evaluateCommandGuard(commandLine));
  } else {
    writeJsonToStdout({});
  }
}
