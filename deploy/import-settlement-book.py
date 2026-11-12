#!/usr/bin/env python3
"""
Import the accountant's FY bank book (Book1.xlsx shape) into the Settlement Book.

    python3 deploy/import-settlement-book.py <xlsx> <sheet> <api-base> <email> <password> [--dry]

    python3 deploy/import-settlement-book.py "~/Downloads/Book1.xlsx" Sheet1 \
        http://localhost:5055 admin@pulpitcabs.local 'FleetOps@2026'

Idempotent: the API upserts by bank Txn ID — re-running refreshes imported
facts but never clobbers links or deductions already worked in the console.
Rows that arrive with an Invoice No get canonical customer_name + contract_no
stamped from the zoho_invoices mirror server-side.
"""
import sys, json, datetime, urllib.request, os

def die(msg):
    print("FATAL:", msg); sys.exit(1)

try:
    import openpyxl
except ImportError:
    die("pip3 install --user openpyxl")

if len(sys.argv) < 6:
    die(__doc__)

XLSX, SHEET, API, EMAIL, PASSWORD = [os.path.expanduser(a) for a in sys.argv[1:6]]
DRY = "--dry" in sys.argv

def post(path, body, token=None):
    req = urllib.request.Request(API.rstrip("/") + path, method="POST",
        data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    if token: req.add_header("Authorization", "Bearer " + token)
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read())

# ---- header map: normalized excel header -> our field -------------------------
def norm(h): return "".join(str(h or "").lower().split())
HEADER_MAP = {
    "s.no": "sr_no", "valuedate": "value_date", "txnid": "txn_id", "cr/dr": "crdr",
    "amount(₹)": "amount", "amount": "amount",
    "accountinghead": "head", "client/dept": "client_dept",
    "invoiceno": "invoice_no", "invoiceamt(₹)": "invoice_amt", "invoiceamt": "invoice_amt",
    "gst": "gst_amt", "basicamt": "basic_amt",
    "approx_tdsdeduction": "imported_tds",
    "outputsgst": "_sgst", "outputcgst": "_cgst",
    "driver/vendor": "vendor_name", "agreedamount": "agreed_amount",
    "tdspayable": "tds_payable", "vehicleno": "vehicle_no",
    "particulars": "particulars", "bankdescription": "bank_desc",
    # RAW ICICI OpTransactionHistory export (untouched, no accountant columns) —
    # the same importer eats it directly; save the bank's .xls as .xlsx first.
    "no.": "sr_no", "transactionid": "txn_id",
    "description": "bank_desc",
    "transactionamount(inr)": "amount", "transactionamount": "amount",
    "withdrawalamt(inr)": "_dr_amt", "depositamt(inr)": "_cr_amt",
}

def clean_num(v):
    if v is None or v == "": return None
    try:
        return round(float(str(v).replace(",", "").replace("₹", "").strip()), 2)
    except ValueError:
        return None

wb = openpyxl.load_workbook(XLSX, data_only=True, read_only=True)
if SHEET not in wb.sheetnames: die(f"sheet {SHEET!r} not in {wb.sheetnames}")
ws = wb[SHEET]

# Find the header row — the accountant's book has it on row 1, a raw ICICI
# export buries it under account-details preamble. Sniff the first 25 rows.
all_rows = list(ws.iter_rows(values_only=True))
hdr_idx, cols = None, {}
for i, hrow in enumerate(all_rows[:25]):
    mapped = {}
    for j, h in enumerate(hrow):
        key = HEADER_MAP.get(norm(h))
        if key: mapped[key] = j
    if "value_date" in mapped and "txn_id" in mapped and ("amount" in mapped or "_dr_amt" in mapped):
        hdr_idx, cols = i, mapped
        break
if hdr_idx is None:
    die(f"could not find a header row — row 1 was: {[str(h) for h in all_rows[0] if h]}")
rows_iter = iter(all_rows[hdr_idx + 1:])
print(f"header on row {hdr_idx + 1} · mapped {len(cols)} columns")

out, skipped = [], 0
for row in rows_iter:
    get = lambda k: row[cols[k]] if k in cols and cols[k] < len(row) else None
    vd, txn, crdr, amt = get("value_date"), get("txn_id"), get("crdr"), clean_num(get("amount"))
    # raw ICICI exports split money into Withdrawal/Deposit columns with no Cr/Dr
    if amt is None or not crdr:
        dr_a, cr_a = clean_num(get("_dr_amt")), clean_num(get("_cr_amt"))
        if dr_a: amt, crdr = dr_a, "DR"
        elif cr_a: amt, crdr = cr_a, "CR"
    if not vd or not txn or not crdr or amt is None:
        if any(v not in (None, "") for v in row): skipped += 1
        continue
    if isinstance(vd, datetime.datetime): vd = vd.date()
    if not isinstance(vd, datetime.date):
        try: vd = datetime.date.fromisoformat(str(vd)[:10])
        except ValueError: skipped += 1; continue
    gst = clean_num(get("gst_amt"))
    if gst is None:
        sg, cg = clean_num(get("_sgst")), clean_num(get("_cgst"))
        if sg is not None or cg is not None: gst = round((sg or 0) + (cg or 0), 2)
    r = {
        "sr_no": int(get("sr_no")) if clean_num(get("sr_no")) is not None else None,
        "value_date": vd.isoformat(), "txn_id": str(txn).strip(),
        "crdr": str(crdr).strip().upper(), "amount": amt,
        "head": (str(get("head")).strip() or None) if get("head") else None,
        "client_dept": (str(get("client_dept")).strip() or None) if get("client_dept") else None,
        "invoice_no": (str(get("invoice_no")).strip() or None) if get("invoice_no") else None,
        "invoice_amt": clean_num(get("invoice_amt")), "basic_amt": clean_num(get("basic_amt")),
        "gst_amt": gst, "imported_tds": clean_num(get("imported_tds")),
        "vendor_name": (str(get("vendor_name")).strip() or None) if get("vendor_name") else None,
        "agreed_amount": clean_num(get("agreed_amount")), "tds_payable": clean_num(get("tds_payable")),
        "vehicle_no": (str(get("vehicle_no")).strip() or None) if get("vehicle_no") else None,
        "particulars": (str(get("particulars")).strip() or None) if get("particulars") else None,
        "bank_desc": (str(get("bank_desc")).strip() or None) if get("bank_desc") else None,
    }
    out.append(r)
wb.close()
print(f"parsed {len(out)} txns ({skipped} rows skipped — no date/txn/amount)")
crs = [r for r in out if r["crdr"] == "CR"]; drs = [r for r in out if r["crdr"] == "DR"]
print(f"  CR {len(crs)} = {sum(r['amount'] for r in crs):,.0f} | DR {len(drs)} = {sum(r['amount'] for r in drs):,.0f}")
print(f"  with invoice no: {sum(1 for r in out if r['invoice_no'])}")

if DRY:
    print("\n--dry: first 2 rows:"); print(json.dumps(out[:2], indent=1)); sys.exit(0)

login = post("/admin/v1/auth/login", {"email": EMAIL, "password": PASSWORD})
token = login.get("token") or die("login failed: " + json.dumps(login)[:200])

added = updated = skip2 = 0
BATCH = 300
src = os.path.basename(XLSX)
for i in range(0, len(out), BATCH):
    res = post("/admin/v1/finance/sb/import", {"rows": out[i:i+BATCH], "source": src}, token)
    added += res.get("added", 0); updated += res.get("updated", 0); skip2 += res.get("skipped", 0)
    print(f"  batch {i//BATCH+1}: +{res.get('added',0)} ~{res.get('updated',0)} ={res.get('skipped',0)}")
print(f"\nDONE: {added} added, {updated} updated, {skip2} unchanged/skipped")
