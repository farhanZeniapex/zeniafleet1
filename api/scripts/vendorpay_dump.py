#!/usr/bin/env python3
"""Vendor payment sheet (new book UPDATED MAY *.xlsx) → JSON on stdout.

Layout: contract numbers live in section-header rows; the invoice/payment
lines beneath belong to that contract until the next header. A line with a
blank invoice is a split payment of the invoice above.

Columns (sheet order): Department | Invoice No | Date | Amount | TDS Deduction
| Payment Rec | Date of pament rec. | Driver Name | Vehicle No | Agree. Amt.
| Driver payment | TDS pay | Toll | Oustation Charges
"""
import sys, json, re
sys.path.insert(0, __file__.rsplit("/", 1)[0])
import xlsx_dump

COLS = ["dept", "invoice", "inv_date", "amount", "tds_deduction", "payment_rec",
        "paid_on", "driver", "vehicle", "agree_amt", "driver_payment",
        "tds_pay", "toll", "outstation"]


def contract_of(cell):
    m = re.search(r"GEMC-\s*((?:\d[\s]*){15})", cell or "")
    if m:
        return "GEMC-" + re.sub(r"\s", "", m.group(1))
    m = re.search(r"\b([A-Z]{2,}/[A-Za-z0-9/.\- ]{4,})", cell or "")
    if not m:
        return None
    # the header cell sometimes appends a date after the ref — keep the ref only
    ref = re.split(r"\s{2,}", m.group(1).strip())[0]
    return re.sub(r"\s+\d{1,2}-[A-Za-z]{3}-\d{2,4}$", "", ref).strip() or None


def is_data(row):
    for i in (3, 5, 10):  # amount, payment_rec, driver_payment
        v = row[i] if len(row) > i else ""
        if re.match(r"^-?\d+(\.\d+)?$", str(v or "")):
            return True
    return False


def parse(path):
    book = xlsx_dump.read(path)
    sections, cur = [], None
    for sheet, rows in book.items():
        for r in rows:
            if not any(str(x).strip() for x in r):
                continue
            gem = None
            for cell in r:
                gem = contract_of(str(cell))
                if gem:
                    break
            if gem and not is_data(r):
                cur = {"contract": gem, "label": str(r[0] or "")[:120],
                       "note": " ".join(str(x) for x in r[1:6] if x)[:160],
                       "sheet": sheet, "lines": []}
                sections.append(cur)
                continue
            # a label-only row ("Alphagrep", "HALOL") is still a section
            # boundary — without this, the next block's lines silently pile
            # into the PREVIOUS contract
            nonempty = [(j, str(x).strip()) for j, x in enumerate(r) if str(x).strip()]
            if (not is_data(r) and len(nonempty) <= 2
                    and all(j <= 2 for j, _ in nonempty)
                    and any(re.search(r"[A-Za-z]", v) for _, v in nonempty)):
                label = " ".join(v for _, v in nonempty)[:120]
                cur = {"contract": label, "label": label, "note": "",
                       "sheet": sheet, "lines": []}
                sections.append(cur)
                continue
            if cur is None or not is_data(r):
                continue
            line = {}
            for i, k in enumerate(COLS):
                line[k] = str(r[i]).strip() if len(r) > i and r[i] != "" else ""
            cur["lines"].append(line)
    return [s for s in sections if s["lines"]]


if __name__ == "__main__":
    json.dump(parse(sys.argv[1]), sys.stdout)
