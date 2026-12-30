#!/usr/bin/env bash
# ZCode Sites start.sh — ArunTech (Next.js standalone production build)
set -euo pipefail
export ARUNTECH_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ARUNTECH_ROOT"

export NODE_ENV=production
export PORT="${PORT:-3000}"
export HOST=0.0.0.0 HOSTNAME=0.0.0.0
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=768}"
export DATA_DIR="${DATA_DIR:-$PWD/data}"
mkdir -p "$DATA_DIR"

# The Prisma SQLite engine dlopens system libssl.so.3 / libcrypto.so.3.
export LD_LIBRARY_PATH="$ARUNTECH_ROOT/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"

mkdir -p "$DATA_DIR/db" "$DATA_DIR/db/backups"

# ── DATABASE PERSISTENCE (fix, 2026-12-30) ──────────────────────────────────
# The OLD start script force-copied the packaged database over the runtime
# database on EVERY boot (cp -f). That destroyed every account, password
# reset and report created through the application since the last start —
# the admin had to re-save employee passwords after every restart or new
# preview. The runtime database is now the SOURCE OF TRUTH and is seeded
# from the packaged copy ONLY:
#   · on the very first boot (no runtime database yet), or
#   · when the package deliberately ships a NEW database (detected by the
#     packaged database's content hash changing) — and even then the
#     previous runtime database is backed up to $DATA_DIR/db/backups/
#     first, so nothing is ever silently destroyed.
# Normal restarts, redeploys and new preview sessions with an unchanged
# packaged database keep the runtime database exactly as the application
# left it — employee accounts and their password hashes persist.
PKG_DB="$ARUNTECH_ROOT/db/custom.db"
RUN_DB="$DATA_DIR/db/custom.db"
STAMP_FILE="$DATA_DIR/db/.packaged-db-sha"
PKG_STAMP="$(sha256sum "$PKG_DB" 2>/dev/null | cut -d' ' -f1 || echo "none")"
RUN_STAMP="$(cat "$STAMP_FILE" 2>/dev/null || true)"
if [ ! -s "$RUN_DB" ] || [ "$RUN_STAMP" != "$PKG_STAMP" ]; then
  if [ -s "$RUN_DB" ]; then
    cp "$RUN_DB" "$DATA_DIR/db/backups/custom-$(date +%Y%m%d-%H%M%S).db"
    echo "[start] The package ships a new database — previous runtime database backed up to db/backups/."
  fi
  cp "$PKG_DB" "$RUN_DB"
  printf '%s' "$PKG_STAMP" > "$STAMP_FILE"
  echo "[start] Seeded the runtime database from the packaged copy."
else
  echo "[start] Existing runtime database kept — accounts and passwords persist."
fi

# Seed-if-missing for the file assets (never overwrite runtime copies —
# uploads created through the app live under $DATA_DIR/storage).
[ -d "$ARUNTECH_ROOT/db/approved-pdfs" ] && cp -rn "$ARUNTECH_ROOT/db/approved-pdfs" "$DATA_DIR/db/" 2>/dev/null || true
[ -d "$DATA_DIR/storage" ] || cp -r "$ARUNTECH_ROOT/storage" "$DATA_DIR/storage"
[ -d "$DATA_DIR/assets" ] || cp -r "$ARUNTECH_ROOT/assets" "$DATA_DIR/assets"
mkdir -p "$DATA_DIR/node_modules"
[ -d "$DATA_DIR/node_modules/geist" ] || cp -r "$ARUNTECH_ROOT/node_modules/geist" "$DATA_DIR/node_modules/geist"

export WORKSPACE_ROOT="$DATA_DIR"
export DATABASE_URL="file:$DATA_DIR/db/custom.db"
export NEXT_TELEMETRY_DISABLED=1

exec node server.js
