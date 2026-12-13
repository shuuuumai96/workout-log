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
import type { AnalyticsService } from '../services/index.js';
import { createRevisionViewCache } from './httpCache.js';
import { errorResponses } from './responses.js';

export function registerAnalyticsRoutes(
  app: FastifyInstance,
  analytics: AnalyticsService,
) {
  const sendCachedView = createRevisionViewCache(() => analytics.revision());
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

  app.get<{
    Querystring: {
      exercise_id?: string;
      start?: string;
      end?: string;
      muscle?: string;
      completion?: string;
    };
  }>(
    apiPath(API_PATHS.analyticsSummary),
    {
      schema: {
        querystring: T.Object({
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
        }),
        response: analyticsResponses,
      },
    },
    (req, reply) => {
      const q = req.query;
      const cacheKey = `analytics:${q.exercise_id ?? ''}:${q.start ?? ''}:${q.end ?? ''}:${q.muscle ?? ''}:${q.completion ?? ''}`;

      return sendCachedView(req, reply, cacheKey, () =>
        analytics.summary({
          exercise_id: q.exercise_id,
          start: q.start,
          end: q.end,
          muscle: q.muscle,
          completion: q.completion,
        }),
      );
    },
  );

  app.get<{
    Querystring: {
      start?: string;
      end?: string;
      muscle?: string;
    };
  }>(
    apiPath(API_PATHS.analyticsOverview),
    {
      schema: {
        querystring: T.Object({
          start: T.Optional(T.String({ format: 'date' })),
          end: T.Optional(T.String({ format: 'date' })),
          muscle: T.Optional(T.String({ maxLength: 40 })),
        }),
        response: overviewResponses,
      },
    },
    (req, reply) => {
      const q = req.query;
      const cacheKey = `analytics:overview:${q.start ?? ''}:${q.end ?? ''}:${q.muscle ?? ''}`;

      return sendCachedView(req, reply, cacheKey, () =>
        analytics.overview({
          start: q.start,
          end: q.end,
          muscle: q.muscle,
        }),
      );
    },
  );

  app.get<{
    Querystring: {
      exercise_id: string;
    };
  }>(
    apiPath(API_PATHS.analyticsExerciseDetail),
    {
      schema: {
        querystring: T.Object({
          exercise_id: Id,
        }),
        response: detailResponses,
      },
    },
    (req, reply) =>
      sendCachedView(
        req,
        reply,
        `analytics:detail:${req.query.exercise_id}`,
        () => analytics.exerciseDetail(req.query.exercise_id),
      ),
  );

  app.get<{ Params: { id: string } }>(
    apiPath('analytics/exercises/:id'),
    { schema: { params: Params, response: analyticsResponses } },
    (req, reply) =>
      sendCachedView(req, reply, `analytics:ex:${req.params.id}`, () =>
        analytics.exerciseSummary(req.params.id),
      ),
  );
}
