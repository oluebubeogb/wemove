#!/bin/sh
set -e

if [ -n "$DATABASE_URL" ]; then
  echo "[entrypoint] applying database migrations..."
  node_modules/.bin/tsx scripts/migrate.ts

  if [ "${SEED_ON_START:-false}" = "true" ]; then
    echo "[entrypoint] seeding demo data (SEED_ON_START=true)..."
    node_modules/.bin/tsx scripts/seed.ts || echo "[entrypoint] seed step failed; continuing startup"
  fi
else
  echo "[entrypoint] DATABASE_URL is not set; skipping migrations"
fi

exec "$@"
