# Build prompt — "cant Add new vehicles" punch list (27 Jul 2026)

Source: `~/Downloads/cant Add new vehicles.docx` — 58 annotations over 17 screenshots.
Every item below is traced to the screen it was written on and to the file that owns it.
Nothing here is invented; where the doc is ambiguous the reading is stated so it can be corrected.

---

## What I checked before writing this

| Screen in the doc | Real file today | State |
|---|---|---|
| Drivers Master · Add Driver (img 1) | `admin/src/pages/core/EnterpriseCore.jsx` `EditModal`/`fieldsFor` | select-only; no inline create |
| Gov › Vendor Management (img 3) | `admin/src/pages/gov/GovVendors.jsx` | **read-only list, no Add button, no row click** |
| Gov › Vehicle Management (img 6) | `admin/src/pages/gov/GovVehicles.jsx` | **read-only cards, no Add** |
| Contract detail · vendor stint + payout (img 2, 4) | `GovContracts.jsx`, `gov_contract_vendors`, `gov_payment_lines` | stint form exists; vehicle not defaulted from vendor |
| Tender ledger (img 5) | `GovContracts.jsx` ledger table | vendor-side TDS + pay-date columns missing |
| Bank Guarantee / FD (img 9) | `GovBG.jsx`, `gov_bank_guarantees` | table renders; **0 rows — nothing feeds it from Contract Management**; no FDR/interest/BG-copy fields |
| Digital Logbook (img 7) + paper sheet (img 8) | `GovLogbook.jsx`, `gov_logbook_entries` | day rows exist; no From/To/Purpose/user-sign, no driver entry link, no PDF |
| Corporate Booking Management (img 10, 17) | `admin/src/pages/corporate/CorporateBookings.jsx` | 4-phase list shipped; small type, no calendar, no client filter |
| Assign Driver (img 11, 12) | `CorporatePipeline.jsx` `ConfirmStep` | rate card shown; rental/airport have no per-KM row |
| Dispatch success (img 13) | `CorporatePipeline.jsx` `DispatchModal` | PDF is named, not openable; no "sent to <email/phone>" |
| Close Trip (img 14) | `CorporatePipeline.jsx` `CloseTripModal` | odo photos shown as pills only; no garage KM |
| Driver duty slip (img 15, 16) | `admin/src/pages/DutySlip.jsx`, `api/src/routes/duty.js` | lat/lng only, no reverse-geocode, no toll/parking receipt file |
| Pay Driver (img 16) | `CorporatePipeline.jsx` `PayDriverModal` | **screenshot button is `onClick={() => setShot(true)}` — a fake toggle, uploads nothing** |

Verified by test, not assumption: `POST /admin/v1/core/vehicles` works — it created vehicle id 209 locally and the row was deleted after.
So **"cant Add new vehicles" is not a broken save.** Read with the two lines that follow it in the doc
("Also cant add Driver from vehicle field. Need Add Button in both ways.") it means: from the Driver form
there is no way to create a vehicle that isn't already in the dropdown, and vice versa. That is the fix.

---

## Batch 1 — Masters: create anything from anywhere (doc lines 1–7)

1. **Inline create in both directions.** Driver form → `+ New` beside *Assigned vehicle*; Vehicle form → `+ New`
   beside *Assigned driver*. Opens a compact sub-form in place, POSTs to the real master endpoint, selects the
   new row, and the parent list refreshes. Same component for both so the behaviour can't drift.
2. **`+ New vendor` beside every Vendor select** (vehicle, driver, and Gov screens). Writes to the Vendor
   Master — one registry — and Vendor Management shows it because it already reads that master.
3. **Remove PSV badge** — drop `psv_badge` and `psv_expiry` from the driver form (columns stay; live rows keep
   their data).
4. **Phone = 10 digits.** Digits-only input, maxlength 10, blocked save with a reason, and the same rule
   enforced in the API so an API caller can't bypass it. Applies to driver, vendor and customer phones.
5. **Vehicle category from the master.** `vehicle_class` options come from `vehicle_types`, not the hardcoded
   `["Hatchback","Sedan","SUV","Innova","Tempo Traveller"]`, plus `+ New class` which adds to the master.
6. **Vendor label bug** (visible in img 1): options render `null · MOHSIN…` when `vendor_code` is null — show the
   name, and the code only when there is one.

## Batch 2 — Government: vendor & vehicle become editable (doc lines 8–17, 24)

7. **Vendor Management gets Add + detail.** `+ New vendor` and a clickable row opening the full vendor record
   (contact, GST/PAN, bank, docs, vehicles, drivers, dues) — the Vendor Master detail, reached without leaving
   Government.
8. **Default vehicle + default driver per vendor.** New `vendors.default_vehicle_id` / `default_driver_id`.
   Picking Nileshbhai in the contract payout form (img 4) fills his vehicle number instead of leaving the search
   blank; still overridable.
9. **A vendor can supply more than one cab.** `+ Add vehicle` from the vendor detail, attached to that vendor.
10. **Vendor cum Driver.** `vendors.is_driver` + linked driver row; shown as "Vendor cum Driver" wherever the
    vendor's type is displayed.
11. **Vehicle & Driver add from Government screens** — the form appears here, the row lands in the master
    (img 6, and "Same with Drivers one").
12. **Vendor agreement moves to the vendor.** Agreement documents live on the vendor record, not on a driver,
    and the contract shows fleet + driver + vendor + location together — one contract, many cabs, many vendors,
    many locations.
13. **Filters**: vendor-wise, vehicle-wise, and all — on the Government vendor/vehicle lists.

## Batch 3 — Government money: ledger, agreed amount, investment (doc lines 18–23)

14. **Tender ledger columns**: vendor-side **TDS** as its own column and **date of payment**
    (`gov_payment_lines.tds_pay`, `tds_gst`, `tds_it` already exist — the ledger just doesn't show them).
15. **Agreed amount comes from the vendor's agreement attachment** and is displayed as the source of truth on
    the payout row, instead of being retyped.
16. **Our invoice vs vendor payment, matched** — side-by-side on the same row so a mismatch is visible.
17. **Investment / advance tab**: money paid to the vendor before the client paid us (and the reverse — client
    paid, vendor still pending), tagged with **which month/period** the payment covers.

## Batch 4 — Bank Guarantee wired to contracts (doc line 28)

18. BG/FD is **created from Contract Management** and summarised on the contract: BG number, bank, FDR,
    **interest rate**, "BG for", **BG copy** (document), and a near-expiry list. New columns:
    `interest_rate`, `bg_for`, `fdr_no`.

## Batch 5 — Digital Logbook = the printed sheet (doc lines 25–27, img 8)

19. **Driver-entered daily KM** via the duty-slip link: start/end KM, odometer photos (optional), used-by name,
    digital signature (optional).
20. **Purpose + day status per row**: On Leave, Rest, Vehicle at HQ, No use, … and the operator can add a custom
    option that then appears for everyone.
21. **Monthly PDF** in the exact shape of the paper sheet (img 8): logo + company address header, Company Name /
    Vehicle No / Month / Location, then Date · Start Time · End Time · Total Time · Start KM · End KM · Total KM ·
    From · To · Purpose · User's name · User's Sign · Driver's Sign, with **Total Kms** and **Total Hrs** footers —
    plus admin KM edit and column show/hide before printing.

## Batch 6 — Corporate booking list & assignment (doc lines 29–42)

22. Cab number in **large type** with the driver's name under it; **trip type** on the row; **both** date+time
    (booked at, and reporting/pickup); for Rental, **which package**.
23. **Calendar view** with from→to, last 7 days, this month, custom range.
24. **Filter by client** ("all trips from Patel Infra").
25. **"Driver to be allotted" is its own phase**, and an unallotted booking **blinks** until someone acts.
26. **KM-based rate fields** in the assign rate card for rental and pickup-drop too, not only outstation.

## Batch 7 — Trip close, duty slip, vendor billing, client bill (doc lines 43–58)

27. **Trip confirmation PDF opens as a real PDF**, and the dispatch panel says which email address and mobile
    number it went to.
28. **Close Trip** shows start KM, end KM, the odometer photos and the guest's signature inline, and accepts
    **garage KM** when the driver didn't record it.
29. **Driver uploads toll/parking receipts** on the slip and closes the duty.
30. **Real location, not coordinates** — reverse-geocoded address plus a map thumbnail at start/end.
31. **Driver/vendor payout auto-calculated from the KM rate**, the same engine that prices the client side.
32. **Vendor-supplied driver**: choose *pay the vendor* / *pay the driver* / *to be billed*; combine several
    trips into one vendor bill, pay them together, and upload the vendor's invoice.
33. **"Paid by"** (employee / owner / other) → a reimbursement record for whoever actually paid.
34. **Fix the payment-screenshot upload** — currently a fake toggle; make it a real upload into the doc store.
35. **Bill to Client**: bundle duty slip + signatures + locations into one PDF, raise the invoice, and share the
    bill with the client portal by email and WhatsApp.

---

## Rules for this build

- Phase by phase, in the order above; nothing from a later batch is started until the one before it is verified.
- No fabricated data: any row created to prove a screen works is deleted afterwards and said so.
- Migrations are idempotent, chained into `npm run migrate`, and every new model is registered in `api/src/db.js`.
- Verify in the browser preview before reporting, and show the screenshot or the API response as proof.
- Live pricing and live credentials stay the operator's job.
