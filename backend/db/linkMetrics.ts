import type { Database } from 'bun:sqlite';
import { eq, inArray } from 'drizzle-orm';
import {
  CURRENT_LINK_METRICS_VERSION,
  LINK_METRICS_VERSION_META_KEY,
  SET_HAS_INPUT_SQL,
  linkMetrics,
} from './schema.js';
import { chunked, type DbExecutor } from './shared.js';

const DELETE_ONE_LINK_METRIC_SQL =
  'DELETE FROM link_metrics WHERE workout_exercise_id = ?';

const LINK_METRIC_COLUMNS_SQL = `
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
`;

const STRENGTH_AGG_SELECT_SQL = `
  COUNT(*) AS total_sets,
  COALESCE(SUM(CASE WHEN ${SET_HAS_INPUT_SQL} THEN 1 ELSE 0 END), 0) AS input_sets,
  COALESCE(SUM(CASE WHEN is_completed = 1 AND ${SET_HAS_INPUT_SQL} THEN 1 ELSE 0 END), 0) AS completed_sets,
  COALESCE(SUM(CASE WHEN is_completed = 0 AND ${SET_HAS_INPUT_SQL} THEN 1 ELSE 0 END), 0) AS incomplete_input_sets,
  COALESCE(SUM(CASE WHEN is_completed = 1 AND set_type != 'warmup' THEN 1 ELSE 0 END), 0) AS nw_sets,
  COALESCE(SUM(CASE WHEN is_completed = 1 AND set_type != 'warmup' THEN COALESCE(weight_g, 0) * COALESCE(reps, 0) ELSE 0 END), 0) AS nw_volume_g,
  MAX(CASE WHEN is_completed = 1 AND set_type != 'warmup' THEN weight_g ELSE NULL END) AS nw_max_g,
  COALESCE(MAX(CASE WHEN is_completed = 1 AND set_type != 'warmup' THEN COALESCE(weight_g, 0) * (40 + COALESCE(reps, 0)) ELSE 0 END), 0) AS nw_1rm_x40g,
  COALESCE(SUM(CASE WHEN is_completed = 1 AND set_type != 'warmup' THEN COALESCE(reps, 0) ELSE 0 END), 0) AS nw_reps
`;

const CARDIO_AGG_SELECT_SQL = `
  COUNT(*) AS total_sets,
  COALESCE(SUM(CASE WHEN ${SET_HAS_INPUT_SQL} THEN 1 ELSE 0 END), 0) AS input_sets,
  COALESCE(SUM(CASE WHEN is_completed = 1 AND ${SET_HAS_INPUT_SQL} THEN 1 ELSE 0 END), 0) AS completed_sets,
  COALESCE(SUM(CASE WHEN is_completed = 0 AND ${SET_HAS_INPUT_SQL} THEN 1 ELSE 0 END), 0) AS incomplete_input_sets,
  COALESCE(SUM(CASE WHEN is_completed = 1 AND set_type != 'warmup' THEN 1 ELSE 0 END), 0) AS nw_sets,
  COALESCE(SUM(CASE WHEN is_completed = 1 AND set_type != 'warmup' THEN COALESCE(distance_m, 0) ELSE 0 END), 0) AS nw_distance_m,
  COALESCE(SUM(CASE WHEN is_completed = 1 AND set_type != 'warmup' THEN COALESCE(duration_seconds, 0) ELSE 0 END), 0) AS nw_duration_s
`;

/** link_metrics の集計定義を単一ソースから生成し、1件同期と全件再構築の計算式ズレを防ぐ。 */
function buildLinkMetricsInsertSql(mode: 'single' | 'all'): string {
  const single = mode === 'single';
  const col = (expr: string) => (single ? expr : `COALESCE(${expr}, 0)`);
  const groupSelect = single ? '' : 'workout_exercise_id,';
  const aggTail = single
    ? 'WHERE workout_exercise_id = ?'
    : 'GROUP BY workout_exercise_id';
  const joinAndWhere = single
    ? `CROSS JOIN s_agg sa
       CROSS JOIN c_agg ca
       WHERE we.id = ?`
    : `LEFT JOIN s_agg sa ON sa.workout_exercise_id = we.id
       LEFT JOIN c_agg ca ON ca.workout_exercise_id = we.id`;

  return `
    INSERT INTO link_metrics (${LINK_METRIC_COLUMNS_SQL})
    WITH s_agg AS (
      SELECT
        ${groupSelect}
        ${STRENGTH_AGG_SELECT_SQL}
      FROM strength_sets
      ${aggTail}
    ),
    c_agg AS (
      SELECT
        ${groupSelect}
        ${CARDIO_AGG_SELECT_SQL}
      FROM cardio_sets
      ${aggTail}
    )
    SELECT
      ws.local_date,
      we.order_index,
      we.id,
      we.session_id,
      we.exercise_id,
      CASE WHEN TRIM(we.notes) != '' THEN 1 ELSE 0 END,
      ${col('sa.total_sets')} + ${col('ca.total_sets')},
      ${col('sa.input_sets')} + ${col('ca.input_sets')},
      ${col('sa.completed_sets')} + ${col('ca.completed_sets')},
      ${col('sa.incomplete_input_sets')} + ${col('ca.incomplete_input_sets')},
      ${col('sa.nw_sets')} + ${col('ca.nw_sets')},
      CASE
        WHEN e.tracking_type != 'cardio'
          AND e.equipment NOT IN ('bodyweight', 'assisted', 'cardio')
          AND e.uses_assistance = 0
        THEN ${col('sa.nw_volume_g')}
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
        THEN ${col('sa.nw_1rm_x40g')}
        ELSE 0
      END,
      CASE
        WHEN e.tracking_type != 'cardio' AND e.equipment != 'cardio'
        THEN ${col('sa.nw_reps')}
        ELSE 0
      END,
      CASE
        WHEN e.tracking_type = 'cardio' OR e.equipment = 'cardio'
        THEN ${col('ca.nw_distance_m')}
        ELSE 0
      END,
      CASE
        WHEN e.tracking_type = 'cardio' OR e.equipment = 'cardio'
        THEN ${col('ca.nw_duration_s')}
        ELSE 0
      END
    FROM workout_exercises we
    INNER JOIN workout_sessions ws ON ws.id = we.session_id
    INNER JOIN exercises e ON e.id = we.exercise_id
    ${joinAndWhere}
  `;
}

const INSERT_ONE_LINK_METRIC_SQL = buildLinkMetricsInsertSql('single');

const REBUILD_LINK_METRICS_SQL = `
  DELETE FROM link_metrics;
  ${buildLinkMetricsInsertSql('all')};
  INSERT INTO meta(key, value)
  VALUES('${LINK_METRICS_VERSION_META_KEY}', '${CURRENT_LINK_METRICS_VERSION}')
  ON CONFLICT(key) DO UPDATE SET value = excluded.value;
`;

/** `link_metrics` 全体を削除し、正本テーブルから一括再構築する（マイグレーション・全件復元時に使用）。 */
export function rebuildLinkMetrics(db: Database) {
  db.run(REBUILD_LINK_METRICS_SQL);
}

/** 変更のあった実施種目 ID だけ `link_metrics` を再集計する。必ず書込みトランザクション内から呼ぶ。 */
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

/** 日付移動などで `workout_sessions.local_date` が変わった際、配下の `link_metrics.local_date` を追従させる。 */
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
