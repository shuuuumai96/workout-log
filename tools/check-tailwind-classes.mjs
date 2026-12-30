import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { __unstable__loadDesignSystem } from 'tailwindcss';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FRONTEND_SRC_DIR = join(ROOT_DIR, 'frontend', 'src');
const ENTRY_CSS = join(FRONTEND_SRC_DIR, 'styles', 'index.css');
const NODE_MODULES_DIR = join(ROOT_DIR, 'node_modules');

function resolveStylesheet(id, base) {
  const candidates = id.startsWith('.')
    ? [resolve(base, id)]
    : id === 'tailwindcss'
      ? [join(NODE_MODULES_DIR, 'tailwindcss', 'index.css')]
      : [
          join(NODE_MODULES_DIR, id),
          join(NODE_MODULES_DIR, `${id}.css`),
          join(NODE_MODULES_DIR, id, 'index.css'),
        ];

  for (const path of candidates) {
    try {
      const content = readFileSync(path, 'utf8');

      return { path, base: dirname(path), content };
    } catch {
      // Try next candidate
    }
  }

  throw new Error(`Could not resolve CSS import "${id}" from "${base}"`);
}

async function loadTailwindModule(id, base) {
  const resolved = id.startsWith('.')
    ? resolve(base, id)
    : join(NODE_MODULES_DIR, id);
  const mod = await import(pathToFileURL(resolved).href);

  return {
    path: resolved,
    base: dirname(resolved),
    module: mod.default ?? mod,
  };
}

function walkFiles(dir, extensions, results = []) {
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);

    if (stat.isDirectory()) {
      walkFiles(fullPath, extensions, results);
    } else if (extensions.some((ext) => entry.endsWith(ext))) {
      results.push(fullPath);
    }
  }

  return results;
}

/**
 * ソース文字列から Tailwind クラス候補トークンと行番号を抽出する。
 * CSS は `@apply ...;` 内、TS/TSX は文字列リテラルおよびテンプレートリテラル断片を対象とする。
 */
function extractCandidateTokens(content, isCss) {
  const tokens = [];
  const lineStarts = [0];

  for (let i = 0; i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) {
      lineStarts.push(i + 1);
    }
  }

  const lineAt = (offset) => {
    let low = 0;
    let high = lineStarts.length - 1;

    while (low <= high) {
      const mid = (low + high) >> 1;

      if (lineStarts[mid] <= offset) {
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    return high + 1;
  };

  if (isCss) {
    const applyRegex = /@apply\s+([^;]+);/g;

    for (const match of content.matchAll(applyRegex)) {
      const body = match[1];
      const baseOffset = match.index + match[0].indexOf(body);

      for (const word of body.matchAll(/[^\s]+/g)) {
        tokens.push({
          token: word[0],
          line: lineAt(baseOffset + word.index),
        });
      }
    }

    return tokens;
  }

  // TS/TSX: シングルクォート・ダブルクォート・テンプレートリテラルの静的断片を対象にする
  const literalRegex = /'([^'\\\n]*)'|"([^"\\\n]*)"|`([^`\\]*)`/g;

  for (const match of content.matchAll(literalRegex)) {
    const raw = match[1] ?? match[2] ?? match[3] ?? '';
    const rawStart = match.index + 1;
    // テンプレートリテラル内の ${...} 式部分は除外する
    const cleaned = raw.replace(/\$\{[^}]*\}/g, (expr) =>
      ' '.repeat(expr.length),
    );

    for (const word of cleaned.matchAll(/[^\s]+/g)) {
      const token = word[0];

      // URL・パス・純粋数値・日本語などは早期にスキップ
      if (
        token.length < 2 ||
        token.includes('://') ||
        token.startsWith('/') ||
        token.startsWith('.') ||
        /[^\x21-\x7e]/.test(token)
      ) {
        continue;
      }

      tokens.push({
        token,
        line: lineAt(rawStart + word.index),
      });
    }
  }

  return tokens;
}

async function main() {
  const shouldFix = process.argv.includes('--fix');
  const entryCss = readFileSync(ENTRY_CSS, 'utf8');
  const designSystem = await __unstable__loadDesignSystem(entryCss, {
    base: dirname(ENTRY_CSS),
    loadStylesheet: async (id, base) => resolveStylesheet(id, base),
    loadModule: async (id, base) => loadTailwindModule(id, base),
  });

  const files = walkFiles(FRONTEND_SRC_DIR, ['.tsx', '.ts', '.css']);
  const cache = new Map();
  const issues = [];

  for (const file of files) {
    const content = readFileSync(file, 'utf8');
    const isCss = file.endsWith('.css');
    const extracted = extractCandidateTokens(content, isCss);
    const fileReplacements = new Map();

    for (const { token, line } of extracted) {
      let canonical = cache.get(token);

      if (canonical === undefined) {
        const css = designSystem.candidatesToCss([token])[0];

        if (css == null) {
          canonical = null;
        } else {
          const [suggested] = designSystem.canonicalizeCandidates([token]);

          canonical = suggested && suggested !== token ? suggested : false;
        }

        cache.set(token, canonical);
      }

      if (typeof canonical === 'string') {
        fileReplacements.set(token, canonical);
        issues.push({
          file: relative(ROOT_DIR, file).replace(/\\/g, '/'),
          line,
          token,
          canonical,
        });
      }
    }

    if (shouldFix && fileReplacements.size > 0) {
      let nextContent = content;

      for (const [token, canonical] of fileReplacements) {
        nextContent = nextContent.replaceAll(token, canonical);
      }

      if (nextContent !== content) {
        writeFileSync(file, nextContent, 'utf8');
      }
    }
  }

  if (issues.length > 0 && !shouldFix) {
    for (const issue of issues) {
      console.error(
        `${issue.file}:${issue.line} — \`${issue.token}\` can be written as \`${issue.canonical}\``,
      );
    }

    console.error(
      `\nFound ${issues.length} non-canonical Tailwind CSS class(es). Run \`bun tools/check-tailwind-classes.mjs --fix\` to normalize.`,
    );
    process.exit(1);
  }
}

await main();
