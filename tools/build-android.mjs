import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const buildRelease = process.argv.includes('--release');
const buildDebug = process.argv.includes('--apk');

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    ...options,
  });

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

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
  ];
  const javaHome = javaCandidates.find(
    (candidate) => candidate && existsSync(candidate),
  );

  const env = {
    ...process.env,
    ...(sdkRoot && existsSync(sdkRoot)
      ? { ANDROID_HOME: sdkRoot, ANDROID_SDK_ROOT: sdkRoot }
      : {}),
    ...(javaHome ? { JAVA_HOME: javaHome } : {}),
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
