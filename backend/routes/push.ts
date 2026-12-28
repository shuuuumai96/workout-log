import { Type as T } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { API_PATHS, apiPath } from '../../shared/apiPaths.js';
import { HTTP_STATUS } from '../../shared/httpStatus.js';
import {
  PushEndpoint,
  ScheduledFireTime,
  type PushTimerService,
} from '../services/index.js';
import { errorResponses } from './responses.js';

const SchedulePushTimerBody = T.Object(
  {
    endpoint: T.String({ minLength: 1, maxLength: 2048 }),
    fireAtMs: T.Integer(),
  },
  { additionalProperties: false },
);

const CancelPushTimerBody = T.Object(
  {
    endpoint: T.String({ minLength: 1, maxLength: 2048 }),
  },
  { additionalProperties: false },
);

export function registerPushRoutes(
  app: FastifyInstance,
  pushTimers: PushTimerService,
) {
  app.get(
    apiPath(API_PATHS.pushVapidPublicKey),
    {
      schema: {
        response: {
          [HTTP_STATUS.OK]: T.Object({ publicKey: T.String() }),
        },
      },
    },
    async () => ({ publicKey: pushTimers.publicKey() }),
  );

  app.put<{ Body: typeof SchedulePushTimerBody.static }>(
    apiPath(API_PATHS.pushTimer),
    {
      schema: {
        body: SchedulePushTimerBody,
        response: {
          [HTTP_STATUS.OK]: T.Object({ scheduled: T.Boolean() }),
          ...errorResponses,
        },
      },
    },
    async (req) => {
      pushTimers.schedule(
        new PushEndpoint(req.body.endpoint),
        ScheduledFireTime.forSchedule(req.body.fireAtMs),
      );

      return { scheduled: true };
    },
  );

  app.post<{ Body: typeof CancelPushTimerBody.static }>(
    apiPath(API_PATHS.pushTimerCancel),
    {
      schema: {
        body: CancelPushTimerBody,
        response: {
          [HTTP_STATUS.OK]: T.Object({ scheduled: T.Boolean() }),
          ...errorResponses,
        },
      },
    },
    async (req) => {
      pushTimers.cancel(new PushEndpoint(req.body.endpoint));

      return { scheduled: false };
    },
  );
}
