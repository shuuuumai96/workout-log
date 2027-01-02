import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function runCommand(label, args) {
  const startedAt = performance.now();

  console.log(`\n==> ${label}: ${args.join(' ')}`);
  const result = Bun.spawnSync(args, {
    cwd: ROOT_DIR,
    stdout: 'inherit',
    stderr: 'inherit',
  });
  const durationMs = Math.round(performance.now() - startedAt);

  if (result.exitCode !== 0) {
    console.error(`\nFAIL ${label} (exit=${result.exitCode}, ${durationMs}ms)`);
    process.exit(result.exitCode ?? 1);
  }

  console.log(`PASS ${label} (${durationMs}ms)`);
}

function assertVersionSync() {
  const pkg = JSON.parse(
    readFileSync(resolve(ROOT_DIR, 'package.json'), 'utf8'),
  );
  const version = pkg.version;
  const errors = [];

  const readme = readFileSync(resolve(ROOT_DIR, 'README.md'), 'utf8');

  if (!readme.includes(`Version-${version}-`)) {
    errors.push(`README.md のバージョンバッジが ${version} と一致していません`);
  }

  if (!readme.includes(`alt="Version ${version}"`)) {
    errors.push(
      `README.md のバージョンバッジ alt 属性が ${version} と一致していません`,
    );
  }

  if (!readme.includes(`**現在のバージョン**: **${version}**`)) {
    errors.push(
      `README.md 本文の「現在のバージョン」が ${version} と一致していません`,
    );
  }

  const gradle = readFileSync(
    resolve(ROOT_DIR, 'android/app/build.gradle'),
    'utf8',
  );

  if (!gradle.includes(`versionName "${version}"`)) {
    errors.push(
      `android/app/build.gradle の versionName が "${version}" と一致していません`,
    );
  }

  const openapi = JSON.parse(
    readFileSync(resolve(ROOT_DIR, 'docs/openapi.json'), 'utf8'),
  );

  if (openapi.info?.version !== version) {
    errors.push(
      `docs/openapi.json の info.version (${openapi.info?.version}) が ${version} と一致していません`,
    );
  }

  if (errors.length > 0) {
    console.error('\nFAIL version-sync:');
    for (const message of errors) {
      console.error(`  - ${message}`);
    }

    process.exit(1);
  }

  console.log(`PASS version-sync (${version})`);
}

function getLatestGitCommitEpoch(targetPath) {
  const result = Bun.spawnSync(
    ['git', 'log', '-1', '--format=%ct', '--', targetPath],
    {
      cwd: ROOT_DIR,
      stdout: 'pipe',
      stderr: 'ignore',
    },
  );

  if (result.exitCode !== 0) {
    return null;
  }

  const parsed = Number(result.stdout.toString('utf8').trim());

  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function assertReadmeImagesReady() {
  const requiredImages = [
    'docs/images/hero-light.png',
    'docs/images/hero-dark.png',
    'docs/images/demo-workflow.gif',
  ];
  const missing = requiredImages.filter((relativePath) => {
    const fullPath = resolve(ROOT_DIR, relativePath);

    return !existsSync(fullPath) || statSync(fullPath).size === 0;
  });

  if (missing.length > 0) {
    console.error('\nFAIL readme-images: README 用画像が不足しています:');

    for (const file of missing) {
      console.error(`  - ${file}`);
    }

    console.error('`bun run readme:images` を実行して再生成してください。');
    process.exit(1);
  }

  const dirtyImages = Bun.spawnSync(
    ['git', 'status', '--porcelain', '--', 'docs/images'],
    {
      cwd: ROOT_DIR,
      stdout: 'pipe',
      stderr: 'ignore',
    },
  );
  const hasUncommittedImageUpdates =
    dirtyImages.exitCode === 0 &&
    dirtyImages.stdout.toString('utf8').trim().length > 0;

  if (hasUncommittedImageUpdates) {
    console.log('PASS readme-images (updated in working tree)');

    return;
  }

  const frontendEpoch = getLatestGitCommitEpoch('frontend/src');
  const imagesEpoch = getLatestGitCommitEpoch('docs/images');

  if (frontendEpoch && imagesEpoch && frontendEpoch > imagesEpoch) {
    console.warn(
      '\nWARN readme-images: frontend/src が docs/images/ より新しく変更されています。UI に変更がある場合は `bun run readme:images` で README 画像・GIF を更新してください。',
    );
  } else {
    console.log('PASS readme-images');
  }
}

const skipE2e = process.argv.includes('--skip-e2e');
const skipAudit = process.argv.includes('--skip-audit');
const openapiPath = resolve(ROOT_DIR, 'docs/openapi.json');
const openapiBefore = readFileSync(openapiPath, 'utf8');

runCommand('check', ['bun', 'run', 'check']);
if (!skipAudit) {
  runCommand('audit:prod', ['bun', 'audit', '--prod']);
}

runCommand('build', ['bun', 'run', 'build']);

const openapiAfter = readFileSync(openapiPath, 'utf8');

if (openapiBefore !== openapiAfter) {
  console.error(
    '\nFAIL openapi-sync: `bun run build` により docs/openapi.json が更新されました。差分を確認してコミットに含めてください。',
  );
  process.exit(1);
}

console.log('PASS openapi-sync');
assertVersionSync();
assertReadmeImagesReady();

if (!skipE2e) {
  runCommand('test:ui', ['bun', 'run', 'test:ui']);
}

console.log('\nAll release checks passed.');
