import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, extname, join, posix, resolve } from 'node:path';
import depCruiserConfig from '../.dependency-cruiser.mjs';

const SOURCE_ROOTS = ['backend', 'frontend/src', 'shared'];
const EXTENSIONS = ['.ts', '.tsx'];
const TEMPLATE_PATH = resolve('docs/pages/architecture.html');
const OUTPUT_PATH = resolve('dist/architecture/index.html');

const IMPORT_RE =
  /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

function toPosix(filePath) {
  return filePath.replaceAll('\\', '/');
}

function collectFiles(rootDir, baseDir, acc) {
  for (const entry of readdirSync(rootDir)) {
    const full = join(rootDir, entry);
    const stat = statSync(full);

    if (stat.isDirectory()) {
      collectFiles(full, baseDir, acc);
      continue;
    }

    if (
      EXTENSIONS.includes(extname(entry)) &&
      !entry.endsWith('.d.ts') &&
      !entry.endsWith('.test.ts')
    ) {
      acc.push(toPosix(full.slice(baseDir.length + 1)));
    }
  }
}

function classifyGroup(fileId) {
  if (fileId.startsWith('shared/')) {
    return 'shared';
  }

  if (fileId.startsWith('backend/')) {
    const parts = fileId.split('/');

    if (parts.length === 2) {
      return parts[1] === 'errors.ts' || parts[1] === 'version.ts'
        ? 'backend/errors'
        : 'backend/entry';
    }

    return `backend/${parts[1]}`;
  }

  if (fileId.startsWith('frontend/src/')) {
    const parts = fileId.split('/');

    if (parts.length === 3) {
      return 'frontend/entry';
    }

    if (parts[2] === 'features' && parts.length >= 4) {
      return `frontend/features/${parts[3]}`;
    }

    return `frontend/${parts[2]}`;
  }

  return 'shared';
}

function resolveRelativeImport(fromId, specifier, knownFiles) {
  const cleaned = specifier.replace(/\.js$/, '');
  const base = posix.normalize(posix.join(posix.dirname(fromId), cleaned));

  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
  ]) {
    if (knownFiles.has(candidate)) {
      return candidate;
    }
  }

  return null;
}

function normalizeExternal(specifier) {
  if (specifier.startsWith('node:') || specifier.startsWith('bun:')) {
    return specifier;
  }

  if (specifier.startsWith('@')) {
    return specifier.split('/').slice(0, 2).join('/');
  }

  return specifier.split('/')[0];
}

function extractModuleKeys(template) {
  const start = template.indexOf('const MODULES = {');
  const end = template.indexOf('const RULES =', start);

  if (start === -1 || end === -1) {
    throw new Error(`Could not locate MODULES block in ${TEMPLATE_PATH}`);
  }

  const block = template.slice(start, end);

  return [
    ...block.matchAll(/^\s+(?:'([^']+)'|"([^"]+)"|(shared)):\s*\{/gm),
  ].map((match) => match[1] ?? match[2] ?? match[3]);
}

function classifyRuleCategory(ruleName) {
  if (ruleName === 'no-circular' || ruleName === 'no-orphans') {
    return '健全性';
  }

  if (
    ruleName === 'no-frontend-to-backend' ||
    ruleName === 'no-backend-to-frontend' ||
    ruleName === 'no-shared-to-app'
  ) {
    return '境界分離';
  }

  if (ruleName.startsWith('no-frontend-')) {
    return 'Frontend';
  }

  return 'Backend';
}

const RULE_TARGET_MATCHERS = [
  [/^no-(circular|orphans)$/, null],
  [/^no-frontend-to-backend$/, 'frontend/app'],
  [/^no-backend-to-frontend$/, 'backend/entry'],
  [/^no-shared-/, 'shared'],
  [/^no-frontend-main-/, 'frontend/entry'],
  [/^no-frontend-app-/, 'frontend/app'],
  [/^no-frontend-features-/, 'frontend/features/home'],
  [/^no-frontend-(feature-|external-to-feature-)/, 'frontend/features/record'],
  [/^no-frontend-components-/, 'frontend/components'],
  [/^no-frontend-(journal-|external-to-journal-)/, 'frontend/journal'],
  [/^no-frontend-(lib-|external-to-api-)/, 'frontend/lib'],
  [/^no-backend-(entrypoints-|backup-|http-helpers-)/, 'backend/entry'],
  [/^no-backend-(routes?-|external-to-route-)/, 'backend/routes'],
  [
    /^no-backend-(services?-|transfer-|push-timer-|pure-service-|external-to-service-)/,
    'backend/services',
  ],
  [/^no-backend-(db-|non-services-to-db|external-to-db-)/, 'backend/db'],
  [/^no-backend-(domain-|non-services-to-domain)/, 'backend/domain'],
  [/^no-backend-errors-/, 'backend/errors'],
];

function resolveRuleTarget(ruleName) {
  for (const [pattern, target] of RULE_TARGET_MATCHERS) {
    if (pattern.test(ruleName)) {
      return target;
    }
  }

  return null;
}

function buildRulesMetadata(moduleKeys) {
  const forbidden = depCruiserConfig.forbidden ?? [];

  return forbidden.map((rule) => {
    const name = rule.name ?? '(unnamed)';
    const target = resolveRuleTarget(name);

    if (target !== null && !moduleKeys.has(target)) {
      throw new Error(
        `Rule ${name} resolved to unknown module target: ${target}`,
      );
    }

    return {
      name,
      cat: classifyRuleCategory(name),
      target,
      desc: rule.comment ?? '',
    };
  });
}

export function buildArchitecturePageHtml() {
  const rootDir = resolve('.');
  const fileIds = [];

  for (const root of SOURCE_ROOTS) {
    const abs = resolve(root);

    if (existsSync(abs)) {
      collectFiles(abs, rootDir, fileIds);
    }
  }

  fileIds.sort();
  const knownFiles = new Set(fileIds);
  const files = [];
  let totalLines = 0;
  let totalEdges = 0;
  let sharedCount = 0;

  for (const id of fileIds) {
    const content = readFileSync(resolve(id), 'utf8');
    const lines = content.split(/\r?\n/).length;
    const internal = new Set();
    const external = new Set();

    totalLines += lines;
    if (id.startsWith('shared/')) {
      sharedCount += 1;
    }

    for (const match of content.matchAll(IMPORT_RE)) {
      const specifier = match[1] || match[2];

      if (!specifier) {
        continue;
      }

      if (specifier.startsWith('.')) {
        const target = resolveRelativeImport(id, specifier, knownFiles);

        if (target && target !== id) {
          internal.add(target);
        }
      } else {
        external.add(normalizeExternal(specifier));
      }
    }

    const internalList = [...internal].sort();

    totalEdges += internalList.length;
    files.push({
      id,
      g: classifyGroup(id),
      l: lines,
      i: internalList,
      e: [...external].sort(),
    });
  }

  const template = readFileSync(TEMPLATE_PATH, 'utf8');
  const moduleKeys = new Set(extractModuleKeys(template));
  const generatedGroups = [...new Set(files.map((file) => file.g))].sort();
  const missingGroups = generatedGroups.filter(
    (group) => !moduleKeys.has(group),
  );
  const unusedModules = [...moduleKeys]
    .filter((key) => !generatedGroups.includes(key))
    .sort();

  if (missingGroups.length > 0) {
    throw new Error(
      `Missing module definitions in ${TEMPLATE_PATH}: ${missingGroups.join(', ')}`,
    );
  }

  if (unusedModules.length > 0) {
    throw new Error(
      `Unused module definitions in ${TEMPLATE_PATH}: ${unusedModules.join(', ')}`,
    );
  }

  const rules = buildRulesMetadata(moduleKeys);
  const featureCount = generatedGroups.filter((group) =>
    group.startsWith('frontend/features/'),
  ).length;

  const html = template
    .replaceAll('__FILE_COUNT__', String(files.length))
    .replaceAll('__LINE_COUNT__', totalLines.toLocaleString('en-US'))
    .replaceAll('__EDGE_COUNT__', String(totalEdges))
    .replaceAll('__SHARED_COUNT__', String(sharedCount))
    .replaceAll('__RULE_COUNT__', String(rules.length))
    .replaceAll('__FEATURE_COUNT__', String(featureCount))
    .replace(/\/\*__GENERATED_FILES__\*\/\s*\[\]/, () => JSON.stringify(files))
    .replace(/\/\*__GENERATED_RULES__\*\/\s*\[\]/, () => JSON.stringify(rules));

  return {
    html,
    files,
    groups: generatedGroups,
    rules,
    totalLines,
    totalEdges,
  };
}

export function generateArchitecturePage() {
  const { html, files, totalLines, totalEdges } = buildArchitecturePageHtml();

  mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, html, 'utf8');
  console.log(
    `Generated architecture page: ${files.length} files, ${totalLines} lines, ${totalEdges} edges`,
  );
}

if (import.meta.main) {
  generateArchitecturePage();
}
