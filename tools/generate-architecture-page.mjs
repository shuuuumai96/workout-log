import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, extname, join, posix, resolve } from 'node:path';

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

export function generateArchitecturePage() {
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
  const html = template
    .replaceAll('__FILE_COUNT__', String(files.length))
    .replaceAll('__LINE_COUNT__', totalLines.toLocaleString('en-US'))
    .replaceAll('__EDGE_COUNT__', String(totalEdges))
    .replaceAll('__SHARED_COUNT__', String(sharedCount))
    .replace(/\/\*__GENERATED_FILES__\*\/\s*\[\]/, () => JSON.stringify(files));

  mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, html, 'utf8');
  console.log(
    `Generated architecture page: ${files.length} files, ${totalLines} lines, ${totalEdges} edges`,
  );
}

if (import.meta.main) {
  generateArchitecturePage();
}
