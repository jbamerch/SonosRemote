#!/bin/sh
set -e

DATA_DIR="$(dirname "${DB_PATH:-/app/data/sonosremote.db}")"
mkdir -p "$DATA_DIR" 2>/dev/null || true

# When started as root (e.g. Unraid host bind mounts owned by root or nobody:users),
# fix ownership on the data directory and immediately drop privileges to non-root `node`.
if [ "$(id -u)" = "0" ]; then
  chown -R node:node "$DATA_DIR" 2>/dev/null || true
  exec su-exec node "$@"
fi

exec "$@"
