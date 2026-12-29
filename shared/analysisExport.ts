import { Type as T, type Static } from '@sinclair/typebox';
import { DEFAULT_REST_SECONDS } from './domain.js';
import type { TrackingType } from './exerciseRules.js';
import { groupBy } from './recordIndex.js';
import {
  Exercise,
  ExportPeriod,
  SetRecord,
  Workout,
  WorkoutExercise,
  type AppState,
  type SetData,
} from './schemas.js';
import { INCLINE_UNITS, SET_TYPES } from './setFields.js';

export const ANALYSIS_FORMAT = 'workout-log-analysis';

export const ANALYSIS_SCHEMA_VERSION = 2;

type AnalysisSetDefaults = Omit<
  Static<typeof SetRecord>,
  'id' | 'workout_exercise_id' | 'created_at' | 'updated_at' | 'set_index'
>;

/** 省略された値を復元するため、既定値をファイルに含める。 */
export const ANALYSIS_DEFAULTS = {
  notes: '',
  rest_seconds: DEFAULT_REST_SECONDS,
  set: {
    weight_kg: null,
    reps: null,
    assistance_kg: null,
    rir: null,
    set_type: SET_TYPES.NORMAL,
    is_completed: true,
    duration_seconds: null,
    distance_km: null,
    incline_value: null,
    incline_unit: INCLINE_UNITS.PERCENT,
    notes: '',
  } satisfies AnalysisSetDefaults,
} as const;

export const ANALYSIS_SET_FIELDS = Object.keys(
  ANALYSIS_DEFAULTS.set,
) as (keyof AnalysisSetDefaults)[];

export const ANALYSIS_SET_ROW_RULE =
  'Use exercise_catalog.tracking_type to select set_columns. Fill omitted columns and trailing cells from defaults.set. Present cells, including null, are literal.';

const analysisRowLength = {
  minItems: 1,
  maxItems: 1 + ANALYSIS_SET_FIELDS.length,
};
const analysisExerciseId = T.Integer({
  minimum: 0,
  description: 'ファイル内の種目カタログを参照する番号',
});

const analysisCatalogEntry = T.Composite([
  T.Object({ exercise_id: analysisExerciseId }),
  T.Pick(Exercise, [
    'name',
    'muscle_group',
    'equipment',
    'tracking_type',
    'uses_assistance',
  ]),
  T.Object({
    setting_note: T.Optional(Exercise.properties.setting_note),
  }),
]);

const analysisSetRow = T.Array(
  T.Union([T.Number(), T.String(), T.Boolean(), T.Null()]),
  {
    ...analysisRowLength,
    description:
      '種別の set_columns 順。行末の省略値は defaults.set から復元する',
  },
);

const analysisSetColumns = T.Array(
  T.Union([
    T.Literal('set_index'),
    ...ANALYSIS_SET_FIELDS.map((key) => T.Literal(key)),
  ]),
  { ...analysisRowLength, uniqueItems: true },
);

const analysisWorkoutExercise = T.Composite([
  T.Object({ exercise_id: analysisExerciseId }),
  T.Pick(WorkoutExercise, ['order_index']),
  T.Object({
    notes: T.Optional(WorkoutExercise.properties.notes),
    rest_seconds: T.Optional(WorkoutExercise.properties.rest_seconds),
    sets: T.Array(analysisSetRow),
  }),
]);

const analysisSession = T.Object({
  local_date: Workout.properties.local_date,
  notes: T.Optional(Workout.properties.notes),
  exercises: T.Array(analysisWorkoutExercise),
});

export const AnalysisExport = T.Object({
  format: T.Literal(ANALYSIS_FORMAT),
  schema_version: T.Literal(ANALYSIS_SCHEMA_VERSION),
  period: T.Optional(ExportPeriod),
  exercise_catalog: T.Array(analysisCatalogEntry),
  defaults: T.Object({
    notes: T.Literal(ANALYSIS_DEFAULTS.notes),
    rest_seconds: T.Literal(ANALYSIS_DEFAULTS.rest_seconds),
    set: T.Pick(SetRecord, ANALYSIS_SET_FIELDS),
  }),
  set_columns: T.Object({
    strength: analysisSetColumns,
    cardio: analysisSetColumns,
  }),
  set_row_rule: T.Literal(ANALYSIS_SET_ROW_RULE),
  sessions: T.Array(analysisSession),
});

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

/** 分析用エクスポートの期間指定が不正（開始日 > 終了日）な場合の純粋エラー。 */
export class AnalysisExportPeriodError extends Error {
  constructor(message = '終了日は開始日以降を指定してください。') {
    super(message);
    this.name = 'AnalysisExportPeriodError';
  }
}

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

/** 記録状態から期間絞り込み済みの分析用JSON（v2）を生成する。入力配列は破壊しない。 */
export function createAnalysisExport(
  data: AppState,
  period: typeof ExportPeriod.static,
): typeof AnalysisExport.static {
  const { start, end } = period;

  if (start && end && start > end) {
    throw new AnalysisExportPeriodError();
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
        ...(exercise.setting_note.trim()
          ? { setting_note: exercise.setting_note }
          : {}),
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
    sets: [...sets]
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
