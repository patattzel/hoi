#!/usr/bin/env bash
set -euo pipefail

echo "==> Starting HOI..."

# Cloudron mounts persistent writable storage at /app/data
DATA_DIR="${HOI_DATA_DIR:-/app/data}"
mkdir -p "${DATA_DIR}/attachments" "${DATA_DIR}/pgdata" "${DATA_DIR}/cache"

# Restore permissions on /app/data (Cloudron requirement across restarts/restores)
if [[ "$(id -u)" == "0" ]]; then
  chown -R cloudron:cloudron "${DATA_DIR}"
  export HOME="${DATA_DIR}"
  export NODE_ENV="${NODE_ENV:-production}"
  export PORT="${PORT:-3000}"
  export HOI_DATA_DIR="${DATA_DIR}"
  # Disable demo seeding on Cloudron unless explicitly opted in
  export HOI_DEMO_MODE="${HOI_DEMO_MODE:-false}"
  echo "==> Dropping privileges to cloudron user and launching HOI server..."
  exec gosu cloudron:cloudron node /app/code/server/dist/index.js
else
  export HOME="${DATA_DIR}"
  exec node /app/code/server/dist/index.js
fi
