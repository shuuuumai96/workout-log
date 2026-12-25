import {
  ANALYSIS_DEFAULTS,
  ANALYSIS_FORMAT,
  ANALYSIS_SCHEMA_VERSION,
  ANALYSIS_SET_FIELDS,
  ANALYSIS_SET_ROW_RULE,
} from '../../../shared/analysisExport';
import {
  buildAnalyticsOverview,
  buildExerciseAnalyticsDetail,
} from '../../../shared/analytics';
import { API_PATHS } from '../../../shared/apiPaths';
import { localDate } from '../../../shared/domain';
import type { TrackingType } from '../../../shared/exerciseRules';
import type { ExportKind } from '../../../shared/exportFiles';
import { HTTP_STATUS } from '../../../shared/httpStatus';
import { applyJournalChanges } from '../../../shared/journalChanges';
import { groupBy } from '../../../shared/recordIndex';
import {
  BACKUP_SCHEMA_VERSION,
  type AppState,
  type BackupImportResult,
  type MutationInspectPayload,
  type MutationPayload,
  type SetData,
} from '../../../shared/schemas';
import { emptyState } from '../../../shared/state';
import { normalizePatch } from '../../../shared/storagePrecision';
import { ApiError, type ApiTransport, type ConflictPayload } from './apiErrors';
import {
  buildAnalyticsSummary,
  buildBootstrap,
  buildExerciseContext,
  buildHistoryPage,
  buildHomeOverview,
  buildRecordDay,
  buildWorkoutCalendar,
} from './demoQueries';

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

export type LocalSnapshot = {
  revision: number;
  state: AppState;
};

export type LocalSnapshotBackend = {
  load(): Promise<LocalSnapshot> | LocalSnapshot;
  save(snapshot: LocalSnapshot): Promise<void> | void;
  unsupportedPushMessage: string;
};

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

function buildConflictSnapshot(
  snapshot: LocalSnapshot,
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

export function serializeSnapshotExport(
  state: AppState,
  kind: ExportKind,
  period: { start?: string; end?: string },
): string {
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

type RouteContext = {
  snapshot: LocalSnapshot;
  query: URLSearchParams;
  body?: unknown;
};

type RouteHandler = (context: RouteContext) => Promise<unknown> | unknown;

/**
 * サーバーなしで全APIをインプロセス実行するエンジンを生成する。
 * デモ版（localStorage）と Android オフライン完結版（IndexedDB）で共有する。
 */
export function createLocalApiEngine(backend: LocalSnapshotBackend) {
  const appliedMutations = new Map<string, number>();

  async function applyMutation(
    payload: MutationPayload,
  ): Promise<{ revision: number }> {
    const existing = appliedMutations.get(payload.mutation_id);

    if (existing !== undefined) {
      return { revision: existing };
    }

    const snapshot = await backend.load();
    const nextState = cloneState(snapshot.state);
    const normalized = normalizePatch({
      before: payload.before,
      after: payload.after,
    });
    const applied = applyJournalChanges(nextState, normalized);

    if (!applied) {
      const scope: MutationInspectPayload = {
        exercises: [
          ...payload.before.exercises,
          ...payload.after.exercises,
        ].map((item) => item.id),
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

    await backend.save({ revision: nextRevision, state: nextState });

    if (appliedMutations.size >= MAX_APPLIED_MUTATIONS) {
      const oldestKey = appliedMutations.keys().next().value;

      if (oldestKey) {
        appliedMutations.delete(oldestKey);
      }
    }

    appliedMutations.set(payload.mutation_id, nextRevision);

    return { revision: nextRevision };
  }

  async function importBackup(payload: {
    backup: unknown;
    confirm: boolean;
    revision: number;
  }): Promise<BackupImportResult> {
    const snapshot = await backend.load();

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

    await backend.save({ revision: nextRevision, state: cloneState(data) });

    return { counts, revision: nextRevision };
  }

  function rejectUnsupportedPush(): never {
    throw new ApiError(backend.unsupportedPushMessage, HTTP_STATUS.NOT_FOUND);
  }

  const handlers: Record<string, RouteHandler> = {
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
    [API_PATHS.mutations]: ({ body }) => applyMutation(body as MutationPayload),
    [API_PATHS.mutationsInspect]: ({ snapshot, body }) =>
      buildConflictSnapshot(snapshot, body as MutationInspectPayload),
    [API_PATHS.importBackup]: ({ body }) =>
      importBackup(
        body as { backup: unknown; confirm: boolean; revision: number },
      ),
    [API_PATHS.pushVapidPublicKey]: rejectUnsupportedPush,
    [API_PATHS.pushTimer]: rejectUnsupportedPush,
    [API_PATHS.pushTimerCancel]: rejectUnsupportedPush,
  };

  async function dispatch(rawPath: string, body?: unknown): Promise<unknown> {
    const { pathname, query } = parsePath(rawPath);
    const handler = Object.hasOwn(handlers, pathname)
      ? handlers[pathname]
      : undefined;

    if (!handler) {
      throw new ApiError(
        `未対応のローカルエンドポイントです: ${pathname}`,
        HTTP_STATUS.NOT_FOUND,
      );
    }

    const snapshot = await backend.load();

    return handler({ snapshot, query, body });
  }

  const transport: ApiTransport = {
    async request<T>(path: string, body?: unknown): Promise<T> {
      return (await dispatch(path, body)) as T;
    },
    async getIfModified<T>(path: string): Promise<T | undefined> {
      return (await dispatch(path)) as T;
    },
  };

  async function exportJson(
    kind: ExportKind,
    period: { start?: string; end?: string },
  ): Promise<string> {
    const { state } = await backend.load();

    return serializeSnapshotExport(state, kind, period);
  }

  function clearAppliedMutations() {
    appliedMutations.clear();
  }

  return {
    transport,
    exportJson,
    clearAppliedMutations,
  };
}
