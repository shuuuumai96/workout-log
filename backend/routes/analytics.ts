import { Type as T } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { apiPath } from '../../shared/apiPaths.js';
import { HTTP_STATUS } from '../../shared/httpStatus.js';
import { AnalyticsSummaryResponse, Id, Params } from '../../shared/schemas.js';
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

  app.get<{
    Querystring: {
      exercise_id?: string;
      start?: string;
      end?: string;
      muscle?: string;
      completion?: string;
    };
  }>(
    apiPath('analytics/summary'),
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
  app.get<{ Params: { id: string } }>(
    apiPath('analytics/exercises/:id'),
    { schema: { params: Params, response: analyticsResponses } },
    (req, reply) =>
      sendCachedView(req, reply, `analytics:ex:${req.params.id}`, () =>
        analytics.exerciseSummary(req.params.id),
      ),
  );
}
