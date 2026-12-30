#!/usr/bin/env bash
# Fresh stage derivation for ZCode Sites (no previous stage to reuse).
# Mirrors rebuild-stage.sh but derives node_modules / .next/node_modules /
# lib from the current standalone build output instead of a prior stage.
set -euo pipefail
P="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$P"

[ -f .next/BUILD_ID ] || { echo "✗ no build — run npm run build first"; exit 1; }
STAGE="$P/.zcode-site/stage"
rm -rf "$STAGE"
mkdir -p "$STAGE/.next"

# 1. .next/* from the standalone output (except node_modules + static).
for f in .next/standalone/.next/*; do
  base="$(basename "$f")"
  [ "$base" = "node_modules" ] && continue
  [ "$base" = "static" ] && continue
  cp -a "$f" "$STAGE/.next/$base"
done
cp .next/BUILD_ID "$STAGE/.next/BUILD_ID"
cp .next/standalone/package.json "$STAGE/package.json"
cp .next/standalone/server.js "$STAGE/server.js"
cp -a public "$STAGE/public"
mkdir -p "$STAGE/db"
cp -f "$P/db/custom.db" "$STAGE/db/custom.db"
[ -d "$P/db/approved-pdfs" ] && cp -a "$P/db/approved-pdfs" "$STAGE/db/"
cp -a storage "$STAGE/storage"
cp -a assets "$STAGE/assets"

# 2. Fresh static assets.
cp -a .next/static "$STAGE/.next/static"

# 3. node_modules: traced copy, pruned (dev-only + unused wasm engines).
cp -a .next/standalone/node_modules "$STAGE/node_modules"
rm -rf "$STAGE/node_modules/typescript"
rm -f "$STAGE/node_modules/@prisma/client/runtime/"*.wasm \
      "$STAGE/node_modules/@prisma/client/runtime/"*wasm-base64*

# 4. .next/node_modules: hash-named packages dereferenced into full real
#    copies of the top-level traced packages (as the previous stage had).
mkdir -p "$STAGE/.next/node_modules/@prisma"
cp -a "$STAGE/node_modules/pdfkit" "$STAGE/.next/node_modules/pdfkit-d5967b64ee09fcf0"
cp -a "$STAGE/node_modules/sharp"  "$STAGE/.next/node_modules/sharp-20c6a5da84e2135f"
cp -a "$STAGE/node_modules/@prisma/client" \
      "$STAGE/.next/node_modules/@prisma/client-2c3a283f134fdcb6"

# 5. Native libs the Prisma SQLite engine dlopens (libssl/libcrypto/libz/
#    libzstd). Copied with -L so no symlinks enter the stage.
mkdir -p "$STAGE/lib"
for l in libssl.so.3 libcrypto.so.3 libz.so.1 libzstd.so.1; do
  cp -L "/lib/x86_64-linux-gnu/$l" "$STAGE/lib/$l"
done

# 6. start.sh (persistent template with DB-persistence logic).
cp "$P/.zcode-site/stage-start.sh" "$STAGE/start.sh"
chmod +x "$STAGE/start.sh"

# 7. Sanity checks.
BAD="$(find "$STAGE" -type l | head -3)"
[ -z "$BAD" ] || { echo "✗ symlinks present in stage: $BAD"; exit 1; }
diff -q .next/BUILD_ID "$STAGE/.next/BUILD_ID" >/dev/null || { echo "✗ BUILD_ID mismatch"; exit 1; }
for d in src tests docs examples scripts mini-services upload prisma; do
  [ -e "$STAGE/$d" ] && { echo "✗ dev dir leaked into stage: $d"; exit 1; }
done
echo "✓ stage built ($(du -sh "$STAGE" | cut -f1), $(find "$STAGE" -type f | wc -l) files, BUILD_ID $(cat "$STAGE/.next/BUILD_ID"))"
