import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseGitStatusPorcelain,
  parseJjDiffSummary,
} from '../tools/agents/hooks/hook-io';
import { evaluateCommandGuard } from '../tools/agents/hooks/pre-tool-guard';
import {
  evaluateStopGate,
  type StopGateDeps,
} from '../tools/agents/hooks/stop-verify-gate';

function createMockStopDeps(overrides: Partial<StopGateDeps> = {}): {
  deps: StopGateDeps;
  store: Map<string, string>;
  getCheckCalls: () => number;
} {
  const store = new Map<string, string>();
  let checkCalls = 0;

  const deps: StopGateDeps = {
    getChangedFiles: () => ['shared/math.ts'],
    computeFingerprint: (_root, files) => `fp:${files.join(',')}`,
    runCheck: () => {
      checkCalls += 1;

      return { exitCode: 0, output: '' };
    },
    getFileMtimeMs: () => 2000,
    readTextFile: (fullPath) => store.get(fullPath) ?? null,
    writeTextFile: (fullPath, content) => {
      store.set(fullPath, content);
    },
    ...overrides,
  };

  return {
    deps,
    store,
    getCheckCalls: () => checkCalls,
  };
}

test('pre-tool-guard は禁止された git / docker / DB 削除 / gh release --notes を deny にする', () => {
  const deniedCommands = [
    'git commit -m "test"',
    'git add .',
    'git push origin main',
    'jj --no-pager status && git commit -m "test"',
    'sh -c "git reset --hard"',
    'docker compose down -v',
    'docker compose -f compose.dev.yaml down --volumes',
    'rm data/workout.db',
    'rm -rf backups/',
    'mv data/workout.db /tmp/workout.db',
    'gh release create v1.9.0 --notes "inline body"',
    'gh release edit v1.9.0 -n "inline body"',
  ];

  for (const command of deniedCommands) {
    const result = evaluateCommandGuard(command);

    assert.equal(result.decision, 'deny', `expected deny for: ${command}`);
    assert.ok(result.reason && result.reason.length > 0);
  }
});

test('pre-tool-guard は対外操作・本番操作を force_ask にする', () => {
  const forceAskCommands = [
    'jj git push',
    'jj --no-pager git push',
    'sh tools/deploy-prod.sh',
    'ENV_FILE=/opt/workout-log/.env sh tools/deploy-prod.sh',
    'docker compose -f compose.yaml -f compose.prod.yaml up -d',
    'tailscale serve --bg --https=8443 http://127.0.0.1:3000',
    'gh release create v1.9.0 --notes-file release-notes.md',
    'gh release delete v1.9.0',
    'jj abandon',
    'jj op restore abcdef',
  ];

  for (const command of forceAskCommands) {
    const result = evaluateCommandGuard(command);

    assert.equal(
      result.decision,
      'force_ask',
      `expected force_ask for: ${command}`,
    );
    assert.ok(result.reason && result.reason.length > 0);
  }
});

test('pre-tool-guard は安全なローカルコマンドと引用符内の文字列を誤ブロックしない', () => {
  const allowedCommands = [
    '',
    'bun run check',
    'bun run build',
    'bun run test:ui',
    'git status',
    'git log -1',
    'git diff --stat',
    'rm -f data/browser-test.db',
    'jj --no-pager status',
    'jj describe -m "feat: block git commit and rm data/workout.db in hook"',
  ];

  for (const command of allowedCommands) {
    const result = evaluateCommandGuard(command);

    assert.equal(
      result.decision,
      undefined,
      `expected allow for: ${command}, got ${result.decision}`,
    );
  }
});

test('pre-tool-guard は連結コマンドで最も厳しい判定（deny > force_ask）を返す', () => {
  const result = evaluateCommandGuard('jj git push && git commit -m "oops"');

  assert.equal(result.decision, 'deny');
});

test('parseJjDiffSummary と parseGitStatusPorcelain は追加・変更・削除・リネームを抽出する', () => {
  const jjOutput = [
    'M frontend/src/App.tsx',
    'A tools/agents/hooks/hook-io.ts',
    'D old/file.ts',
    'R shared/{oldName => newName}.ts',
    'R legacy/a.ts => modern/b.ts',
  ].join('\n');

  assert.deepEqual(parseJjDiffSummary(jjOutput), [
    'frontend/src/App.tsx',
    'modern/b.ts',
    'old/file.ts',
    'shared/newName.ts',
    'tools/agents/hooks/hook-io.ts',
  ]);

  const gitOutput = [
    ' M docs/development.md',
    '?? tools/agents/hooks/pre-tool-guard.ts',
    'R  old.ts -> new.ts',
  ].join('\n');

  assert.deepEqual(parseGitStatusPorcelain(gitOutput), [
    'docs/development.md',
    'new.ts',
    'tools/agents/hooks/pre-tool-guard.ts',
  ]);
});

test('stop-verify-gate は異常終了・バックグラウンド稼働中・変更なし・ドキュメントのみを即 allow にする', async () => {
  const cases = [
    {
      name: 'USER_CANCELED',
      input: { terminationReason: 'USER_CANCELED' },
      files: ['shared/math.ts'],
    },
    {
      name: 'ERROR',
      input: { terminationReason: 'ERROR' },
      files: ['shared/math.ts'],
    },
    {
      name: 'MAX_INVOCATIONS',
      input: { terminationReason: 'MAX_INVOCATIONS' },
      files: ['shared/math.ts'],
    },
    {
      name: 'fullyIdle false',
      input: { terminationReason: 'NO_TOOL_CALL', fullyIdle: false },
      files: ['shared/math.ts'],
    },
    {
      name: 'no changed files',
      input: { terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
      files: [],
    },
    {
      name: 'docs and images only',
      input: { terminationReason: 'NO_TOOL_CALL', fullyIdle: true },
      files: ['docs/development.md', 'docs/images/hero-light.png'],
    },
  ];

  for (const testCase of cases) {
    const mock = createMockStopDeps({
      getChangedFiles: () => testCase.files,
    });
    const output = await evaluateStopGate(
      {
        cwd: '/repo',
        conversationId: 'conv-1',
        ...testCase.input,
      },
      mock.deps,
    );

    assert.equal(output.decision, 'allow', testCase.name);
    assert.equal(mock.getCheckCalls(), 0, testCase.name);
  }
});

test('stop-verify-gate は check 失敗で continue を返し、同一差分 2 回差し戻し後に打ち切る', async () => {
  let fingerprint = 'fp-v1';
  const mock = createMockStopDeps({
    computeFingerprint: () => fingerprint,
    runCheck: () => ({ exitCode: 1, output: 'FAIL typecheck\nsome error' }),
  });
  const baseInput = {
    cwd: '/repo',
    artifactDirectoryPath: '/artifacts',
    conversationId: 'conv-retry',
    terminationReason: 'NO_TOOL_CALL',
    fullyIdle: true,
  };

  const first = await evaluateStopGate(baseInput, mock.deps);

  assert.equal(first.decision, 'continue');
  assert.ok(first.reason?.includes('FAIL typecheck'));

  const second = await evaluateStopGate(baseInput, mock.deps);

  assert.equal(second.decision, 'continue');

  const third = await evaluateStopGate(baseInput, mock.deps);

  assert.equal(third.decision, 'allow');

  fingerprint = 'fp-v2';

  const afterEdit = await evaluateStopGate(baseInput, mock.deps);

  assert.equal(afterEdit.decision, 'continue');
});

test('stop-verify-gate は UI 変更時に Playwright last-run.json の存在・破損・合否・鮮度を検証する', async () => {
  const scenarios = [
    {
      name: 'missing last-run.json',
      lastRunRaw: null,
      lastRunMtime: null,
      expected: 'continue',
    },
    {
      name: 'corrupted json',
      lastRunRaw: '{broken',
      lastRunMtime: 5000,
      expected: 'continue',
    },
    {
      name: 'failed status',
      lastRunRaw: JSON.stringify({ status: 'failed', failedTests: ['a'] }),
      lastRunMtime: 5000,
      expected: 'continue',
    },
    {
      name: 'stale last-run.json',
      lastRunRaw: JSON.stringify({ status: 'passed', failedTests: [] }),
      lastRunMtime: 1000,
      expected: 'continue',
    },
    {
      name: 'fresh passed last-run.json',
      lastRunRaw: JSON.stringify({ status: 'passed', failedTests: [] }),
      lastRunMtime: 5000,
      expected: 'allow',
    },
  ] as const;

  for (const scenario of scenarios) {
    const mock = createMockStopDeps({
      getChangedFiles: () => ['frontend/src/App.tsx'],
      getFileMtimeMs: (fullPath) =>
        fullPath.endsWith('test-results/.last-run.json')
          ? scenario.lastRunMtime
          : 2000,
      readTextFile: (fullPath) =>
        fullPath.endsWith('test-results/.last-run.json')
          ? scenario.lastRunRaw
          : null,
    });

    const output = await evaluateStopGate(
      {
        cwd: '/repo',
        artifactDirectoryPath: '/artifacts',
        conversationId: `conv-${scenario.name}`,
        terminationReason: 'NO_TOOL_CALL',
        fullyIdle: true,
      },
      mock.deps,
    );

    assert.equal(output.decision, scenario.expected, scenario.name);
  }
});

test('stop-verify-gate は API 変更時に docs/openapi.json の鮮度を検証する', async () => {
  const staleMock = createMockStopDeps({
    getChangedFiles: () => ['backend/routes/workouts.ts'],
    getFileMtimeMs: (fullPath) =>
      fullPath.endsWith('docs/openapi.json') ? 1000 : 2000,
  });

  const staleOutput = await evaluateStopGate(
    {
      cwd: '/repo',
      artifactDirectoryPath: '/artifacts',
      conversationId: 'conv-api-stale',
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
    },
    staleMock.deps,
  );

  assert.equal(staleOutput.decision, 'continue');

  const freshMock = createMockStopDeps({
    getChangedFiles: () => ['backend/routes/workouts.ts'],
    getFileMtimeMs: (fullPath) =>
      fullPath.endsWith('docs/openapi.json') ? 3000 : 2000,
  });

  const freshOutput = await evaluateStopGate(
    {
      cwd: '/repo',
      artifactDirectoryPath: '/artifacts',
      conversationId: 'conv-api-fresh',
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
    },
    freshMock.deps,
  );

  assert.equal(freshOutput.decision, 'allow');
});
