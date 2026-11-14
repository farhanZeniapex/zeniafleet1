#!/bin/bash
# Full regression for every workspace against a LOCAL API (never production).
#   cd api && bash src/qa/regression/run-all.sh
# Needs: docker database "pulpit_fleet_mysql" running, and the API started with
#   RAZORPAY_ALLOW_MOCK=1 RENTAL_DEV_OTP=1 WEBSITE_LEAD_LIMIT=1000 WEBSITE_BOOK_LIMIT=1000 WEBSITE_FARE_LIMIT=1000 NOTIFY_SCHEDULER=off DOC_STORAGE=local node src/index.js
# These scripts create rows tagged QA-TEST and rely on local fixtures; they are a
# developer safety net, not something to point at a customer's data.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"; API="$(cd "$HERE/../../.." && pwd)"
export QA_BASE="${QA_BASE:-http://localhost:5055}"
case "$QA_BASE" in *localhost*|*127.0.0.1*) ;; *) echo "Refusing: QA_BASE must be a local API"; exit 1;; esac
curl -sf -m 5 "$QA_BASE/health" >/dev/null || { echo "API not reachable at $QA_BASE"; exit 1; }
export QA_TOKEN_FILE="$(mktemp /tmp/zf-qa-token.XXXXXX)"; export QA_OWNER_TOKEN_FILE="$(mktemp /tmp/zf-qa-owner.XXXXXX)"
trap 'rm -f "$QA_TOKEN_FILE" "$QA_OWNER_TOKEN_FILE"' EXIT
cd "$API"
node "$HERE/mint-token.js" "${QA_ADMIN_EMAIL:-admin@pulpitcabs.local}" > "$QA_TOKEN_FILE" || exit 1
node "$HERE/mint-token.js" "${QA_NOTIFY_OWNER_EMAIL:-qa-test-notify-owner@example.com}" > "$QA_OWNER_TOKEN_FILE" 2>/dev/null || echo "(notification tenant owner missing: notify tests will be skipped)"
OUT="${QA_OUT:-/tmp/zf-regression-$(date +%Y%m%d-%H%M%S)}"; mkdir -p "$OUT"
D=$(date -v+$(( (RANDOM % 300) + 60 ))d +%Y-%m-%d 2>/dev/null || date -d "+$(( (RANDOM % 300) + 60 )) days" +%Y-%m-%d)
total_fail=0
run() { # name command...
  local n=$1; shift
  ( "$@" ) > "$OUT/$n.log" 2>&1; local rc=$?
  local clean p f
  clean=$(sed 's/\x1b\[[0-9;]*m//g' "$OUT/$n.log")
  if echo "$clean" | grep -qE '[0-9]+ cases +[0-9]+ pass'; then          # repo suites print a summary line
    p=$(echo "$clean" | grep -oE '[0-9]+ pass' | tail -1 | grep -oE '[0-9]+'); f=$(echo "$clean" | grep -oE '[0-9]+ fail' | tail -1 | grep -oE '[0-9]+')
  elif echo "$clean" | grep -qE 'ok: (all )?[0-9]+'; then                  # route guard, gov reports
    p=$(echo "$clean" | grep -oE 'ok: (all )?[0-9]+' | tail -1 | grep -oE '[0-9]+'); f=0
  else
    p=$(echo "$clean" | grep -cE '^\s*(PASS|ok )|\| PASS$|^T[0-9]+ PASS')
    f=$(echo "$clean" | grep -cE '^FAIL|\| FAIL$|^T[0-9]+ FAIL')
  fi
  [ "$rc" != 0 ] && [ "${f:-0}" = 0 ] && f="crashed(rc=$rc)"
  printf '%-22s pass=%-4s fail=%s\n' "$n" "${p:-0}" "${f:-0}"
  [ "${f:-0}" != 0 ] && total_fail=1
}
RAZORPAY_ALLOW_MOCK=1 run suite            node src/qa/suite.js
RAZORPAY_ALLOW_MOCK=1 run masters          node src/qa/masters.js
run rbac                                   node src/qa/rbac.js
run route-guard                            node src/test-route-guard.js
run gov-reports                            node src/test-gov-reports.js
run corporate                              node "$HERE/corporate.js"
run retail                                 node "$HERE/retail.js"
run government                             node "$HERE/government.js" "$API"
QA_DATE=$D run etms                        node "$HERE/etms.js"
run rental                                 node "$HERE/rental.js"
QA_DATE=$D run apps                        node "$HERE/apps.js"
if [ -s "$QA_OWNER_TOKEN_FILE" ]; then
  node "$HERE/notify.js" "$QA_BASE" run > "$OUT/notify-scenarios.log" 2>&1 || echo "notify scenarios: see $OUT/notify-scenarios.log"
  run notify-regress                       node "$HERE/notify-regress.js" "$QA_BASE" "$API" run
fi
echo "Logs: $OUT"
[ "$total_fail" = 0 ] && echo "ALL GREEN" || echo "SOME FAILED: read the logs above"
exit $total_fail
