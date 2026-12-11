import type { Database } from 'bun:sqlite';

const SQLITE_BUSY_TIMEOUT_MS = 5000;
const SQLITE_CACHE_SIZE_KIB = -16_000;
const SQLITE_MMAP_SIZE_BYTES = 64 * 1024 * 1024;

export const CURRENT_SCHEMA_VERSION = 2;

export const CURRENT_LINK_METRICS_VERSION = 1;

export const LINK_METRICS_VERSION_META_KEY = 'link_metrics_version';

export const SET_HAS_INPUT_SQL =
  "(weight_g IS NOT NULL OR reps IS NOT NULL OR assistance_g IS NOT NULL OR rir IS NOT NULL OR duration_seconds IS NOT NULL OR distance_m IS NOT NULL OR incline_value IS NOT NULL OR TRIM(notes) != '')";

export const HAS_NOTES_SQL = "(TRIM(notes) != '')";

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

const REBUILD_LINK_METRICS_SQL = `
  DELETE FROM link_metrics;
  INSERT INTO link_metrics (
    local_date,
    order_index,
    workout_exercise_id,
    session_id,
    exercise_id,
    has_notes,
    total_sets,
    input_sets,
    completed_sets,
    incomplete_input_sets,
    non_warmup_completed_sets,
    non_warmup_completed_volume_g,
    non_warmup_completed_max_g,
    non_warmup_completed_1rm_x40g,
    non_warmup_completed_reps,
    non_warmup_completed_distance_m,
    non_warmup_completed_duration_s
  )
  WITH s_agg AS (
    SELECT
      workout_exercise_id,
      COUNT(*) AS total_sets,
      COALESCE(SUM(CASE WHEN ${SET_HAS_INPUT_SQL} THEN 1 ELSE 0 END), 0) AS input_sets,
      COALESCE(SUM(CASE WHEN is_completed = 1 AND ${SET_HAS_INPUT_SQL} THEN 1 ELSE 0 END), 0) AS completed_sets,
      COALESCE(SUM(CASE WHEN is_completed = 0 AND ${SET_HAS_INPUT_SQL} THEN 1 ELSE 0 END), 0) AS incomplete_input_sets,
      COALESCE(SUM(CASE WHEN is_completed = 1 AND set_type != 'warmup' THEN 1 ELSE 0 END), 0) AS nw_sets,
      COALESCE(SUM(CASE WHEN is_completed = 1 AND set_type != 'warmup' THEN COALESCE(weight_g, 0) * COALESCE(reps, 0) ELSE 0 END), 0) AS nw_volume_g,
      MAX(CASE WHEN is_completed = 1 AND set_type != 'warmup' THEN weight_g ELSE NULL END) AS nw_max_g,
      COALESCE(MAX(CASE WHEN is_completed = 1 AND set_type != 'warmup' THEN COALESCE(weight_g, 0) * (40 + COALESCE(reps, 0)) ELSE 0 END), 0) AS nw_1rm_x40g,
      COALESCE(SUM(CASE WHEN is_completed = 1 AND set_type != 'warmup' THEN COALESCE(reps, 0) ELSE 0 END), 0) AS nw_reps
    FROM strength_sets
    GROUP BY workout_exercise_id
  ),
  c_agg AS (
    SELECT
      workout_exercise_id,
      COUNT(*) AS total_sets,
      COALESCE(SUM(CASE WHEN ${SET_HAS_INPUT_SQL} THEN 1 ELSE 0 END), 0) AS input_sets,
      COALESCE(SUM(CASE WHEN is_completed = 1 AND ${SET_HAS_INPUT_SQL} THEN 1 ELSE 0 END), 0) AS completed_sets,
      COALESCE(SUM(CASE WHEN is_completed = 0 AND ${SET_HAS_INPUT_SQL} THEN 1 ELSE 0 END), 0) AS incomplete_input_sets,
      COALESCE(SUM(CASE WHEN is_completed = 1 AND set_type != 'warmup' THEN 1 ELSE 0 END), 0) AS nw_sets,
      COALESCE(SUM(CASE WHEN is_completed = 1 AND set_type != 'warmup' THEN COALESCE(distance_m, 0) ELSE 0 END), 0) AS nw_distance_m,
      COALESCE(SUM(CASE WHEN is_completed = 1 AND set_type != 'warmup' THEN COALESCE(duration_seconds, 0) ELSE 0 END), 0) AS nw_duration_s
    FROM cardio_sets
    GROUP BY workout_exercise_id
  )
  SELECT
    ws.local_date,
    we.order_index,
    we.id,
    we.session_id,
    we.exercise_id,
    CASE WHEN TRIM(we.notes) != '' THEN 1 ELSE 0 END,
    COALESCE(sa.total_sets, 0) + COALESCE(ca.total_sets, 0),
    COALESCE(sa.input_sets, 0) + COALESCE(ca.input_sets, 0),
    COALESCE(sa.completed_sets, 0) + COALESCE(ca.completed_sets, 0),
    COALESCE(sa.incomplete_input_sets, 0) + COALESCE(ca.incomplete_input_sets, 0),
    COALESCE(sa.nw_sets, 0) + COALESCE(ca.nw_sets, 0),
    CASE
      WHEN e.tracking_type != 'cardio'
        AND e.equipment NOT IN ('bodyweight', 'assisted', 'cardio')
        AND e.uses_assistance = 0
      THEN COALESCE(sa.nw_volume_g, 0)
      ELSE 0
    END,
    CASE
      WHEN e.tracking_type != 'cardio'
        AND e.equipment NOT IN ('bodyweight', 'assisted', 'cardio')
        AND e.uses_assistance = 0
      THEN sa.nw_max_g
      ELSE NULL
    END,
    CASE
      WHEN e.tracking_type != 'cardio'
        AND e.equipment NOT IN ('bodyweight', 'assisted', 'cardio')
        AND e.uses_assistance = 0
      THEN COALESCE(sa.nw_1rm_x40g, 0)
      ELSE 0
    END,
    CASE
      WHEN e.tracking_type != 'cardio' AND e.equipment != 'cardio'
      THEN COALESCE(sa.nw_reps, 0)
      ELSE 0
    END,
    CASE
      WHEN e.tracking_type = 'cardio' OR e.equipment = 'cardio'
      THEN COALESCE(ca.nw_distance_m, 0)
      ELSE 0
    END,
    CASE
      WHEN e.tracking_type = 'cardio' OR e.equipment = 'cardio'
      THEN COALESCE(ca.nw_duration_s, 0)
      ELSE 0
    END
  FROM workout_exercises we
  INNER JOIN workout_sessions ws ON ws.id = we.session_id
  INNER JOIN exercises e ON e.id = we.exercise_id
  LEFT JOIN s_agg sa ON sa.workout_exercise_id = we.id
  LEFT JOIN c_agg ca ON ca.workout_exercise_id = we.id;
  INSERT INTO meta(key, value)
  VALUES('${LINK_METRICS_VERSION_META_KEY}', '${CURRENT_LINK_METRICS_VERSION}')
  ON CONFLICT(key) DO UPDATE SET value = excluded.value;
`;

export function rebuildLinkMetrics(db: Database) {
  db.run(REBUILD_LINK_METRICS_SQL);
}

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
