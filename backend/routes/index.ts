import type { FastifyInstance } from 'fastify';
import type { BackendServices } from '../services/index.js';
import { registerAnalyticsRoutes } from './analytics.js';
import { createRevisionViewCache } from './httpCache.js';
import { registerPushRoutes } from './push.js';
import { registerResourceRoutes } from './resources.js';
import { registerTransferRoutes } from './transfer.js';
import { registerViewRoutes } from './views.js';

export { matchesEtag, selectEncoding } from './httpCache.js';

export { ApiErrorResponse, ConflictErrorResponse } from './responses.js';

/** すべてのHTTP APIルートを公開ファサード経由でFastifyへ登録する。 */
export function registerRoutes(
  app: FastifyInstance,
  services: BackendServices,
) {
  const sendCachedView = createRevisionViewCache(
    () => services.journal.revision().value,
  );

  registerViewRoutes(app, services.journal, sendCachedView);
  registerResourceRoutes(app, services.resources);
  registerAnalyticsRoutes(app, services.analytics, sendCachedView);
  registerTransferRoutes(app, services.transfer);
  registerPushRoutes(app, services.pushTimer);
}
