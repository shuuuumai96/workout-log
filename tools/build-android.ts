import { spawnSync, type SpawnSyncOptions } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIN_JAVA_MAJOR = 21;

export interface SelectedJavaHome {
  javaHome: string;
  major: number;
}

/**
 * `java -version` の出力からメジャーバージョン番号（例: `21`, `11`, `8`）を抽出する。
 */
export function parseJavaMajorVersion(versionOutput: string): number | null {
  const match = /version\s+"(\d+)(?:\.(\d+))?/i.exec(versionOutput);

  if (!match) {
    return null;
  }

  const first = Number(match[1]);

  if (first === 1 && match[2]) {
    const legacy = Number(match[2]);

    return Number.isFinite(legacy) ? legacy : null;
  }

  return Number.isFinite(first) ? first : null;
}

/**
 * 指定された JDK ディレクトリの `bin/java -version` を読み取り、メジャーバージョンを返す。
 */
export function detectJavaMajorVersion(javaHome: string): number | null {
  const javaBin = resolve(
    javaHome,
    'bin',
    process.platform === 'win32' ? 'java.exe' : 'java',
  );

  if (!existsSync(javaBin)) {
    return null;
  }

  const result = spawnSync(javaBin, ['-version'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  if (result.status !== 0) {
    return null;
  }

  const combined = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;

  return parseJavaMajorVersion(combined);
}

/**
 * 候補の JDK パス一覧から、指定バージョン以上（既定 JDK 21+）を満たす最初のディレクトリを選ぶ。
 * ホストの `JAVA_HOME` が古い JDK（例: JDK 11）を指していても Android Studio JBR 等へ自動フォールバックする。
 */
export function selectJavaHome(
  candidates: readonly (string | undefined)[],
  readMajorVersion: (
    javaHome: string,
  ) => number | null = detectJavaMajorVersion,
  minMajor = MIN_JAVA_MAJOR,
): SelectedJavaHome | null {
  const seen = new Set<string>();

  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) {
      continue;
    }

    seen.add(candidate);
    const major = readMajorVersion(candidate);

    if (major !== null && major >= minMajor) {
      return { javaHome: candidate, major };
    }
  }

  return null;
}

function run(
  command: string,
  args: readonly string[],
  options: SpawnSyncOptions = {},
): void {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    ...options,
  });

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function main(): void {
  const buildRelease = process.argv.includes('--release');
  const buildDebug = process.argv.includes('--apk');

  run('bun', ['run', 'vite', 'build'], {
    env: {
      ...process.env,
      VITE_ANDROID_APP: 'true',
      VITE_BASE_PATH: './',
    },
  });

  for (const filename of ['manifest.webmanifest', 'sw.js']) {
    rmSync(resolve('dist', filename), { force: true });
  }

  run('bun', ['--bun', 'x', 'cap', 'sync', 'android']);

  if (buildDebug || buildRelease) {
    const sdkRoot =
      process.env.ANDROID_HOME ||
      process.env.ANDROID_SDK_ROOT ||
      (process.env.LOCALAPPDATA
        ? resolve(process.env.LOCALAPPDATA, 'Android', 'Sdk')
        : undefined);

    const javaCandidates = [
      process.env.JAVA_HOME,
      'C:\\Program Files\\Android\\Android Studio\\jbr',
      'C:\\Program Files\\Java\\jdk-22',
      'C:\\Program Files\\Java\\jdk-21',
      '/Applications/Android Studio.app/Contents/jbr/Contents/Home',
    ];
    const selectedJava = selectJavaHome(javaCandidates);

    if (!selectedJava) {
      console.error(
        `エラー: Android ビルドには JDK ${MIN_JAVA_MAJOR} 以上が必要です。JAVA_HOME または Android Studio 同梱 JBR を確認してください。`,
      );
      process.exit(1);
    }

    const env = {
      ...process.env,
      ...(sdkRoot && existsSync(sdkRoot)
        ? { ANDROID_HOME: sdkRoot, ANDROID_SDK_ROOT: sdkRoot }
        : {}),
      JAVA_HOME: selectedJava.javaHome,
    };

    const gradleCmd =
      process.platform === 'win32'
        ? resolve('android', 'gradlew.bat')
        : './gradlew';
    const task = buildRelease ? 'assembleRelease' : 'assembleDebug';

    run(gradleCmd, [task], {
      cwd: resolve('android'),
      env,
      shell: process.platform === 'win32',
    });
  }
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main();
}
