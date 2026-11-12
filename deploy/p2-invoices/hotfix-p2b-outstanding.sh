#!/bin/bash
# P2b: Gov Overview + Gov Recon "Outstanding" = what departments still owe
# (gross - TDS withheld - received), same as the contract register.
# Changes routes/gov.js only. /tmp/p2b-gov.js uploaded 27 Oct 2026.
set -e
R=/home/ubuntu/pulpit-newbox-final/backend/api
B=$(cat /home/ubuntu/backups/LATEST_P2)
if [ ! -f $R/src/services/invoice-engine.js ]; then
  echo "NOT APPLIED: Phase 2 is not installed (it was rolled back), and this fix needs it."
  echo "Nothing was changed. To put Phase 2 back WITH this fix, run deploy-p2-with-fix.sh instead."
  exit 0
fi
cp $R/src/routes/gov.js $B/gov.js.pre-p2b
cp /tmp/p2b-gov.js $R/src/routes/gov.js
cd $R
node -e "require('./src/routes/gov.js')" >/dev/null 2>&1 || { cp $B/gov.js.pre-p2b $R/src/routes/gov.js; echo "LOAD FAIL, restored"; exit 1; }
npm run -s test:guard 2>&1 | tail -1
pm2 restart pulpit-api --update-env
sleep 4
curl -s http://127.0.0.1:5055/health; echo
echo "rollback: cp $B/gov.js.pre-p2b $R/src/routes/gov.js && pm2 restart pulpit-api"
