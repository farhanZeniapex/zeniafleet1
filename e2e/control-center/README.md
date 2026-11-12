# Control Center end-to-end checks

Two scripts for the ZeniaFleets Control Center (`/zenia` in the admin SPA), run against the
LOCAL stack only. The contract they test is `docs/control-center/CONTRACT.md`.

| File | What it does |
|---|---|
| `api-smoke.mjs` | Calls every Control Center endpoint in the order staff use them, then cleans up. Node 20+, no packages. |
| `ui-walk.mjs` | Opens every Control Center page in headless Chrome at 1440 px and 390 px, checks each one, saves screenshots. |
| `shots/` | Screenshots from `ui-walk.mjs`, named `<route>-<width>.png`. |
| `report.json` | Full result of the last `ui-walk.mjs` run. |
| `api-report.json` | Full result of the last `api-smoke.mjs` run (no passwords in it). |

## Before you run

1. MySQL in docker: container `pulpit_fleet_mysql` on port 3307 (`docker compose up -d mysql` from the repo root).
2. API on http://localhost:5055: `cd api && npm run migrate && npm start` (the migrate chain ends with
   `migrate-control-center.js`, which creates the Control Center tables).
3. Admin Vite dev server on http://localhost:3016: `cd admin && npm run dev` (it proxies `/admin/v1` and
   `/intake/v1` to the API).
4. A `platform_admin` account. The local seed creates `platform@zenia.local`; its password is in
   `api/src/seed.js`, or use your own platform account.
5. For `ui-walk.mjs` only: Google Chrome at `/Applications/Google Chrome.app`, and the existing
   puppeteer-core install at
   `/Users/yogeshsharma/Desktop/yug-travels-rental/e2e/node_modules/puppeteer-core/` (nothing is installed here).

Both scripts refuse to run unless the API and UI addresses are `localhost`, `127.0.0.1` or `[::1]`.

## Run

```sh
cd "/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops"
export ZC_EMAIL=platform@zenia.local
export ZC_PASSWORD='...'            # never printed by either script

node e2e/control-center/api-smoke.mjs
node e2e/control-center/ui-walk.mjs
```

Run the API smoke first: it creates a lead and a trial customer, so the UI walk has a lead and a
customer to open even on an empty database.

### Settings (environment variables)

| Variable | Used by | Meaning |
|---|---|---|
| `ZC_EMAIL`, `ZC_PASSWORD` | both | Platform staff sign-in. Required. Only the email is printed. |
| `ZC_API` | both | API address, default `http://localhost:5055`. |
| `ZC_UI` | ui-walk | Admin dev server, default `http://localhost:3016`. |
| `ZC_STRICT=1` | api-smoke | Count MISSING endpoints as failures (use once the backend is finished). |
| `ZC_SKIP_BOOK_WRITE=1` | api-smoke | Skip the price book round trip (it saves the same book back). |
| `ZC_REPORT` | api-smoke | Where to write the JSON report. |
| `ZC_ONLY=home,sales` | ui-walk | Walk only these route names. |
| `ZC_WIDTHS=1440,390` | ui-walk | Widths to test. 500 px or less is treated as a phone. |
| `ZC_DASH_WARN=1` | ui-walk | Report em and en dashes as warnings instead of errors. |
| `ZC_HEADFUL=1` | ui-walk | Show the browser window. |
| `ZC_CHROME`, `ZC_PUPPETEER` | ui-walk | Other Chrome binary, or other puppeteer-core ESM entry file. |

### Exit codes

`0` all clean, `1` at least one failure (or the sign-in failed), `2` missing settings or tools, nothing was run.

## api-smoke.mjs: what it checks

Each check prints one line: `PASS`, `FAIL`, `MISSING` or `SKIP`, then a summary.

* **MISSING**: Express answered with its own "Cannot GET /path" page, so the route is not built yet.
  Counted apart from FAIL, so the script is useful while the backend lands. `ZC_STRICT=1` makes it fail.
* **SKIP**: the check needs something an earlier step should have produced (for example no lead was created).
* A JSON 404 such as `{"ok":false,"message":"Lead not found"}` is the app answering, so it is never MISSING.

Order of the run (names in the output say the same thing):

1. API up, platform sign-in, no token gets 401.
2. Home: all ten KPIs are numbers, the funnel has the seven stages in order, the four lists are lists.
3. Price book: read it, a bad book (slabs out of order) is refused with 400, the same book saved back
   comes back unchanged.
4. Quotes: Fleet Ops 25 cabs monthly must be exactly **2934**, lines add up, GST and first invoice add up;
   Employee Transport 300 employees must equal what the book's slabs and minimum give; a yearly quote with
   assisted setup; the Operator bundle; an unknown workspace is refused.
5. Sales: a lead named `E2E Test Travels <timestamp>` is created, found by search and by filters, edited,
   a call is logged, it moves New > Contacted > Demo, Lost without a reason is refused, stage moves are
   logged, a quote is saved on it (value becomes 2934), and the board shows it in Demo with column counts
   and rupee totals that add up. A second throwaway lead is created and deleted to prove delete works.
6. Start trial with slug `e2e-<timestamp>`, admin `e2e+<timestamp>@example.test` and demo data on.
   A second start on the same lead is refused (409). The lead links to the tenant; the customer list row
   carries `account_type`, `trial_days_left`, `onboarding_progress` and `lead_id`.
7. The new customer: onboarding checklist (all 13 steps), onboarding owner and go-live date saved,
   integrations (all 9, website "off" before a key exists), website key created for
   `https://e2e.example.test` (an address with a path is refused), listed with its embed snippet, renamed;
   demo data listed and one more batch added; trial extended by 7 days (0 days refused); account trial end
   date changed (unknown account type refused).
8. The trial admin signs in through the normal tenant door with the one-time password (held in memory
   only, never printed or saved). That tenant token works on `/admin/v1/me` but gets **403** on
   `/admin/v1/platform/home`, `/sales/leads`, `/tenants` and `/pricing/book`. Onboarding then shows
   "First admin signed in" as done.
9. Public door: browser preflight from the allowed origin gets 204 with its own CORS header, from another
   origin 403. `POST /intake/v1/inquiry` with `X-Site-Key` and `Origin: https://e2e.example.test` is
   accepted; from `https://evil.example.test` and with no Origin it is refused (403). The key's use count
   goes up and the website integration turns "ok". `GET /widget/v1/enquiry.js?key=...` returns JavaScript
   that carries the key; an unknown key gets a 404 that is still JavaScript. A switched-off key is refused
   by both.
10. Trial converted to paying with the 25 cab quote (base price 2934, lead moves to Won); demo data on a
    paying customer without `force` is refused (409); the account is suspended; the trial admin can no
    longer sign in (403).

Cleanup always runs, even after failures: demo data deleted (and checked gone), website key deleted,
the lead delete is tried (the contract refuses it with 409 once a tenant is linked, which counts as a
pass), so the lead is parked in Lost with the reason "E2E test run, safe to delete" to keep it out of
the pipeline. There is no tenant delete endpoint in the contract, so the tenant stays, suspended, and
the script prints its id, slug and admin email with a SQL cleanup hint for the local database
(review it before running).

Note: the public enquiry door allows 12 requests per address per 10 minutes, and one run uses 4. Three
runs inside 10 minutes will start getting 429 on the intake checks; wait or restart the API.

## ui-walk.mjs: what it checks

Sign-in happens through the API (`POST /admin/v1/auth/platform_login`), never through a login form, so
no CAPTCHA is ever involved. The token and user are written into localStorage under the platform realm
keys read from `admin/src/api.js` at run time (today `zenia_platform_token` and `zenia_platform_user`).

The pages are in the `ROUTES` array at the top of the file, the one place to change them:
Home, Sales board, the first lead (clicked from the board), Customers, the first customer (clicked from
the list) and every one of its tabs, Pricing and its tabs, Docs and the first guide, Billing.
If a list has no link to click, the script opens the first record found through the API instead and says so.

At start it also reads `admin/src/App.jsx` and `admin/src/pages/control/**`: it lists the `/zenia`
routes, warns when `/zenia` is mounted without `/*`, warns when a Control Center file imports a file that
does not exist yet, and at the end lists routes declared in `ControlShell.jsx` that the walk never reached.

For every page, at 1440 x 900 and at 390 x 844 (phone), after the network goes quiet and spinners are gone:

| Check | Error when |
|---|---|
| Landed on the right page | The final address is not the one asked for (for example a bounce to `/zenia/login` means the session was not accepted). |
| JavaScript errors | Any uncaught error on the page. |
| Console errors | Any `console.error` (resource load failures are counted under requests instead). |
| Failed API requests | Any `/admin/v1` response of 400 or above, or a request that never completed. |
| Failed assets | Any file from the dev server (modules, CSS, images) answering 400 or above. |
| Writes on open | Any POST, PUT, PATCH or DELETE to `/admin/v1` made just by opening the page or a tab. A live quote (`POST /pricing/quote`) is allowed. |
| Broken values | Visible text, field values or the tab title showing `undefined`, `NaN`, `[object Object]` or `Invalid Date`. |
| Error states | A "Could not load ..." box (`.zc-state--error`) on screen. |
| Horizontal overflow | The page is wider than the screen, or an element sticks out past the edge. Elements inside their own scroll box (a wide table in a scrolling wrapper), off-canvas sheets and screen-reader-only text are ignored. The outermost element that sticks out is reported. |
| Em and en dashes | Any visible line with an em dash or en dash (house rule: none anywhere). Warnings instead with `ZC_DASH_WARN=1`. |
| Empty page | The main area has no text at all. |

Warnings (not errors): the network stayed busy, a spinner never went away, a link had to be opened
directly, a request was aborted by navigation.

Screenshots go to `shots/<route>-<width>.png` (tabs are `customer-tab-<tab>-<width>.png`). The full
result, including every offending line and element, is in `report.json`; stdout has one line per page
and a summary grouped by kind of error.
