#!/usr/bin/env bash
# ZCode Sites start.sh for ArunTech (Next.js standalone + SQLite).
# Runs in the foreground on 0.0.0.0:3000.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

export NODE_ENV=production
export PORT="${PORT:-3000}"
export HOST=0.0.0.0 HOSTNAME=0.0.0.0
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=768}"
export DATA_DIR="${DATA_DIR:-$PWD/data}"
mkdir -p "$DATA_DIR"

# Writable workspace: the app writes the SQLite DB, uploads and generated
# PDFs under WORKSPACE_ROOT (lost when the instance is recycled).
export WORKSPACE_ROOT="$DATA_DIR/aruntech"
mkdir -p "$WORKSPACE_ROOT"

# Seed the writable workspace from the read-only package on first start.
for item in db storage assets; do
  if [ ! -e "$WORKSPACE_ROOT/$item" ]; then
    cp -r "$PWD/$item" "$WORKSPACE_ROOT/$item"
  fi
  # The package may carry read-only permission bits (or the unpack may own
  # files as a different user); SQLite needs the DB file AND its directory
  # writable, so force owner-write on everything we seeded.
  chmod -R u+w "$WORKSPACE_ROOT/$item" 2>/dev/null || true
done

# Hard requirement: the app must run against the seeded writable copy.
# Pointing Prisma at the read-only package copy would make every write
# (and any authenticated request) fail with SQLITE_READONLY.
export DATABASE_URL="file:$WORKSPACE_ROOT/db/custom.db"
if [ ! -f "$WORKSPACE_ROOT/db/custom.db" ]; then
  echo "FATAL: seeded database missing at $WORKSPACE_ROOT/db/custom.db" >&2
  exit 1
fi

# Next.js standalone server entry.
exec node server.js
