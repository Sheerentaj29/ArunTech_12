#!/bin/bash
# Usage: gen-pdf.sh <report-id> <out.pdf>
BASE=http://localhost:3000
curl -s -c /tmp/cookies.txt -X POST $BASE/api/auth -H 'Content-Type: application/json' \
  -d '{"email":"admin@inspections.demo","password":"ArunTech@123"}' > /dev/null
curl -s -b /tmp/cookies.txt "$BASE/api/pipeline-inspections/$1/pdf" -o "$2"
echo "saved: $2 ($(stat -c%s "$2" 2>/dev/null) bytes)"
