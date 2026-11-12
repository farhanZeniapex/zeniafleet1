#!/usr/bin/env python3
"""
Import the contract-wise FY register ("new book UPDATED MAY" shape) into the
Settlement Book.

    python3 deploy/import-fy-book.py <xlsx> <api-base> <email> <password> [--dry]

Shape: Sheet1 only (Sheet2 is a working copy — its 28 invoices are all in
Sheet1). Blocks per contract: a header row (contract label + ref, no invoice),
then invoice rows that carry BOTH sides (client receipt + vendor payment) and
continuation rows that are vendor payments against the invoice above.

One Excel row can therefore become TWO Settlement Book txns:
  CR  FYB-R<row>-CR  = Payment Rec on its receipt date  (invoice side)
  DR  FYB-R<row>-DR  = Driver payment on its pay date   (vendor side)

There are no bank Txn IDs in this register, so ids are synthetic and stable
(sheet row number), which keeps re-runs idempotent.

DOUBLE-COUNT GUARD: the register runs into FY 25-26, which the bank book
already covers. Before emitting, the importer asks the API which invoice
numbers already have a real bank CR (or DR) and SKIPS those emissions — the
bank statement stays the truth wherever it exists.
"""
import sys, json, datetime, re, urllib.request, urllib.parse, os

def die(msg): print("FATAL:", msg); sys.exit(1)
try: import openpyxl
except ImportError: die("pip3 install --user openpyxl")
if len(sys.argv) < 5: die(__doc__)
XLSX, API, EMAIL, PASSWORD = [os.path.expanduser(a) for a in sys.argv[1:5]]
DRY = "--dry" in sys.argv

def req(path, body=None, token=None):
    r = urllib.request.Request(API.rstrip("/") + path, method="POST" if body is not None else "GET",
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Content-Type": "application/json"})
    if token: r.add_header("Authorization", "Bearer " + token)
    with urllib.request.urlopen(r, timeout=120) as resp:
        return json.loads(resp.read())

MONTHS = {"JAN","FEB","MAR","MARCH","APR","APRIL","MAY","JUN","JUNE","JUL","JULY","AUG","SEP","SEPT","OCT","NOV","DEC"}
DATE_STATS = {"swapped": 0, "suspect": []}
# A payment date in the future is impossible — anything past today is a typo.
PLAUS_LO, PLAUS_HI = datetime.date(2023, 4, 1), datetime.date.today()
def plausify(d):
    """The register carries day/month-swapped typos (payments 'in Oct–Dec 2026'
    on FY25-26 invoices). If a date is impossibly future and swapping day/month
    lands it in the plausible window, swap — logged, never silent."""
    if d is None or PLAUS_LO <= d <= PLAUS_HI: return d
    if d.day <= 12:
        try:
            sw = datetime.date(d.year, d.day, d.month)
            if PLAUS_LO <= sw <= PLAUS_HI:
                DATE_STATS["swapped"] += 1
                return sw
        except ValueError: pass
    DATE_STATS["suspect"].append(d.isoformat())
    return d
def to_date(v, fallback=None):
    if v in (None, ""): return fallback
    if isinstance(v, datetime.datetime): return v.date()
    if isinstance(v, datetime.date): return v
    s = str(v).strip()
    if re.fullmatch(r"\d{5}(\.0)?", s):  # excel serial stored as text
        return datetime.date(1899, 12, 30) + datetime.timedelta(days=int(float(s)))
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", s)
    if m: return datetime.date(int(m[1]), int(m[2]), int(m[3]))
    return fallback
def to_num(v):
    if v in (None, ""): return None
    try: return round(float(str(v).replace(",", "").replace("₹", "").strip()), 2)
    except ValueError: return None
def txt(v, n=200):
    s = str(v).strip() if v not in (None, "") else ""
    return s[:n] or None

wb = openpyxl.load_workbook(XLSX, data_only=True, read_only=True)
ws = wb["Sheet1"]

out = []
contract_label = contract_ref = None
last_invoice = None       # {invoice_no, client_dept, date}
last_date = None
stats = {"invoice_rows": 0, "cr": 0, "dr_onrow": 0, "dr_cont": 0, "no_date_skipped": 0, "annot_skipped": 0}

for rn, row in enumerate(ws.iter_rows(values_only=True), start=1):
    row = list(row) + [None] * (22 - len(row))
    a, inv_no = txt(row[0]), txt(row[1], 40)
    is_inv = bool(inv_no and re.match(r"^INV", inv_no, re.I))
    drv_pay = to_num(row[10])

    if not is_inv and a and not drv_pay and to_num(row[3]) is None:
        # header-ish row: month annotations stay inside the block, real labels start one
        if a.upper().strip() in MONTHS or a.startswith("Contracts Details") or not a.strip():
            stats["annot_skipped"] += 1
        else:
            contract_label, contract_ref = a[:120], txt(row[6], 80) or txt(row[7], 80)
            last_invoice = None
        continue

    if is_inv:
        stats["invoice_rows"] += 1
        inv_date = plausify(to_date(row[2], last_date))
        rec_date = plausify(to_date(row[6], inv_date))
        pay_rec = to_num(row[5])
        last_invoice = {"invoice_no": inv_no, "client_dept": txt(row[0]) or contract_label, "date": rec_date or inv_date}
        if rec_date: last_date = rec_date
        if pay_rec and pay_rec > 0:
            d = rec_date or inv_date
            if not d: stats["no_date_skipped"] += 1
            else:
                out.append({
                    "txn_id": f"FYB-R{rn}-CR", "value_date": d.isoformat(), "crdr": "CR", "amount": pay_rec,
                    "head": "Revenue - Cab Hire / Service Income",
                    "client_dept": last_invoice["client_dept"], "invoice_no": inv_no,
                    "invoice_amt": to_num(row[3]), "imported_tds": to_num(row[4]),
                    "particulars": " · ".join(x for x in [contract_label, contract_ref] if x)[:255] or None,
                    "bank_desc": "FY register (no bank ref)",
                })
                stats["cr"] += 1

    if drv_pay and drv_pay > 0:
        ref_inv = inv_no if is_inv else (last_invoice or {}).get("invoice_no")
        pay_date = plausify(to_date(row[16], to_date(row[6], (last_invoice or {}).get("date") or last_date)))
        if not pay_date: stats["no_date_skipped"] += 1
        else:
            extras = []
            for idx, label in ((12, "toll"), (13, "outstation"), (14, "extra hrs"), (15, "extra km")):
                v = to_num(row[idx])
                if v: extras.append(f"{label} {v:g}")
            out.append({
                "txn_id": f"FYB-R{rn}-DR", "value_date": pay_date.isoformat(), "crdr": "DR", "amount": drv_pay,
                "head": "Vendor / Driver Payment",
                "client_dept": (last_invoice or {}).get("client_dept") or contract_label,
                "invoice_no": ref_inv,
                "vendor_name": txt(row[7], 160), "vehicle_no": txt(row[8], 80),
                "agreed_amount": to_num(row[9]), "tds_payable": to_num(row[11]),
                "particulars": " · ".join(x for x in [contract_label, contract_ref, " · ".join(extras) or None] if x)[:255] or None,
                "bank_desc": "FY register (no bank ref)",
            })
            stats["dr_onrow" if is_inv else "dr_cont"] += 1
            if pay_date: last_date = pay_date
wb.close()

crs = [r for r in out if r["crdr"] == "CR"]; drs = [r for r in out if r["crdr"] == "DR"]
print(f"parsed: {stats} → emit {len(crs)} CR = {sum(r['amount'] for r in crs):,.0f} | {len(drs)} DR = {sum(r['amount'] for r in drs):,.0f}")
print(f"date fixes: {DATE_STATS['swapped']} day/month swaps applied; still suspect: {sorted(set(DATE_STATS['suspect']))}")

login = req("/admin/v1/auth/login", {"email": EMAIL, "password": PASSWORD})
token = login.get("token") or die("login failed")

# ---- double-count guard: which invoices already live in the BANK book? -------
have_cr, have_dr = set(), set()
for crdr, bucket in (("CR", have_cr), ("DR", have_dr)):
    page = 1
    while True:
        q = urllib.parse.urlencode({"link": "linked", "crdr": crdr, "limit": 300, "page": page})
        res = req(f"/admin/v1/finance/sb?{q}", token=token)
        for t in res.get("txns", []):
            if t.get("invoice_no") and not str(t["txn_id"]).startswith("FYB-"):
                bucket.add(t["invoice_no"])
        if page * 300 >= res.get("total", 0): break
        page += 1
before = len(out)
out = [r for r in out if not (
    (r["crdr"] == "CR" and r.get("invoice_no") in have_cr) or
    (r["crdr"] == "DR" and r.get("invoice_no") in have_dr)
)]
print(f"double-count guard: bank book already covers {len(have_cr)} CR / {len(have_dr)} DR invoices → skipped {before - len(out)} rows")

if DRY:
    print("--dry: first 3:"); print(json.dumps(out[:3], indent=1)); sys.exit(0)

added = updated = skipped = 0
for i in range(0, len(out), 300):
    res = req("/admin/v1/finance/sb/import", {"rows": out[i:i+300], "source": os.path.basename(XLSX)}, token)
    added += res.get("added", 0); updated += res.get("updated", 0); skipped += res.get("skipped", 0)
    print(f"  batch {i//300+1}: +{res.get('added',0)} ~{res.get('updated',0)} ={res.get('skipped',0)}")
print(f"\nDONE: {added} added, {updated} updated, {skipped} unchanged")
