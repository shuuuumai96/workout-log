FROM oven/bun:1.4.5-slim AS base
WORKDIR /app

FROM base AS manifests
COPY package.json bun.lock ./

FROM manifests AS dependencies
RUN bun install --frozen-lockfile

FROM dependencies AS development
ENV NODE_ENV=development
RUN mkdir -p data && chown bun:bun /app data node_modules
COPY --chown=bun:bun . .
USER bun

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
