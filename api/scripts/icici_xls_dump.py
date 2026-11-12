#!/usr/bin/env python3
"""ICICI OpTransactionHistory .xls (BIFF8) → JSON on stdout.

Refuses a statement whose running balance does not reconcile row by row —
a statement that fails that check is corrupt or misparsed, and importing it
would poison every match built on top.
"""
import sys, json
sys.path.insert(0, __file__.rsplit("/", 1)[0])
import xls_biff


def main(path):
    grid = xls_biff.read_xls(path)
    hdr = next(i for i, r in enumerate(grid) if r and str(r[0]).startswith("No."))
    rows = [r for r in grid[hdr + 1:] if len(r) >= 9 and r[1] and str(r[6]) in ("CR", "DR")]
    prev, breaks = None, 0
    for r in rows:
        amt, bal = float(r[7]), float(r[8])
        if prev is not None:
            expect = prev + amt if r[6] == "CR" else prev - amt
            if abs(expect - bal) > 0.01:
                breaks += 1
        prev = bal
    if breaks:
        print(f"REFUSING: {breaks} balance breaks in {path}", file=sys.stderr)
        sys.exit(2)
    out = [{
        "txn_ref": str(r[1]).strip(),
        "value_date": str(r[2]).strip(),      # dd/mm/yyyy
        "posted": str(r[3]).strip(),
        "cheque": str(r[4]).strip(),
        "narration": str(r[5]).strip(),
        "crdr": str(r[6]).strip(),
        "amount": float(r[7]),
        "balance": float(r[8]),
    } for r in rows]
    json.dump(out, sys.stdout)


if __name__ == "__main__":
    main(sys.argv[1])
