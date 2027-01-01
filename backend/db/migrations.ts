import type { Database } from 'bun:sqlite';
import { rebuildLinkMetrics } from './linkMetrics.js';
import {
  CURRENT_LINK_METRICS_VERSION,
  CURRENT_SCHEMA_VERSION,
  HAS_NOTES_SQL,
  LINK_METRICS_VERSION_META_KEY,
} from './schema.js';

const SQLITE_BUSY_TIMEOUT_MS = 5000;
const SQLITE_CACHE_SIZE_KIB = -16_000;
const SQLITE_MMAP_SIZE_BYTES = 64 * 1024 * 1024;

export {
  CURRENT_LINK_METRICS_VERSION,
  CURRENT_SCHEMA_VERSION,
  LINK_METRICS_VERSION_META_KEY,
  rebuildLinkMetrics,
};

const NORMALIZED_SCHEMA_DDL = `
  CREATE TABLE IF NOT EXISTS migrations(
    version INTEGER PRIMARY KEY
  );
  INSERT OR IGNORE INTO migrations VALUES(${CURRENT_SCHEMA_VERSION});

  CREATE TABLE IF NOT EXISTS meta(
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  INSERT OR IGNORE INTO meta VALUES('revision', '0');

  CREATE TABLE IF NOT EXISTS applied_mutations(
    id TEXT PRIMARY KEY,
    revision INTEGER NOT NULL,
    applied_at_ms INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS applied_mutations_time ON applied_mutations(applied_at_ms);

  CREATE TABLE IF NOT EXISTS exercises(
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    muscle_group TEXT NOT NULL,
    equipment TEXT NOT NULL,
    tracking_type TEXT NOT NULL,
    uses_assistance INTEGER NOT NULL,
    is_favorite INTEGER NOT NULL,
    is_archived INTEGER NOT NULL,
    setting_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  DROP INDEX IF EXISTS exercises_muscle_id;
  CREATE INDEX IF NOT EXISTS exercises_muscle_cover ON exercises(muscle_group, id, tracking_type, equipment, uses_assistance);
  CREATE INDEX IF NOT EXISTS exercises_id_cover ON exercises(id, tracking_type, equipment, uses_assistance, name);

  CREATE TABLE IF NOT EXISTS workout_sessions(
    id TEXT PRIMARY KEY,
    local_date TEXT UNIQUE NOT NULL,
    notes TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  DROP INDEX IF EXISTS workout_sessions_date_id;
  DROP INDEX IF EXISTS workout_sessions_has_notes;
  CREATE INDEX IF NOT EXISTS workout_sessions_date_cover ON workout_sessions(local_date, id, ${HAS_NOTES_SQL});

  CREATE TABLE IF NOT EXISTS workout_exercises(
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES workout_sessions(id),
    exercise_id TEXT NOT NULL REFERENCES exercises(id),
    order_index INTEGER NOT NULL,
    rest_seconds INTEGER NOT NULL,
    notes TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  DROP INDEX IF EXISTS workout_exercises_session;
  DROP INDEX IF EXISTS workout_exercises_exercise;
  DROP INDEX IF EXISTS workout_exercises_session_order;
  DROP INDEX IF EXISTS workout_exercises_exercise_session;
  DROP INDEX IF EXISTS workout_exercises_has_notes;
  DROP INDEX IF EXISTS workout_exercises_session_cover;
  DROP INDEX IF EXISTS workout_exercises_exercise_cover;
  CREATE INDEX IF NOT EXISTS workout_exercises_session_order ON workout_exercises(session_id, order_index);
  CREATE INDEX IF NOT EXISTS workout_exercises_exercise ON workout_exercises(exercise_id);
  CREATE INDEX IF NOT EXISTS workout_exercises_exercise_session ON workout_exercises(exercise_id, session_id, id);
  CREATE INDEX IF NOT EXISTS workout_sessions_notes_partial ON workout_sessions(local_date, notes) WHERE notes != '';
  CREATE INDEX IF NOT EXISTS workout_exercises_notes_partial ON workout_exercises(session_id, notes) WHERE notes != '';

  CREATE TABLE IF NOT EXISTS strength_sets(
    id TEXT PRIMARY KEY,
    workout_exercise_id TEXT NOT NULL REFERENCES workout_exercises(id),
    set_index INTEGER NOT NULL,
    weight_g INTEGER,
    reps INTEGER,
    assistance_g INTEGER,
    rir INTEGER,
    set_type TEXT NOT NULL,
    is_completed INTEGER NOT NULL,
    duration_seconds INTEGER,
    distance_m INTEGER,
    incline_value REAL,
    incline_unit TEXT NOT NULL,
    notes TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  DROP INDEX IF EXISTS strength_sets_link_completed;
  DROP INDEX IF EXISTS strength_sets_input;
  DROP INDEX IF EXISTS strength_sets_link_cover;
  CREATE INDEX IF NOT EXISTS strength_sets_exercise ON strength_sets(workout_exercise_id, set_index);
  CREATE INDEX IF NOT EXISTS strength_sets_pr_cover ON strength_sets(workout_exercise_id, weight_g, reps) WHERE is_completed = 1 AND set_type != 'warmup' AND reps > 0;
  CREATE INDEX IF NOT EXISTS strength_sets_notes_partial ON strength_sets(workout_exercise_id, notes) WHERE notes != '';

  CREATE TABLE IF NOT EXISTS cardio_sets(
    id TEXT PRIMARY KEY,
    workout_exercise_id TEXT NOT NULL REFERENCES workout_exercises(id),
    set_index INTEGER NOT NULL,
    weight_g INTEGER,
    reps INTEGER,
    assistance_g INTEGER,
    rir INTEGER,
    set_type TEXT NOT NULL,
    is_completed INTEGER NOT NULL,
    duration_seconds INTEGER,
    distance_m INTEGER,
    incline_value REAL,
    incline_unit TEXT NOT NULL,
    notes TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  DROP INDEX IF EXISTS cardio_sets_link_completed;
  DROP INDEX IF EXISTS cardio_sets_input;
  DROP INDEX IF EXISTS cardio_sets_link_cover;
  CREATE INDEX IF NOT EXISTS cardio_sets_exercise ON cardio_sets(workout_exercise_id, set_index);
  CREATE INDEX IF NOT EXISTS cardio_sets_notes_partial ON cardio_sets(workout_exercise_id, notes) WHERE notes != '';

  CREATE TABLE IF NOT EXISTS link_metrics(
    local_date TEXT NOT NULL,
    order_index INTEGER NOT NULL,
    workout_exercise_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    exercise_id TEXT NOT NULL,
    has_notes INTEGER NOT NULL,
    total_sets INTEGER NOT NULL,
    input_sets INTEGER NOT NULL,
    completed_sets INTEGER NOT NULL,
    incomplete_input_sets INTEGER NOT NULL,
    non_warmup_completed_sets INTEGER NOT NULL,
    non_warmup_completed_volume_g INTEGER NOT NULL,
    non_warmup_completed_max_g INTEGER,
    non_warmup_completed_1rm_x40g INTEGER NOT NULL,
    non_warmup_completed_reps INTEGER NOT NULL,
    non_warmup_completed_distance_m INTEGER NOT NULL,
    non_warmup_completed_duration_s INTEGER NOT NULL,
    PRIMARY KEY (local_date, order_index, workout_exercise_id)
  ) WITHOUT ROWID;
  CREATE UNIQUE INDEX IF NOT EXISTS link_metrics_id ON link_metrics(workout_exercise_id);
  CREATE INDEX IF NOT EXISTS link_metrics_session ON link_metrics(session_id, has_notes, input_sets, completed_sets);
  DROP INDEX IF EXISTS link_metrics_exercise;
  CREATE INDEX IF NOT EXISTS link_metrics_exercise_date ON link_metrics(exercise_id, local_date);
  CREATE INDEX IF NOT EXISTS link_metrics_completed_date ON link_metrics(local_date) WHERE completed_sets > 0;
  CREATE INDEX IF NOT EXISTS link_metrics_exercise_completed_date ON link_metrics(exercise_id, local_date DESC, completed_sets) WHERE completed_sets > 0;
  CREATE INDEX IF NOT EXISTS link_metrics_non_warmup_exercise_date ON link_metrics(exercise_id, local_date) WHERE non_warmup_completed_sets > 0;

  CREATE TABLE IF NOT EXISTS workout_templates(
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS template_exercises(
    id TEXT PRIMARY KEY,
    template_id TEXT NOT NULL REFERENCES workout_templates(id),
    exercise_id TEXT NOT NULL REFERENCES exercises(id),
    order_index INTEGER NOT NULL,
    target_sets INTEGER NOT NULL,
    target_reps INTEGER NOT NULL,
    notes TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS template_exercises_template ON template_exercises(template_id);

  CREATE TABLE IF NOT EXISTS settings(
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS push_timers(
    endpoint TEXT PRIMARY KEY,
    fire_at_ms INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS push_timers_fire_at ON push_timers(fire_at_ms);
`;

/**
 * SQLite 接続の初期化とスキーマ適用を行う。
 * WAL + `busy_timeout` で読み書き並列性とロック耐性を確保し、
 * `link_metrics` の定義バージョン変更や件数不整合を検出した場合は起動時に自動再構築する。
 */
export function initializeDatabase(db: Database) {
  db.run(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS};
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = ${SQLITE_CACHE_SIZE_KIB};
    PRAGMA mmap_size = ${SQLITE_MMAP_SIZE_BYTES};
  `);
  db.run(NORMALIZED_SCHEMA_DDL);

  // 既存DBのアップグレード: exercises.setting_note 列がなければ追加する
  const exerciseColumns = db
    .query<{ name: string }, []>('PRAGMA table_info(exercises)')
    .all();

  if (!exerciseColumns.some((column) => column.name === 'setting_note')) {
    db.run(
      "ALTER TABLE exercises ADD COLUMN setting_note TEXT NOT NULL DEFAULT ''",
    );
  }

  // 既存DBの初回起動時や集計定義バージョン更新時はlink_metricsを自動再構築する
  const metricsVersion = db
    .query<{ value: string }, [string]>('SELECT value FROM meta WHERE key = ?')
    .get(LINK_METRICS_VERSION_META_KEY)?.value;
  const linkCount =
    db
      .query<{ count: number }, []>(
        'SELECT COUNT(*) AS count FROM workout_exercises',
      )
      .get()?.count ?? 0;
  const metricsCount =
    db
      .query<{ count: number }, []>(
        'SELECT COUNT(*) AS count FROM link_metrics',
      )
      .get()?.count ?? 0;

  if (
    metricsVersion !== String(CURRENT_LINK_METRICS_VERSION) ||
    linkCount !== metricsCount
  ) {
    rebuildLinkMetrics(db);
  }
}
