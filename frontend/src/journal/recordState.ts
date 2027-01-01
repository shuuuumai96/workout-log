import type {
  AppState,
  ExerciseRecord,
  SetData,
} from '../../../shared/schemas';
import { INCLINE_UNITS, SET_TYPES } from '../../../shared/setFields';
import { DEFAULT_REST_SECONDS } from '../../../shared/domain';
import { readExerciseRestSeconds } from '../../../shared/exerciseRest';
import { identity, stamp } from '../lib/identity';

export function freshSet(link: string, index: number): SetData {
  return {
    ...identity(),
    workout_exercise_id: link,
    set_index: index,
    weight_kg: null,
    reps: null,
    assistance_kg: null,
    rir: null,
    set_type: SET_TYPES.NORMAL,
    is_completed: false,
    duration_seconds: null,
    distance_km: null,
    incline_value: null,
    incline_unit: INCLINE_UNITS.PERCENT,
    notes: '',
  };
}

/** 前回値の転記で引き継ぐ計測値だけを抜き出し、メモや識別子は上書きしない。 */
export function copyableSetValues(source: SetData): Partial<SetData> {
  return {
    weight_kg: source.weight_kg,
    reps: source.reps,
    assistance_kg: source.assistance_kg,
    rir: source.rir,
    set_type: source.set_type,
    duration_seconds: source.duration_seconds,
    distance_km: source.distance_km,
    incline_value: source.incline_value,
    incline_unit: source.incline_unit,
  };
}

export function clonedSet(
  link: string,
  index: number,
  source: SetData,
): SetData {
  return {
    ...source,
    ...identity(),
    workout_exercise_id: link,
    set_index: index,
    is_completed: false,
    notes: '',
  };
}

type SessionAppendItem = {
  exerciseId: string;
  setCount: number;
  notes?: string;
};

function clampSetCount(count: number): number {
  return Number.isFinite(count) ? Math.max(1, Math.round(count)) : 1;
}

/**
 * 指定日のセッション末尾へ複数種目と初期セットを一括追加する共通実装。
 * 種目存在チェック・セッション確保・連番採番・種目別休憩時間解決・セット数クランプを一箇所で保証する。
 */
function appendExercisesToDate(
  draft: AppState,
  date: string,
  items: readonly SessionAppendItem[],
): string | undefined {
  const exerciseIds = new Set(draft.exercises.map((row) => row.id));
  const validItems = items.filter((item) => exerciseIds.has(item.exerciseId));

  if (validItems.length === 0) {
    return undefined;
  }

  let session = draft.workouts.find((x) => x.local_date === date);

  if (!session) {
    session = { ...identity(), local_date: date, notes: '' };
    draft.workouts.push(session);
  }

  const sessionId = session.id;
  let orderIndex = draft.workout_exercises.reduce(
    (last, link) =>
      link.session_id === sessionId ? Math.max(last, link.order_index) : last,
    -1,
  );
  let firstLinkId: string | undefined;

  for (const item of validItems) {
    orderIndex += 1;
    const link = {
      ...identity(),
      session_id: sessionId,
      exercise_id: item.exerciseId,
      order_index: orderIndex,
      rest_seconds:
        readExerciseRestSeconds(draft.settings, item.exerciseId) ??
        DEFAULT_REST_SECONDS,
      notes: item.notes ?? '',
    };

    firstLinkId ??= link.id;
    draft.workout_exercises.push(link);
    const setCount = clampSetCount(item.setCount);

    for (let index = 0; index < setCount; index += 1) {
      draft.sets.push(freshSet(link.id, index));
    }
  }

  return firstLinkId;
}

export function addToDate(
  draft: AppState,
  exercise: ExerciseRecord,
  date: string,
) {
  return (
    appendExercisesToDate(draft, date, [
      { exerciseId: exercise.id, setCount: 1 },
    ]) ?? ''
  );
}

/** テンプレートの全種目を指定日の記録末尾へ一括追加し、先頭の種目IDを返す。 */
export function applyTemplateToDate(
  draft: AppState,
  templateId: string,
  date: string,
): string | undefined {
  const items = draft.template_exercises
    .filter((item) => item.template_id === templateId)
    .sort((a, b) => a.order_index - b.order_index)
    .map((item) => ({
      exerciseId: item.exercise_id,
      setCount: item.target_sets,
      notes: item.notes,
    }));

  return appendExercisesToDate(draft, date, items);
}

export type DayMenuCopyEntry = {
  exerciseId: string;
  setCount: number;
};

/** 過去の特定日の種目構成（種目順とセット枠数）を指定日の記録末尾へ追加し、先頭の種目IDを返す。 */
export function copyDayMenuToDate(
  draft: AppState,
  entries: readonly DayMenuCopyEntry[],
  date: string,
): string | undefined {
  return appendExercisesToDate(draft, date, entries);
}

export type TemplateExerciseDraft = {
  exercise_id: string;
  target_sets: number;
  target_reps: number;
  notes: string;
};

type TemplateUpsertInput = {
  id?: string;
  name: string;
  description: string;
  exercises: readonly TemplateExerciseDraft[];
};

const TEMPLATE_UPSERT_STRATEGIES: Record<
  'update' | 'create',
  (
    draft: AppState,
    existing: AppState['workout_templates'][number] | undefined,
    name: string,
    description: string,
  ) => string
> = {
  update: (draft, existing, name, description) => {
    const target = existing!;

    target.name = name;
    target.description = description;
    target.updated_at = stamp();
    draft.template_exercises = draft.template_exercises.filter(
      (row) => row.template_id !== target.id,
    );

    return target.id;
  },
  create: (draft, _existing, name, description) => {
    const created = { ...identity(), name, description };

    draft.workout_templates.push(created);

    return created.id;
  },
};

/** テンプレートを新規作成または更新する。 */
export function saveTemplate(
  draft: AppState,
  input: TemplateUpsertInput,
): string {
  const existing = input.id
    ? draft.workout_templates.find((row) => row.id === input.id)
    : undefined;
  const strategy = TEMPLATE_UPSERT_STRATEGIES[existing ? 'update' : 'create'];
  const templateId = strategy(
    draft,
    existing,
    input.name.trim(),
    input.description.trim(),
  );

  input.exercises.forEach((item, index) => {
    draft.template_exercises.push({
      id: identity().id,
      template_id: templateId,
      exercise_id: item.exercise_id,
      order_index: index,
      target_sets: Math.max(1, Math.round(item.target_sets)),
      target_reps: Math.max(0, Math.round(item.target_reps)),
      notes: item.notes,
    });
  });

  return templateId;
}

/** 指定セッションの種目構成をそのままテンプレートとして保存する。 */
export function saveSessionAsTemplate(
  draft: AppState,
  sessionId: string,
  name: string,
  description = '',
): string | undefined {
  const links = draft.workout_exercises
    .filter((row) => row.session_id === sessionId)
    .sort((a, b) => a.order_index - b.order_index);

  if (links.length === 0) {
    return undefined;
  }

  const exercises: TemplateExerciseDraft[] = links.map((link) => {
    const linkSets = draft.sets
      .filter((set) => set.workout_exercise_id === link.id)
      .sort((a, b) => a.set_index - b.set_index);
    const firstReps =
      linkSets.find((set) => set.reps !== null && set.reps > 0)?.reps ?? 0;

    return {
      exercise_id: link.exercise_id,
      target_sets: Math.max(1, linkSets.length),
      target_reps: firstReps,
      notes: link.notes,
    };
  });

  return saveTemplate(draft, { name, description, exercises });
}

export type DeletedTemplateSnapshot = {
  template: AppState['workout_templates'][number];
  items: AppState['template_exercises'];
  index: number;
};

/** テンプレートと紐づく種目明細の復元用スナップショットを採取する。 */
export function captureTemplateSnapshot(
  state: AppState,
  templateId: string,
): DeletedTemplateSnapshot | null {
  const index = state.workout_templates.findIndex(
    (row) => row.id === templateId,
  );

  if (index < 0) {
    return null;
  }

  const template = { ...state.workout_templates[index] };
  const items = state.template_exercises
    .filter((row) => row.template_id === templateId)
    .sort((a, b) => a.order_index - b.order_index)
    .map((row) => ({ ...row }));

  return { template, items, index };
}

/** テンプレートと紐づく種目明細を削除する。 */
export function deleteTemplate(draft: AppState, templateId: string) {
  draft.workout_templates = draft.workout_templates.filter(
    (row) => row.id !== templateId,
  );
  draft.template_exercises = draft.template_exercises.filter(
    (row) => row.template_id !== templateId,
  );
}

/** 削除直後のテンプレートと紐づく種目明細を元の位置へ冪等に復元する。 */
export function restoreDeletedTemplate(
  draft: AppState,
  snapshot: DeletedTemplateSnapshot,
): boolean {
  if (draft.workout_templates.some((row) => row.id === snapshot.template.id)) {
    return false;
  }

  const insertAt = Math.max(
    0,
    Math.min(snapshot.index, draft.workout_templates.length),
  );

  draft.workout_templates.splice(insertAt, 0, { ...snapshot.template });

  const exerciseIds = new Set(draft.exercises.map((row) => row.id));
  const existingItemIds = new Set(
    draft.template_exercises.map((row) => row.id),
  );
  const restoredItems = [...snapshot.items]
    .filter(
      (row) => exerciseIds.has(row.exercise_id) && !existingItemIds.has(row.id),
    )
    .sort((a, b) => a.order_index - b.order_index)
    .map((row, index) => ({ ...row, order_index: index }));

  draft.template_exercises.push(...restoredItems);

  return true;
}

/**
 * 指定日の記録で種目を選ぶ。
 * 末尾が同じ種目で未完了セットがあるときだけ既存の枠を開き、それ以外は末尾に新しい枠を追加する。
 */
export function selectExerciseOnDate(
  draft: AppState,
  exercise: ExerciseRecord,
  date: string,
) {
  const session = draft.workouts.find((row) => row.local_date === date);

  if (session) {
    const lastLink = draft.workout_exercises
      .filter((link) => link.session_id === session.id)
      .reduce<AppState['workout_exercises'][number] | undefined>(
        (last, link) =>
          !last || link.order_index >= last.order_index ? link : last,
        undefined,
      );

    if (lastLink?.exercise_id === exercise.id) {
      const sets = draft.sets.filter(
        (set) => set.workout_exercise_id === lastLink.id,
      );

      if (sets.length === 0 || sets.some((set) => !set.is_completed)) {
        return lastLink.id;
      }
    }
  }

  return addToDate(draft, exercise, date);
}
