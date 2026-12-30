#!/bin/bash
# E2E verification: RLA Piping rebuilt to the RLA Tank structure.
# Creates a test report, fills the new Tank-style sections, saves, and
# verifies the generated PDF (structure via pdftotext). Cleans up after.
set -u
BASE="http://localhost:13400"
JAR="/tmp/rla-e2e-cookies.txt"
AUID="cmvoyxxdn0000sx4ao65tzrsp"
AUTH="Authorization: Bearer $AUID"
PASS=0; FAIL=0
ok() { PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { FAIL=$((FAIL+1)); echo "  ✗ $1"; }

echo "=== 0. Login ==="
LOGIN=$(curl -s -c "$JAR" -X POST "$BASE/api/auth" -H 'Content-Type: application/json' \
  -d '{"email":"admin@inspections.demo","password":"LocalDev#2026"}')
SID=$(echo "$LOGIN" | python3 -c "import json,sys;print(json.load(sys.stdin).get('id',''))" 2>/dev/null)
if [ -n "$SID" ]; then ok "login"; else bad "login — aborting"; exit 1; fi
AUTH="Authorization: Bearer $SID"

echo "=== 1. Create test RLA report ==="
CLIENTS=$(curl -s -H "$AUTH" "$BASE/api/clients" | python3 -c "import json,sys;d=json.load(sys.stdin);i=d if isinstance(d,list) else d.get('clients',d.get('items',[]));print(i[0]['id'])" 2>/dev/null)
PROVIDERS=$(curl -s -H "$AUTH" "$BASE/api/providers" | python3 -c "import json,sys;d=json.load(sys.stdin);i=d if isinstance(d,list) else d.get('providers',d.get('items',[]));print(i[0]['id'])" 2>/dev/null)
CREATE=$(curl -s -H "$AUTH" -X POST "$BASE/api/rla" -H 'Content-Type: application/json' \
  -d "{\"clientId\":\"$CLIENTS\",\"providerId\":\"$PROVIDERS\",\"location\":\"RLA E2E Piping Test Area\",\"reportNumber\":\"ATL/RLA/E2E/TANKSTRUCT-\$(date +%s)\",\"inspectorName\":\"E2E Tester\"}")
RID=$(echo "$CREATE" | python3 -c "import json,sys;print(json.load(sys.stdin).get('id',''))" 2>/dev/null)
if [ -n "$RID" ]; then ok "created $RID"; else bad "create failed: $CREATE"; exit 1; fi

echo "=== 2. PUT formState with the new Tank-style sections ==="
cat > /tmp/rla-e2e-state.json <<'JSON'
{
  "reportNumber": "placeholder",
  "formState": {
    "equipmentName": "Test LNG Line",
    "mainImageLayout": "LANDSCAPE",
    "apiCert": {
      "enabled": true,
      "dateOfCertification": "2026-12-29",
      "infoFields": [
        {"id":"i1","label":"Asset Number","value":"PIPE-9901","locked":true},
        {"id":"i2","label":"Asset Division","value":"Gas Processing","locked":true},
        {"id":"i3","label":"Asset Description","value":"LNG Transfer Line","locked":true},
        {"id":"i4","label":"Asset Serial Number","value":"SN-PIPE-77","locked":true},
        {"id":"i5","label":"Piping Client Number","value":"CL-998","locked":true},
        {"id":"i6","label":"Piping Drawing Number","value":"DWG-P-220","locked":true},
        {"id":"i7","label":"Service","value":"LNG","locked":true},
        {"id":"i8","label":"Location","value":"Jetty 2","locked":true},
        {"id":"i9","label":"Owner","value":"Client Operations","locked":true},
        {"id":"i10","label":"Custom Line","value":"Custom value 42"}
      ],
      "body": {"enabled": true, "value": "This is to certify that the piping system has been inspected in accordance with API 570. The system is SUITABLE for continued service."}
    },
    "inspectionStatus": {
      "enabled": true,
      "statement": {"enabled": true, "value": "Status recorded after the December 2026 UT survey."},
      "rows": [
        {"id":"s1","particulars":"Present Inspection Status","details":"Satisfactory","locked":true},
        {"id":"s2","particulars":"Next Inspection Interval","details":"5 years","locked":true},
        {"id":"s3","particulars":"One Year Follow-up UT Inspection","details":"Required","locked":true},
        {"id":"s4","particulars":"Remaining Life of Piping (Minimum)","details":"12.5 years","locked":true},
        {"id":"s5","particulars":"Custom status row","details":"Custom value"}
      ],
      "signature": {
        "inspectorName": "Priya Admin",
        "designation": "Senior Inspector",
        "certificateNumber": "API570-991",
        "signaturePath": null, "stampPath": null, "sigScale": 1, "stampScale": 1
      }
    },
    "result": {"enabled": true, "value": "Result summary: all CML readings above t-min."},
    "observationSummary": {"enabled": true, "value": "Coating in fair condition; readings taken at all CMLs."},
    "pipeSizes": {"enabled": true, "rows": [
      {"id":"ps1","pipeSize":"10","schedule":"Sch. 20","wallThickness":"6.35"}
    ]},
    "closing": {
      "referenceDocs": {"enabled": true, "rows": [
        {"id":"r1","text":"API 570 — Piping Inspection"},
        {"id":"r2","text":"ASME Section V, Article 4 — Ultrasonic Examination"},
        {"id":"r3","text":"Custom added reference"}
      ]},
      "scopeOfWork": {"enabled": true, "value": "UT thickness survey of the LNG transfer line at the designated CMLs."},
      "equipmentUsed": {"enabled": true, "value": "UT gauge A, calibration block B."},
      "calibrationStandards": {"enabled": true, "value": "Calibrated per the plant QP."},
      "personnel": [
        {"id":"p1","name":"Priya Admin","position":"Senior Inspector","qualification":"API 570 / ASNT UT-2"}
      ]
    }
  }
}
JSON
python3 - <<'PY'
import json
d = json.load(open('/tmp/rla-e2e-state.json'))
d.pop('reportNumber', None)  # the PUT route owns the report number
json.dump(d, open('/tmp/rla-e2e-put.json','w'))
PY
PUT=$(curl -s -H "$AUTH" -X PUT "$BASE/api/rla/$RID" -H 'Content-Type: application/json' --data-binary @/tmp/rla-e2e-put.json)
echo "$PUT" | grep -q '"id"' && ok "formState saved (round-trip)" || bad "PUT failed: $(echo $PUT | head -c 200)"

echo "=== 3. Verify saved data round-trips ==="
GET=$(curl -s -H "$AUTH" "$BASE/api/rla/$RID")
echo "$GET" | python3 -c "
import json,sys
d=json.load(sys.stdin)
fs=json.loads(d['formState'])
checks = [
  ('apiCert date', fs['apiCert']['dateOfCertification']=='2026-12-29'),
  ('apiCert info field count', len(fs['apiCert']['infoFields'])==10),
  ('apiCert custom line', any(f['label']=='Custom Line' for f in fs['apiCert']['infoFields'])),
  ('apiCert body', 'API 570' in fs['apiCert']['body']['value']),
  ('status rows count', len(fs['inspectionStatus']['rows'])==5),
  ('status signature cert', fs['inspectionStatus']['signature']['certificateNumber']=='API570-991'),
  ('pipe row kept', fs['pipeSizes']['rows'][0]['wallThickness']=='6.35'),
  ('closing refDocs', any(r['text']=='Custom added reference' for r in fs['closing']['referenceDocs']['rows'])),
  ('closing personnel', fs['closing']['personnel'][0]['qualification']=='API 570 / ASNT UT-2'),
  ('layout toggle', fs['mainImageLayout']=='LANDSCAPE'),
]
for name,passed in checks:
  print(('  ✓ ' if passed else '  ✗ ')+name)
" || bad "round-trip parse failed"

echo "=== 4. Generate the PDF and verify the Tank structure ==="
PDF="/tmp/rla-e2e-new.pdf"
curl -s -H "$AUTH" "$BASE/api/rla/$RID/pdf" -o "$PDF"
if file "$PDF" | grep -q "PDF document"; then ok "PDF generated ($(pdfinfo "$PDF" | grep Pages))"; else bad "PDF failed: $(head -c 200 "$PDF")"; exit 1; fi
pdftotext -layout "$PDF" "/tmp/rla-e2e-new.txt"

check() { grep -qF "$1" "/tmp/rla-e2e-new.txt" && ok "$2" || bad "$2 — expected: $1"; }
check "Piping Remaining Life Assessment Report" "cover title (Piping Remaining Life Assessment Report)"
check "Remaining Life Assessment" "equipment heading line"
check "To whom so ever it may concern" "cert salutation"
check "Date of Certification" "cert date line"
check "Asset Number" "cert info field"
check "Piping Client Number" "piping (not Tank) client number label"
check "Piping Drawing Number" "piping (not Tank) drawing number label"
check "1. API 570 Suitability for Continued Service Certification" "section 1 heading"
check "1.1 Inspection Status and Inspector Signature" "section 1.1 heading"
check "Particulars" "status table header"
check "Remaining Life of Piping (Minimum)" "piping (not Tank) status row"
check "Certificate No.:" "signature details"
check "2. Result and Conclusion" "section 2 heading (Tank order)"
check "3. Observation and Summary" "section 3 heading (Tank order)"
check "Pipe Sizes and Thicknesses" "interior piping section present"
check "6.35" "pipe table data present"
check "Remnant Life Summary" "interior remnant life summary present"
check "Reference Documents" "closing: Reference Documents"
check "API 570 — Piping Inspection" "closing: default reference row"
check "Custom added reference" "closing: custom reference row"
check "Scope of Work" "closing: Scope of Work"
check "UT thickness survey of the LNG transfer line" "closing: scope content"
check "Equipment Used" "closing: Equipment Used"
check "Calibration Standards" "closing: Calibration Standards"
check "Personnel Qualification and Certification" "closing: Personnel"
check "Priya Admin" "closing: personnel name"
check "API 570 / ASNT UT-2" "closing: personnel qualification"

echo "=== 5. Verify NO tank-standard leakage ==="
if grep -qE "API 653|API 650" "/tmp/rla-e2e-new.txt"; then bad "API 653/650 leaked into the piping report"; else ok "no API 653/650 anywhere"; fi

echo "=== 6. Page headers on every portrait page ==="
HDRS=$(grep -c "ARUN TECH INDUSTRIAL SERVICES PVT LTD" "/tmp/rla-e2e-new.txt")
PAGES=$(pdfinfo "$PDF" | grep Pages | grep -o '[0-9]*')
echo "  header bands: $HDRS on $PAGES pages"
[ "$HDRS" -ge "$PAGES" ] 2>/dev/null && ok "header on every page" || bad "header missing on some pages ($HDRS/$PAGES)"

echo "=== 7. Legacy report regression (LIVE-01) ==="
LEGACY=$(curl -s -H "$AUTH" "$BASE/api/rla/cmx8pleba001xjwrj0163l79g/pdf" -o /tmp/rla-e2e-legacy.pdf; file /tmp/rla-e2e-legacy.pdf)
echo "$LEGACY" | grep -q "PDF document" && ok "legacy report PDF still generates" || bad "legacy PDF failed"
pdftotext -layout /tmp/rla-e2e-legacy.pdf /tmp/rla-e2e-legacy.txt 2>/dev/null
grep -q "1. API 570 Suitability" /tmp/rla-e2e-legacy.txt && ok "legacy report gets the new front section" || bad "legacy front section missing"
grep -q "2. Result and Conclusion" /tmp/rla-e2e-legacy.txt && ok "legacy findings reordered" || bad "legacy findings not reordered"
grep -q "Personnel Qualification and Certification" /tmp/rla-e2e-legacy.txt && ok "legacy closing sections print" || bad "legacy closing sections missing"

echo "=== 8. Word export ==="
WORD=$(curl -s -H "$AUTH" "$BASE/api/rla/$RID/word" -o /tmp/rla-e2e.docx; file /tmp/rla-e2e.docx)
echo "$WORD" | grep -q "Microsoft Word" && ok "Word export generates" || bad "Word export failed: $WORD"

echo "=== 9. Cleanup (delete the test report) ==="
DEL=$(curl -s -H "$AUTH" -X DELETE "$BASE/api/rla/$RID")
echo "$DEL" | grep -qE '"ok"|deleted' && ok "test report deleted" || echo "  (delete response: $(echo $DEL | head -c 100))"

echo ""
echo "═══ RESULT: $PASS passed · $FAIL failed ═══"
[ "$FAIL" -eq 0 ]
