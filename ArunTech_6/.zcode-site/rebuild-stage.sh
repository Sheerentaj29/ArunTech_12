#!/usr/bin/env bash
# Rebuild .zcode-site/stage from the current .next standalone build.
#
# The stage keeps the ALREADY-PRUNED runtime trees from the previous stage
# (node_modules — typescript and the big @prisma wasm engine files removed,
# .next/node_modules — the three hash-named packages dereferenced into real
# copies) because package versions rarely change between builds; when they
# do, delete the saved copies and re-derive:
#   1. rm -rf node_modules/.next/node_modules + restore from the fresh
#      standalone output, re-apply the pruning,
#   2. re-dereference: cp -a node_modules/@prisma/client ->
#      .next/node_modules/@prisma/client-<hash>; same for pdfkit/sharp.
# The Debian 12 libs in stage/lib (libssl/libcrypto/libz/libzstd for the
# Prisma SQLite engine) are also carried over.
set -euo pipefail
P="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$P"

[ -f .next/BUILD_ID ] || { echo "✗ no build — run npm run build first"; exit 1; }
STAGE="$P/.zcode-site/stage"
KEEP="/tmp/aruntech-stage-keep-$$"
mkdir -p "$KEEP"

# 1. Save the pruned runtime trees + native libs from the previous stage.
if [ -d "$STAGE" ]; then
  [ -d "$STAGE/node_modules" ] && mv "$STAGE/node_modules" "$KEEP/node_modules"
  [ -d "$STAGE/.next/node_modules" ] && mv "$STAGE/.next/node_modules" "$KEEP/next-node-modules"
  [ -d "$STAGE/lib" ] && mv "$STAGE/lib" "$KEEP/lib"
  rm -rf "$STAGE"
fi

# 2. Fresh stage from the new standalone output (runtime pieces only — no
#    src/docs/tests/examples/scripts/mini-services/upload/prisma dev files).
mkdir -p "$STAGE/.next"
for f in .next/standalone/.next/*; do
  base="$(basename "$f")"
  [ "$base" = "node_modules" ] && continue
  cp -a "$f" "$STAGE/.next/$base"
done
cp .next/BUILD_ID "$STAGE/.next/BUILD_ID"
cp .next/standalone/package.json "$STAGE/package.json"
cp .next/standalone/server.js "$STAGE/server.js"
cp -a .next/standalone/public "$STAGE/public"
# The DATABASE is copied from the project root, NOT the standalone build's
# traced copy — the traced snapshot goes stale whenever db/custom.db changes
# without a rebuild (e.g. an admin password reset), which would resurrect
# the old credentials on the next stage rebuild.
if [ -f "$P/db/custom.db" ]; then
  mkdir -p "$STAGE/db"
  cp -f "$P/db/custom.db" "$STAGE/db/custom.db"
  # carry the packaged approved-pdfs folder if present
  [ -d "$P/db/approved-pdfs" ] && cp -a "$P/db/approved-pdfs" "$STAGE/db/"
else
  cp -a .next/standalone/db "$STAGE/db"
fi
cp -a .next/standalone/storage "$STAGE/storage"
cp -a .next/standalone/assets "$STAGE/assets"

# 3. Static assets (replacing the standalone's partial copy if present).
rm -rf "$STAGE/.next/static"
cp -a .next/static "$STAGE/.next/static"

# 4. Restore the saved runtime trees.
if [ -d "$KEEP/node_modules" ]; then mv "$KEEP/node_modules" "$STAGE/node_modules"; fi
if [ -d "$KEEP/next-node-modules" ]; then mv "$KEEP/next-node-modules" "$STAGE/.next/node_modules"; fi
if [ -d "$KEEP/lib" ]; then mv "$KEEP/lib" "$STAGE/lib"; fi
rm -rf "$KEEP"

# 5. start.sh (persistent template).
cp "$P/.zcode-site/stage-start.sh" "$STAGE/start.sh"
chmod +x "$STAGE/start.sh"

# 6. Sanity checks — no symlinks (the packer dedupes by realpath and would
#    drop the packages), build id matches, no stray dev files.
BAD="$(find "$STAGE" -type l | head -3)"
[ -z "$BAD" ] || { echo "✗ symlinks present in stage: $BAD"; exit 1; }
diff -q .next/BUILD_ID "$STAGE/.next/BUILD_ID" >/dev/null || { echo "✗ BUILD_ID mismatch"; exit 1; }
for d in src tests docs examples scripts mini-services upload prisma; do
  [ -e "$STAGE/$d" ] && { echo "✗ dev dir leaked into stage: $d"; exit 1; }
done
echo "✓ stage rebuilt ($(du -sh "$STAGE" | cut -f1), BUILD_ID $(cat "$STAGE/.next/BUILD_ID"))"
