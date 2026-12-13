import { Type as T, type Static } from '@sinclair/typebox';
import { EQUIPMENT, TRACKING_TYPES } from './exerciseRules.js';
import {
  INCLINE_UNITS,
  REST_SECONDS,
  SET_FIELDS,
  SET_TYPES,
  TEXT_MAX_LENGTH,
  type SetField,
} from './setFields.js';

export { TEXT_MAX_LENGTH };

const text = T.String({ maxLength: TEXT_MAX_LENGTH });
const SETTING_KEY_MAX_LENGTH = 120;
const safeSettingKey = '^(?!__proto__(?![\\s\\S]))';
// AjvはUnicodeモードで、TypeBoxのValue.Checkは通常の正規表現で検証する。
const surrogatePair = '[\\uD800-\\uDBFF][\\uDC00-\\uDFFF]';
const settingKey = T.String({
  pattern: `${safeSettingKey}(?:${surrogatePair}|(?!${surrogatePair})[\\s\\S]){0,${SETTING_KEY_MAX_LENGTH}}(?![\\s\\S])`,
});
const nullableSetField = (field: SetField) => {
  const { maximum, integer } = SET_FIELDS[field];
  const limits = { minimum: 0, maximum };

  return T.Union([integer ? T.Integer(limits) : T.Number(limits), T.Null()]);
};

export const Id = T.String({ format: 'uuid' });

export const Params = T.Object({ id: Id });

export const SettingsMap = T.Record(settingKey, text, {
  additionalProperties: false,
});

export const Exercise = T.Object(
  {
    id: Id,
    name: T.String({ minLength: 1, maxLength: 120 }),
    muscle_group: T.String({ minLength: 1, maxLength: 40 }),
    equipment: T.Union(
      [
        'barbell',
        'dumbbell',
        'smith_machine',
        'machine',
        'cable',
        EQUIPMENT.BODYWEIGHT,
        EQUIPMENT.ASSISTED,
        EQUIPMENT.CARDIO,
      ].map((x) => T.Literal(x)),
    ),
    tracking_type: T.Union(TRACKING_TYPES.map((type) => T.Literal(type))),
    uses_assistance: T.Boolean(),
    is_favorite: T.Boolean(),
    is_archived: T.Boolean(),
    created_at: T.String(),
    updated_at: T.String(),
  },
  { additionalProperties: false },
);

export const SetRecord = T.Object(
  {
    id: Id,
    workout_exercise_id: Id,
    set_index: T.Integer({ minimum: 0 }),
    weight_kg: nullableSetField('weight_kg'),
    reps: nullableSetField('reps'),
    assistance_kg: nullableSetField('assistance_kg'),
    rir: nullableSetField('rir'),
    set_type: T.Union(Object.values(SET_TYPES).map((type) => T.Literal(type))),
    is_completed: T.Boolean(),
    duration_seconds: nullableSetField('duration_seconds'),
    distance_km: nullableSetField('distance_km'),
    incline_value: nullableSetField('incline_value'),
    incline_unit: T.Union(
      Object.values(INCLINE_UNITS).map((unit) => T.Literal(unit)),
    ),
    notes: text,
    created_at: T.String(),
    updated_at: T.String(),
  },
  { additionalProperties: false },
);

export const WorkoutExercise = T.Object(
  {
    id: Id,
    session_id: Id,
    exercise_id: Id,
    order_index: T.Integer({ minimum: 0 }),
    rest_seconds: T.Integer(REST_SECONDS),
    notes: text,
    created_at: T.String(),
    updated_at: T.String(),
  },
  { additionalProperties: false },
);

export const Workout = T.Object(
  {
    id: Id,
    local_date: T.String({ format: 'date' }),
    notes: text,
    created_at: T.String(),
    updated_at: T.String(),
  },
  { additionalProperties: false },
);

export const Template = T.Object(
  {
    id: Id,
    name: text,
    description: text,
    created_at: T.String(),
    updated_at: T.String(),
  },
  { additionalProperties: false },
);

export const TemplateExercise = T.Object(
  {
    id: Id,
    template_id: Id,
    exercise_id: Id,
    order_index: T.Integer({ minimum: 0 }),
    target_sets: T.Integer({ minimum: 0 }),
    target_reps: T.Integer({ minimum: 0 }),
    notes: text,
  },
  { additionalProperties: false },
);

const RECORD_COLLECTIONS = {
  exercises: T.Array(Exercise),
  workouts: T.Array(Workout),
  workout_exercises: T.Array(WorkoutExercise),
  sets: T.Array(SetRecord),
  workout_templates: T.Array(Template),
  template_exercises: T.Array(TemplateExercise),
};

export type RecordCollection = keyof typeof RECORD_COLLECTIONS;

export const State = T.Object(
  {
    ...RECORD_COLLECTIONS,
    settings: SettingsMap,
  },
  { additionalProperties: false },
);

export const JournalChanges = T.Object(
  { before: State, after: State },
  { additionalProperties: false },
);

export const MutationRequest = T.Object(
  {
    mutation_id: Id,
    before: State,
    after: State,
  },
  { additionalProperties: false },
);

export const MutationInspectRequest = T.Object(
  {
    exercises: T.Array(Id),
    workouts: T.Array(Id),
    workout_exercises: T.Array(Id),
    sets: T.Array(Id),
    workout_templates: T.Array(Id),
    template_exercises: T.Array(Id),
    settings: T.Array(settingKey),
    dates: T.Array(T.String({ format: 'date' })),
  },
  { additionalProperties: false },
);

export const ScopedSnapshotResponse = T.Object(
  {
    revision: T.Integer({ minimum: 0 }),
    current: State,
  },
  { additionalProperties: false },
);

export const BootstrapResponse = T.Object(
  {
    revision: T.Integer({ minimum: 0 }),
    exercises: T.Array(Exercise),
    workout_templates: T.Array(Template),
    template_exercises: T.Array(TemplateExercise),
    settings: SettingsMap,
  },
  { additionalProperties: false },
);

export const HomeDaySummary = T.Object(
  {
    date: T.String({ format: 'date' }),
    names: T.Array(T.String()),
    exerciseCount: T.Integer({ minimum: 0 }),
    completed: T.Integer({ minimum: 0 }),
    total: T.Integer({ minimum: 0 }),
    notes: text,
  },
  { additionalProperties: false },
);

export const HomeMetricPoint = T.Object(
  {
    date: T.String({ format: 'date' }),
    volume: T.Number({ minimum: 0 }),
    duration_seconds: T.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

export const HomeOverviewResponse = T.Object(
  {
    revision: T.Integer({ minimum: 0 }),
    completedDaysCount: T.Integer({ minimum: 0 }),
    currentMonthDaysCount: T.Integer({ minimum: 0 }),
    displayedMonthDaysCount: T.Integer({ minimum: 0 }),
    monthSummaries: T.Array(HomeDaySummary),
    recent: T.Array(HomeDaySummary),
    today: T.Union([HomeDaySummary, T.Null()]),
    volume: T.Number({ minimum: 0 }),
    cardioSeconds: T.Integer({ minimum: 0 }),
    week: T.Array(HomeMetricPoint),
    totals: T.Array(HomeMetricPoint),
  },
  { additionalProperties: false },
);

export const ExercisePreviousContext = T.Object(
  {
    exercise_id: Id,
    previousDate: T.Union([T.String({ format: 'date' }), T.Null()]),
    links: T.Array(WorkoutExercise),
    sets: T.Array(SetRecord),
    previousMaximum: T.Union([T.Number({ minimum: 0 }), T.Null()]),
  },
  { additionalProperties: false },
);

export const RecordDayResponse = T.Object(
  {
    revision: T.Integer({ minimum: 0 }),
    date: T.String({ format: 'date' }),
    workout: T.Union([Workout, T.Null()]),
    workout_exercises: T.Array(WorkoutExercise),
    sets: T.Array(SetRecord),
    previous: T.Array(ExercisePreviousContext),
    lastUsed: T.Record(T.String(), T.String({ format: 'date' })),
  },
  { additionalProperties: false },
);

export const WorkoutCalendarDay = T.Object(
  {
    date: T.String({ format: 'date' }),
    workout_id: Id,
    exerciseCount: T.Integer({ minimum: 0 }),
    setCount: T.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

export const WorkoutCalendarResponse = T.Object(
  {
    month: T.String({ pattern: '^\\d{4}-\\d{2}$' }),
    recordedDates: T.Array(T.String({ format: 'date' })),
    days: T.Array(WorkoutCalendarDay),
  },
  { additionalProperties: false },
);

export const HistoryPreviousLink = T.Object(
  {
    linkId: Id,
    date: T.String({ format: 'date' }),
  },
  { additionalProperties: false },
);

export const HistoryPageResponse = T.Object(
  {
    revision: T.Integer({ minimum: 0 }),
    totalRecordedDays: T.Integer({ minimum: 0 }),
    dates: T.Array(T.String({ format: 'date' })),
    nextCursor: T.Union([T.String({ format: 'date' }), T.Null()]),
    workouts: T.Array(Workout),
    workout_exercises: T.Array(WorkoutExercise),
    sets: T.Array(SetRecord),
    previousByLink: T.Record(T.String(), HistoryPreviousLink),
  },
  { additionalProperties: false },
);

export const BACKUP_SCHEMA_VERSION = 1;

export const Backup = T.Object(
  {
    schema_version: T.Literal(BACKUP_SCHEMA_VERSION),
    application_version: T.String(),
    exported_at: T.String(),
    data: State,
  },
  { additionalProperties: false },
);

export const ExportPeriod = T.Object({
  start: T.Optional(T.String({ format: 'date' })),
  end: T.Optional(T.String({ format: 'date' })),
});

export const BackupImport = T.Object({
  backup: Backup,
  confirm: T.Boolean(),
  revision: T.Integer(),
});

export const BackupImportCounts = T.Object(
  {
    exercises: T.Integer({ minimum: 0 }),
    workouts: T.Integer({ minimum: 0 }),
    workout_exercises: T.Integer({ minimum: 0 }),
    sets: T.Integer({ minimum: 0 }),
    workout_templates: T.Integer({ minimum: 0 }),
    template_exercises: T.Integer({ minimum: 0 }),
    settings: T.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

export const BackupImportResponse = T.Object(
  {
    counts: BackupImportCounts,
    revision: T.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

export const AnalyticsSummaryRowSchema = T.Object(
  {
    date: T.String({ format: 'date' }),
    volume: T.Number({ minimum: 0 }),
    max_weight: T.Number({ minimum: 0 }),
    estimated_1rm: T.Number({ minimum: 0 }),
    reps: T.Integer({ minimum: 0 }),
    sets: T.Integer({ minimum: 0 }),
    distance_km: T.Number({ minimum: 0 }),
    duration_seconds: T.Integer({ minimum: 0 }),
    training_days: T.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

export const AnalyticsSummaryResponse = T.Array(AnalyticsSummaryRowSchema);

export const AnalyticsDailyPoint = T.Object(
  {
    date: T.String({ format: 'date' }),
    sets: T.Integer({ minimum: 0 }),
    strength_sets: T.Integer({ minimum: 0 }),
    cardio_sets: T.Integer({ minimum: 0 }),
    volume: T.Number({ minimum: 0 }),
    reps: T.Integer({ minimum: 0 }),
    distance_km: T.Number({ minimum: 0 }),
    duration_seconds: T.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

export const AnalyticsMuscleSummary = T.Object(
  {
    muscle_group: T.String({ minLength: 1, maxLength: 40 }),
    sets: T.Integer({ minimum: 0 }),
    volume: T.Number({ minimum: 0 }),
    duration_seconds: T.Integer({ minimum: 0 }),
    distance_km: T.Number({ minimum: 0 }),
    exercise_count: T.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

export const AnalyticsExerciseHighlight = T.Object(
  {
    exercise_id: Id,
    days: T.Integer({ minimum: 0 }),
    sets: T.Integer({ minimum: 0 }),
    volume: T.Number({ minimum: 0 }),
    max_weight: T.Number({ minimum: 0 }),
    estimated_1rm: T.Number({ minimum: 0 }),
    reps: T.Integer({ minimum: 0 }),
    distance_km: T.Number({ minimum: 0 }),
    duration_seconds: T.Integer({ minimum: 0 }),
    last_date: T.String({ format: 'date' }),
  },
  { additionalProperties: false },
);

export const AnalyticsActiveExercise = T.Object(
  {
    exercise_id: Id,
    last_date: T.String({ format: 'date' }),
    total_days: T.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

export const AnalyticsOverviewResponse = T.Object(
  {
    revision: T.Integer({ minimum: 0 }),
    daily: T.Array(AnalyticsDailyPoint),
    muscles: T.Array(AnalyticsMuscleSummary),
    exercises: T.Array(AnalyticsExerciseHighlight),
    active_exercises: T.Array(AnalyticsActiveExercise),
  },
  { additionalProperties: false },
);

export const AnalyticsPerformedSet = T.Object(
  {
    weight_kg: nullableSetField('weight_kg'),
    reps: nullableSetField('reps'),
    assistance_kg: nullableSetField('assistance_kg'),
    rir: nullableSetField('rir'),
    duration_seconds: nullableSetField('duration_seconds'),
    distance_km: nullableSetField('distance_km'),
    set_type: T.Union(Object.values(SET_TYPES).map((type) => T.Literal(type))),
  },
  { additionalProperties: false },
);

export const AnalyticsExerciseSession = T.Object(
  {
    date: T.String({ format: 'date' }),
    sets: T.Integer({ minimum: 0 }),
    volume: T.Number({ minimum: 0 }),
    max_weight: T.Number({ minimum: 0 }),
    estimated_1rm: T.Number({ minimum: 0 }),
    max_reps: T.Integer({ minimum: 0 }),
    reps: T.Integer({ minimum: 0 }),
    min_assistance_kg: T.Union([T.Number({ minimum: 0 }), T.Null()]),
    distance_km: T.Number({ minimum: 0 }),
    duration_seconds: T.Integer({ minimum: 0 }),
    best_1rm_set: T.Union([AnalyticsPerformedSet, T.Null()]),
    best_weight_set: T.Union([AnalyticsPerformedSet, T.Null()]),
    performed_sets: T.Array(AnalyticsPerformedSet),
  },
  { additionalProperties: false },
);

export const AnalyticsExerciseDetailResponse = T.Object(
  {
    revision: T.Integer({ minimum: 0 }),
    exercise_id: Id,
    sessions: T.Array(AnalyticsExerciseSession),
  },
  { additionalProperties: false },
);

export type AppState = Static<typeof State>;

export type ExerciseRecord = Static<typeof Exercise>;

export type WorkoutRecord = Static<typeof Workout>;

export type WorkoutExerciseRecord = Static<typeof WorkoutExercise>;

export type SetData = Static<typeof SetRecord>;

export type TemplateRecord = Static<typeof Template>;

export type TemplateExerciseRecord = Static<typeof TemplateExercise>;

export type BootstrapData = Static<typeof BootstrapResponse>;

export type HomeDaySummaryData = Static<typeof HomeDaySummary>;

export type HomeOverviewData = Static<typeof HomeOverviewResponse>;

export type ExercisePreviousData = Static<typeof ExercisePreviousContext>;

export type RecordDayData = Static<typeof RecordDayResponse>;

export type WorkoutCalendarData = Static<typeof WorkoutCalendarResponse>;

export type HistoryPageData = Static<typeof HistoryPageResponse>;

export type MutationPayload = Static<typeof MutationRequest>;

export type MutationInspectPayload = Static<typeof MutationInspectRequest>;

export type BackupImportResult = Static<typeof BackupImportResponse>;

export type AnalyticsSummaryRow = Static<typeof AnalyticsSummaryRowSchema>;

export type AnalyticsDailyPointData = Static<typeof AnalyticsDailyPoint>;

export type AnalyticsMuscleSummaryData = Static<typeof AnalyticsMuscleSummary>;

export type AnalyticsExerciseHighlightData = Static<
  typeof AnalyticsExerciseHighlight
>;

export type AnalyticsActiveExerciseData = Static<
  typeof AnalyticsActiveExercise
>;

export type AnalyticsOverviewData = Static<typeof AnalyticsOverviewResponse>;

export type AnalyticsPerformedSetData = Static<typeof AnalyticsPerformedSet>;

export type AnalyticsExerciseSessionData = Static<
  typeof AnalyticsExerciseSession
>;

export type AnalyticsExerciseDetailData = Static<
  typeof AnalyticsExerciseDetailResponse
>;
