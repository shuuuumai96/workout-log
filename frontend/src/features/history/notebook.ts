import type { ExerciseRecord, SetData } from '../../../../shared/schemas';
import { shiftDate } from '../../lib/dates';
import { formatSetSummary } from '../../lib/setSummary';

const DAYS_PER_WEEK = 7;

/** ノートの日付索引は月曜始まり。日付だけの値をUTCへ変換しない。 */
export function notebookWeek(date: string) {
  const weekday = new Date(`${date}T12:00:00`).getDay();

  return shiftDate(date, -(weekday + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK);
}

export function notebookSet(set: SetData, exercise: ExerciseRecord) {
  return formatSetSummary(set, exercise);
}
