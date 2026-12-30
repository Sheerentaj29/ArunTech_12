#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# verify-credential-persistence.sh — end-to-end employee credential persistence
# verification against the DEPLOYMENT artifact (.zcode-site/stage + start.sh).
#
# Reproduces the exact reported failure scenario:
#   1. first boot seeds the runtime database from the packaged copy
#   2. admin creates an employee (email + password) through the real API
#   3. the site is STOPPED and STARTED AGAIN (preview restart / revisit)
#   4. the employee must still log in with the SAME credentials
#   5. profile updates (name only / empty password) must NOT reset passwords
#   6. an explicit admin password reset must take effect (old password dies)
#
# The test runs entirely against a throwaway DATA_DIR (mktemp under /tmp):
# the packaged db/custom.db is NEVER touched — verified by sha256 before and
# after. The first admin's password is changed ONLY in the throwaway copy,
# using the project's own sanctioned reset tool (scripts/reset-admin-password.mjs).
#
# Usage (from the project root, dev server may keep running on port 3000):
#   bash scripts/verify-credential-persistence.sh
# Requires: a built stage (bash .zcode-site/build-stage-fresh.sh) and
# node_modules installed (for the reset script's Prisma/bcrypt imports).
set -uo pipefail

P="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STAGE="$P/.zcode-site/stage"
PORT="${PERSIST_TEST_PORT:-3100}"
BASE="http://127.0.0.1:$PORT"
TEST_ROOT="$(mktemp -d /tmp/aruntech-persist-XXXXXX)"
ADMIN_PW="PersistTest#Admin9"
EMP_EMAIL="persist.employee@aruntech.test"
EMP_PW="PersistTest#Emp1"
EMP_PW2="PersistTest#Emp2"
SRV_PID=""

PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); echo "  ✓ $1"; }
bad()  { FAIL=$((FAIL+1)); echo "  ✗ $1"; }
step() { echo ""; echo "── $1 ─────────────────────────────────"; }

cleanup() {
  [ -n "$SRV_PID" ] && kill "$SRV_PID" 2>/dev/null
  wait "$SRV_PID" 2>/dev/null
}
trap cleanup EXIT

[ -f "$STAGE/start.sh" ] || { echo "✗ stage missing — run: bash .zcode-site/build-stage-fresh.sh"; exit 1; }
[ -d "$P/node_modules/prisma" ] || { echo "✗ node_modules missing — run: npm install"; exit 1; }

PKG_SHA_BEFORE="$(sha256sum "$P/db/custom.db" | cut -d' ' -f1)"

boot() { # $1 = boot label; sets SRV_PID; waits until GET / answers 200
  # NOTE: background the server DIRECTLY (no subshell wrapper) so SRV_PID
  # is the real server process — start.sh execs node, so the PID survives
  # as the node process and stop_server can genuinely kill it.
  ( cd "$STAGE" && DATA_DIR="$TEST_ROOT/data" PORT=$PORT \
      exec bash start.sh > "$TEST_ROOT/boot-$1.log" 2>&1 < /dev/null ) &
  SRV_PID=$!
  for _ in $(seq 1 60); do
    local code
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "$BASE/" || true)"
    if [ "$code" = "200" ]; then
      # The 200 must come from THIS server, not a stale one on the port:
      # if our process died (e.g. EADDRINUSE), fail loudly with the log.
      if ! kill -0 "$SRV_PID" 2>/dev/null; then
        echo "✗ server process died during boot $1"; tail -20 "$TEST_ROOT/boot-$1.log"; exit 1
      fi
      return 0
    fi
    sleep 0.5
  done
  echo "✗ server did not come up (boot $1)"; tail -20 "$TEST_ROOT/boot-$1.log"; exit 1
}
stop_server() {
  [ -n "$SRV_PID" ] && kill "$SRV_PID" 2>/dev/null
  wait "$SRV_PID" 2>/dev/null; SRV_PID=""
  # Wait until the port is ACTUALLY free, otherwise the next boot would
  # silently talk to a stale server and the restart test would be void.
  for _ in $(seq 1 60); do
    curl -s -o /dev/null --max-time 1 "$BASE/" 2>/dev/null && sleep 0.5 || return 0
  done
  echo "✗ port $PORT still busy after stopping the server"; exit 1
}

login() { # $1=email $2=password $3=cookie-jar (writes jar); echoes HTTP code
  curl -s -o /dev/null -w '%{http_code}' -c "$3" \
    -H 'Content-Type: application/json' \
    -d "{\"email\":\"$1\",\"password\":\"$2\"}" "$BASE/api/auth"
}

echo "Throwaway test root: $TEST_ROOT"

# ── 1. First boot: seeds the runtime database ──────────────────────────────
step "1. First boot (must seed the runtime database from the packaged copy)"
boot 1
grep -q "Seeded the runtime database from the packaged copy" "$TEST_ROOT/boot-1.log" \
  && ok "first boot seeded the runtime database" \
  || bad "first boot did not seed (log: $(tail -3 "$TEST_ROOT/boot-1.log" | tr '\n' ' '))"
stop_server

# ── 2. Explicit admin reset on the THROWAWAY copy (sanctioned tool) ─────────
step "2. Admin password reset on the throwaway copy (scripts/reset-admin-password.mjs)"
RESET_OUT="$(cd "$P" && DATABASE_URL="file:$TEST_ROOT/data/db/custom.db" \
  node scripts/reset-admin-password.mjs "$ADMIN_PW" 2>&1)" \
  && ok "admin password reset in the throwaway copy" \
  || { bad "admin reset failed: $RESET_OUT"; exit 1; }
ADMIN_EMAIL="$(printf '%s' "$RESET_OUT" | grep -oE '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}' | head -1)"
echo "  · admin account under test: $ADMIN_EMAIL"

# ── 3. Second boot: restart must KEEP the runtime database ─────────────────
step "3. Restart (must keep the existing runtime database — no reseed)"
boot 2
grep -q "Existing runtime database kept" "$TEST_ROOT/boot-2.log" \
  && ok "restart kept the runtime database (no reseed)" \
  || bad "restart reseeded the database (log: $(tail -3 "$TEST_ROOT/boot-2.log" | tr '\n' ' '))"

# ── 4. Admin logs in; creates an employee through the real API ─────────────
step "4. Admin sign-in + employee creation through POST /api/users"
code="$(login "$ADMIN_EMAIL" "$ADMIN_PW" "$TEST_ROOT/admin.jar")"
[ "$code" = "200" ] && ok "admin login after restart: 200" || bad "admin login: $code"
code="$(curl -s -o "$TEST_ROOT/create.json" -w '%{http_code}' \
  -b "$TEST_ROOT/admin.jar" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMP_EMAIL\",\"name\":\"Persistence Test Employee\",\"password\":\"$EMP_PW\",\"role\":\"EMPLOYEE\"}" \
  "$BASE/api/users")"
[ "$code" = "201" ] && ok "employee created via API: 201" || { bad "employee creation: $code — $(cat "$TEST_ROOT/create.json")"; }
EMP_ID="$(grep -oE '"id":"[^"]+"' "$TEST_ROOT/create.json" | head -1 | cut -d'"' -f4)"

# ── 5. THE reported bug: restart, employee must still log in ────────────────
step "5. Restart the site — the new employee MUST still log in (reported bug)"
stop_server; boot 3
grep -q "Existing runtime database kept" "$TEST_ROOT/boot-3.log" \
  && ok "second restart kept the runtime database" \
  || bad "second restart reseeded the database"
code="$(login "$EMP_EMAIL" "$EMP_PW" "$TEST_ROOT/emp.jar")"
[ "$code" = "200" ] && ok "★★ employee login after restart: 200 — credentials PERSIST" \
  || bad "employee login after restart: $code (credentials lost — THE BUG)"

# Admin session cookie survives the restart too (30-day signed cookie):
code="$(curl -s -o /dev/null -w '%{http_code}' -b "$TEST_ROOT/admin.jar" "$BASE/api/auth")"
[ "$code" = "200" ] && ok "admin session cookie still valid across restart" || bad "admin session across restart: $code"

# ── 6. Profile updates must never clobber the password ─────────────────────
step "6. Profile updates (name only / empty password) must not reset the password"
code="$(curl -s -o /dev/null -w '%{http_code}' -b "$TEST_ROOT/admin.jar" \
  -H 'Content-Type: application/json' -X PUT \
  -d '{"name":"Persistence Test Employee Renamed"}' "$BASE/api/users/$EMP_ID")"
[ "$code" = "200" ] && ok "name-only update: 200" || bad "name-only update: $code"
code="$(login "$EMP_EMAIL" "$EMP_PW" "$TEST_ROOT/emp.jar")"
[ "$code" = "200" ] && ok "employee password survives name-only update" || bad "password lost after name-only update: $code"

code="$(curl -s -o /dev/null -w '%{http_code}' -b "$TEST_ROOT/admin.jar" \
  -H 'Content-Type: application/json' -X PUT \
  -d '{"name":"Persistence Test Employee Renamed","password":"","designation":"Inspector"}' \
  "$BASE/api/users/$EMP_ID")"
[ "$code" = "200" ] && ok "update with EMPTY password accepted (means: don't touch)" || bad "empty-password update: $code"
code="$(login "$EMP_EMAIL" "$EMP_PW" "$TEST_ROOT/emp.jar")"
[ "$code" = "200" ] && ok "employee password survives empty-password update" || bad "password lost after empty-password update: $code"

# ── 7. Explicit admin password reset must work (old password dies) ──────────
step "7. Explicit admin password reset via PUT (old password must stop working)"
code="$(curl -s -o /dev/null -w '%{http_code}' -b "$TEST_ROOT/admin.jar" \
  -H 'Content-Type: application/json' -X PUT \
  -d "{\"password\":\"$EMP_PW2\"}" "$BASE/api/users/$EMP_ID")"
[ "$code" = "200" ] && ok "explicit password reset: 200" || bad "explicit password reset: $code"
code="$(login "$EMP_EMAIL" "$EMP_PW" "$TEST_ROOT/emp.jar")"
[ "$code" = "401" ] && ok "OLD password correctly rejected (401)" || bad "old password still works after reset: $code"
code="$(login "$EMP_EMAIL" "$EMP_PW2" "$TEST_ROOT/emp.jar")"
[ "$code" = "200" ] && ok "NEW password logs in: 200" || bad "new password login: $code"

# ── 8. Stored hash must be bcrypt (never plaintext) ─────────────────────────
step "8. Stored hash format check (bcrypt, cost 12 — never plaintext)"
HASH_KIND="$(cd "$P" && DATABASE_URL="file:$TEST_ROOT/data/db/custom.db" node -e '
const {PrismaClient}=require("@prisma/client");const db=new PrismaClient({datasources:{db:{url:process.env.DATABASE_URL}}});
db.user.findUnique({where:{email:process.argv[1]},select:{passwordHash:true}}).then(u=>{console.log(u.passwordHash.startsWith("$2")?"bcrypt":"other:"+u.passwordHash.slice(0,6));return db.$disconnect()});' "$EMP_EMAIL" 2>/dev/null)"
[ "$HASH_KIND" = "bcrypt" ] && ok "stored password hash is bcrypt" || bad "unexpected hash format: $HASH_KIND"

# ── 9. The packaged database must be byte-identical ─────────────────────────
stop_server
step "9. Packaged db/custom.db untouched"
PKG_SHA_AFTER="$(sha256sum "$P/db/custom.db" | cut -d' ' -f1)"
[ "$PKG_SHA_BEFORE" = "$PKG_SHA_AFTER" ] \
  && ok "packaged db/custom.db sha256 unchanged ($PKG_SHA_AFTER)" \
  || bad "packaged db/custom.db CHANGED during the test!"

echo ""
echo "════════════════════════════════════════════════════════"
echo "RESULT: $PASS passed, $FAIL failed  (test data: $TEST_ROOT)"
[ "$FAIL" = "0" ] || exit 1
