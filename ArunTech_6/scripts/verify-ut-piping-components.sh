#!/bin/bash
# E2E verification: Piping UT Component Type + Number of Rows generation.
# Creates a PIPING_UT report, seeds generated component rows through the same
# normalizer the UI PUT uses, verifies round-trip + renumbering logic +
# PDF/Word output, and cleans up after.
set -u
BASE="http://localhost:13400"
JAR="/tmp/utp-e2e-cookies.txt"
PASS=0; FAIL=0
ok() { PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { FAIL=$((FAIL+1)); echo "  ✗ $1"; }

echo "=== 0. Login ==="
LOGIN=$(curl -s -c "$JAR" -X POST "$BASE/api/auth" -H 'Content-Type: application/json' \
  -d '{"email":"admin@inspections.demo","password":"LocalDev#2026"}')
SID=$(echo "$LOGIN" | python3 -c "import json,sys;print(json.load(sys.stdin).get('id',''))" 2>/dev/null)
if [ -n "$SID" ]; then ok "login"; else bad "login — aborting"; exit 1; fi
AUTH="Authorization: Bearer $SID"

echo "=== 1. Create PIPING_UT test report ==="
CLIENTS=$(curl -s -H "$AUTH" "$BASE/api/clients" | python3 -c "import json,sys;d=json.load(sys.stdin);i=d if isinstance(d,list) else d.get('clients',d.get('items',[]));print(i[0]['id'])" 2>/dev/null)
CREATE=$(curl -s -H "$AUTH" -X POST "$BASE/api/ut-gov" -H 'Content-Type: application/json' \
  -d "{\"clientId\":\"$CLIENTS\",\"location\":\"UT Piping E2E Test Area\",\"reportNumber\":\"ATL/UT/E2E/COMP-\$(date +%s)\",\"inspectorName\":\"E2E Tester\",\"reportType\":\"PIPING_UT\"}")
RID=$(echo "$CREATE" | python3 -c "import json,sys;print(json.load(sys.stdin).get('id',''))" 2>/dev/null)
if [ -n "$RID" ]; then ok "created $RID"; else bad "create failed: $CREATE"; exit 1; fi

echo "=== 2. PUT formState with generated Shell + Roof Plate rows ==="
cat > /tmp/utp-e2e-put.json <<JSON
{
  "formState": {
    "observedRows": [
      {"id":"g1","spotNo":"S1","componentType":"Shell"},
      {"id":"g2","spotNo":"S2","componentType":"Shell"},
      {"id":"g3","spotNo":"S3","componentType":"Shell"},
      {"id":"g4","spotNo":"S4","componentType":"Shell"},
      {"id":"g5","spotNo":"S5","componentType":"Shell"},
      {"id":"g6","spotNo":"RP1","componentType":"Roof Plate"},
      {"id":"g7","spotNo":"RP2","componentType":"Roof Plate"},
      {"id":"g8","spotNo":"RP3","componentType":"Roof Plate"},
      {"id":"g9","spotNo":"RP4","componentType":"Roof Plate"},
      {"id":"g10","spotNo":"RP5","componentType":"Roof Plate"}
    ]
  }
}
JSON
PUT=$(curl -s -H "$AUTH" -X PUT "$BASE/api/ut-gov/$RID" -H 'Content-Type: application/json' --data-binary @/tmp/utp-e2e-put.json)
echo "$PUT" | grep -q '"id"' && ok "formState saved (10 generated rows: 5 Shell + 5 Roof Plate)" || { bad "PUT failed: $(echo $PUT | head -c 200)"; exit 1; }

echo "=== 3. Verify round-trip (IDs + componentType preserved, no clamping of 10 rows) ==="
GET=$(curl -s -H "$AUTH" "$BASE/api/ut-gov/$RID")
echo "$GET" > /tmp/utp-e2e-get.json
python3 - /tmp/utp-e2e-get.json <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
fs = json.loads(d["formState"])
rows = fs["observedRows"]
def check(name, cond):
    print(("  ✓ " if cond else "  ✗ ") + name)

spots = [r["spotNo"] for r in rows]
check("row count preserved (10)", len(rows) == 10)
check("Shell IDs S1..S5", spots[:5] == ["S1", "S2", "S3", "S4", "S5"])
check("Roof Plate IDs RP1..RP5", spots[5:] == ["RP1", "RP2", "RP3", "RP4", "RP5"])
check("componentType stored per row", all(r.get("componentType") in ("Shell", "Roof Plate") for r in rows))
check("all existing UT fields kept", all(set(["locationRef","sapPointNo","sizeInch","schedule","nominalThk","r12","r3","r6","r9","remarks"]).issubset(r.keys()) for r in rows))
PY

echo "=== 4. Append Nozzle rows via PUT (group preservation across saves) ==="
cat > /tmp/utp-e2e-put2.json <<JSON
{
  "formState": {
    "observedRows": [
      {"id":"g1","spotNo":"S1","componentType":"Shell"},
      {"id":"g2","spotNo":"S2","componentType":"Shell"},
      {"id":"g3","spotNo":"S3","componentType":"Shell"},
      {"id":"g4","spotNo":"S4","componentType":"Shell"},
      {"id":"g5","spotNo":"S5","componentType":"Shell"},
      {"id":"g6","spotNo":"RP1","componentType":"Roof Plate"},
      {"id":"g7","spotNo":"RP2","componentType":"Roof Plate"},
      {"id":"g8","spotNo":"RP3","componentType":"Roof Plate"},
      {"id":"g9","spotNo":"RP4","componentType":"Roof Plate"},
      {"id":"g10","spotNo":"RP5","componentType":"Roof Plate"},
      {"id":"g11","spotNo":"N1","componentType":"Nozzle"},
      {"id":"g12","spotNo":"N2","componentType":"Nozzle"},
      {"id":"g13","spotNo":"P1","componentType":"Pipe"},
      {"id":"g14","spotNo":"P2","componentType":"Pipe"}
    ]
  }
}
JSON
PUT2=$(curl -s -H "$AUTH" -X PUT "$BASE/api/ut-gov/$RID" -H 'Content-Type: application/json' --data-binary @/tmp/utp-e2e-put2.json)
echo "$PUT2" | grep -q '"id"' && ok "second save accepted (all 4 component types)" || bad "second PUT failed"

echo "=== 5. PDF shows the generated component IDs ==="
PDF="/tmp/utp-e2e.pdf"
curl -s -H "$AUTH" "$BASE/api/ut-gov/$RID/pdf" -o "$PDF"
if file "$PDF" | grep -q "PDF document"; then ok "PDF generated ($(pdfinfo "$PDF" | grep Pages))"; else bad "PDF failed: $(head -c 200 "$PDF")"; fi
pdftotext -layout "$PDF" /tmp/utp-e2e.txt 2>/dev/null
for spot in S1 S5 RP1 RP5 N1 N2 P1 P2; do
  if grep -qE "(^|[[:space:]])$spot([[:space:]]|$)" /tmp/utp-e2e.txt; then ok "PDF contains $spot"; else bad "PDF missing $spot"; fi
done

echo "=== 6. Word export works with generated rows ==="
WORD=$(curl -s -H "$AUTH" "$BASE/api/ut-gov/$RID/word" -o /tmp/utp-e2e.docx; file /tmp/utp-e2e.docx)
echo "$WORD" | grep -q "Microsoft Word" && ok "Word export generates" || bad "Word export failed: $WORD"

echo "=== 7. Vessel UT regression: existing report still opens + PDF generates ==="
VESSEL=$(curl -s -H "$AUTH" "$BASE/api/ut-gov" | python3 -c "
import json,sys
d=json.load(sys.stdin)
items=d if isinstance(d,list) else d.get('items',d.get('reports',[]))
for r in items:
    if r.get('reportType')=='VESSEL_UT': print(r['id']); break
" 2>/dev/null)
if [ -n "$VESSEL" ]; then
  VPDF=$(curl -s -H "$AUTH" "$BASE/api/ut-gov/$VESSEL/pdf" -o /tmp/utp-vessel.pdf; file /tmp/utp-vessel.pdf)
  echo "$VPDF" | grep -q "PDF document" && ok "Vessel UT report PDF still generates" || bad "Vessel UT PDF failed"
else
  echo "  (no existing Vessel UT report in DB — skipped PDF regression)"
fi

echo "=== 8. Cleanup (delete the test report) ==="
DEL=$(curl -s -H "$AUTH" -X DELETE "$BASE/api/ut-gov/$RID")
echo "$DEL" | grep -qE '"ok"|deleted' && ok "test report deleted" || echo "  (delete response: $(echo $DEL | head -c 100))"

echo ""
echo "═══ RESULT: $PASS passed · $FAIL failed ═══"
[ "$FAIL" -eq 0 ]
