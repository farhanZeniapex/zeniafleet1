# Fix brief for every fix agent (read fully before editing)

Repo: /Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops (NOT git). Baseline copy for diffing: /Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/_backups/pre-qa-fixes-2026-11-10 (do not edit it). Show your diff at the end with `diff -ru <baseline>/<path> <repo>/<path>` for each file you touched.

QA findings to fix: /Users/yogeshsharma/Desktop/ZeniaFleets-Launch-QA/04-problems-master-list.md (master list) and the full module reports in /Users/yogeshsharma/Desktop/ZeniaFleets-Launch-QA/agent-reports/ (A1 corporate, A2 fleet ops retail, A3 government, A4 ETMS + rental, A5 notifications + A5b matrix, A6 finance/core/apps, A7 portals/tenancy/security). Each failing test row there has the exact repro, file:line and a suggested fix. Line numbers may have drifted slightly; find the code by content.

ALREADY DONE (do not redo): api/src/lib/async-errors.js patches Express so async handler rejections reach the error middleware, and maps Sequelize/DB errors to 400/409 JSON. So hangs are gone; but still ADD proper input validation so users get specific messages instead of generic ones. You can `const { httpError } = require("../lib/async-errors")` and `throw httpError(400, "Enter the amount")` inside any async route. Security headers + x-powered-by are done in index.js. RBAC: docs writes now need a document-manager module; rental booking handover/deposit -> rental.handover, return/settle/extend/extension -> rental.returns, agreement -> rental.agreements. Do NOT edit api/src/index.js or api/src/modules.js; if you need a change there, put it in your final report.

FILE OWNERSHIP: edit ONLY the files listed in your scope. Another agent owns every other file and is editing it right now. If you need a change in a file you do not own, describe it precisely (file, function, change) in your final report instead.

NOTIFICATION EVENTS (shared contract): the notifications agent adds these keys to api/src/services/notify/catalogue.js with templates. Producers emit them with the existing notify.emit pattern used in the same file (read an existing emit call nearby to copy the signature and hints). Keys: corp.trip_cancelled, corp.trip_reassigned, corp.trip_declined (corporate agent); fleet.driver_reassigned is NOT needed (reuse fleet.driver_assigned); rental.booking_cancelled (ETMS/rental agent); core.driver_onboarded, core.document_uploaded, core.document_verified, core.document_rejected, core.driver_deactivated, core.vehicle_deactivated (core agent); core.driver_doc_expired, core.vehicle_doc_expired (notifications agent, scheduler). emit() on an unknown key is a safe no-op, so you can emit before the catalogue entry exists.

LOCAL TEST STACK
- MySQL in Docker: `docker exec pulpit_fleet_mysql mysql -ufleetops -p"$(grep '^DB_PASS=' "<repo>/api/.env" | cut -d= -f2-)" pulpit_fleet_ops -e "..."`
- Run YOUR OWN API instance on YOUR port (given in your prompt), never 5055 (that one is shared):
  `cd "<repo>/api" && PORT=<yourport> NOTIFY_SCHEDULER=off DOC_STORAGE=local nohup node src/index.js > /private/tmp/zf-api-<yourport>.log 2>&1 &`
  Restart it after every batch of edits (kill the pid listening on your port first: `lsof -tiTCP:<yourport> -sTCP:LISTEN | xargs kill`). Wait for /health before testing.
- Admin token: `cat /tmp/zf-qa-token.txt` (tenant 1, org_owner) works on any port. Seed admin login is in api/src/seed.js if you need a fresh token.
- Repo QA suites (run at the end against your port; all must pass except known fixture issues you also fix if they are in your files): `cd <repo>/api && QA_BASE=http://localhost:<yourport> node src/qa/suite.js`, `... masters.js`, `... rbac.js`
- Admin JSX syntax check without building (do not run vite build, another agent may be writing dist): `cd <repo>/admin && npx esbuild <file.jsx> --loader:.jsx=jsx --log-level=error > /dev/null && echo ok`

RULES
1. Fix every finding in your scope: all P0, P1, P2 and P3. Where a finding is a missing feature rather than a bug, implement it if it is under about half a day of work; otherwise make the product honest (label it Preview, hide the dead control) and say so in your report.
2. Preserve existing behaviour for valid input. Keep response shapes compatible with the existing admin, portal and website clients (grep the callers before changing a field).
3. Re-run every FAILED test case from the QA report that belongs to your scope against your port, and record before/after. Create test rows tagged "QA-TEST". Never touch non-QA rows except through a repair script.
4. Data repairs for pre-existing bad rows: write an idempotent script api/src/repair/qa-2026-11-<area>.js that defaults to DRY RUN (prints what it would change) and only writes with --apply. Run it with --apply on LOCAL only. Never connect to production.
5. Production is off limits: no ssh, no deploy, no prod API calls except public GET /health.
6. Code comments and every user-facing string: never use em dash or en dash characters. Use commas, colons or plain hyphens. Tag your changes with a short `// QA-2026-11:` comment.
7. Money changes go inside sequelize transactions with row locks (`transaction: t, lock: t.LOCK.UPDATE`) or atomic conditional UPDATEs; never read-check-write.
8. Final report (your last message, under 2,500 words): A) table of every finding in scope: id, status FIXED / PARTIAL / NOT FIXED, file:line, one-line what changed; B) before/after evidence for each re-run test; C) repo suite results; D) cross-file requests for other owners; E) repair script name and dry-run output summary; F) list of files changed.
