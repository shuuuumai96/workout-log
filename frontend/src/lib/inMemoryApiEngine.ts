import { createAnalysisExport } from '../../../shared/analysisExport';
import {
  buildAnalyticsOverview,
  buildExerciseAnalyticsDetail,
} from '../../../shared/analytics';
import { API_PATHS } from '../../../shared/apiPaths';
import { localDate } from '../../../shared/domain';
import { createBackup, type ExportKind } from '../../../shared/exportFiles';
import { HTTP_STATUS } from '../../../shared/httpStatus';
import {
  applyJournalChanges,
  collectChangesScope,
} from '../../../shared/journalChanges';
import { markChangedExerciseSets } from '../../../shared/recordContent';
import type {
  AppState,
  BackupImportResult,
  MutationInspectPayload,
  MutationPayload,
} from '../../../shared/schemas';
import { emptyState } from '../../../shared/state';
import { normalizePatch } from '../../../shared/storagePrecision';
import {
  ApiError,
  type ApiTransport,
  type ConflictPayload,
  type ExportPeriodInput,
} from './apiErrors';
import {
  buildAnalyticsSummary,
  buildBootstrap,
  buildExerciseContext,
  buildHistoryPage,
  buildHomeOverview,
  buildRecordDay,
  buildWorkoutCalendar,
} from './localQueries';
import {
  assertAppStateIntegrity,
  parseBackupImportState,
  type LocalSnapshot,
} from './snapshotIntegrity';

const MAX_APPLIED_MUTATIONS = 200;
const ETAG_QUOTE = '"';

export type { LocalSnapshot } from './snapshotIntegrity';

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

function revisionEtag(revision: number): string {
  return `${ETAG_QUOTE}${revision}${ETAG_QUOTE}`;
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
  const exerciseIds = new Set([
    ...scope.exercises,
    ...workoutExercises.map((item) => item.exercise_id),
  ]);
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

export function serializeSnapshotExport(
  state: AppState,
  kind: ExportKind,
  period: ExportPeriodInput,
): string {
  if (kind === 'backup') {
    const version =
      typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0';

    return JSON.stringify(createBackup(state, version), null, 2);
  }

  return JSON.stringify(createAnalysisExport(state, period), null, 2);
}

type RouteContext = {
  snapshot: LocalSnapshot;
  query: URLSearchParams;
  body?: unknown;
};

type RouteHandler = (context: RouteContext) => Promise<unknown> | unknown;

/**
 * サーバーなしで全APIをインプロセス実行するエンジンを生成する。
 * デモ版（localStorage）と Android オフライン完結版（IndexedDB）で共有し、
 * 書込の直列化・参照整合性検証・ETag 304 を一貫して保証する。
 */
export function createLocalApiEngine(backend: LocalSnapshotBackend) {
  const appliedMutations = new Map<string, number>();
  let writeTail: Promise<unknown> = Promise.resolve();

  function serializeWrite<T>(task: () => Promise<T>): Promise<T> {
    const run = writeTail.catch(() => undefined).then(task);

    writeTail = run.then(
      () => undefined,
      () => undefined,
    );

    return run;
  }

  function applyMutation(
    payload: MutationPayload,
  ): Promise<{ revision: number }> {
    return serializeWrite(async () => {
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
      const scope = collectChangesScope({
        before: payload.before,
        after: payload.after,
      });
      const applied = applyJournalChanges(nextState, normalized);

      if (!applied) {
        throw new ApiError(
          '別の変更と競合しました。',
          HTTP_STATUS.CONFLICT,
          buildConflictSnapshot(snapshot, scope),
        );
      }

      const seenDates = new Set<string>();

      for (const workout of nextState.workouts) {
        if (seenDates.has(workout.local_date)) {
          throw new ApiError(
            '別の変更と競合しました。',
            HTTP_STATUS.CONFLICT,
            buildConflictSnapshot(snapshot, scope),
          );
        }

        seenDates.add(workout.local_date);
      }

      // 種目特性（器具・計測種別・アシスト有無）が変更された場合、全履歴セットの完了判定をSQLite版と同様に再計算する。
      markChangedExerciseSets(snapshot.state, nextState);

      const validatedState = assertAppStateIntegrity(nextState);
      const nextRevision = snapshot.revision + 1;

      await backend.save({ revision: nextRevision, state: validatedState });

      if (appliedMutations.size >= MAX_APPLIED_MUTATIONS) {
        const oldestKey = appliedMutations.keys().next().value;

        if (oldestKey) {
          appliedMutations.delete(oldestKey);
        }
      }

      appliedMutations.set(payload.mutation_id, nextRevision);

      return { revision: nextRevision };
    });
  }

  function importBackup(payload: {
    backup: unknown;
    confirm: boolean;
    revision: number;
  }): Promise<BackupImportResult> {
    return serializeWrite(async () => {
      const snapshot = await backend.load();
      const data = parseBackupImportState(payload.backup);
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
    });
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

  async function dispatch(
    rawPath: string,
    body?: unknown,
    etag?: string,
  ): Promise<unknown> {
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

    if (etag !== undefined && etag === revisionEtag(snapshot.revision)) {
      return undefined;
    }

    return handler({ snapshot, query, body });
  }

  async function exportJson(
    kind: ExportKind,
    period: ExportPeriodInput,
  ): Promise<string> {
    const { state } = await backend.load();

    return serializeSnapshotExport(state, kind, period);
  }

  const transport: ApiTransport = {
    async request<T>(path: string, body?: unknown): Promise<T> {
      return (await dispatch(path, body)) as T;
    },
    async getIfModified<T>(
      path: string,
      etag?: string,
    ): Promise<T | undefined> {
      return (await dispatch(path, undefined, etag)) as T | undefined;
    },
    exportJson,
  };

  function clearAppliedMutations() {
    appliedMutations.clear();
  }

  return {
    transport,
    exportJson,
    clearAppliedMutations,
  };
}
