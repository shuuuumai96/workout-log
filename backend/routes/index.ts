import type { FastifyInstance } from 'fastify';
import type { BackendServices } from '../services/index.js';
import { registerAnalyticsRoutes } from './analytics.js';
import { registerPushRoutes } from './push.js';
import { registerResourceRoutes } from './resources.js';
import { registerTransferRoutes } from './transfer.js';
import { registerViewRoutes } from './views.js';

export { ApiErrorResponse, ConflictErrorResponse } from './responses.js';

/** すべてのHTTP APIルートを公開ファサード経由でFastifyへ登録する。 */
export function registerRoutes(
  app: FastifyInstance,
  services: BackendServices,
) {
  registerViewRoutes(app, services.journal);
  registerResourceRoutes(app, services.resources);
  registerAnalyticsRoutes(app, services.analytics);
  registerTransferRoutes(app, services.transfer);
  registerPushRoutes(app, services.pushTimer);
}
