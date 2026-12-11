import { Type as T, type Static } from '@sinclair/typebox';
import { INCLINE_UNITS, SET_TYPES } from './setFields.js';
import { DEFAULT_REST_SECONDS } from './domain.js';
import {
  Exercise,
  ExportPeriod,
  SetRecord,
  Workout,
  WorkoutExercise,
} from './schemas.js';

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
