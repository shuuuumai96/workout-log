import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import test from 'node:test';
import type { IConfiguration, IForbiddenRuleType } from 'dependency-cruiser';

type ConfigModule = {
  default: IConfiguration;
};

async function loadForbiddenRules(): Promise<readonly IForbiddenRuleType[]> {
  const url = new URL('../.dependency-cruiser.mjs', import.meta.url).href;
  const loaded = (await import(url)) as ConfigModule;

  return loaded.default.forbidden ?? [];
}

function toPatternList(
  value: string | readonly string[] | undefined,
): readonly string[] {
  if (!value) {
    return [];
  }

  return typeof value === 'string' ? [value] : value;
}

function expandBackreferences(
  pattern: string,
  groups: readonly string[],
): string {
  return pattern.replace(/\$(\d+)/g, (full, index) => {
    const captured = groups[Number(index)];

    return captured === undefined
      ? full
      : captured.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  });
}

function matchPathWithGroups(
  value: string,
  matcher: {
    path?: string | readonly string[];
    pathNot?: string | readonly string[];
    circular?: boolean;
    orphan?: boolean;
  },
  groups: readonly string[] = [],
): readonly string[] | null {
  if (matcher.circular || matcher.orphan) {
    return null;
  }

  const includes = toPatternList(matcher.path);
  let matchedGroups: readonly string[] = [];

  if (includes.length > 0) {
    const match = includes
      .map((pattern) =>
        new RegExp(expandBackreferences(pattern, groups)).exec(value),
      )
      .find((result) => result !== null);

    if (!match) {
      return null;
    }

    matchedGroups = match;
  }

  const excludes = toPatternList(matcher.pathNot);

  if (
    excludes.some((pattern) =>
      new RegExp(expandBackreferences(pattern, groups)).test(value),
    )
  ) {
    return null;
  }

  return matchedGroups;
}

function matchedRuleNames(
  rules: readonly IForbiddenRuleType[],
  from: string,
  to: string,
): string[] {
  return rules
    .filter((rule) => {
      if (!('to' in rule)) {
        return false;
      }

      const fromGroups = matchPathWithGroups(from, rule.from);

      return (
        fromGroups !== null &&
        matchPathWithGroups(to, rule.to, fromGroups) !== null
      );
    })
    .map((rule) => rule.name ?? '(unnamed)');
}

test('バックエンドの禁止依存（entry/routes→db、内部直参照、HTTP漏洩、横依存）がルールで検出される', async () => {
  const rules = await loadForbiddenRules();
  const forbiddenEdges: ReadonlyArray<readonly [string, string, string]> = [
    [
      'backend/server.ts',
      'backend/routes/index.ts',
      'no-backend-entrypoints-to-internals',
    ],
    [
      'backend/openapi.ts',
      'backend/services/index.ts',
      'no-backend-entrypoints-to-internals',
    ],
    [
      'backend/backup.ts',
      'backend/db/store.ts',
      'no-backend-backup-cli-to-app',
    ],
    ['backend/app.ts', 'backend/db/store.ts', 'no-backend-non-services-to-db'],
    [
      'backend/app.ts',
      'backend/routes/views.ts',
      'no-backend-external-to-route-internals',
    ],
    [
      'backend/app.ts',
      'backend/services/journal.ts',
      'no-backend-external-to-service-internals',
    ],
    [
      'backend/app.ts',
      'backend/domain/collections/ValidatedAppState.ts',
      'no-backend-non-services-to-domain',
    ],
    [
      'backend/routes/views.ts',
      'backend/db/store.ts',
      'no-backend-non-services-to-db',
    ],
    [
      'backend/routes/httpCache.ts',
      'backend/db/store.ts',
      'no-backend-non-services-to-db',
    ],
    [
      'backend/routes/httpCache.ts',
      'backend/services/index.ts',
      'no-backend-route-helpers-to-routes-or-services',
    ],
    [
      'backend/routes/views.ts',
      'backend/services/journal.ts',
      'no-backend-external-to-service-internals',
    ],
    [
      'backend/routes/views.ts',
      'backend/domain/collections/ValidatedAppState.ts',
      'no-backend-non-services-to-domain',
    ],
    [
      'backend/routes/views.ts',
      'backend/errors.ts',
      'no-backend-routes-to-entry-or-errors',
    ],
    [
      'backend/routes/views.ts',
      'backend/routes/analytics.ts',
      'no-backend-route-to-route',
    ],
    [
      'backend/routes/newFeature.ts',
      'backend/routes/views.ts',
      'no-backend-route-to-route',
    ],
    [
      'backend/services/journal.ts',
      'backend/db/viewQueries.ts',
      'no-backend-external-to-db-internals',
    ],
    [
      'backend/services/journal.ts',
      'shared/httpStatus.ts',
      'no-backend-services-to-http-or-storage-libs',
    ],
    [
      'backend/services/journal.ts',
      'node_modules/fastify/fastify.js',
      'no-backend-services-to-http-or-storage-libs',
    ],
    [
      'backend/services/journal.ts',
      'node_modules/@sinclair/typebox/build/cjs/index.js',
      'no-backend-services-to-http-or-storage-libs',
    ],
    [
      'backend/services/journal.ts',
      'node_modules/drizzle-orm/index.js',
      'no-backend-services-to-http-or-storage-libs',
    ],
    [
      'backend/services/journal.ts',
      'bun:sqlite',
      'no-backend-services-to-http-or-storage-libs',
    ],
    [
      'backend/services/journal.ts',
      'backend/services/analytics.ts',
      'no-backend-service-to-service',
    ],
    [
      'backend/services/transfer.ts',
      'backend/services/journal.ts',
      'no-backend-service-to-service',
    ],
    [
      'backend/services/pushTimer.ts',
      'backend/services/journal.ts',
      'no-backend-push-timer-to-other-services',
    ],
    [
      'backend/services/pushProtocol.ts',
      'backend/db/store.ts',
      'no-backend-pure-service-helpers-to-db-or-domain',
    ],
    [
      'backend/db/viewQueries.ts',
      'backend/services/index.ts',
      'no-backend-db-to-upper-layers',
    ],
    [
      'backend/db/analyticsQueries.ts',
      'shared/httpStatus.ts',
      'no-backend-db-to-http-or-typebox',
    ],
    [
      'backend/db/analyticsQueries.ts',
      'shared/analytics.ts',
      'no-backend-db-to-http-or-typebox',
    ],
    [
      'backend/domain/collections/ValidatedAppState.ts',
      'backend/db/store.ts',
      'no-backend-domain-to-infra',
    ],
    [
      'backend/domain/collections/ValidatedAppState.ts',
      'fs',
      'no-backend-domain-to-infra',
    ],
    [
      'backend/domain/collections/ValidatedAppState.ts',
      'shared/httpStatus.ts',
      'no-backend-domain-to-infra',
    ],
    [
      'backend/errors.ts',
      'shared/httpStatus.ts',
      'no-backend-errors-to-anything',
    ],
    ['backend/errors.ts', 'backend/app.ts', 'no-backend-errors-to-anything'],
    [
      'backend/services/journal.ts',
      'backend/db/store.ts',
      'no-backend-service-impl-to-db',
    ],
  ];

  for (const [from, to, expectedRule] of forbiddenEdges) {
    const matched = matchedRuleNames(rules, from, to);

    assert.ok(
      matched.includes(expectedRule),
      `${from} -> ${to} は ${expectedRule} で拒否されるべき（検出: ${matched.join(', ') || 'なし'}）`,
    );
  }
});

test('バックエンドの正規のファサード経由エッジは許可される', async () => {
  const rules = await loadForbiddenRules();
  const allowedEdges: ReadonlyArray<readonly [string, string]> = [
    ['backend/server.ts', 'backend/app.ts'],
    ['backend/openapi.ts', 'backend/app.ts'],
    ['backend/app.ts', 'backend/routes/index.ts'],
    ['backend/app.ts', 'backend/services/index.ts'],
    ['backend/app.ts', 'backend/errorHandler.ts'],
    ['backend/openapiComponents.ts', 'backend/routes/index.ts'],
    ['backend/routes/index.ts', 'backend/routes/views.ts'],
    ['backend/routes/views.ts', 'backend/services/index.ts'],
    ['backend/routes/views.ts', 'backend/routes/httpCache.ts'],
    ['backend/routes/views.ts', 'backend/routes/responses.ts'],
    ['backend/services/index.ts', 'backend/db/store.ts'],
    [
      'backend/services/transfer.ts',
      'backend/domain/collections/ValidatedAppState.ts',
    ],
    ['backend/services/pushTimer.ts', 'backend/services/pushProtocol.ts'],
    [
      'backend/db/patchMutation.ts',
      'backend/domain/collections/NormalizedJournalPatch.ts',
    ],
    ['backend/db/patchMutation.ts', 'backend/errors.ts'],
    ['backend/domain/values/LocalDate.ts', 'backend/errors.ts'],
    ['backend/errors.ts', 'shared/schemas.ts'],
  ];

  for (const [from, to] of allowedEdges) {
    const matched = matchedRuleNames(rules, from, to);

    assert.deepEqual(
      matched,
      [],
      `${from} -> ${to} は正規エッジなのに拒否された: ${matched.join(', ')}`,
    );
  }
});

test('フロントエンドの禁止依存（main飛び越し、feature/journal/api内部直参照、lib→jotai、components→lib）がルールで検出される', async () => {
  const rules = await loadForbiddenRules();
  const forbiddenEdges: ReadonlyArray<readonly [string, string, string]> = [
    [
      'frontend/src/main.tsx',
      'frontend/src/app/App.tsx',
      'no-frontend-main-to-internals',
    ],
    [
      'frontend/src/main.tsx',
      'frontend/src/journal/index.ts',
      'no-frontend-main-to-internals',
    ],
    [
      'frontend/src/main.tsx',
      'frontend/src/lib/api.ts',
      'no-frontend-main-to-internals',
    ],
    [
      'frontend/src/main.tsx',
      'shared/domain.ts',
      'no-frontend-main-to-internals',
    ],
    [
      'frontend/src/main.tsx',
      'node_modules/jotai/index.js',
      'no-frontend-main-to-internals',
    ],
    [
      'frontend/src/app/App.tsx',
      'frontend/src/app/Root.tsx',
      'no-frontend-app-to-root',
    ],
    [
      'frontend/src/app/App.tsx',
      'frontend/src/features/record/Record.tsx',
      'no-frontend-external-to-feature-internals',
    ],
    [
      'frontend/src/app/App.tsx',
      'frontend/src/features/exercises/ExerciseLibrary.tsx',
      'no-frontend-external-to-feature-internals',
    ],
    [
      'frontend/src/features/settings/Settings.tsx',
      'frontend/src/lib/demoTransport.ts',
      'no-frontend-external-to-api-internals',
    ],
    [
      'frontend/src/features/settings/Settings.tsx',
      'frontend/src/lib/localQueries.ts',
      'no-frontend-external-to-api-internals',
    ],
    [
      'frontend/src/features/settings/Settings.tsx',
      'frontend/src/lib/snapshotIntegrity.ts',
      'no-frontend-external-to-api-internals',
    ],
    [
      'frontend/src/features/settings/Settings.tsx',
      'frontend/src/lib/demoStore.ts',
      'no-frontend-external-to-api-internals',
    ],
    [
      'frontend/src/features/settings/Settings.tsx',
      'frontend/src/lib/platformTransport.ts',
      'no-frontend-external-to-api-internals',
    ],
    [
      'frontend/src/features/record/Record.tsx',
      'frontend/src/features/history/index.ts',
      'no-frontend-feature-to-feature',
    ],
    [
      'frontend/src/features/record/Record.tsx',
      'frontend/src/journal/journalAtoms.ts',
      'no-frontend-external-to-journal-internals',
    ],
    [
      'frontend/src/components/BottomSheet.tsx',
      'frontend/src/lib/api.ts',
      'no-frontend-components-to-lib-or-shared',
    ],
    [
      'frontend/src/components/BottomSheet.tsx',
      'shared/schemas.ts',
      'no-frontend-components-to-lib-or-shared',
    ],
    [
      'frontend/src/lib/dates.ts',
      'node_modules/jotai/index.js',
      'no-frontend-lib-to-ui-frameworks',
    ],
    [
      'frontend/src/lib/dates.ts',
      'node_modules/konsta/react/index.js',
      'no-frontend-lib-to-ui-frameworks',
    ],
    [
      'backend/services/journal.ts',
      'backend/db/store.ts',
      'no-backend-service-impl-to-db',
    ],
  ];

  for (const [from, to, expectedRule] of forbiddenEdges) {
    const matched = matchedRuleNames(rules, from, to);

    assert.ok(
      matched.includes(expectedRule),
      `${from} -> ${to} は ${expectedRule} で拒否されるべき（検出: ${matched.join(', ') || 'なし'}）`,
    );
  }
});

test('フロントエンドの正規のファサード経由エッジは許可される', async () => {
  const rules = await loadForbiddenRules();
  const allowedEdges: ReadonlyArray<readonly [string, string]> = [
    ['frontend/src/main.tsx', 'frontend/src/app/Root.tsx'],
    ['frontend/src/main.tsx', 'frontend/src/styles/index.css'],
    ['frontend/src/app/Root.tsx', 'frontend/src/app/App.tsx'],
    ['frontend/src/app/Root.tsx', 'frontend/src/journal/index.ts'],
    ['frontend/src/app/App.tsx', 'frontend/src/features/home/index.ts'],
    ['frontend/src/app/App.tsx', 'frontend/src/features/exercises/index.ts'],
    [
      'frontend/src/features/exercises/index.ts',
      'frontend/src/features/exercises/ExerciseLibrary.tsx',
    ],
    [
      'frontend/src/features/settings/Settings.tsx',
      'frontend/src/journal/index.ts',
    ],
    ['frontend/src/features/settings/Settings.tsx', 'frontend/src/lib/api.ts'],
    ['frontend/src/journal/themeAtoms.ts', 'frontend/src/lib/logger.ts'],
    ['frontend/src/lib/api.ts', 'frontend/src/lib/demoTransport.ts'],
  ];

  for (const [from, to] of allowedEdges) {
    const matched = matchedRuleNames(rules, from, to);

    assert.deepEqual(
      matched,
      [],
      `${from} -> ${to} は正規エッジなのに拒否された: ${matched.join(', ')}`,
    );
  }
});

type ArchitecturePageModule = {
  buildArchitecturePageHtml: () => {
    html: string;
    files: Array<{ id: string; g: string }>;
    groups: string[];
    rules: Array<{ name: string; cat: string; target: string | null }>;
    totalEdges: number;
  };
};

test('ソース依存関係グラフの生成HTMLは全グループ定義・全制約ルール・構文整合性を満たす', async () => {
  const forbiddenRules = await loadForbiddenRules();
  const url = new URL(
    '../tools/generate-architecture-page.mjs',
    import.meta.url,
  ).href;
  const { buildArchitecturePageHtml } = (await import(
    url
  )) as ArchitecturePageModule;
  const { html, files, groups, rules, totalEdges } =
    buildArchitecturePageHtml();

  assert.ok(files.length > 0, '解析対象ファイルが空であってはならない');
  assert.ok(groups.length > 0, 'グループ一覧が空であってはならない');
  assert.ok(totalEdges > 0, '依存エッジが空であってはならない');
  assert.equal(
    rules.length,
    forbiddenRules.length,
    '依存関係グラフの制約ルール数が .dependency-cruiser.mjs と一致するべき',
  );

  for (const placeholder of [
    '__FILE_COUNT__',
    '__LINE_COUNT__',
    '__EDGE_COUNT__',
    '__SHARED_COUNT__',
    '__RULE_COUNT__',
    '__FEATURE_COUNT__',
    '/*__GENERATED_FILES__*/',
    '/*__GENERATED_RULES__*/',
  ]) {
    assert.ok(
      !html.includes(placeholder),
      `未置換のプレースホルダーが残っている: ${placeholder}`,
    );
  }

  const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];

  assert.equal(
    scriptMatches.length,
    1,
    'インラインスクリプトが1つ存在するべき',
  );

  const scriptBody = scriptMatches[0]?.[1] ?? '';

  assert.doesNotThrow(
    () => new Function(scriptBody),
    '生成されたインラインスクリプトに構文エラーがあってはならない',
  );
});

function walkSourceFiles(dir: string, results: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);

    if (statSync(fullPath).isDirectory()) {
      walkSourceFiles(fullPath, results);
    } else if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
      results.push(fullPath);
    }
  }

  return results;
}

test('使用中のKonsta UIコンポーネントと依存スタイル定義が konsta.css の @source に網羅されている', () => {
  const rootDir = resolve(process.cwd());
  const konstaCssPath = join(rootDir, 'frontend/src/styles/konsta.css');
  const konstaCss = readFileSync(konstaCssPath, 'utf8');
  const declaredSources = new Set(
    [...konstaCss.matchAll(/@source\s+'([^']+)';/g)].map((match) =>
      resolve(dirname(konstaCssPath), match[1]),
    ),
  );

  const usedComponents = new Set<string>();

  for (const file of walkSourceFiles(join(rootDir, 'frontend/src'))) {
    const source = readFileSync(file, 'utf8');

    for (const match of source.matchAll(
      /import\s*\{([^}]+)\}\s*from\s*['"]konsta\/react['"]/g,
    )) {
      for (const spec of match[1].split(',')) {
        const imported = spec
          .trim()
          .split(/\s+as\s+/)[0]
          ?.trim();

        if (imported) {
          usedComponents.add(imported);
        }
      }
    }
  }

  const reachable = new Set<string>();
  const visit = (filePath: string) => {
    const abs = resolve(filePath);

    if (reachable.has(abs) || !existsSync(abs)) {
      return;
    }

    reachable.add(abs);
    const source = readFileSync(abs, 'utf8');

    for (const match of source.matchAll(/from\s+['"](\.[^'"]+)['"]/g)) {
      let next = resolve(dirname(abs), match[1]);

      if (!next.endsWith('.js') && existsSync(`${next}.js`)) {
        next = `${next}.js`;
      } else if (existsSync(join(next, 'index.js'))) {
        next = join(next, 'index.js');
      }

      visit(next);
    }
  };

  for (const name of usedComponents) {
    visit(join(rootDir, 'node_modules/konsta/react/components', `${name}.js`));
  }

  const requiredStyleFiles = [...reachable].filter((abs) => {
    const rel = relative(rootDir, abs).replaceAll('\\', '/');

    return (
      /^node_modules\/konsta\/react\/components\/(?!.*Context\.js$).+\.js$/.test(
        rel,
      ) ||
      /^node_modules\/konsta\/shared\/(classes|colors)\/.+\.js$/.test(rel) ||
      rel === 'node_modules/konsta/shared/touch-ripple-class.js' ||
      rel === 'node_modules/konsta/shared/use-ios-highlight.js'
    );
  });

  const missing = requiredStyleFiles
    .filter((abs) => !declaredSources.has(abs))
    .map((abs) => relative(rootDir, abs).replaceAll('\\', '/'));

  assert.deepEqual(
    missing,
    [],
    `frontend/src/styles/konsta.css に @source が不足しています: ${missing.join(', ')}`,
  );
});
