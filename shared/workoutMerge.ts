import { groupBy } from './recordIndex.js';
import { TEXT_MAX_LENGTH } from './setFields.js';
import type { AppState, RecordCollection } from './schemas.js';

type Workout = AppState['workouts'][number];
type Row = { id: string } & Record<string, unknown>;

const NOTE_SEPARATOR = '\n\n';
const BEFORE_FIRST_INDEX = -1;

export const MERGED_NOTES_TOO_LONG = `統合後のメモが${TEXT_MAX_LENGTH}文字を超えます。メモを短くしてから統合してください。`;

function joinNotes(...notes: string[]) {
  const joined = notes.filter(Boolean).join(NOTE_SEPARATOR);

  if (joined.length > TEXT_MAX_LENGTH) {
    throw new Error(MERGED_NOTES_TOO_LONG);
  }

  return joined;
}

const nextIndex = <T>(rows: readonly T[], indexOf: (row: T) => number) =>
  rows.reduce((max, row) => Math.max(max, indexOf(row)), BEFORE_FIRST_INDEX) +
  1;

/**
 * 同じ日付の記録を統合する。日別メモを結合し、同じ種目のセットは統合先の末尾へ追加する。
 * 別の種目は実施種目ごと移す。セットIDと入力値は保持する。
 */
export function mergeWorkout(
  data: AppState,
  source: Workout,
  target: Workout,
  updatedAt: string,
) {
  const linksByWorkout = groupBy(
    data.workout_exercises.filter(
      (link) => link.session_id === source.id || link.session_id === target.id,
    ),
    (link) => link.session_id,
  );
  const incoming = (linksByWorkout.get(source.id) ?? []).sort(
    (a, b) => a.order_index - b.order_index,
  );
  const targetLinks = (linksByWorkout.get(target.id) ?? []).sort(
    (a, b) => a.order_index - b.order_index,
  );
  // 移動先に同じ種目が複数あれば、order_indexが最小の先頭ブロックを統合先にする。
  const targetByExercise = new Map(
    [...targetLinks].reverse().map((link) => [link.exercise_id, link]),
  );
  // 途中失敗による部分更新を防ぐため、書き換え前に全メモの長さ上限を検証する
  const mergedWorkoutNotes = joinNotes(target.notes, source.notes);
  const previewLinkNotes = new Map<string, string>();

  for (const link of incoming) {
    const existing = targetByExercise.get(link.exercise_id);

    if (existing) {
      previewLinkNotes.set(
        existing.id,
        joinNotes(
          previewLinkNotes.get(existing.id) ?? existing.notes,
          link.notes,
        ),
      );
    }
  }

  target.notes = mergedWorkoutNotes;
  target.updated_at = updatedAt;
  const affected = new Set(
    [...incoming, ...targetLinks].map((link) => link.id),
  );
  const setsByLink = groupBy(
    data.sets.filter((set) => affected.has(set.workout_exercise_id)),
    (set) => set.workout_exercise_id,
  );
  const merged = new Set<string>();
  const nextSetIndex = new Map<string, number>();
  let nextOrder = nextIndex(targetLinks, (link) => link.order_index);

  for (const link of incoming) {
    const existing = targetByExercise.get(link.exercise_id);

    if (!existing) {
      link.order_index = nextOrder++;
      link.session_id = target.id;
      link.updated_at = updatedAt;
      continue;
    }

    existing.notes = previewLinkNotes.get(existing.id) ?? existing.notes;
    existing.updated_at = updatedAt;
    let next =
      nextSetIndex.get(existing.id) ??
      nextIndex(setsByLink.get(existing.id) ?? [], (set) => set.set_index);

    for (const set of (setsByLink.get(link.id) ?? []).sort(
      (a, b) => a.set_index - b.set_index,
    )) {
      set.workout_exercise_id = existing.id;
      set.set_index = next++;
      set.updated_at = updatedAt;
    }

    nextSetIndex.set(existing.id, next);
    merged.add(link.id);
  }

  data.workout_exercises = data.workout_exercises.filter(
    (link) => !merged.has(link.id),
  );
  data.workouts = data.workouts.filter((row) => row.id !== source.id);
}

/** 子の参照列と親のコレクション。子から親の順にたどれるよう並べる。 */
const REFERENCES: readonly {
  parent: RecordCollection;
  child: RecordCollection;
  key: string;
}[] = [
  { parent: 'workout_exercises', child: 'sets', key: 'workout_exercise_id' },
  { parent: 'workouts', child: 'workout_exercises', key: 'session_id' },
  { parent: 'exercises', child: 'workout_exercises', key: 'exercise_id' },
  {
    parent: 'workout_templates',
    child: 'template_exercises',
    key: 'template_id',
  },
  { parent: 'exercises', child: 'template_exercises', key: 'exercise_id' },
];

const rowsOf = (state: AppState, key: RecordCollection) => state[key] as Row[];

/** 再適用する行が参照する親が最新の記録で削除されていれば、下書きから戻す。 */
export function restoreReferences(proposed: AppState, draft: AppState) {
  for (const { parent, child, key } of REFERENCES) {
    const parents = rowsOf(proposed, parent);
    const present = new Set(parents.map(({ id }) => id));
    const needed = new Set(rowsOf(proposed, child).map((row) => row[key]));

    parents.push(
      ...rowsOf(draft, parent).filter(
        ({ id }) => !present.has(id) && needed.has(id),
      ),
    );
  }
}

/** 同じ日付の記録が複数あれば、先頭（最新の保存値）へ後続の記録を統合する。 */
export function mergeDuplicateDates(state: AppState, updatedAt: string) {
  for (const [target, ...sources] of groupBy(
    state.workouts,
    (workout) => workout.local_date,
  ).values()) {
    sources.forEach((source) => mergeWorkout(state, source, target, updatedAt));
  }
}

export function reconcileReapply(
  proposed: AppState,
  draft: AppState,
  updatedAt: string,
) {
  restoreReferences(proposed, draft);
  mergeDuplicateDates(proposed, updatedAt);
}
