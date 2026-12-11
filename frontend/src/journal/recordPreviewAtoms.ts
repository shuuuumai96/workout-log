import { atom } from 'jotai/vanilla';
import type {
  AppState,
  ExerciseRecord,
  SetData,
} from '../../../shared/schemas';
import { draftState } from '../../../shared/state';
import {
  isSetRecorded,
  markEditedSets,
  withoutNewEmptyRecords,
} from '../../../shared/recordContent';
import { normalizeSetValues } from '../../../shared/storagePrecision';
import { stamp } from '../lib/identity';
import {
  journalDataAtom,
  journalDirtyAtom,
  journalRevisionAtom,
  replaceExistingSetAtom,
  replaceExistingWorkoutAtom,
  replaceRecordAtom,
  updateJournalAtom,
} from './journalAtoms';
import { findRow, findSet, replaceRow, replaceSet } from './setEdits';
import type { UpdateJournal } from './types';

type RecordPreview = {
  date: string;
  data: AppState;
  historySource: AppState;
  base: AppState;
  baseRevision: number;
};

function hasSameDaySlice(a: AppState, b: AppState, date: string): boolean {
  const workoutA = a.workouts.find((row) => row.local_date === date);
  const workoutB = b.workouts.find((row) => row.local_date === date);

  if (workoutA !== workoutB) {
    return false;
  }

  if (!workoutA) {
    return true;
  }

  const linksA = a.workout_exercises.filter(
    (link) => link.session_id === workoutA.id,
  );
  const linksB = b.workout_exercises.filter(
    (link) => link.session_id === workoutA.id,
  );

  if (
    linksA.length !== linksB.length ||
    linksA.some((link, index) => link !== linksB[index])
  ) {
    return false;
  }

  const linkIds = new Set(linksA.map((link) => link.id));
  const setsA = a.sets.filter((set) => linkIds.has(set.workout_exercise_id));
  const setsB = b.sets.filter((set) => linkIds.has(set.workout_exercise_id));

  return (
    setsA.length === setsB.length &&
    setsA.every((set, index) => set === setsB[index])
  );
}

function overlayDaySlice(
  latest: AppState,
  previewData: AppState,
  date: string,
): AppState {
  const droppedWorkoutIds = new Set(
    latest.workouts
      .filter((row) => row.local_date === date)
      .map((row) => row.id),
  );
  const droppedLinkIds = new Set(
    latest.workout_exercises
      .filter((link) => droppedWorkoutIds.has(link.session_id))
      .map((link) => link.id),
  );
  const previewWorkout = previewData.workouts.find(
    (row) => row.local_date === date,
  );
  const previewLinks = previewWorkout
    ? previewData.workout_exercises.filter(
        (link) => link.session_id === previewWorkout.id,
      )
    : [];
  const previewLinkIds = new Set(previewLinks.map((link) => link.id));
  const previewSets = previewData.sets.filter((set) =>
    previewLinkIds.has(set.workout_exercise_id),
  );

  return {
    ...latest,
    workouts: [
      ...latest.workouts.filter((row) => !droppedWorkoutIds.has(row.id)),
      ...(previewWorkout ? [previewWorkout] : []),
    ],
    workout_exercises: [
      ...latest.workout_exercises.filter(
        (link) => !droppedLinkIds.has(link.id),
      ),
      ...previewLinks,
    ],
    sets: [
      ...latest.sets.filter(
        (set) => !droppedLinkIds.has(set.workout_exercise_id),
      ),
      ...previewSets,
    ],
  };
}

const previewAtom = atom<RecordPreview | null>(null);

/** 保存対象の記録に加え、まだ値を入力していないフォームを表示用に保持する。 */
export const recordPreviewAtom = atom((get) => {
  const preview = get(previewAtom);

  if (!preview) {
    return null;
  }

  const currentData = get(journalDataAtom);

  if (preview.base === currentData) {
    return preview;
  }

  // 別日のスライス読み込みで参照だけが変わった場合は、対象日の未入力フォームを保ったまま最新ベースへ載せ替える。
  if (
    !get(journalDirtyAtom) &&
    preview.baseRevision === get(journalRevisionAtom) &&
    hasSameDaySlice(preview.base, currentData, preview.date)
  ) {
    const merged = overlayDaySlice(currentData, preview.data, preview.date);

    return {
      ...preview,
      data: merged,
      historySource: merged,
      base: currentData,
    };
  }

  // 復元や再読み込みで記録が置き換わったら、古い表示を次の編集に使わない。
  return null;
});

/** 入力前の種目とセットを表示し、新規登録の場合は種目マスターだけを保存対象にする。 */
export const stageRecordAtom = atom(
  null,
  (
    get,
    set,
    date: string,
    change: Parameters<UpdateJournal>[0],
    register = false,
  ) => {
    const preview = get(recordPreviewAtom);
    const source = preview?.date === date ? preview.data : get(journalDataAtom);
    const draft = draftState(source, change);

    if (register) {
      set(updateJournalAtom, (data) => {
        const registered = new Set(data.exercises.map(({ id }) => id));

        data.exercises.push(
          ...draft.exercises.filter(({ id }) => !registered.has(id)),
        );
      });
    }

    set(previewAtom, {
      date,
      data: draft,
      historySource: draft,
      base: get(journalDataAtom),
      baseRevision: get(journalRevisionAtom),
    });
  },
);

export const updateRecordAtom = atom(
  null,
  (get, set, date: string, change: Parameters<UpdateJournal>[0]) => {
    const data = get(journalDataAtom);
    const preview = get(recordPreviewAtom);
    const before = preview?.date === date ? preview.data : data;
    const draft = draftState(before, (editable) => {
      change(editable);
      markEditedSets(before, editable);
    });

    set(replaceRecordAtom, withoutNewEmptyRecords(data, draft));
    set(previewAtom, {
      date,
      data: draft,
      historySource: draft,
      base: get(journalDataAtom),
      baseRevision: get(journalRevisionAtom),
    });
  },
);

/** 当日のメモだけを更新し、セット配列と過去記録の索引参照を保つ。 */
export const updateWorkoutNotesAtom = atom(
  null,
  (get, set, date: string, workoutId: string, notes: string) => {
    const data = get(journalDataAtom);
    const preview = get(recordPreviewAtom);
    const active = preview?.date === date ? preview : null;
    const displayed = active?.data ?? data;
    const current = findRow(displayed, 'workouts', workoutId);

    if (!current || current.notes === notes) {
      return;
    }

    const edited = { ...current, notes, updated_at: stamp() };
    const saved = set(replaceExistingWorkoutAtom, edited);
    const next =
      saved?.previous.workouts === displayed.workouts
        ? { ...displayed, workouts: saved.next.workouts }
        : replaceRow(displayed, 'workouts', edited)!;

    if (!saved) {
      set(replaceRecordAtom, withoutNewEmptyRecords(data, next));
    }

    set(previewAtom, {
      date,
      data: next,
      historySource: active?.historySource ?? displayed,
      base: get(journalDataAtom),
      baseRevision: get(journalRevisionAtom),
    });
  },
);

/** セットの値だけを更新し、過去の記録の索引に使う参照を保つ。 */
export const updateSetAtom = atom(
  null,
  (
    get,
    set,
    date: string,
    row: SetData,
    values: Partial<SetData>,
    exercise: ExerciseRecord,
  ) => {
    const data = get(journalDataAtom);
    const preview = get(recordPreviewAtom);
    const active = preview?.date === date ? preview : null;
    const displayed = active?.data ?? data;
    const current = findSet(displayed, row.id);

    if (!current) {
      return;
    }

    const edited = {
      ...current,
      ...normalizeSetValues(values),
      id: current.id,
      workout_exercise_id: current.workout_exercise_id,
      set_index: current.set_index,
      created_at: current.created_at,
      updated_at: stamp(),
    };

    edited.is_completed = isSetRecorded(edited, exercise);
    const saved = set(replaceExistingSetAtom, edited);

    const next =
      saved?.previous.sets === displayed.sets
        ? { ...displayed, sets: saved.next.sets }
        : replaceSet(displayed, edited)!;

    if (!saved) {
      set(replaceRecordAtom, withoutNewEmptyRecords(data, next));
    }

    set(previewAtom, {
      date,
      data: next,
      historySource: active?.historySource ?? displayed,
      base: get(journalDataAtom),
      baseRevision: get(journalRevisionAtom),
    });
  },
);

export const clearRecordPreviewAtom = atom(null, (_get, set) => {
  set(previewAtom, null);
});
