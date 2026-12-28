import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import type { TrackingType } from '../../shared/exerciseRules.js';
import type { ExerciseRecord, SetData } from '../../shared/schemas.js';

export const CURRENT_SCHEMA_VERSION = 2;

export const CURRENT_LINK_METRICS_VERSION = 1;

export const LINK_METRICS_VERSION_META_KEY = 'link_metrics_version';

/**
 * SQLite 側で「何かしらの入力があるセット」を判定する式。
 * `shared/recordContent.ts` の `hasSetInput` と定義を揃え、空のプレビュー行を履歴・集計から除外する。
 */
export const SET_HAS_INPUT_SQL =
  "(weight_g IS NOT NULL OR reps IS NOT NULL OR assistance_g IS NOT NULL OR rir IS NOT NULL OR duration_seconds IS NOT NULL OR distance_m IS NOT NULL OR incline_value IS NOT NULL OR TRIM(notes) != '')";

export const HAS_NOTES_SQL = "(TRIM(notes) != '')";

export const migrations = sqliteTable('migrations', {
  version: integer('version').primaryKey(),
});

/** グローバル revision や link_metrics_version などの永続メタ情報を保持する。 */
export const meta = sqliteTable('meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

/**
 * 適用済み `mutation_id` の履歴テーブル。
 * 応答喪失後の自動リトライで同じ差分が再送されても、二重適用せず元の revision を返して冪等性を保つ。
 */
export const appliedMutations = sqliteTable(
  'applied_mutations',
  {
    id: text('id').primaryKey(),
    revision: integer('revision').notNull(),
    applied_at_ms: integer('applied_at_ms').notNull(),
  },
  (table) => [index('applied_mutations_time').on(table.applied_at_ms)],
);

export const exercises = sqliteTable(
  'exercises',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    muscle_group: text('muscle_group').notNull(),
    equipment: text('equipment').$type<ExerciseRecord['equipment']>().notNull(),
    tracking_type: text('tracking_type').$type<TrackingType>().notNull(),
    uses_assistance: integer('uses_assistance', { mode: 'boolean' }).notNull(),
    is_favorite: integer('is_favorite', { mode: 'boolean' }).notNull(),
    is_archived: integer('is_archived', { mode: 'boolean' }).notNull(),
    created_at: text('created_at').notNull(),
    updated_at: text('updated_at').notNull(),
  },
  (table) => [
    index('exercises_muscle_cover').on(
      table.muscle_group,
      table.id,
      table.tracking_type,
      table.equipment,
      table.uses_assistance,
    ),
    index('exercises_id_cover').on(
      table.id,
      table.tracking_type,
      table.equipment,
      table.uses_assistance,
      table.name,
    ),
  ],
);

export const workoutSessions = sqliteTable(
  'workout_sessions',
  {
    id: text('id').primaryKey(),
    local_date: text('local_date').notNull().unique(),
    notes: text('notes').notNull(),
    created_at: text('created_at').notNull(),
    updated_at: text('updated_at').notNull(),
  },
  (table) => [
    index('workout_sessions_date_cover').on(
      table.local_date,
      table.id,
      sql.raw(HAS_NOTES_SQL),
    ),
  ],
);

export const workoutExercises = sqliteTable(
  'workout_exercises',
  {
    id: text('id').primaryKey(),
    session_id: text('session_id')
      .notNull()
      .references(() => workoutSessions.id),
    exercise_id: text('exercise_id')
      .notNull()
      .references(() => exercises.id),
    order_index: integer('order_index').notNull(),
    rest_seconds: integer('rest_seconds').notNull(),
    notes: text('notes').notNull(),
    created_at: text('created_at').notNull(),
    updated_at: text('updated_at').notNull(),
  },
  (table) => [
    index('workout_exercises_session_order').on(
      table.session_id,
      table.order_index,
    ),
    index('workout_exercises_exercise').on(table.exercise_id),
  ],
);

/**
 * 筋力・有酸素セット共通の物理カラム定義。
 * 浮動小数点丸め誤差を避けるため重量は整数グラム（`weight_g` / `assistance_g`）、距離は整数メートル（`distance_m`）で保存する。
 */
function setColumns() {
  return {
    id: text('id').primaryKey(),
    workout_exercise_id: text('workout_exercise_id')
      .notNull()
      .references(() => workoutExercises.id),
    set_index: integer('set_index').notNull(),
    weight_g: integer('weight_g'),
    reps: integer('reps'),
    assistance_g: integer('assistance_g'),
    rir: integer('rir'),
    set_type: text('set_type').$type<SetData['set_type']>().notNull(),
    is_completed: integer('is_completed', { mode: 'boolean' }).notNull(),
    duration_seconds: integer('duration_seconds'),
    distance_m: integer('distance_m'),
    incline_value: real('incline_value'),
    incline_unit: text('incline_unit')
      .$type<SetData['incline_unit']>()
      .notNull(),
    notes: text('notes').notNull(),
    created_at: text('created_at').notNull(),
    updated_at: text('updated_at').notNull(),
  };
}

export const strengthSets = sqliteTable(
  'strength_sets',
  setColumns(),
  (table) => [
    index('strength_sets_exercise').on(
      table.workout_exercise_id,
      table.set_index,
    ),
  ],
);

export const cardioSets = sqliteTable('cardio_sets', setColumns(), (table) => [
  index('cardio_sets_exercise').on(table.workout_exercise_id, table.set_index),
]);

/**
 * 実施種目（`workout_exercises`）単位の事前集計テーブル。
 * ホーム・履歴・分析クエリで毎回セット全行を走査せずに済むよう、書込みトランザクション内で同期更新する。
 * `non_warmup_completed_1rm_x40g` は `weight_g * (40 + reps)` の整数で保持し、SQL集計中の除算丸め誤差を防ぐ。
 */
export const linkMetrics = sqliteTable(
  'link_metrics',
  {
    workout_exercise_id: text('workout_exercise_id').primaryKey(),
    session_id: text('session_id').notNull(),
    local_date: text('local_date').notNull(),
    exercise_id: text('exercise_id').notNull(),
    order_index: integer('order_index').notNull(),
    has_notes: integer('has_notes').notNull(),
    total_sets: integer('total_sets').notNull(),
    input_sets: integer('input_sets').notNull(),
    completed_sets: integer('completed_sets').notNull(),
    incomplete_input_sets: integer('incomplete_input_sets').notNull(),
    non_warmup_completed_sets: integer('non_warmup_completed_sets').notNull(),
    non_warmup_completed_volume_g: integer(
      'non_warmup_completed_volume_g',
    ).notNull(),
    non_warmup_completed_max_g: integer('non_warmup_completed_max_g'),
    non_warmup_completed_1rm_x40g: integer(
      'non_warmup_completed_1rm_x40g',
    ).notNull(),
    non_warmup_completed_reps: integer('non_warmup_completed_reps').notNull(),
    non_warmup_completed_distance_m: integer(
      'non_warmup_completed_distance_m',
    ).notNull(),
    non_warmup_completed_duration_s: integer(
      'non_warmup_completed_duration_s',
    ).notNull(),
  },
  (table) => [
    index('link_metrics_session').on(
      table.session_id,
      table.has_notes,
      table.input_sets,
      table.completed_sets,
    ),
    index('link_metrics_exercise_date').on(table.exercise_id, table.local_date),
    index('link_metrics_completed_date')
      .on(table.local_date)
      .where(sql`${table.completed_sets} > 0`),
    index('link_metrics_exercise_completed_date')
      .on(
        table.exercise_id,
        sql`${table.local_date} DESC`,
        table.completed_sets,
      )
      .where(sql`${table.completed_sets} > 0`),
  ],
);

export const workoutTemplates = sqliteTable('workout_templates', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  created_at: text('created_at').notNull(),
  updated_at: text('updated_at').notNull(),
});

export const templateExercises = sqliteTable(
  'template_exercises',
  {
    id: text('id').primaryKey(),
    template_id: text('template_id')
      .notNull()
      .references(() => workoutTemplates.id),
    exercise_id: text('exercise_id')
      .notNull()
      .references(() => exercises.id),
    order_index: integer('order_index').notNull(),
    target_sets: integer('target_sets').notNull(),
    target_reps: integer('target_reps').notNull(),
    notes: text('notes').notNull(),
  },
  (table) => [index('template_exercises_template').on(table.template_id)],
);

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

/** バックグラウンド通知用に予約された休憩タイマーのスケジュール（端末 endpoint ごとに1件）。 */
export const pushTimers = sqliteTable(
  'push_timers',
  {
    endpoint: text('endpoint').primaryKey(),
    fire_at_ms: integer('fire_at_ms').notNull(),
  },
  (table) => [index('push_timers_fire_at').on(table.fire_at_ms)],
);

export type StoredSetRow = typeof strengthSets.$inferSelect;
