import type { Database } from 'bun:sqlite';
import { eq, inArray } from 'drizzle-orm';
import { SET_HAS_INPUT_SQL } from './migrations.js';
import { chunked, type DbExecutor } from './queries.js';
import { linkMetrics } from './schema.js';

const DELETE_ONE_LINK_METRIC_SQL =
  'DELETE FROM link_metrics WHERE workout_exercise_id = ?';

const INSERT_ONE_LINK_METRIC_SQL = `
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
    WHERE workout_exercise_id = ?
  ),
  c_agg AS (
    SELECT
      COUNT(*) AS total_sets,
      COALESCE(SUM(CASE WHEN ${SET_HAS_INPUT_SQL} THEN 1 ELSE 0 END), 0) AS input_sets,
      COALESCE(SUM(CASE WHEN is_completed = 1 AND ${SET_HAS_INPUT_SQL} THEN 1 ELSE 0 END), 0) AS completed_sets,
      COALESCE(SUM(CASE WHEN is_completed = 0 AND ${SET_HAS_INPUT_SQL} THEN 1 ELSE 0 END), 0) AS incomplete_input_sets,
      COALESCE(SUM(CASE WHEN is_completed = 1 AND set_type != 'warmup' THEN 1 ELSE 0 END), 0) AS nw_sets,
      COALESCE(SUM(CASE WHEN is_completed = 1 AND set_type != 'warmup' THEN COALESCE(distance_m, 0) ELSE 0 END), 0) AS nw_distance_m,
      COALESCE(SUM(CASE WHEN is_completed = 1 AND set_type != 'warmup' THEN COALESCE(duration_seconds, 0) ELSE 0 END), 0) AS nw_duration_s
    FROM cardio_sets
    WHERE workout_exercise_id = ?
  )
  SELECT
    ws.local_date,
    we.order_index,
    we.id,
    we.session_id,
    we.exercise_id,
    CASE WHEN TRIM(we.notes) != '' THEN 1 ELSE 0 END,
    sa.total_sets + ca.total_sets,
    sa.input_sets + ca.input_sets,
    sa.completed_sets + ca.completed_sets,
    sa.incomplete_input_sets + ca.incomplete_input_sets,
    sa.nw_sets + ca.nw_sets,
    CASE
      WHEN e.tracking_type != 'cardio'
        AND e.equipment NOT IN ('bodyweight', 'assisted', 'cardio')
        AND e.uses_assistance = 0
      THEN sa.nw_volume_g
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
      THEN sa.nw_1rm_x40g
      ELSE 0
    END,
    CASE
      WHEN e.tracking_type != 'cardio' AND e.equipment != 'cardio'
      THEN sa.nw_reps
      ELSE 0
    END,
    CASE
      WHEN e.tracking_type = 'cardio' OR e.equipment = 'cardio'
      THEN ca.nw_distance_m
      ELSE 0
    END,
    CASE
      WHEN e.tracking_type = 'cardio' OR e.equipment = 'cardio'
      THEN ca.nw_duration_s
      ELSE 0
    END
  FROM workout_exercises we
  INNER JOIN workout_sessions ws ON ws.id = we.session_id
  INNER JOIN exercises e ON e.id = we.exercise_id
  CROSS JOIN s_agg sa
  CROSS JOIN c_agg ca
  WHERE we.id = ?
`;

export function syncLinkMetrics(db: Database, linkIds: Iterable<string>) {
  const uniqueIds = [...new Set(linkIds)];

  if (uniqueIds.length === 0) {
    return;
  }

  const deleteStmt = db.query<unknown, [string]>(DELETE_ONE_LINK_METRIC_SQL);
  const insertStmt = db.query<unknown, [string, string, string]>(
    INSERT_ONE_LINK_METRIC_SQL,
  );

  for (const id of uniqueIds) {
    deleteStmt.run(id);
    insertStmt.run(id, id, id);
  }
}

export function deleteLinkMetrics(tx: DbExecutor, linkIds: readonly string[]) {
  if (linkIds.length === 0) {
    return;
  }

  chunked(linkIds, (ids) => {
    tx.delete(linkMetrics)
      .where(inArray(linkMetrics.workout_exercise_id, ids))
      .run();

    return [];
  });
}

export function syncSessionDatesInMetrics(
  tx: DbExecutor,
  workouts: readonly { id: string; local_date: string }[],
) {
  for (const workout of workouts) {
    tx.update(linkMetrics)
      .set({ local_date: workout.local_date })
      .where(eq(linkMetrics.session_id, workout.id))
      .run();
  }
}
