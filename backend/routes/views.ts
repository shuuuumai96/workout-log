import { Type as T } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { API_PATHS, apiPath } from '../../shared/apiPaths.js';
import { HTTP_STATUS } from '../../shared/httpStatus.js';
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
import {
  DateRange,
  LocalDate,
  YearMonth,
  type JournalService,
} from '../services/index.js';
import type { SendCachedView } from './httpCache.js';
import { conflictErrorResponses, errorResponses } from './responses.js';

const HomeQuery = T.Object({
  today: T.Optional(T.String({ format: 'date' })),
  month: T.Optional(T.String({ pattern: '^\\d{4}-\\d{2}$' })),
});

const RecordDayQuery = T.Object({
  date: T.String({ format: 'date' }),
});

const ExerciseContextQuery = T.Object({
  date: T.String({ format: 'date' }),
  exercise_id: Id,
});

const WorkoutCalendarQuery = T.Object({
  month: T.String({ pattern: '^\\d{4}-\\d{2}$' }),
});

const HistoryQuery = T.Object({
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
  q: T.Optional(T.String({ maxLength: 100 })),
  cursor: T.Optional(T.String({ format: 'date' })),
  until_date: T.Optional(T.String({ format: 'date' })),
  limit: T.Optional(T.String({ pattern: '^([1-9]\\d?|1\\d\\d|200)$' })),
});

export function registerViewRoutes(
  app: FastifyInstance,
  journal: JournalService,
  sendCachedView: SendCachedView,
) {
  app.get(apiPath(API_PATHS.health), async () => journal.health());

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
    (req, reply) => sendCachedView(req, reply, () => journal.bootstrap()),
  );

  app.get<{ Querystring: typeof HomeQuery.static }>(
    apiPath(API_PATHS.home),
    {
      schema: {
        querystring: HomeQuery,
        response: {
          [HTTP_STATUS.OK]: HomeOverviewResponse,
          [HTTP_STATUS.NOT_MODIFIED]: T.Null(),
          ...errorResponses,
        },
      },
    },
    (req, reply) => {
      const { today, month } = journal.resolveHomeRange(
        req.query.today,
        req.query.month,
      );

      return sendCachedView(
        req,
        reply,
        () => journal.homeOverview(today, month),
        { today: today.value, month: month.value },
      );
    },
  );

  app.get<{ Querystring: typeof RecordDayQuery.static }>(
    apiPath(API_PATHS.recordDay),
    {
      schema: {
        querystring: RecordDayQuery,
        response: {
          [HTTP_STATUS.OK]: RecordDayResponse,
          [HTTP_STATUS.NOT_MODIFIED]: T.Null(),
          ...errorResponses,
        },
      },
    },
    (req, reply) =>
      sendCachedView(req, reply, () =>
        journal.recordDay(new LocalDate(req.query.date)),
      ),
  );

  app.get<{ Querystring: typeof ExerciseContextQuery.static }>(
    apiPath(API_PATHS.exerciseContext),
    {
      schema: {
        querystring: ExerciseContextQuery,
        response: {
          [HTTP_STATUS.OK]: ExercisePreviousContext,
          [HTTP_STATUS.NOT_MODIFIED]: T.Null(),
          ...errorResponses,
        },
      },
    },
    (req, reply) =>
      sendCachedView(req, reply, () =>
        journal.exerciseContext(
          new LocalDate(req.query.date),
          req.query.exercise_id,
        ),
      ),
  );

  app.get<{ Querystring: typeof WorkoutCalendarQuery.static }>(
    apiPath(API_PATHS.workoutCalendar),
    {
      schema: {
        querystring: WorkoutCalendarQuery,
        response: {
          [HTTP_STATUS.OK]: WorkoutCalendarResponse,
          [HTTP_STATUS.NOT_MODIFIED]: T.Null(),
          ...errorResponses,
        },
      },
    },
    (req, reply) =>
      sendCachedView(req, reply, () =>
        journal.workoutCalendar(new YearMonth(req.query.month)),
      ),
  );

  app.get<{ Querystring: typeof HistoryQuery.static }>(
    apiPath(API_PATHS.history),
    {
      schema: {
        querystring: HistoryQuery,
        response: {
          [HTTP_STATUS.OK]: HistoryPageResponse,
          [HTTP_STATUS.NOT_MODIFIED]: T.Null(),
          ...errorResponses,
        },
      },
    },
    (req, reply) => {
      const q = req.query;

      return sendCachedView(req, reply, () =>
        journal.historyPage({
          range: DateRange.fromRaw({ start: q.start, end: q.end }),
          exercise_id: q.exercise_id,
          muscle: q.muscle,
          completion: q.completion,
          query: q.q,
          cursor: q.cursor ? new LocalDate(q.cursor) : undefined,
          until_date: q.until_date ? new LocalDate(q.until_date) : undefined,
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
    async (req) => journal.applyMutations(req.body),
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
    async (req) => journal.inspectScope(req.body),
  );
}
