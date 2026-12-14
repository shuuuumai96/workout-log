FROM oven/bun:1.4.5-slim AS base
WORKDIR /app

FROM base AS manifests
COPY --chown=bun:bun package.json bun.lock ./

FROM manifests AS dependencies
RUN chown bun:bun /app
USER bun
RUN bun install --frozen-lockfile \
  && sha256sum bun.lock | cut -d' ' -f1 > node_modules/.bun-lock.sha256

FROM dependencies AS development
ENV NODE_ENV=development
USER root
COPY --chmod=755 tools/docker-dev-entrypoint.sh /usr/local/bin/docker-dev-entrypoint.sh
RUN mkdir -p data && chown bun:bun /app data
COPY --chown=bun:bun . .
USER bun
ENTRYPOINT ["/usr/local/bin/docker-dev-entrypoint.sh"]

FROM dependencies AS e2e
ENV NODE_ENV=development PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
USER root
COPY --chmod=755 tools/docker-dev-entrypoint.sh /usr/local/bin/docker-dev-entrypoint.sh
RUN apt-get update \
  && apt-get install -y --no-install-recommends fonts-noto-cjk \
  && bunx playwright install --with-deps chromium \
  && chmod -R o+rX /ms-playwright \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p data \
  && chown bun:bun /app data
USER bun
ENTRYPOINT ["/usr/local/bin/docker-dev-entrypoint.sh"]

FROM node:22.23.5-bookworm-slim AS build
WORKDIR /app
COPY --from=base /usr/local/bin/bun /usr/local/bin/bun
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .
RUN bun run typecheck && node ./node_modules/vite/bin/vite.js build && bun tools/compress-web-assets.mjs && bun run openapi

FROM manifests AS runtime-dependencies
RUN bun install --frozen-lockfile --production

FROM base
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATABASE_PATH=/app/data/workout.db BACKUP_DIR=/app/data/backups
COPY --from=runtime-dependencies --chown=bun:bun /app/package.json /app/bun.lock ./
COPY --from=runtime-dependencies --chown=bun:bun /app/node_modules ./node_modules
COPY --from=build --chown=bun:bun /app/backend ./backend
COPY --from=build --chown=bun:bun /app/shared ./shared
COPY --from=build --chown=bun:bun /app/dist ./dist
RUN mkdir -p data && chown bun:bun data
USER bun
EXPOSE 3000
CMD ["bun", "backend/server.ts"]
