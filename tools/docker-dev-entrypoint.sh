#!/bin/sh
set -eu

LOCK_FILE="/app/bun.lock"
HASH_FILE="/app/node_modules/.bun-lock.sha256"

if [ -f "$LOCK_FILE" ]; then
  CURRENT_HASH="$(sha256sum "$LOCK_FILE" | cut -d' ' -f1)"
  SAVED_HASH=""
  if [ -f "$HASH_FILE" ]; then
    SAVED_HASH="$(cat "$HASH_FILE")"
  fi

  if [ ! -d "/app/node_modules/.bin" ] || [ "$CURRENT_HASH" != "$SAVED_HASH" ]; then
    echo "[dev] Syncing dependencies with bun.lock..."
    bun install --frozen-lockfile
    printf '%s\n' "$CURRENT_HASH" > "$HASH_FILE"
  fi
fi

exec "$@"
