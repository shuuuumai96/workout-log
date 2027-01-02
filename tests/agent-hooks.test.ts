import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseGitStatusPorcelain,
  parseJjDiffSummary,
} from '../tools/agents/hooks/hook-io';
import {
  evaluateCommandGuard,
  parseGhReleaseCreateArgs,
  type ReleasePreflightDeps,
} from '../tools/agents/hooks/pre-tool-guard';
import {
  evaluateStopGate,
  selectCheckCommand,
  type StopGateDeps,
} from '../tools/agents/hooks/stop-verify-gate';

function toPosix(filePath: string): string {
  return filePath.replace(/\\/g, '/');
}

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

test('pre-tool-guard は禁止された git / docker / DB 削除 / gh release --notes を deny にする（Windows 含む）', () => {
  const deniedCommands = [
    'git commit -m "test"',
    'git add .',
    'git push origin main',
    'GIT ADD .',
    'git.exe commit -m "test"',
    'C:\\Program Files\\Git\\cmd\\git.exe commit -m "test"',
    '& "C:\\Program Files\\Git\\cmd\\git.exe" push origin main',
    'jj --no-pager status && git commit -m "test"',
    'sh -c "git reset --hard"',
    'cmd /c git reset --hard',
    'cmd /C "del /f /q .\\data\\workout.db"',
    'powershell.exe -NoProfile -Command "Remove-Item -Path .\\data\\workout.db -Force"',
    'pwsh -Command "Remove-Item C:\\work\\workout-log\\backups\\2026.db"',
    'del data\\workout.db',
    'rd /s /q backups',
    'Remove-Item -Path=data\\*.db -Force',
    'move C:\\work\\workout-log\\data\\workout.db C:\\tmp\\x.db',
    'docker compose down -v',
    'docker compose -f compose.dev.yaml down --volumes',
    'DOCKER.EXE COMPOSE DOWN -V',
    'rm data/workout.db',
    'rm -rf backups/',
    'mv data/workout.db /tmp/workout.db',
    'gh release create v1.9.0 --notes "inline body"',
    'gh release edit v1.9.0 -n "inline body"',
    'gh.exe release create v1.9.0 --notes "inline"',
  ];

  for (const command of deniedCommands) {
    const result = evaluateCommandGuard(command);

    assert.equal(result.decision, 'deny', `expected deny for: ${command}`);
    assert.ok(result.reason && result.reason.length > 0);
  }
});

test('pre-tool-guard は対外操作・本番操作を force_ask にする（Windows 含む）', () => {
  const forceAskCommands = [
    'sh tools/deploy-prod.sh',
    'ENV_FILE=/opt/workout-log/.env sh tools/deploy-prod.sh',
    'docker compose -f compose.yaml -f compose.prod.yaml up -d',
    'cmd /c docker compose -f compose.yaml -f compose.prod.yaml up -d',
    'tailscale serve --bg --https=8443 http://127.0.0.1:3000',
    'gh release create v1.9.0 --notes-file release-notes.md',
    'powershell -Command "gh release create v1.9.0 --notes-file release.md"',
    'gh release delete v1.9.0',
    'jj abandon',
    'jj op restore abcdef',
    'jj tag set v1.9.0 -r main',
    'jj tag delete v1.9.0',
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

test('pre-tool-guard は安全なローカルコマンドと引用符内の文字列を誤ブロックしない（Windows 含む）', () => {
  const allowedCommands = [
    '',
    'bun run check',
    'bun run build',
    'bun run test:ui',
    'git status',
    'git log -1',
    'git diff --stat',
    'C:\\Program Files\\Git\\cmd\\git.exe status',
    'rm -f data/browser-test.db',
    'del .\\data\\browser-test.db',
    'Remove-Item C:\\work\\workout-log\\data\\browser-test.db -Force',
    'jj --no-pager status',
    'jj git push',
    'jj.exe git push',
    'pwsh -Command "jj --no-pager git push"',
    'jj describe -m "feat: block git commit and rm data/workout.db in hook"',
    'jj.exe describe -m "fix: handle data\\workout.db on Windows"',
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
  const result = evaluateCommandGuard('jj git init && git commit -m "oops"');

  assert.equal(result.decision, 'deny');
});

test('pre-tool-guard は CI 未通過・バージョン不一致・未 push・未コミット時の gh release create を deny にする', () => {
  const baseDeps: ReleasePreflightDeps = {
    getChangedFiles: () => [],
    readPackageVersion: () => '1.9.0',
    resolveCommitSha: () => '5c2dd515c28c1111111111111111111111111111',
    hasPassedCiForCommit: () => 'passed',
  };
  const cmd =
    'gh release create v1.9.0 --target main --title "v1.9.0" --notes-file notes.md app.apk';

  assert.deepEqual(
    parseGhReleaseCreateArgs([
      'v1.9.0',
      '--target',
      'main',
      '--title',
      'v1.9.0',
      '--notes-file',
      'notes.md',
    ]),
    { tag: 'v1.9.0', target: 'main' },
  );

  // 全条件通過時は force_ask（ユーザー確認へ進む）
  assert.equal(
    evaluateCommandGuard(cmd, { releasePreflight: baseDeps }).decision,
    'force_ask',
  );

  // CI 未通過 → deny
  const ciFailed = evaluateCommandGuard(cmd, {
    releasePreflight: {
      ...baseDeps,
      hasPassedCiForCommit: () => 'not_passed',
    },
  });

  assert.equal(ciFailed.decision, 'deny');
  assert.match(ciFailed.reason ?? '', /CI/);

  // CI 取得不能（フェイルクローズ） → deny
  const ciError = evaluateCommandGuard(cmd, {
    releasePreflight: {
      ...baseDeps,
      hasPassedCiForCommit: () => 'error',
    },
  });

  assert.equal(ciError.decision, 'deny');
  assert.match(ciError.reason ?? '', /フェイルクローズ/);

  // 未コミット変更あり → deny
  const dirty = evaluateCommandGuard(cmd, {
    releasePreflight: {
      ...baseDeps,
      getChangedFiles: () => ['backend/app.ts'],
    },
  });

  assert.equal(dirty.decision, 'deny');

  // バージョン不一致 → deny
  const versionMismatch = evaluateCommandGuard(cmd, {
    releasePreflight: {
      ...baseDeps,
      readPackageVersion: () => '1.8.1',
    },
  });

  assert.equal(versionMismatch.decision, 'deny');

  // main と origin/main が未同期 → deny
  const unpushed = evaluateCommandGuard(cmd, {
    releasePreflight: {
      ...baseDeps,
      resolveCommitSha: (ref) =>
        ref === 'origin/main'
          ? '1111111111111111111111111111111111111111'
          : '2222222222222222222222222222222222222222',
    },
  });

  assert.equal(unpushed.decision, 'deny');
});

test('parseJjDiffSummary と parseGitStatusPorcelain は追加・変更・削除・リネームと Windows パスを抽出する', () => {
  const jjOutput = [
    'M frontend\\src\\App.tsx',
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
    ' M backend\\routes\\workouts.ts',
    '?? tools/agents/hooks/pre-tool-guard.ts',
    'R  old.ts -> new.ts',
  ].join('\n');

  assert.deepEqual(parseGitStatusPorcelain(gitOutput), [
    'backend/routes/workouts.ts',
    'new.ts',
    'tools/agents/hooks/pre-tool-guard.ts',
  ]);
});

test('selectCheckCommand は node_modules 有無に応じて host / docker を切り替える', () => {
  const hostSpec = selectCheckCommand(
    '/repo',
    (fullPath) => toPosix(fullPath).endsWith('/node_modules'),
    'C:\\Users\\dev\\.bun\\bin\\bun.exe',
  );

  assert.equal(hostSpec.mode, 'host');
  assert.equal(hostSpec.command, 'C:\\Users\\dev\\.bun\\bin\\bun.exe');
  assert.deepEqual(hostSpec.args, ['run', 'check']);

  const dockerSpec = selectCheckCommand(
    '/repo',
    (fullPath) => toPosix(fullPath).endsWith('/compose.dev.yaml'),
    'bun',
  );

  assert.equal(dockerSpec.mode, 'docker');
  assert.equal(dockerSpec.command, 'docker');
  assert.deepEqual(dockerSpec.args, [
    'compose',
    '-f',
    'compose.dev.yaml',
    'exec',
    '-T',
    'api',
    'bun',
    'run',
    'check',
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
        toPosix(fullPath).endsWith('test-results/.last-run.json')
          ? scenario.lastRunMtime
          : 2000,
      readTextFile: (fullPath) =>
        toPosix(fullPath).endsWith('test-results/.last-run.json')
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
      toPosix(fullPath).endsWith('docs/openapi.json') ? 1000 : 2000,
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
      toPosix(fullPath).endsWith('docs/openapi.json') ? 3000 : 2000,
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
