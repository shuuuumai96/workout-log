import { Type as T } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { API_PATHS, apiPath } from '../../shared/apiPaths.js';
import { localDate } from '../../shared/domain.js';
import {
  BootstrapResponse,
  ExercisePreviousContext,
  HistoryPageResponse,
  HomeOverviewResponse,
  Id,
  MutationInspectRequest,
  MutationRequest,
  RecordDayResponse,
  ScopedSnapshotResponse,
  WorkoutCalendarResponse,
} from '../../shared/schemas.js';
import type { Store } from '../db/store.js';
import { HTTP_STATUS } from '../../shared/httpStatus.js';
import { createRevisionViewCache } from './httpCache.js';
import { conflictErrorResponses, errorResponses } from './responses.js';

export function registerViewRoutes(app: FastifyInstance, store: Store) {
  const sendCachedView = createRevisionViewCache(store);

  app.get(apiPath(API_PATHS.health), async () => ({
    status: 'ok',
    schema_version: store.schemaVersion,
  }));

  app.get(
    apiPath(API_PATHS.bootstrap),
    {
      schema: {
        response: {
          [HTTP_STATUS.OK]: BootstrapResponse,
          [HTTP_STATUS.NOT_MODIFIED]: T.Null(),
        },
      },
    },
    (req, reply) =>
      sendCachedView(req, reply, 'bootstrap', () => store.bootstrap()),
  );

  app.get<{
    Querystring: { today?: string; month?: string };
  }>(
    apiPath(API_PATHS.home),
    {
      schema: {
        querystring: T.Object({
          today: T.Optional(T.String({ format: 'date' })),
          month: T.Optional(T.String({ pattern: '^\\d{4}-\\d{2}$' })),
        }),
        response: {
          [HTTP_STATUS.OK]: HomeOverviewResponse,
          [HTTP_STATUS.NOT_MODIFIED]: T.Null(),
          ...errorResponses,
        },
      },
    },
    (req, reply) => {
      const today = req.query.today || localDate();
      const month = req.query.month || today.slice(0, 7);

      return sendCachedView(req, reply, `home:${today}:${month}`, () =>
        store.homeOverview(today, month),
      );
    },
  );

  app.get<{
    Querystring: { date: string };
  }>(
    apiPath(API_PATHS.recordDay),
    {
      schema: {
        querystring: T.Object({
          date: T.String({ format: 'date' }),
        }),
        response: {
          [HTTP_STATUS.OK]: RecordDayResponse,
          [HTTP_STATUS.NOT_MODIFIED]: T.Null(),
          ...errorResponses,
        },
      },
    },
    (req, reply) =>
      sendCachedView(req, reply, `record-day:${req.query.date}`, () =>
        store.recordDay(req.query.date),
      ),
  );

  app.get<{
    Querystring: { date: string; exercise_id: string };
  }>(
    apiPath(API_PATHS.exerciseContext),
    {
      schema: {
        querystring: T.Object({
          date: T.String({ format: 'date' }),
          exercise_id: Id,
        }),
        response: {
          [HTTP_STATUS.OK]: ExercisePreviousContext,
          [HTTP_STATUS.NOT_MODIFIED]: T.Null(),
          ...errorResponses,
        },
      },
    },
    (req, reply) =>
      sendCachedView(
        req,
        reply,
        `exercise-context:${req.query.date}:${req.query.exercise_id}`,
        () => store.exerciseContext(req.query.date, req.query.exercise_id),
      ),
  );

  app.get<{
    Querystring: { month: string };
  }>(
    apiPath(API_PATHS.workoutCalendar),
    {
      schema: {
        querystring: T.Object({
          month: T.String({ pattern: '^\\d{4}-\\d{2}$' }),
        }),
        response: {
          [HTTP_STATUS.OK]: WorkoutCalendarResponse,
          [HTTP_STATUS.NOT_MODIFIED]: T.Null(),
          ...errorResponses,
        },
      },
    },
    (req, reply) =>
      sendCachedView(req, reply, `workout-calendar:${req.query.month}`, () =>
        store.workoutCalendar(req.query.month),
      ),
  );

  app.get<{
    Querystring: {
      start?: string;
      end?: string;
      exercise_id?: string;
      muscle?: string;
      completion?: string;
      cursor?: string;
      until_date?: string;
      limit?: string;
    };
  }>(
    apiPath(API_PATHS.history),
    {
      schema: {
        querystring: T.Object({
          start: T.Optional(T.String({ format: 'date' })),
          end: T.Optional(T.String({ format: 'date' })),
          exercise_id: T.Optional(Id),
          muscle: T.Optional(T.String({ maxLength: 40 })),
          completion: T.Optional(
            T.Union([
              T.Literal('all'),
              T.Literal('completed'),
              T.Literal('incomplete'),
            ]),
          ),
          cursor: T.Optional(T.String({ format: 'date' })),
          until_date: T.Optional(T.String({ format: 'date' })),
          limit: T.Optional(T.String({ pattern: '^([1-9]\\d?|1\\d\\d|200)$' })),
        }),
        response: {
          [HTTP_STATUS.OK]: HistoryPageResponse,
          [HTTP_STATUS.NOT_MODIFIED]: T.Null(),
          ...errorResponses,
        },
      },
    },
    (req, reply) => {
      const q = req.query;
      const cacheKey = `history:${q.start ?? ''}:${q.end ?? ''}:${q.exercise_id ?? ''}:${q.muscle ?? ''}:${q.completion ?? ''}:${q.cursor ?? ''}:${q.until_date ?? ''}:${q.limit ?? ''}`;

      return sendCachedView(req, reply, cacheKey, () =>
        store.historyPage({
          ...q,
          limit: q.limit ? Number(q.limit) : undefined,
        }),
      );
    },
  );

  app.post<{ Body: typeof MutationRequest.static }>(
    apiPath(API_PATHS.mutations),
    {
      schema: {
        body: MutationRequest,
        response: {
          [HTTP_STATUS.OK]: T.Object({ revision: T.Integer() }),
          ...conflictErrorResponses,
        },
      },
    },
    async (req) => ({
      revision: store.applyMutations(
        req.body,
        '編集中の記録が別の端末で更新されています。下書きを保存して内容を確認してください。',
      ),
    }),
  );

  app.post<{ Body: typeof MutationInspectRequest.static }>(
    apiPath(API_PATHS.mutationsInspect),
    {
      schema: {
        body: MutationInspectRequest,
        response: {
          [HTTP_STATUS.OK]: ScopedSnapshotResponse,
          ...errorResponses,
        },
      },
    },
    async (req) => store.inspectScope(req.body),
  );
}
