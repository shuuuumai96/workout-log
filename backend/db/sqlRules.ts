import { eq, gt, or, sql } from 'drizzle-orm';
import { GRAMS_PER_KG, ONE_RM_DIVISOR } from '../../shared/domain.js';
import { EQUIPMENT } from '../../shared/exerciseRules.js';
import {
  cardioSets,
  exercises,
  linkMetrics,
  strengthSets,
  workoutSessions,
} from './schema.js';

export { ONE_RM_DIVISOR };

/** `weight_g * (40 + reps)` を kg 基準の推定 1RM へ戻す除数。 */
export const ONE_RM_SCALE = GRAMS_PER_KG * ONE_RM_DIVISOR;

/**
 * SQLite 側で「何かしらの入力または完了記録があるセット」を判定する式（単一テーブル走査用）。
 * `shared/recordContent.ts` の `hasSetInput` と 1 対 1 で一致させる。
 */
export const SET_HAS_INPUT_SQL =
  "(is_completed = 1 OR weight_g IS NOT NULL OR reps IS NOT NULL OR assistance_g IS NOT NULL OR rir IS NOT NULL OR duration_seconds IS NOT NULL OR distance_m IS NOT NULL OR incline_value IS NOT NULL OR TRIM(notes) != '')";

/**
 * Drizzle クエリ向け：テーブル修飾付きでセットの入力有無を判定する式。
 * `workout_sessions` や `workout_exercises` と JOIN した際に `notes` カラム名が衝突するのを防ぐ。
 */
export function setHasInput(table: typeof strengthSets | typeof cardioSets) {
  return sql`(${table.is_completed} = 1 OR ${table.weight_g} IS NOT NULL OR ${table.reps} IS NOT NULL OR ${table.assistance_g} IS NOT NULL OR ${table.rir} IS NOT NULL OR ${table.duration_seconds} IS NOT NULL OR ${table.distance_m} IS NOT NULL OR ${table.incline_value} IS NOT NULL OR TRIM(${table.notes}) != '')`;
}

/**
 * 生 SQL 向け：種目が通常重量（`weighted`）かどうかの判定式。
 * `shared/exerciseRules.ts` の `exerciseKind()`（`tracking_type` と `uses_assistance` 優先）と一致させる。
 */
export function sqlIsWeightedExercise(alias: string): string {
  return `${alias}.tracking_type != 'cardio' AND ${alias}.uses_assistance = 0 AND ${alias}.equipment != '${EQUIPMENT.BODYWEIGHT}'`;
}

/** 生 SQL 向け：種目が有酸素（`cardio`）かどうかの判定式（`exerciseKind()` と一致）。 */
export function sqlIsCardioExercise(alias: string): string {
  return `${alias}.tracking_type = 'cardio'`;
}

/** 生 SQL 向け：種目が筋トレ系（回数集計対象）かどうかの判定式（`exerciseKind()` と一致）。 */
export function sqlIsStrengthExercise(alias: string): string {
  return `${alias}.tracking_type != 'cardio'`;
}

/** Drizzle 向け：通常重量（`weighted`）種目の判定式。 */
export const EXERCISE_IS_WEIGHTED_SQL = sql`${exercises.tracking_type} != 'cardio' AND ${exercises.uses_assistance} = 0 AND ${exercises.equipment} != ${EQUIPMENT.BODYWEIGHT}`;

/** Drizzle 向け：有酸素（`cardio`）種目の判定式。 */
export const EXERCISE_IS_CARDIO_SQL = sql`${exercises.tracking_type} = 'cardio'`;

/** Drizzle 向け：筋トレ系（回数集計対象）種目の判定式。 */
export const EXERCISE_IS_STRENGTH_SQL = sql`${exercises.tracking_type} != 'cardio'`;

/** セッションに日メモまたは1件以上の入力あり実施種目が存在するかの判定式。 */
export const SESSION_RECORDED = sql`(
  (TRIM(${workoutSessions.notes}) != '') = 1
  OR EXISTS (
    SELECT 1 FROM link_metrics lm
    WHERE lm.session_id = ${workoutSessions.id}
      AND (lm.has_notes = 1 OR lm.input_sets > 0)
  )
)`;

type CompletionMode = 'all' | 'completed' | 'incomplete';

function resolveCompletionMode(
  allSets: boolean,
  wantCompleted: number,
): CompletionMode {
  if (allSets) {
    return 'all';
  }

  return wantCompleted === 1 ? 'completed' : 'incomplete';
}

const LINK_METRICS_FILTERS = {
  all: {
    drizzle: () =>
      or(eq(linkMetrics.has_notes, 1), gt(linkMetrics.input_sets, 0))!,
    rawSql: '(has_notes = 1 OR input_sets > 0)',
  },
  completed: {
    drizzle: () => gt(linkMetrics.completed_sets, 0),
    rawSql: 'completed_sets > 0',
  },
  incomplete: {
    drizzle: () => gt(linkMetrics.incomplete_input_sets, 0),
    rawSql: 'incomplete_input_sets > 0',
  },
} satisfies Record<
  CompletionMode,
  { drizzle: () => ReturnType<typeof gt>; rawSql: string }
>;

export function linkMetricsFilter(allSets: boolean, wantCompleted: number) {
  return LINK_METRICS_FILTERS[
    resolveCompletionMode(allSets, wantCompleted)
  ].drizzle();
}

export function linkMetricsSqlFilter(allSets: boolean, wantCompleted: number) {
  return LINK_METRICS_FILTERS[resolveCompletionMode(allSets, wantCompleted)]
    .rawSql;
}
