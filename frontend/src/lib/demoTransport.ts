import {
  ANALYSIS_DEFAULTS,
  ANALYSIS_FORMAT,
  ANALYSIS_SCHEMA_VERSION,
  ANALYSIS_SET_FIELDS,
  ANALYSIS_SET_ROW_RULE,
} from '../../../shared/analysisExport';
import {
  analytics,
  buildAnalyticsOverview,
  buildExerciseAnalyticsDetail,
} from '../../../shared/analytics';
import { API_PATHS } from '../../../shared/apiPaths';
import { localDate, OPEN_DATE_END, shiftDate } from '../../../shared/domain';
import { exerciseKind, type TrackingType } from '../../../shared/exerciseRules';
import type { ExportKind } from '../../../shared/exportFiles';
import { HTTP_STATUS } from '../../../shared/httpStatus';
import { applyJournalChanges } from '../../../shared/journalChanges';
import { hasSetInput } from '../../../shared/recordContent';
import { groupBy } from '../../../shared/recordIndex';
import {
  BACKUP_SCHEMA_VERSION,
  type AnalyticsSummaryRow,
  type AppState,
  type BackupImportResult,
  type BootstrapData,
  type ExercisePreviousData,
  type ExerciseRecord,
  type HistoryPageData,
  type HomeDaySummaryData,
  type HomeMetricPoint,
  type HomeOverviewData,
  type MutationInspectPayload,
  type MutationPayload,
  type RecordDayData,
  type SetData,
  type WorkoutCalendarData,
  type WorkoutExerciseRecord,
  type WorkoutRecord,
} from '../../../shared/schemas';
import { SET_TYPES } from '../../../shared/setFields';
import { emptyState } from '../../../shared/state';
import { normalizePatch } from '../../../shared/storagePrecision';
import { ApiError, type ApiTransport, type ConflictPayload } from './apiErrors';
import {
  loadDemoSnapshot,
  resetDemoSnapshot,
  saveDemoSnapshot,
  type DemoSnapshot,
} from './demoStore';

const OVERVIEW_DAYS = 7;
const RECENT_RECORD_LIMIT = 4;
const DEFAULT_HISTORY_LIMIT = 40;
const MAX_APPLIED_MUTATIONS = 200;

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

const appliedMutations = new Map<string, number>();

function cloneState(state: AppState): AppState {
  return structuredClone(state);
}

function parsePath(rawPath: string) {
  const [pathname, queryString = ''] = rawPath.split('?', 2);

  return {
    pathname,
    query: new URLSearchParams(queryString),
  };
}

function summarizeDay(
  workout: WorkoutRecord,
  links: WorkoutExerciseRecord[],
  setsByLink: Map<string, SetData[]>,
  exercisesById: Map<string, ExerciseRecord>,
): HomeDaySummaryData | null {
  const orderedLinks = [...links].sort((a, b) => a.order_index - b.order_index);
  const names: string[] = [];
  let exerciseCount = 0;
  let completed = 0;
  let total = 0;

  for (const link of orderedLinks) {
    const sets = (setsByLink.get(link.id) ?? []).filter(hasSetInput);
    const hasNotes = link.notes.trim().length > 0;

    if (sets.length === 0 && !hasNotes) {
      continue;
    }

    const exercise = exercisesById.get(link.exercise_id);

    if (exercise) {
      names.push(exercise.name);
    }

    exerciseCount += 1;
    total += sets.length;
    completed += sets.filter((set) => set.is_completed).length;
  }

  if (exerciseCount === 0 && workout.notes.trim().length === 0) {
    return null;
  }

  return {
    date: workout.local_date,
    names,
    exerciseCount,
    completed,
    total,
    notes: workout.notes,
  };
}

function dayMetric(
  workout: WorkoutRecord,
  links: WorkoutExerciseRecord[],
  setsByLink: Map<string, SetData[]>,
  exercisesById: Map<string, ExerciseRecord>,
): typeof HomeMetricPoint.static {
  let volume = 0;
  let durationSeconds = 0;

  for (const link of links) {
    const exercise = exercisesById.get(link.exercise_id);

    if (!exercise) {
      continue;
    }

    const kind = exerciseKind(exercise);

    for (const set of setsByLink.get(link.id) ?? []) {
      if (!set.is_completed || set.set_type === SET_TYPES.WARMUP) {
        continue;
      }

      if (kind === 'weighted') {
        volume += (set.weight_kg ?? 0) * (set.reps ?? 0);
      } else if (kind === 'cardio') {
        durationSeconds += set.duration_seconds ?? 0;
      }
    }
  }

  return {
    date: workout.local_date,
    volume,
    duration_seconds: durationSeconds,
  };
}

function buildBootstrap(snapshot: DemoSnapshot): BootstrapData {
  return {
    revision: snapshot.revision,
    exercises: snapshot.state.exercises,
    workout_templates: snapshot.state.workout_templates,
    template_exercises: snapshot.state.template_exercises,
    settings: snapshot.state.settings,
  };
}

function buildHomeOverview(
  snapshot: DemoSnapshot,
  today: string,
  month: string,
): HomeOverviewData {
  const { state, revision } = snapshot;
  const exercisesById = new Map(state.exercises.map((item) => [item.id, item]));
  const linksByWorkout = groupBy(
    state.workout_exercises,
    (item) => item.session_id,
  );
  const setsByLink = groupBy(state.sets, (item) => item.workout_exercise_id);

  const summaries: HomeDaySummaryData[] = [];
  const metricsByDate = new Map<string, typeof HomeMetricPoint.static>();

  for (const workout of state.workouts) {
    const links = linksByWorkout.get(workout.id) ?? [];
    const summary = summarizeDay(workout, links, setsByLink, exercisesById);

    if (summary) {
      summaries.push(summary);
    }

    metricsByDate.set(
      workout.local_date,
      dayMetric(workout, links, setsByLink, exercisesById),
    );
  }

  summaries.sort((a, b) => b.date.localeCompare(a.date));

  const currentMonthPrefix = today.slice(0, 7);
  const completedDays = summaries.filter((item) => item.completed > 0);
  const todaySummary = summaries.find((item) => item.date === today) ?? null;
  const todayMetric = metricsByDate.get(today) ?? {
    date: today,
    volume: 0,
    duration_seconds: 0,
  };

  const week: (typeof HomeMetricPoint.static)[] = [];

  for (let offset = OVERVIEW_DAYS - 1; offset >= 0; offset -= 1) {
    const day = shiftDate(today, -offset);

    week.push(
      metricsByDate.get(day) ?? {
        date: day,
        volume: 0,
        duration_seconds: 0,
      },
    );
  }

  const totals = [...metricsByDate.values()]
    .filter((item) => item.volume > 0 || item.duration_seconds > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  return {
    revision,
    completedDaysCount: completedDays.length,
    currentMonthDaysCount: completedDays.filter((item) =>
      item.date.startsWith(currentMonthPrefix),
    ).length,
    displayedMonthDaysCount: completedDays.filter((item) =>
      item.date.startsWith(month),
    ).length,
    monthSummaries: summaries.filter((item) => item.date.startsWith(month)),
    recent: summaries
      .filter((item) => item.date <= today)
      .slice(0, RECENT_RECORD_LIMIT),
    today: todaySummary,
    volume: todayMetric.volume,
    cardioSeconds: todayMetric.duration_seconds,
    week,
    totals,
  };
}

function buildExerciseContext(
  state: AppState,
  date: string,
  exerciseId: string,
): ExercisePreviousData {
  const workoutsById = new Map(state.workouts.map((item) => [item.id, item]));
  const setsByLink = groupBy(state.sets, (item) => item.workout_exercise_id);

  const priorLinks = state.workout_exercises
    .map((link) => ({
      link,
      workout: workoutsById.get(link.session_id),
      sets: (setsByLink.get(link.id) ?? []).filter(hasSetInput),
    }))
    .filter(
      (
        entry,
      ): entry is {
        link: WorkoutExerciseRecord;
        workout: WorkoutRecord;
        sets: SetData[];
      } =>
        Boolean(entry.workout) &&
        entry.link.exercise_id === exerciseId &&
        entry.workout!.local_date < date &&
        (entry.sets.length > 0 || entry.link.notes.trim().length > 0),
    );

  let previousMaximum: number | null = null;

  for (const entry of priorLinks) {
    for (const set of entry.sets) {
      if (
        set.is_completed &&
        set.set_type !== SET_TYPES.WARMUP &&
        set.weight_kg !== null
      ) {
        previousMaximum =
          previousMaximum === null
            ? set.weight_kg
            : Math.max(previousMaximum, set.weight_kg);
      }
    }
  }

  if (priorLinks.length === 0) {
    return {
      exercise_id: exerciseId,
      previousDate: null,
      links: [],
      sets: [],
      previousMaximum,
    };
  }

  const latestDate = priorLinks.reduce(
    (max, entry) =>
      entry.workout.local_date > max ? entry.workout.local_date : max,
    priorLinks[0].workout.local_date,
  );
  const latestEntries = priorLinks
    .filter((entry) => entry.workout.local_date === latestDate)
    .sort((a, b) => a.link.order_index - b.link.order_index);

  return {
    exercise_id: exerciseId,
    previousDate: latestDate,
    links: latestEntries.map((entry) => entry.link),
    sets: latestEntries.flatMap((entry) =>
      [...entry.sets].sort((a, b) => a.set_index - b.set_index),
    ),
    previousMaximum,
  };
}

function buildRecordDay(snapshot: DemoSnapshot, date: string): RecordDayData {
  const { state, revision } = snapshot;
  const workout =
    state.workouts.find((item) => item.local_date === date) ?? null;
  const links = workout
    ? state.workout_exercises
        .filter((item) => item.session_id === workout.id)
        .sort((a, b) => a.order_index - b.order_index)
    : [];
  const linkIds = new Set(links.map((item) => item.id));
  const sets = state.sets
    .filter((item) => linkIds.has(item.workout_exercise_id))
    .sort((a, b) => a.set_index - b.set_index);

  const exerciseIds = [...new Set(links.map((item) => item.exercise_id))];
  const previous = exerciseIds.map((exerciseId) =>
    buildExerciseContext(state, date, exerciseId),
  );

  const workoutsById = new Map(state.workouts.map((item) => [item.id, item]));
  const lastUsed: Record<string, string> = {};

  for (const link of state.workout_exercises) {
    const session = workoutsById.get(link.session_id);

    if (!session) {
      continue;
    }

    const current = lastUsed[link.exercise_id];

    if (!current || session.local_date > current) {
      lastUsed[link.exercise_id] = session.local_date;
    }
  }

  return {
    revision,
    date,
    workout,
    workout_exercises: links,
    sets,
    previous,
    lastUsed,
  };
}

function buildWorkoutCalendar(
  state: AppState,
  month: string,
): WorkoutCalendarData {
  const linksByWorkout = groupBy(
    state.workout_exercises,
    (item) => item.session_id,
  );
  const setsByLink = groupBy(state.sets, (item) => item.workout_exercise_id);
  const recordedDates: string[] = [];
  const days: WorkoutCalendarData['days'] = [];

  for (const workout of state.workouts) {
    const links = linksByWorkout.get(workout.id) ?? [];
    const setCount = links.reduce(
      (sum, link) =>
        sum + (setsByLink.get(link.id) ?? []).filter(hasSetInput).length,
      0,
    );
    const hasNotes =
      workout.notes.trim().length > 0 ||
      links.some((link) => link.notes.trim().length > 0);

    if (setCount === 0 && !hasNotes) {
      continue;
    }

    recordedDates.push(workout.local_date);

    if (workout.local_date.startsWith(month)) {
      days.push({
        date: workout.local_date,
        workout_id: workout.id,
        exerciseCount: links.length,
        setCount,
      });
    }
  }

  recordedDates.sort();
  days.sort((a, b) => a.date.localeCompare(b.date));

  return { month, recordedDates, days };
}

function buildHistoryPage(
  snapshot: DemoSnapshot,
  query: URLSearchParams,
): HistoryPageData {
  const { state, revision } = snapshot;
  const start = query.get('start') || '';
  const end = query.get('end') || OPEN_DATE_END;
  const exerciseId = query.get('exercise_id') || '';
  const muscle = query.get('muscle') || '';
  const completion = query.get('completion') || 'all';
  const cursor = query.get('cursor') || '';
  const untilDate = query.get('until_date') || '';
  const limit = Number(query.get('limit')) || DEFAULT_HISTORY_LIMIT;

  const exercisesById = new Map(state.exercises.map((item) => [item.id, item]));
  const linksByWorkout = groupBy(
    state.workout_exercises,
    (item) => item.session_id,
  );
  const setsByLink = groupBy(state.sets, (item) => item.workout_exercise_id);

  const matchingWorkouts = state.workouts
    .filter((workout) => {
      if (workout.local_date < start || workout.local_date > end) {
        return false;
      }

      const links = (linksByWorkout.get(workout.id) ?? []).filter((link) => {
        if (exerciseId && link.exercise_id !== exerciseId) {
          return false;
        }

        const exercise = exercisesById.get(link.exercise_id);

        if (muscle && exercise?.muscle_group !== muscle) {
          return false;
        }

        const inputSets = (setsByLink.get(link.id) ?? []).filter(hasSetInput);

        if (completion === 'completed') {
          return inputSets.some((set) => set.is_completed);
        }

        if (completion === 'incomplete') {
          return inputSets.some((set) => !set.is_completed);
        }

        return inputSets.length > 0 || link.notes.trim().length > 0;
      });

      if (exerciseId || muscle || completion !== 'all') {
        return links.length > 0;
      }

      return links.length > 0 || workout.notes.trim().length > 0;
    })
    .sort((a, b) => b.local_date.localeCompare(a.local_date));

  const dates = matchingWorkouts.map((item) => item.local_date);
  const afterCursor = cursor
    ? matchingWorkouts.filter((item) => item.local_date < cursor)
    : matchingWorkouts;
  const pageWorkouts = untilDate
    ? afterCursor.filter(
        (item, index) => index < limit || item.local_date >= untilDate,
      )
    : afterCursor.slice(0, limit);
  const nextCursor =
    pageWorkouts.length < afterCursor.length
      ? (pageWorkouts.at(-1)?.local_date ?? null)
      : null;

  const pageWorkoutIds = new Set(pageWorkouts.map((item) => item.id));
  const pageLinks = state.workout_exercises
    .filter((item) => pageWorkoutIds.has(item.session_id))
    .sort((a, b) => a.order_index - b.order_index);
  const pageLinkIds = new Set(pageLinks.map((item) => item.id));
  const pageSets = state.sets
    .filter((item) => pageLinkIds.has(item.workout_exercise_id))
    .sort((a, b) => a.set_index - b.set_index);

  const previousByLink: HistoryPageData['previousByLink'] = {};
  const workoutsById = new Map(matchingWorkouts.map((item) => [item.id, item]));
  const allLinksByExercise = groupBy(
    state.workout_exercises.filter((link) => workoutsById.has(link.session_id)),
    (link) => link.exercise_id,
  );

  for (const link of pageLinks) {
    const workout = workoutsById.get(link.session_id);

    if (!workout) {
      continue;
    }

    const candidates = (allLinksByExercise.get(link.exercise_id) ?? [])
      .map((item) => ({
        item,
        date: workoutsById.get(item.session_id)?.local_date ?? '',
      }))
      .filter((entry) => entry.date && entry.date < workout.local_date)
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) ||
          a.item.order_index - b.item.order_index,
      );

    if (candidates[0]) {
      previousByLink[link.id] = {
        linkId: candidates[0].item.id,
        date: candidates[0].date,
      };
    }
  }

  return {
    revision,
    totalRecordedDays: matchingWorkouts.length,
    dates,
    nextCursor,
    workouts: pageWorkouts,
    workout_exercises: pageLinks,
    sets: pageSets,
    previousByLink,
  };
}

function buildAnalyticsSummary(
  state: AppState,
  query: URLSearchParams,
): AnalyticsSummaryRow[] {
  return analytics(
    state,
    query.get('exercise_id') || undefined,
    query.get('start') || '',
    query.get('end') || OPEN_DATE_END,
    {
      muscle: query.get('muscle') || undefined,
      completion: query.get('completion') || undefined,
    },
  );
}

function buildConflictSnapshot(
  snapshot: DemoSnapshot,
  scope: MutationInspectPayload,
): ConflictPayload {
  const { state, revision } = snapshot;
  const workoutIds = new Set(scope.workouts);
  const workoutDates = new Set(scope.dates);
  const workouts = state.workouts.filter(
    (item) => workoutIds.has(item.id) || workoutDates.has(item.local_date),
  );
  const matchedWorkoutIds = new Set(workouts.map((item) => item.id));
  const linkIds = new Set(scope.workout_exercises);
  const workoutExercises = state.workout_exercises.filter(
    (item) => linkIds.has(item.id) || matchedWorkoutIds.has(item.session_id),
  );
  const matchedLinkIds = new Set(workoutExercises.map((item) => item.id));
  const setIds = new Set(scope.sets);
  const sets = state.sets.filter(
    (item) =>
      setIds.has(item.id) || matchedLinkIds.has(item.workout_exercise_id),
  );
  const exerciseIds = new Set(scope.exercises);
  const exercises = state.exercises.filter((item) => exerciseIds.has(item.id));
  const templateIds = new Set(scope.workout_templates);
  const workoutTemplates = state.workout_templates.filter((item) =>
    templateIds.has(item.id),
  );
  const templateExerciseIds = new Set(scope.template_exercises);
  const templateExercises = state.template_exercises.filter((item) =>
    templateExerciseIds.has(item.id),
  );
  const settings: Record<string, string> = {};

  for (const key of scope.settings) {
    if (Object.hasOwn(state.settings, key)) {
      settings[key] = state.settings[key];
    }
  }

  return {
    revision,
    current: {
      ...emptyState(),
      exercises,
      workouts,
      workout_exercises: workoutExercises,
      sets,
      workout_templates: workoutTemplates,
      template_exercises: templateExercises,
      settings,
    },
  };
}

function applyDemoMutation(payload: MutationPayload): { revision: number } {
  const existing = appliedMutations.get(payload.mutation_id);

  if (existing !== undefined) {
    return { revision: existing };
  }

  const snapshot = loadDemoSnapshot();
  const nextState = cloneState(snapshot.state);
  const normalized = normalizePatch({
    before: payload.before,
    after: payload.after,
  });
  const applied = applyJournalChanges(nextState, normalized);

  if (!applied) {
    const scope: MutationInspectPayload = {
      exercises: [...payload.before.exercises, ...payload.after.exercises].map(
        (item) => item.id,
      ),
      workouts: [...payload.before.workouts, ...payload.after.workouts].map(
        (item) => item.id,
      ),
      dates: [...payload.before.workouts, ...payload.after.workouts].map(
        (item) => item.local_date,
      ),
      workout_exercises: [
        ...payload.before.workout_exercises,
        ...payload.after.workout_exercises,
      ].map((item) => item.id),
      sets: [...payload.before.sets, ...payload.after.sets].map(
        (item) => item.id,
      ),
      workout_templates: [
        ...payload.before.workout_templates,
        ...payload.after.workout_templates,
      ].map((item) => item.id),
      template_exercises: [
        ...payload.before.template_exercises,
        ...payload.after.template_exercises,
      ].map((item) => item.id),
      settings: [
        ...Object.keys(payload.before.settings),
        ...Object.keys(payload.after.settings),
      ],
    };

    throw new ApiError(
      '別の変更と競合しました。',
      HTTP_STATUS.CONFLICT,
      buildConflictSnapshot(snapshot, scope),
    );
  }

  const nextRevision = snapshot.revision + 1;

  saveDemoSnapshot({ revision: nextRevision, state: nextState });

  if (appliedMutations.size >= MAX_APPLIED_MUTATIONS) {
    const oldestKey = appliedMutations.keys().next().value;

    if (oldestKey) {
      appliedMutations.delete(oldestKey);
    }
  }

  appliedMutations.set(payload.mutation_id, nextRevision);

  return { revision: nextRevision };
}

function importDemoBackup(payload: {
  backup: unknown;
  confirm: boolean;
  revision: number;
}): BackupImportResult {
  const snapshot = loadDemoSnapshot();

  if (
    typeof payload.backup !== 'object' ||
    payload.backup === null ||
    !('schema_version' in payload.backup)
  ) {
    throw new ApiError(
      'バックアップJSONの形式が正しくありません。',
      HTTP_STATUS.BAD_REQUEST,
    );
  }

  const candidate = payload.backup as {
    format?: unknown;
    schema_version?: unknown;
    data?: Partial<AppState>;
  };

  if (candidate.format === ANALYSIS_FORMAT) {
    throw new ApiError(
      '分析用JSONは復元できません。全期間バックアップJSONを選択してください。',
      HTTP_STATUS.BAD_REQUEST,
    );
  }

  if (
    candidate.schema_version !== BACKUP_SCHEMA_VERSION ||
    typeof candidate.data !== 'object' ||
    candidate.data === null ||
    !Array.isArray(candidate.data.exercises) ||
    !Array.isArray(candidate.data.workouts) ||
    !Array.isArray(candidate.data.workout_exercises) ||
    !Array.isArray(candidate.data.sets)
  ) {
    throw new ApiError(
      '対応していないバックアップ形式です。',
      HTTP_STATUS.BAD_REQUEST,
    );
  }

  const data: AppState = {
    exercises: candidate.data.exercises,
    workouts: candidate.data.workouts,
    workout_exercises: candidate.data.workout_exercises,
    sets: candidate.data.sets,
    workout_templates: candidate.data.workout_templates ?? [],
    template_exercises: candidate.data.template_exercises ?? [],
    settings: candidate.data.settings ?? {},
  };

  const counts = {
    exercises: data.exercises.length,
    workouts: data.workouts.length,
    workout_exercises: data.workout_exercises.length,
    sets: data.sets.length,
    workout_templates: data.workout_templates.length,
    template_exercises: data.template_exercises.length,
    settings: Object.keys(data.settings).length,
  };

  if (!payload.confirm) {
    return { counts, revision: snapshot.revision };
  }

  if (payload.revision !== snapshot.revision) {
    throw new ApiError(
      'プレビュー後に記録が更新されました。再度ファイルを選び直してください。',
      HTTP_STATUS.CONFLICT,
    );
  }

  const nextRevision = snapshot.revision + 1;

  saveDemoSnapshot({ revision: nextRevision, state: cloneState(data) });

  return { counts, revision: nextRevision };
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

export function exportDemoJson(
  kind: ExportKind,
  period: { start?: string; end?: string },
): string {
  const { state } = loadDemoSnapshot();

  if (kind === 'backup') {
    const version =
      typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0';

    return JSON.stringify(
      {
        schema_version: BACKUP_SCHEMA_VERSION,
        application_version: version,
        exported_at: new Date().toISOString(),
        data: state,
      },
      null,
      2,
    );
  }

  const { start, end } = period;

  if (start && end && start > end) {
    throw new Error('終了日は開始日以降を指定してください。');
  }

  const workouts = state.workouts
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
  const workoutExercises = state.workout_exercises.filter(({ session_id }) =>
    workoutIds.has(session_id),
  );
  const referencedExerciseIds = new Set(
    workoutExercises.map(({ exercise_id }) => exercise_id),
  );
  const exercises = state.exercises.filter(({ id }) =>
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
    state.sets.filter(({ workout_exercise_id }) =>
      workoutExerciseIds.has(workout_exercise_id),
    ),
    (set) => set.workout_exercise_id,
  );
  const entries = workoutExercises
    .map((entry) => {
      const exercise = catalogById.get(entry.exercise_id);

      return exercise
        ? { entry, exercise, sets: setsByEntry.get(entry.id) ?? [] }
        : null;
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);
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

  return JSON.stringify(
    {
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
          .map(({ entry, exercise, sets }) => ({
            exercise_id: exercise.exercise_id,
            order_index: entry.order_index,
            ...(entry.notes !== ANALYSIS_DEFAULTS.notes
              ? { notes: entry.notes }
              : {}),
            ...(entry.rest_seconds !== ANALYSIS_DEFAULTS.rest_seconds
              ? { rest_seconds: entry.rest_seconds }
              : {}),
            sets: [...sets]
              .sort((a, b) => a.set_index - b.set_index)
              .map((set) =>
                encodeSetRow(set, setFields[exercise.tracking_type]),
              ),
          })),
      })),
    },
    null,
    2,
  );
}

type DemoRouteContext = {
  snapshot: ReturnType<typeof loadDemoSnapshot>;
  query: URLSearchParams;
  body?: unknown;
};

type DemoRouteHandler = (context: DemoRouteContext) => unknown;

function rejectUnsupportedDemoPush(): never {
  throw new ApiError(
    'デモ版ではサーバー通知は利用できません。',
    HTTP_STATUS.NOT_FOUND,
  );
}

const DEMO_ROUTE_HANDLERS: Record<string, DemoRouteHandler> = {
  [API_PATHS.bootstrap]: ({ snapshot }) => buildBootstrap(snapshot),
  [API_PATHS.home]: ({ snapshot, query }) => {
    const today = query.get('today') || localDate();
    const month = query.get('month') || today.slice(0, 7);

    return buildHomeOverview(snapshot, today, month);
  },
  [API_PATHS.recordDay]: ({ snapshot, query }) =>
    buildRecordDay(snapshot, query.get('date') || localDate()),
  [API_PATHS.exerciseContext]: ({ snapshot, query }) =>
    buildExerciseContext(
      snapshot.state,
      query.get('date') || localDate(),
      query.get('exercise_id') || '',
    ),
  [API_PATHS.workoutCalendar]: ({ snapshot, query }) =>
    buildWorkoutCalendar(
      snapshot.state,
      query.get('month') || localDate().slice(0, 7),
    ),
  [API_PATHS.history]: ({ snapshot, query }) =>
    buildHistoryPage(snapshot, query),
  [API_PATHS.analyticsSummary]: ({ snapshot, query }) =>
    buildAnalyticsSummary(snapshot.state, query),
  [API_PATHS.analyticsOverview]: ({ snapshot, query }) =>
    buildAnalyticsOverview(snapshot.state, snapshot.revision, {
      start: query.get('start') || undefined,
      end: query.get('end') || undefined,
      muscle: query.get('muscle') || undefined,
    }),
  [API_PATHS.analyticsExerciseDetail]: ({ snapshot, query }) =>
    buildExerciseAnalyticsDetail(
      snapshot.state,
      snapshot.revision,
      query.get('exercise_id') || '',
    ),
  [API_PATHS.mutations]: ({ body }) =>
    applyDemoMutation(body as MutationPayload),
  [API_PATHS.mutationsInspect]: ({ snapshot, body }) =>
    buildConflictSnapshot(snapshot, body as MutationInspectPayload),
  [API_PATHS.importBackup]: ({ body }) =>
    importDemoBackup(
      body as { backup: unknown; confirm: boolean; revision: number },
    ),
  [API_PATHS.pushVapidPublicKey]: rejectUnsupportedDemoPush,
  [API_PATHS.pushTimer]: rejectUnsupportedDemoPush,
  [API_PATHS.pushTimerCancel]: rejectUnsupportedDemoPush,
};

function dispatchDemoRequest(rawPath: string, body?: unknown): unknown {
  const { pathname, query } = parsePath(rawPath);
  const handler = Object.hasOwn(DEMO_ROUTE_HANDLERS, pathname)
    ? DEMO_ROUTE_HANDLERS[pathname]
    : undefined;

  if (!handler) {
    throw new ApiError(
      `未対応のデモエンドポイントです: ${pathname}`,
      HTTP_STATUS.NOT_FOUND,
    );
  }

  return handler({ snapshot: loadDemoSnapshot(), query, body });
}

export function resetDemoData() {
  appliedMutations.clear();
  resetDemoSnapshot();
}

export const demoTransport: ApiTransport = {
  async request<T>(path: string, body?: unknown): Promise<T> {
    return dispatchDemoRequest(path, body) as T;
  },
  async getIfModified<T>(path: string): Promise<T | undefined> {
    return dispatchDemoRequest(path) as T;
  },
};
