ArunTech — COMPLETE APPLICATION BACKUP (2026-12-30)
================================================================

Contents
--------
ArunTech_6/                 The complete ArunTech application (Next.js 16
                            App Router + Prisma/SQLite) — ALL source code,
                            report modules, components, pages, API routes,
                            styles, configuration, Prisma schema + migrations,
                            the populated SQLite database, uploaded/generated
                            assets and every project script, template and doc.
extra-sandbox-uploads/      Reference images included in the repository root.
.git/                       The FULL git history (commit history preserved —
                            the folder can be pushed straight to GitHub).
BACKUP-README.txt           This file.

Restore / run
-------------
1. cd ArunTech_6
2. npm ci            (installs the exact dependency tree — package-lock.json
                      is included; bun.lock is present for bun users)
3. npx prisma generate
4. npm run dev       (http://localhost:3000)
The database ships POPULATED at ArunTech_6/db/custom.db; .env already points
DATABASE_URL at it. Environment variables to configure separately (none are
required to run locally): optional GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET /
GOOGLE_REDIRECT_URI for Google sign-in — see .env.example for the placeholders.
Sign-in accounts live in the shipped database; the export password is
ArunTech@123 (see ArunTech_6/README.md).

Production build: npm run build && npm start  (standalone output; bun only
needed for the production start script).

Excluded from this ZIP (regenerable — reasons)
----------------------------------------------
ArunTech_6/node_modules/   (large) Restored exactly by: npm ci
ArunTech_6/.next/          (large) Build output — recreated by: npm run build
Nothing else was excluded. Hidden files (.env, .env.example, .gitignore,
.zcode-site.json*, dot-configs) are included. No secrets are present: .env
contains placeholders only (verified), Google OAuth keys are commented out.

Statistics
----------
Files included : 755 (+ this README)
Folders        : 228 (excl. node_modules/.next)
Source size    : 240.5 MiB (uncompressed)
DB snapshots   : consistent copies taken with the SQLite online-backup API
Generated      : 2026-12-30
