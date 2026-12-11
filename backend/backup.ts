import { backup, DatabaseSync } from 'node:sqlite';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmdirSync,
  rmSync,
} from 'node:fs';
import { resolve } from 'node:path';

const PRIVATE_DIRECTORY_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const WORKOUT_TABLES = [
  'migrations',
  'meta',
  'exercises',
  'workout_sessions',
  'workout_exercises',
  'strength_sets',
  'cardio_sets',
  'workout_templates',
  'template_exercises',
  'settings',
];

const INVALID_SOURCE =
  'バックアップ元が初期化済みのWorkout Logデータベースではありません';
const source = new DatabaseSync(
  process.env.DATABASE_PATH || 'data/workout.db',
  {
    readOnly: true,
  },
);

try {
  const tables = new Set(
    source
      .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
      .all()
      .map(({ name }) => name),
  );

  if (!WORKOUT_TABLES.every((name) => tables.has(name))) {
    throw new Error(INVALID_SOURCE);
  }

  const migration = source.prepare('SELECT 1 FROM migrations LIMIT 1').get();
  const revision = source
    .prepare("SELECT value FROM meta WHERE key='revision'")
    .get();

  if (
    !migration ||
    typeof revision?.value !== 'string' ||
    !/^\d+$/.test(revision.value)
  ) {
    throw new Error(INVALID_SOURCE);
  }

  const directory = resolve(process.env.BACKUP_DIR || 'backups');

  mkdirSync(directory, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
  const staging = mkdtempSync(resolve(directory, '.workout-backup-'));
  const pending = resolve(staging, 'backup.db');

  try {
    await backup(source, pending);
    chmodSync(pending, PRIVATE_FILE_MODE);
    const timestamp = new Date().toISOString().replaceAll(':', '-');
    const destination = resolve(
      directory,
      `workout-${timestamp}-${crypto.randomUUID()}.db`,
    );

    renameSync(pending, destination);
    console.log(destination);
  } finally {
    rmSync(pending, { force: true });
    rmdirSync(staging);
  }
} finally {
  source.close();
}
