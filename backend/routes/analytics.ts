import { Type as T } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { API_PATHS, apiPath } from '../../shared/apiPaths.js';
import { HTTP_STATUS } from '../../shared/httpStatus.js';
import {
  AnalyticsExerciseDetailResponse,
  AnalyticsOverviewResponse,
  AnalyticsSummaryResponse,
  Id,
  Params,
} from '../../shared/schemas.js';
import { DateRange, type AnalyticsService } from '../services/index.js';
import type { SendCachedView } from './httpCache.js';
import { errorResponses } from './responses.js';

const AnalyticsSummaryQuery = T.Object({
  exercise_id: T.Optional(Id),
  start: T.Optional(T.String({ format: 'date' })),
  end: T.Optional(T.String({ format: 'date' })),
  muscle: T.Optional(T.String({ maxLength: 40 })),
  completion: T.Optional(
    T.Union([
      T.Literal('all'),
      T.Literal('completed'),
      T.Literal('incomplete'),
    ]),
  ),
});

const AnalyticsOverviewQuery = T.Object({
  start: T.Optional(T.String({ format: 'date' })),
  end: T.Optional(T.String({ format: 'date' })),
  muscle: T.Optional(T.String({ maxLength: 40 })),
});

const AnalyticsExerciseDetailQuery = T.Object({
  exercise_id: Id,
});

export function registerAnalyticsRoutes(
  app: FastifyInstance,
  analytics: AnalyticsService,
  sendCachedView: SendCachedView,
) {
  const analyticsResponses = {
    [HTTP_STATUS.OK]: AnalyticsSummaryResponse,
    [HTTP_STATUS.NOT_MODIFIED]: T.Null(),
    ...errorResponses,
  };
  const overviewResponses = {
    [HTTP_STATUS.OK]: AnalyticsOverviewResponse,
    [HTTP_STATUS.NOT_MODIFIED]: T.Null(),
    ...errorResponses,
  };
  const detailResponses = {
    [HTTP_STATUS.OK]: AnalyticsExerciseDetailResponse,
    [HTTP_STATUS.NOT_MODIFIED]: T.Null(),
    ...errorResponses,
  };

  app.get<{ Querystring: typeof AnalyticsSummaryQuery.static }>(
    apiPath(API_PATHS.analyticsSummary),
    {
      schema: {
        querystring: AnalyticsSummaryQuery,
        response: analyticsResponses,
      },
    },
    (req, reply) => {
      const q = req.query;

      return sendCachedView(req, reply, () =>
        analytics.summary({
          exercise_id: q.exercise_id,
          range: DateRange.fromRaw({ start: q.start, end: q.end }),
          muscle: q.muscle,
          completion: q.completion,
        }),
      );
    },
  );

  app.get<{ Querystring: typeof AnalyticsOverviewQuery.static }>(
    apiPath(API_PATHS.analyticsOverview),
    {
      schema: {
        querystring: AnalyticsOverviewQuery,
        response: overviewResponses,
      },
    },
    (req, reply) => {
      const q = req.query;

      return sendCachedView(req, reply, () =>
        analytics.overview({
          range: DateRange.fromRaw({ start: q.start, end: q.end }),
          muscle: q.muscle,
        }),
      );
    },
  );

  app.get<{ Querystring: typeof AnalyticsExerciseDetailQuery.static }>(
    apiPath(API_PATHS.analyticsExerciseDetail),
    {
      schema: {
        querystring: AnalyticsExerciseDetailQuery,
        response: detailResponses,
      },
    },
    (req, reply) =>
      sendCachedView(req, reply, () =>
        analytics.exerciseDetail(req.query.exercise_id),
      ),
  );

  app.get<{ Params: typeof Params.static }>(
    apiPath('analytics/exercises/:id'),
    { schema: { params: Params, response: analyticsResponses } },
    (req, reply) =>
      sendCachedView(req, reply, () =>
        analytics.exerciseSummary(req.params.id),
      ),
  );
}
