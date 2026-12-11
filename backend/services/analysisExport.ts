import {
  ANALYSIS_DEFAULTS,
  ANALYSIS_FORMAT,
  ANALYSIS_SCHEMA_VERSION,
  ANALYSIS_SET_FIELDS,
  ANALYSIS_SET_ROW_RULE,
  type AnalysisExport,
} from '../../shared/analysisExport.js';
import type { TrackingType } from '../../shared/exerciseRules.js';
import type { AppState, ExportPeriod, SetData } from '../../shared/schemas.js';
import { groupBy } from '../../shared/recordIndex.js';
import { DomainError } from '../errors.js';

type SetField = (typeof ANALYSIS_SET_FIELDS)[number];

const SET_FIELDS_BY_TRACKING_TYPE = {
  strength: [
    'weight_kg',
    'reps',
    'assistance_kg',
    'notes',
    'rir',
    'set_type',
    'is_completed',
  ],
  cardio: [
    'duration_seconds',
    'distance_km',
    'incline_value',
    'incline_unit',
    'notes',
    'set_type',
    'is_completed',
  ],
} satisfies Record<TrackingType, readonly SetField[]>;

function hasNonDefaultValue(set: SetData, field: SetField) {
  return set[field] !== ANALYSIS_DEFAULTS.set[field];
}

function setFieldsFor(
  baseFields: readonly SetField[],
  sets: readonly SetData[],
) {
  const extraFields = ANALYSIS_SET_FIELDS.filter(
    (field) =>
      !baseFields.includes(field) &&
      sets.some((set) => hasNonDefaultValue(set, field)),
  );

  return [...baseFields, ...extraFields];
}

function encodeSetRow(set: SetData, fields: readonly SetField[]) {
  let length = fields.length;

  while (length > 0 && !hasNonDefaultValue(set, fields[length - 1])) {
    length -= 1;
  }

  return [set.set_index, ...fields.slice(0, length).map((field) => set[field])];
}

export function createAnalysisExport(
  data: AppState,
  period: typeof ExportPeriod.static,
): typeof AnalysisExport.static {
  const { start, end } = period;

  if (start && end && start > end) {
    throw new DomainError('終了日は開始日以降を指定してください。');
  }

  const workouts = data.workouts
    .filter(
      ({ local_date }) =>
        (!start || local_date >= start) && (!end || local_date <= end),
    )
    .sort(
      (a, b) =>
        a.local_date.localeCompare(b.local_date) ||
        a.created_at.localeCompare(b.created_at),
    );
  const workoutIds = new Set(workouts.map(({ id }) => id));
  const workoutExercises = data.workout_exercises.filter(({ session_id }) =>
    workoutIds.has(session_id),
  );
  const referencedExerciseIds = new Set(
    workoutExercises.map(({ exercise_id }) => exercise_id),
  );
  const exercises = data.exercises.filter(({ id }) =>
    referencedExerciseIds.has(id),
  );
  const catalogById = new Map(
    exercises.map((exercise, catalogId) => [
      exercise.id,
      {
        exercise_id: catalogId,
        name: exercise.name,
        muscle_group: exercise.muscle_group,
        equipment: exercise.equipment,
        tracking_type: exercise.tracking_type,
        uses_assistance: exercise.uses_assistance,
      },
    ]),
  );
  const workoutExerciseIds = new Set(workoutExercises.map(({ id }) => id));
  const setsByEntry = groupBy(
    data.sets.filter(({ workout_exercise_id }) =>
      workoutExerciseIds.has(workout_exercise_id),
    ),
    (set) => set.workout_exercise_id,
  );
  const entries = workoutExercises.map((entry) => {
    const exercise = catalogById.get(entry.exercise_id);

    if (!exercise) {
      throw new Error('分析用エクスポートで種目の参照が見つかりません。');
    }

    return { entry, exercise, sets: setsByEntry.get(entry.id) ?? [] };
  });
  const entriesByTrackingType = groupBy(
    entries,
    ({ exercise }) => exercise.tracking_type,
  );
  const entriesBySession = groupBy(entries, ({ entry }) => entry.session_id);
  const setFields = {
    strength: setFieldsFor(
      SET_FIELDS_BY_TRACKING_TYPE.strength,
      (entriesByTrackingType.get('strength') ?? []).flatMap(({ sets }) => sets),
    ),
    cardio: setFieldsFor(
      SET_FIELDS_BY_TRACKING_TYPE.cardio,
      (entriesByTrackingType.get('cardio') ?? []).flatMap(({ sets }) => sets),
    ),
  };

  const encodeEntry = ({
    entry,
    exercise,
    sets,
  }: (typeof entries)[number]) => ({
    exercise_id: exercise.exercise_id,
    order_index: entry.order_index,
    ...(entry.notes !== ANALYSIS_DEFAULTS.notes ? { notes: entry.notes } : {}),
    ...(entry.rest_seconds !== ANALYSIS_DEFAULTS.rest_seconds
      ? { rest_seconds: entry.rest_seconds }
      : {}),
    sets: sets
      .sort((a, b) => a.set_index - b.set_index)
      .map((set) => encodeSetRow(set, setFields[exercise.tracking_type])),
  });

  return {
    format: ANALYSIS_FORMAT,
    schema_version: ANALYSIS_SCHEMA_VERSION,
    ...(start !== undefined || end !== undefined ? { period } : {}),
    exercise_catalog: [...catalogById.values()],
    defaults: { ...ANALYSIS_DEFAULTS, set: { ...ANALYSIS_DEFAULTS.set } },
    set_columns: {
      strength: ['set_index', ...setFields.strength],
      cardio: ['set_index', ...setFields.cardio],
    },
    set_row_rule: ANALYSIS_SET_ROW_RULE,
    sessions: workouts.map(({ id, local_date, notes }) => ({
      local_date,
      ...(notes !== ANALYSIS_DEFAULTS.notes ? { notes } : {}),
      exercises: (entriesBySession.get(id) ?? [])
        .sort((a, b) => a.entry.order_index - b.entry.order_index)
        .map(encodeEntry),
    })),
  };
}
