import { basename } from 'node:path';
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

const GIT_FLAGS_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree']);
const JJ_FLAGS_WITH_VALUE = new Set([
  '-R',
  '--repository',
  '--at-op',
  '--color',
  '--config',
  '--config-file',
]);
const WRAPPER_COMMANDS = new Set(['env', 'command', 'exec', 'nohup']);
const SHELL_COMMANDS = new Set(['sh', 'bash', 'zsh', 'dash']);
const DELETE_OR_MOVE_COMMANDS = new Set(['rm', 'unlink', 'mv']);

/**
 * コマンドライン文字列からクォート外のコマンドセグメントを抽出する。
 * `jj describe -m "fix: block git commit"` のような文字列リテラル内の誤検知を防ぐ一方、
 * `$(...)` 内のサブシェルは再帰的に抽出して危険コマンドの隠蔽を防ぐ。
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

    if (ch === '\\' && i + 1 < commandLine.length) {
      current += commandLine[i + 1];
      hasToken = true;
      i += 1;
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
      if (ch === '"') {
        inDouble = false;
      } else {
        current += ch;
      }

      hasToken = true;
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

    if (ch === '|' || ch === '&') {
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

    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      }

      continue;
    }

    if (ch === '\\' && i + 1 < input.length) {
      i += 1;
      continue;
    }

    if (inDouble) {
      if (ch === '"') {
        inDouble = false;
      }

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

    const cmd = basename(token);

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

    if (arg === '--') {
      const next = args[i + 1];

      return next ? { value: next, index: i + 1 } : null;
    }

    if (flagsWithValue.has(arg)) {
      i += 1;
      continue;
    }

    if (arg.startsWith('-')) {
      continue;
    }

    return { value: arg, index: i };
  }

  return null;
}

function isProtectedDatabaseOrBackupTarget(rawTarget: string): boolean {
  const normalized = rawTarget.replace(/\\/g, '/').replace(/^\.\//, '');
  const trimmed = normalized.replace(/\/+$/, '');

  if (
    trimmed === 'data' ||
    trimmed === 'backups' ||
    trimmed.startsWith('backups/')
  ) {
    return true;
  }

  if (!trimmed.startsWith('data/')) {
    return false;
  }

  const fileName = basename(trimmed);

  if (fileName.startsWith('browser-test.db')) {
    return false;
  }

  return (
    fileName.endsWith('.db') ||
    fileName.endsWith('.db-wal') ||
    fileName.endsWith('.db-shm') ||
    fileName.endsWith('.sqlite') ||
    fileName.endsWith('.sqlite3') ||
    fileName.endsWith('.sqlite-wal') ||
    fileName.endsWith('.sqlite-shm')
  );
}

function hasShortFlag(args: readonly string[], flag: string): boolean {
  return args.some(
    (arg) =>
      arg === `-${flag}` ||
      (arg.startsWith('-') && !arg.startsWith('--') && arg.includes(flag)),
  );
}

function evaluateSingleSegment(
  rawTokens: readonly string[],
  depth: number,
): PreToolUseOutput | null {
  const tokens = unwrapCommand(rawTokens);

  if (tokens.length === 0) {
    return null;
  }

  const cmd = basename(tokens[0]);
  const args = tokens.slice(1);

  if (SHELL_COMMANDS.has(cmd) && depth < 3) {
    const cIndex = args.findIndex(
      (arg) => arg === '-c' || arg === '-lc' || arg === '-ic',
    );

    if (cIndex !== -1 && args[cIndex + 1]) {
      return evaluateCommandGuardWithDepth(args[cIndex + 1], depth + 1);
    }

    const scriptArg = args.find((arg) => !arg.startsWith('-'));

    if (scriptArg && basename(scriptArg) === 'deploy-prod.sh') {
      return {
        decision: 'force_ask',
        reason:
          '本番デプロイ（deploy-prod.sh）は事前確認とユーザー承認が必須です。',
      };
    }
  }

  if (cmd === 'deploy-prod.sh') {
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
    cmd === 'docker-compose' || (cmd === 'docker' && args[0] === 'compose');

  if (isDockerCompose) {
    const composeArgs = cmd === 'docker' ? args.slice(1) : args;

    if (
      composeArgs.includes('down') &&
      (composeArgs.includes('--volumes') || hasShortFlag(composeArgs, 'v'))
    ) {
      return {
        decision: 'deny',
        reason:
          'SQLite 永続化ボリュームが削除されるため `docker compose down -v` は禁止されています。',
      };
    }

    if (composeArgs.some((arg) => arg.includes('compose.prod.yaml'))) {
      return {
        decision: 'force_ask',
        reason: '本番構成（`compose.prod.yaml`）の操作は事前承認が必須です。',
      };
    }
  }

  if (DELETE_OR_MOVE_COMMANDS.has(cmd)) {
    const targets = args.filter((arg) => !arg.startsWith('-'));

    if (targets.some(isProtectedDatabaseOrBackupTarget)) {
      return {
        decision: 'deny',
        reason:
          '通常利用の DB（`data/workout.db` 等）および `backups/` の削除・移動は禁止されています（`data/browser-test.db` のみ対象外）。',
      };
    }
  }

  if (cmd === 'tailscale' && (args[0] === 'serve' || args[0] === 'funnel')) {
    return {
      decision: 'force_ask',
      reason:
        '公開経路（`tailscale serve` / `funnel`）の変更は事前承認が必須です。',
    };
  }

  if (cmd === 'gh' && args[0] === 'release') {
    const action = args[1];

    if (action === 'create' || action === 'edit') {
      const hasInlineNotes = args.some(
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
