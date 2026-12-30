import { analytics } from '../../../shared/analytics';
import {
  GRAMS_PER_KG,
  kgToGrams,
  ONE_RM_DIVISOR,
  OPEN_DATE_END,
  shiftDate,
} from '../../../shared/domain';
import { exerciseKind, type ExerciseKind } from '../../../shared/exerciseRules';
import { parseNoteSearchTerms } from '../../../shared/historySearch';
import { repsBucketKey } from '../../../shared/personalBest';
import { hasSetInput } from '../../../shared/recordContent';
import { groupBy } from '../../../shared/recordIndex';
import type {
  AnalyticsSummaryRow,
  AppState,
  BootstrapData,
  ExercisePreviousData,
  ExerciseRecord,
  HistoryPageData,
  HomeDaySummaryData,
  HomeMetricPoint,
  HomeOverviewData,
  RecordDayData,
  SetData,
  WorkoutCalendarData,
  WorkoutExerciseRecord,
  WorkoutRecord,
} from '../../../shared/schemas';
import { SET_TYPES } from '../../../shared/setFields';
import { DEFAULT_HISTORY_LIMIT } from './earlyFetch';
import type { LocalSnapshot } from './snapshotIntegrity';

const OVERVIEW_DAYS = 7;
const RECENT_RECORD_LIMIT = 4;
const DEFAULT_HISTORY_PAGE_LIMIT = Number(DEFAULT_HISTORY_LIMIT);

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

const DAY_METRIC_ACCUMULATORS: Record<
  ExerciseKind,
  (totals: { volume: number; durationSeconds: number }, set: SetData) => void
> = {
  weighted: (totals, set) => {
    totals.volume += (set.weight_kg ?? 0) * (set.reps ?? 0);
  },
  cardio: (totals, set) => {
    totals.durationSeconds += set.duration_seconds ?? 0;
  },
  bodyweight: () => undefined,
  assisted: () => undefined,
};

function dayMetric(
  workout: WorkoutRecord,
  links: WorkoutExerciseRecord[],
  setsByLink: Map<string, SetData[]>,
  exercisesById: Map<string, ExerciseRecord>,
): typeof HomeMetricPoint.static {
  const totals = { volume: 0, durationSeconds: 0 };

  for (const link of links) {
    const exercise = exercisesById.get(link.exercise_id);

    if (!exercise) {
      continue;
    }

    const accumulate = DAY_METRIC_ACCUMULATORS[exerciseKind(exercise)];

    for (const set of setsByLink.get(link.id) ?? []) {
      if (!set.is_completed || set.set_type === SET_TYPES.WARMUP) {
        continue;
      }

      accumulate(totals, set);
    }
  }

  return {
    date: workout.local_date,
    volume: totals.volume,
    duration_seconds: totals.durationSeconds,
  };
}

export function buildBootstrap(snapshot: LocalSnapshot): BootstrapData {
  return {
    revision: snapshot.revision,
    exercises: snapshot.state.exercises,
    workout_templates: snapshot.state.workout_templates,
    template_exercises: snapshot.state.template_exercises,
    settings: snapshot.state.settings,
  };
}

export function buildHomeOverview(
  snapshot: LocalSnapshot,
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
  const muscleLastUsed: Record<string, string> = {};

  for (const workout of state.workouts) {
    const links = linksByWorkout.get(workout.id) ?? [];
    const summary = summarizeDay(workout, links, setsByLink, exercisesById);

    if (summary) {
      summaries.push(summary);
    }

    if (workout.local_date <= today) {
      for (const link of links) {
        const hasCompleted = (setsByLink.get(link.id) ?? []).some(
          (set) => set.is_completed,
        );

        if (!hasCompleted) {
          continue;
        }

        const muscle = exercisesById.get(link.exercise_id)?.muscle_group;

        if (!muscle) {
          continue;
        }

        const current = muscleLastUsed[muscle];

        if (!current || workout.local_date > current) {
          muscleLastUsed[muscle] = workout.local_date;
        }
      }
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
    muscleLastUsed,
  };
}

function buildExerciseContextIndexed(
  links: readonly WorkoutExerciseRecord[],
  workoutsById: ReadonlyMap<string, WorkoutRecord>,
  setsByLink: ReadonlyMap<string, SetData[]>,
  exercisesById: ReadonlyMap<string, ExerciseRecord>,
  date: string,
  exerciseId: string,
): ExercisePreviousData {
  const priorLinks: Array<{
    link: WorkoutExerciseRecord;
    workout: WorkoutRecord;
    sets: SetData[];
  }> = [];

  for (const link of links) {
    if (link.exercise_id !== exerciseId) {
      continue;
    }

    const workout = workoutsById.get(link.session_id);

    if (!workout || workout.local_date >= date) {
      continue;
    }

    const sets = (setsByLink.get(link.id) ?? []).filter(hasSetInput);

    if (sets.length === 0 && link.notes.trim().length === 0) {
      continue;
    }

    priorLinks.push({ link, workout, sets });
  }

  const exercise = exercisesById.get(exerciseId);
  const kind = exercise ? exerciseKind(exercise) : undefined;
  let previousMaximum: number | null = null;
  let max1rmX40g = 0;
  const previousMaxRepsByWeight: Record<string, number> = {};

  for (const entry of priorLinks) {
    for (const set of entry.sets) {
      if (!set.is_completed || set.set_type === SET_TYPES.WARMUP) {
        continue;
      }

      if (kind === 'weighted') {
        if (set.weight_kg !== null) {
          previousMaximum =
            previousMaximum === null
              ? set.weight_kg
              : Math.max(previousMaximum, set.weight_kg);
        }

        if (
          set.weight_kg !== null &&
          set.weight_kg > 0 &&
          set.reps !== null &&
          set.reps > 0
        ) {
          const candidate =
            kgToGrams(set.weight_kg) * (ONE_RM_DIVISOR + set.reps);

          if (candidate > max1rmX40g) {
            max1rmX40g = candidate;
          }
        }
      }

      if (
        (kind === 'weighted' || kind === 'bodyweight') &&
        set.reps !== null &&
        set.reps > 0
      ) {
        const key = repsBucketKey(set.weight_kg);
        const current = previousMaxRepsByWeight[key] ?? 0;

        if (set.reps > current) {
          previousMaxRepsByWeight[key] = set.reps;
        }
      }
    }
  }

  const previousMaxEstimated1rm =
    max1rmX40g > 0 ? max1rmX40g / (GRAMS_PER_KG * ONE_RM_DIVISOR) : null;

  if (priorLinks.length === 0) {
    return {
      exercise_id: exerciseId,
      previousDate: null,
      links: [],
      sets: [],
      previousMaximum,
      previousMaxEstimated1rm,
      previousMaxRepsByWeight,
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
    previousMaxEstimated1rm,
    previousMaxRepsByWeight,
  };
}

export function buildExerciseContext(
  state: AppState,
  date: string,
  exerciseId: string,
): ExercisePreviousData {
  const workoutsById = new Map(state.workouts.map((item) => [item.id, item]));
  const setsByLink = groupBy(state.sets, (item) => item.workout_exercise_id);
  const exercisesById = new Map(state.exercises.map((item) => [item.id, item]));

  return buildExerciseContextIndexed(
    state.workout_exercises,
    workoutsById,
    setsByLink,
    exercisesById,
    date,
    exerciseId,
  );
}

export function buildRecordDay(
  snapshot: LocalSnapshot,
  date: string,
): RecordDayData {
  const { state, revision } = snapshot;
  const workoutsById = new Map(state.workouts.map((item) => [item.id, item]));
  const setsByLink = groupBy(state.sets, (item) => item.workout_exercise_id);
  const exercisesById = new Map(state.exercises.map((item) => [item.id, item]));
  const workout =
    state.workouts.find((item) => item.local_date === date) ?? null;
  const links = workout
    ? state.workout_exercises
        .filter((item) => item.session_id === workout.id)
        .sort((a, b) => a.order_index - b.order_index)
    : [];
  const sets = links
    .flatMap((link) => setsByLink.get(link.id) ?? [])
    .sort((a, b) => a.set_index - b.set_index);

  const exerciseIds = [...new Set(links.map((item) => item.exercise_id))];
  const previous = exerciseIds.map((exerciseId) =>
    buildExerciseContextIndexed(
      state.workout_exercises,
      workoutsById,
      setsByLink,
      exercisesById,
      date,
      exerciseId,
    ),
  );

  const lastUsed: Record<string, string> = {};

  for (const link of state.workout_exercises) {
    const session = workoutsById.get(link.session_id);

    if (!session || session.local_date > date) {
      continue;
    }

    const hasCompleted = (setsByLink.get(link.id) ?? []).some(
      (set) => set.is_completed,
    );

    if (!hasCompleted) {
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

export function buildWorkoutCalendar(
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

const COMPLETION_PREDICATES: Record<
  string,
  (inputSets: SetData[], notes: string) => boolean
> = {
  completed: (inputSets) => inputSets.some((set) => set.is_completed),
  incomplete: (inputSets) => inputSets.some((set) => !set.is_completed),
};

function matchesCompletion(
  completion: string,
  inputSets: SetData[],
  notes: string,
) {
  if (Object.hasOwn(COMPLETION_PREDICATES, completion)) {
    return COMPLETION_PREDICATES[completion](inputSets, notes);
  }

  return inputSets.length > 0 || notes.trim().length > 0;
}

export function buildHistoryPage(
  snapshot: LocalSnapshot,
  query: URLSearchParams,
): HistoryPageData {
  const { state, revision } = snapshot;
  const start = query.get('start') || '';
  const end = query.get('end') || OPEN_DATE_END;
  const exerciseId = query.get('exercise_id') || '';
  const muscle = query.get('muscle') || '';
  const completion = query.get('completion') || 'all';
  const searchTerms = parseNoteSearchTerms(query.get('q') || undefined);
  const cursor = query.get('cursor') || '';
  const untilDate = query.get('until_date') || '';
  const limit = Number(query.get('limit')) || DEFAULT_HISTORY_PAGE_LIMIT;

  const exercisesById = new Map(state.exercises.map((item) => [item.id, item]));
  const linksByWorkout = groupBy(
    state.workout_exercises,
    (item) => item.session_id,
  );
  const setsByLink = groupBy(state.sets, (item) => item.workout_exercise_id);

  const totalRecordedDays = state.workouts.filter((workout) => {
    if (workout.notes.trim().length > 0) {
      return true;
    }

    return (linksByWorkout.get(workout.id) ?? []).some(
      (link) =>
        link.notes.trim().length > 0 ||
        (setsByLink.get(link.id) ?? []).some(hasSetInput),
    );
  }).length;

  const matchingWorkouts = state.workouts
    .filter((workout) => {
      if (workout.local_date < start || workout.local_date > end) {
        return false;
      }

      const allDayLinks = linksByWorkout.get(workout.id) ?? [];
      const links = allDayLinks.filter((link) => {
        if (exerciseId && link.exercise_id !== exerciseId) {
          return false;
        }

        const exercise = exercisesById.get(link.exercise_id);

        if (muscle && exercise?.muscle_group !== muscle) {
          return false;
        }

        const inputSets = (setsByLink.get(link.id) ?? []).filter(hasSetInput);

        return matchesCompletion(completion, inputSets, link.notes);
      });

      const matchesBase =
        exerciseId || muscle || completion !== 'all'
          ? links.length > 0
          : links.length > 0 || workout.notes.trim().length > 0;

      if (!matchesBase) {
        return false;
      }

      if (searchTerms.length === 0) {
        return true;
      }

      const notesPool = [
        workout.notes,
        ...allDayLinks.map((link) => link.notes),
        ...allDayLinks.flatMap((link) =>
          (setsByLink.get(link.id) ?? []).map((set) => set.notes),
        ),
      ]
        .join('\n')
        .toLowerCase();

      return searchTerms.every((term) => notesPool.includes(term));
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

  const allSets = completion === 'all';
  const wantCompleted = completion === 'completed';
  const pageLinks: WorkoutExerciseRecord[] = [];
  const pageSets: SetData[] = [];

  for (const workout of pageWorkouts) {
    const dayLinks = [...(linksByWorkout.get(workout.id) ?? [])].sort(
      (a, b) => a.order_index - b.order_index,
    );

    for (const link of dayLinks) {
      if (exerciseId && link.exercise_id !== exerciseId) {
        continue;
      }

      if (
        muscle &&
        exercisesById.get(link.exercise_id)?.muscle_group !== muscle
      ) {
        continue;
      }

      const inputSets = (setsByLink.get(link.id) ?? []).filter(hasSetInput);

      if (!link.notes.trim() && inputSets.length === 0) {
        continue;
      }

      const matched = allSets
        ? inputSets
        : inputSets.filter((set) => set.is_completed === wantCompleted);

      if (link.notes.trim() || matched.length > 0) {
        pageLinks.push(link);
        pageSets.push(...matched.sort((a, b) => a.set_index - b.set_index));
      }
    }
  }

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
    totalRecordedDays,
    dates,
    nextCursor,
    workouts: pageWorkouts,
    workout_exercises: pageLinks,
    sets: pageSets,
    previousByLink,
  };
}

export function buildAnalyticsSummary(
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
