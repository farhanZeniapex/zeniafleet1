#!/usr/bin/env python3
"""Duty register (Trip_Management_2026.xlsx style) -> /corporate/trips/import.

The register is one row per DAY: a multi-day duty carries money only on its
first row, continuation rows repeat the date (and sometimes nothing else).
This parser folds continuations into their parent trip (extending the end
date), normalises classes/phones/states, and posts to the import endpoint,
which find-or-creates the client, driver and cab in the masters.

Usage:
  python3 import-trip-register.py <xlsx> <sheet> <api-base> <email> <password> [--dry]
"""
import json, re, sys, datetime, urllib.request

import openpyxl

XLSX, SHEET, API, EMAIL, PASSWORD = sys.argv[1:6]
DRY = "--dry" in sys.argv

CLIENT_MAP = [
    (re.compile(r"patel", re.I), ("Patel Infrastructure Limited", "corporate")),
    (re.compile(r"devx", re.I), ("DevX", "corporate")),
    (re.compile(r"neddle", re.I), ("Neddle", "corporate")),
    (re.compile(r"direct", re.I), ("Direct / Walk-in", "retail")),
]
def canon_client(raw):
    for rx, hit in CLIENT_MAP:
        if rx.search(str(raw or "")): return hit
    return (str(raw).strip(), "corporate") if raw else (None, None)

def vclass(raw):
    s = str(raw or "").lower()
    if "hycross" in s: return "Innova Hycross"
    if "crysta" in s or "innova" in s: return "Innova Crysta"
    if "ertiga" in s or s.startswith("suv"): return "SUV"
    if "dezire" in s or "dzire" in s or "sedan" in s: return "Sedan"
    if "tempo" in s: return "Tempo Traveller 26 AC"
    return str(raw).strip() or None

STATE_HINTS = [
    ("Karnataka", ["banglore", "bangalore", "bengaluru", "sindhi"]),
    ("Tamil Nadu", ["chennai", "tiruchirappalli", "trichy"]),
    ("Maharashtra", ["pune", "mumbai", "lonavala"]),
    ("Delhi NCR", ["delhi", "indrapuri"]),
    ("Orissa", ["orissa", "bhubneshwar", "bhubaneswar"]),
    ("Gujarat", ["ahmedabad", "gandhinagar"]),
]
PLATE_STATE = {"KA": "Karnataka", "TN": "Tamil Nadu", "MH": "Maharashtra",
               "HR": "Delhi NCR", "OD": "Orissa", "GJ": "Gujarat", "DL": "Delhi NCR"}
def state_of(pickup, plate):
    p = str(pickup or "").lower()
    for st, words in STATE_HINTS:
        if any(w in p for w in words): return st
    return PLATE_STATE.get(str(plate or "")[:2].upper())

def day(v):
    if isinstance(v, datetime.datetime): return v.date().isoformat()
    if isinstance(v, datetime.date): return v.isoformat()
    return None

def hhmm(v):
    if isinstance(v, datetime.time): return v.strftime("%H:%M")
    if isinstance(v, datetime.datetime): return v.strftime("%H:%M")
    s = str(v or "").strip()
    m = re.match(r"^(\d{1,2})[.:](\d{2})\s*(am|pm)?$", s, re.I)
    if not m: return s or None
    h, mn, ap = int(m.group(1)), m.group(2), (m.group(3) or "").lower()
    if ap == "pm" and h < 12: h += 12
    return f"{h:02d}:{mn}"

def digits10(v):
    d = re.sub(r"\D", "", str(v or ""))
    return d[-10:] if len(d) >= 10 else (d or None)

def money(v):
    try: return float(str(v).replace(",", ""))
    except (TypeError, ValueError): return 0

wb = openpyxl.load_workbook(XLSX, data_only=True)
ws = wb[SHEET]
raw = [r for r in ws.iter_rows(min_row=2, values_only=True) if r[0] is not None]

trips, issues = [], []
for r in raw:
    sr = int(r[0])
    guest, company, rep = (str(r[2] or "").strip() or None), r[4], day(r[5])
    plate = str(r[11] or "").strip() or None
    billing = money(r[25])
    empty = not guest and not company and not plate and not billing
    if empty and not rep:
        continue  # blank template row
    parent = trips[-1] if trips else None
    is_cont = (billing == 0 and parent is not None and rep is not None
               and (not guest or guest == parent["guest_name"])
               and (not plate or plate == parent["vehicle_reg"]))
    if is_cont:
        parent["trip_end_date"] = max(parent["trip_end_date"] or parent["trip_date"], rep)
        parent["_days"] += 1
        continue
    if not rep or not company:
        issues.append(f"Sr {sr}: missing {'date' if not rep else 'company'} and not a continuation — SKIPPED (fill it in and re-run; already-imported rows are never duplicated)")
        continue
    cname, seg = canon_client(company)
    duty = str(r[14] or "").lower()
    total_km = re.sub(r"\D", "", str(r[17] or ""))
    extras = [f"km {r[15]}→{r[16]} ({r[17]} km)" if r[15] else None,
              f"toll ₹{money(r[21]):.0f}" if money(r[21]) else None,
              f"parking ₹{money(r[22]):.0f}" if money(r[22]) else None,
              f"driver allowance ₹{money(r[23]):.0f}" if money(r[23]) else None,
              f"duty {r[14]}" if r[14] else None]
    trips.append({
        "sr": sr, "booked_at": day(r[1]), "guest_name": guest, "guest_phone": digits10(r[3]),
        "client_name": cname, "client_segment": seg,
        "trip_date": rep, "trip_end_date": rep, "trip_time": hhmm(r[6]),
        "reporting_at": " · ".join(filter(None, [rep, hhmm(r[6])])),
        "pickup": str(r[7] or "").strip() or None, "drop": str(r[8] or "").strip() or None,
        "service_type": "airport" if "pick" in duty else "rental",
        "rental_package": {"8--80": "8h / 80km", "10--100": "10h / 100km"}.get(str(r[14] or "").strip()),
        "vehicle_class": vclass(r[10]), "vehicle_reg": plate,
        "driver_name": str(r[12] or "").strip() or None, "driver_phone": digits10(r[13]),
        "state": state_of(r[7], plate), "distance_km": total_km or None,
        "vendor_cost": money(r[24]), "client_billing": billing,
        "client_paid": str(r[28] or "").strip().lower() == "done",
        "payment_mode": str(r[29] or "").strip() or None,
        "remarks": " · ".join([x for x in [str(r[30] or "").strip() or None] + extras if x]),
        "_days": 1,
    })

for t in trips: t.pop("_days")
tb = sum(t["client_billing"] for t in trips); tv = sum(t["vendor_cost"] for t in trips)
print(f"parsed {len(trips)} trips (multi-day folded) · billing ₹{tb:,.0f} · vendor ₹{tv:,.0f}")
for i in issues: print("  !", i)
if DRY:
    print(json.dumps(trips, indent=1)[:2000]); sys.exit(0)

def call(path, body, token=None):
    req = urllib.request.Request(API + path, method="POST", data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", **({"Authorization": "Bearer " + token} if token else {})})
    with urllib.request.urlopen(req) as resp: return json.loads(resp.read())

tok = call("/admin/v1/auth/login", {"email": EMAIL, "password": PASSWORD})["token"]
out = call("/admin/v1/corporate/trips/import", {"source": f"TM26-{SHEET.replace(' ', '')}", "rows": trips}, tok)
print("import:", json.dumps(out, indent=1))
