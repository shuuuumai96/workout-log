import assert from 'node:assert/strict';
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

function matchesPath(
  value: string,
  matcher: {
    path?: string | readonly string[];
    pathNot?: string | readonly string[];
    circular?: boolean;
    orphan?: boolean;
  },
): boolean {
  if (matcher.circular || matcher.orphan) {
    return false;
  }

  const includes = toPatternList(matcher.path);

  if (
    includes.length > 0 &&
    !includes.some((pattern) => new RegExp(pattern).test(value))
  ) {
    return false;
  }

  const excludes = toPatternList(matcher.pathNot);

  if (excludes.some((pattern) => new RegExp(pattern).test(value))) {
    return false;
  }

  return true;
}

function matchedRuleNames(
  rules: readonly IForbiddenRuleType[],
  from: string,
  to: string,
): string[] {
  return rules
    .filter(
      (rule) =>
        'to' in rule &&
        matchesPath(from, rule.from) &&
        matchesPath(to, rule.to),
    )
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
      'backend/domain/validateState.ts',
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
      'backend/domain/validateState.ts',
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
      'backend/db/queries.ts',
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
      'no-backend-transfer-to-other-services',
    ],
    [
      'backend/services/analysisExport.ts',
      'backend/db/store.ts',
      'no-backend-pure-export-to-db-or-domain',
    ],
    [
      'backend/db/queries.ts',
      'backend/services/index.ts',
      'no-backend-db-to-upper-layers',
    ],
    [
      'backend/db/queries.ts',
      'shared/httpStatus.ts',
      'no-backend-db-to-http-or-typebox',
    ],
    [
      'backend/domain/validateState.ts',
      'backend/db/store.ts',
      'no-backend-domain-to-infra',
    ],
    ['backend/domain/validateState.ts', 'fs', 'no-backend-domain-to-infra'],
    [
      'backend/domain/validateState.ts',
      'shared/httpStatus.ts',
      'no-backend-domain-to-infra',
    ],
    [
      'backend/errors.ts',
      'shared/httpStatus.ts',
      'no-backend-errors-to-anything',
    ],
    ['backend/errors.ts', 'backend/app.ts', 'no-backend-errors-to-anything'],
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
    ['backend/services/journal.ts', 'backend/db/store.ts'],
    ['backend/services/transfer.ts', 'backend/services/analysisExport.ts'],
    ['backend/services/transfer.ts', 'backend/domain/validateState.ts'],
    ['backend/db/mutations.ts', 'backend/domain/validateState.ts'],
    ['backend/db/mutations.ts', 'backend/errors.ts'],
    ['backend/domain/validateState.ts', 'backend/errors.ts'],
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
