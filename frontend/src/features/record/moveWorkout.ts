import type { AppState } from '../../../../shared/schemas';
import { clearSessionSupersets } from '../../../../shared/superset';
import { mergeWorkout } from '../../../../shared/workoutMerge';
import { stamp } from '../../lib/identity';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const NOON_UTC_SUFFIX = 'T12:00:00Z';
const ISO_DATE_LENGTH = 10;
const INVALID_DATE_MESSAGE = '移動先の日付を確認してください。';
const MISSING_WORKOUT_MESSAGE = '移動する記録がありません。';

/** 日付移動時もセットIDと値を保持する。同日の同種目は既存セットの末尾へ統合する。 */
export function moveWorkout(data: AppState, id: string, date: string) {
  const parsed = new Date(`${date}${NOON_UTC_SUFFIX}`);

  if (
    !DATE_PATTERN.test(date) ||
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, ISO_DATE_LENGTH) !== date
  ) {
    throw new Error(INVALID_DATE_MESSAGE);
  }

  const source = data.workouts.find((row) => row.id === id);

  if (!source) {
    throw new Error(MISSING_WORKOUT_MESSAGE);
  }

  if (source.local_date === date) {
    return;
  }

  const target = data.workouts.find((row) => row.local_date === date);
  const updated = stamp();

  if (!target) {
    source.local_date = date;
    source.updated_at = updated;

    return;
  }

  mergeWorkout(data, source, target, updated);
  clearSessionSupersets(data.settings, source.id);
}
