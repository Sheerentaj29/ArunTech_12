#!/usr/bin/env bash
# ── ArunTech — stage/deploy fix for Turbopack external-package symlinks ──
#
# `next build` (standalone output) creates SYMLINKS inside
#   .next/standalone/.next/node_modules/
# for the external packages listed in next.config.ts serverExternalPackages
# (@prisma/client, sharp, pdfkit), named like `pdfkit-d5967b64ee09fcf0` →
# ../../node_modules/pdfkit.
#
# When such a standalone tree is packed for deployment, the packer walks
# `.next/node_modules/<pkg>-<hash>` FIRST (".next" sorts before
# "node_modules"), follows the symlink to the real package, and packs its
# files under the hash path — then SKIPS the real node_modules/<pkg> via its
# already-visited set. The deployed app ends up WITHOUT
# node_modules/@prisma/client (→ every API route 500s on module load with
# "Cannot find module '@prisma/client/runtime/library.js'") and without
# sharp/pdfkit (→ PDF/photo generation fails), while pages still render.
#
# FIX: run this AFTER assembling a deployment stage — it replaces every such
# symlink with a real copy of its target, so both paths ship real files.
#
# Usage:  bash scripts/fix-standalone-symlinks.sh [standalone-dir]
#         (default: .next/standalone)
set -euo pipefail

STANDALONE_DIR="${1:-.next/standalone}"
NODE_MODULES_LINKS="$STANDALONE_DIR/.next/node_modules"

if [ ! -d "$NODE_MODULES_LINKS" ]; then
  echo "no .next/node_modules under $STANDALONE_DIR — nothing to fix"
  exit 0
fi

count=0
while IFS= read -r -d '' link; do
  target="$(readlink "$link")"
  resolved="$(cd "$(dirname "$link")" && readlink -m "$target")"
  if [ -d "$resolved" ]; then
    rm "$link"
    cp -a "$resolved" "$link"
    echo "replaced symlink with real dir: ${link#./} (was -> $target)"
    count=$((count + 1))
  else
    echo "WARNING: symlink target not a directory: $link -> $target" >&2
  fi
done < <(find "$NODE_MODULES_LINKS" -type l -print0)

echo "symlinks replaced: $count"
