import { SECONDS_PER_MINUTE } from '../../../shared/domain';
import { journalChanges } from '../../../shared/journalChanges';
import type {
  AppState,
  ExerciseRecord,
  SetData,
  WorkoutExerciseRecord,
  WorkoutRecord,
} from '../../../shared/schemas';

export type ConflictDiffItem = {
  id: string;
  title: string;
  server: string;
  mine: string;
};

function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  const rest = seconds % SECONDS_PER_MINUTE;

  if (minutes > 0 && rest > 0) {
    return `${minutes}分${rest}秒`;
  }

  return minutes > 0 ? `${minutes}分` : `${rest}秒`;
}

function formatSetSummary(set: SetData | undefined): string {
  if (!set) {
    return 'なし';
  }

  const parts: string[] = [];

  if (set.weight_kg !== null) {
    parts.push(`${set.weight_kg}kg`);
  }

  if (set.assistance_kg !== null) {
    parts.push(`補助${set.assistance_kg}kg`);
  }

  if (set.reps !== null) {
    parts.push(`${set.reps}回`);
  }

  if (set.distance_km !== null) {
    parts.push(`${set.distance_km}km`);
  }

  if (set.duration_seconds !== null) {
    parts.push(formatDuration(set.duration_seconds));
  }

  if (set.rir !== null) {
    parts.push(`RIR ${set.rir}`);
  }

  if (set.notes.trim()) {
    parts.push(`メモ「${set.notes.trim()}」`);
  }

  return parts.length > 0 ? parts.join(' / ') : '未入力';
}

function indexById<T extends { id: string }>(
  left: readonly T[],
  right: readonly T[],
): Map<string, T> {
  const map = new Map<string, T>();

  for (const row of left) {
    map.set(row.id, row);
  }

  for (const row of right) {
    map.set(row.id, row);
  }

  return map;
}

function mergeIds<T extends { id: string }>(
  before: readonly T[],
  after: readonly T[],
): string[] {
  return [...new Set([...before, ...after].map((row) => row.id))];
}

function setLabel(
  set: SetData,
  links: ReadonlyMap<string, WorkoutExerciseRecord>,
  workouts: ReadonlyMap<string, WorkoutRecord>,
  exercises: ReadonlyMap<string, ExerciseRecord>,
): string {
  const link = links.get(set.workout_exercise_id);
  const workout = link ? workouts.get(link.session_id) : undefined;
  const exercise = link ? exercises.get(link.exercise_id) : undefined;
  const prefix = [workout?.local_date, exercise?.name]
    .filter(Boolean)
    .join(' ');

  return prefix
    ? `${prefix} セット${set.set_index + 1}`
    : `セット${set.set_index + 1}`;
}

/** サーバー最新値とローカル下書きの差分を、確認しやすい日本語項目へまとめる。 */
export function summarizeConflictDiff(
  latest: AppState,
  proposed: AppState,
): ConflictDiffItem[] {
  const patch = journalChanges(latest, proposed);
  const items: ConflictDiffItem[] = [];
  const workouts = indexById(latest.workouts, proposed.workouts);
  const links = indexById(latest.workout_exercises, proposed.workout_exercises);
  const exercises = indexById(latest.exercises, proposed.exercises);

  const beforeSets = new Map(patch.before.sets.map((row) => [row.id, row]));
  const afterSets = new Map(patch.after.sets.map((row) => [row.id, row]));

  for (const id of mergeIds(patch.before.sets, patch.after.sets)) {
    const serverSet = beforeSets.get(id);
    const mineSet = afterSets.get(id);
    const sample = mineSet ?? serverSet;

    if (!sample) {
      continue;
    }

    items.push({
      id: `set:${id}`,
      title: setLabel(sample, links, workouts, exercises),
      server: formatSetSummary(serverSet),
      mine: formatSetSummary(mineSet),
    });
  }

  const beforeLinks = new Map(
    patch.before.workout_exercises.map((row) => [row.id, row]),
  );
  const afterLinks = new Map(
    patch.after.workout_exercises.map((row) => [row.id, row]),
  );

  for (const id of mergeIds(
    patch.before.workout_exercises,
    patch.after.workout_exercises,
  )) {
    const serverLink = beforeLinks.get(id);
    const mineLink = afterLinks.get(id);
    const sample = mineLink ?? serverLink;

    if (!sample) {
      continue;
    }

    const workout = workouts.get(sample.session_id);
    const exercise = exercises.get(sample.exercise_id);
    const formatLink = (link?: WorkoutExerciseRecord) => {
      if (!link) {
        return 'なし';
      }

      const detail = [`休憩 ${formatDuration(link.rest_seconds)}`];

      if (link.notes.trim()) {
        detail.push(`メモ「${link.notes.trim()}」`);
      }

      return detail.join(' / ');
    };

    items.push({
      id: `link:${id}`,
      title:
        [workout?.local_date, exercise?.name].filter(Boolean).join(' ') ||
        '実施種目',
      server: formatLink(serverLink),
      mine: formatLink(mineLink),
    });
  }

  const beforeWorkouts = new Map(
    patch.before.workouts.map((row) => [row.id, row]),
  );
  const afterWorkouts = new Map(
    patch.after.workouts.map((row) => [row.id, row]),
  );

  for (const id of mergeIds(patch.before.workouts, patch.after.workouts)) {
    const serverRow = beforeWorkouts.get(id);
    const mineRow = afterWorkouts.get(id);
    const formatWorkout = (row?: WorkoutRecord) =>
      row
        ? row.notes.trim()
          ? `${row.local_date}（メモ「${row.notes.trim()}」）`
          : row.local_date
        : 'なし';

    items.push({
      id: `workout:${id}`,
      title: '日別記録',
      server: formatWorkout(serverRow),
      mine: formatWorkout(mineRow),
    });
  }

  const beforeExercises = new Map(
    patch.before.exercises.map((row) => [row.id, row]),
  );
  const afterExercises = new Map(
    patch.after.exercises.map((row) => [row.id, row]),
  );

  for (const id of mergeIds(patch.before.exercises, patch.after.exercises)) {
    const serverRow = beforeExercises.get(id);
    const mineRow = afterExercises.get(id);

    items.push({
      id: `exercise:${id}`,
      title: '種目',
      server: serverRow ? serverRow.name : 'なし',
      mine: mineRow ? mineRow.name : 'なし',
    });
  }

  const beforeTemplates = new Map(
    patch.before.workout_templates.map((row) => [row.id, row]),
  );
  const afterTemplates = new Map(
    patch.after.workout_templates.map((row) => [row.id, row]),
  );

  for (const id of mergeIds(
    patch.before.workout_templates,
    patch.after.workout_templates,
  )) {
    const serverRow = beforeTemplates.get(id);
    const mineRow = afterTemplates.get(id);

    items.push({
      id: `template:${id}`,
      title: 'テンプレート',
      server: serverRow ? serverRow.name : 'なし',
      mine: mineRow ? mineRow.name : 'なし',
    });
  }

  const settingKeys = new Set([
    ...Object.keys(patch.before.settings),
    ...Object.keys(patch.after.settings),
  ]);

  if (settingKeys.size > 0) {
    items.push({
      id: 'settings',
      title: 'アプリ設定・メモ',
      server: `${Object.keys(patch.before.settings).length}件の変更`,
      mine: `${Object.keys(patch.after.settings).length}件の変更`,
    });
  }

  return items;
}
