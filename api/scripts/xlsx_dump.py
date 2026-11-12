#!/usr/bin/env python3
"""Minimal .xlsx reader — an xlsx is a zip of XML, so no third-party library
is needed to get the cell values out. Handles shared strings, inline strings
and the 1900 date serial, which is all these files use."""
import sys, zipfile, re, datetime
from xml.etree import ElementTree as ET

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


def col_index(ref):
    m = re.match(r"([A-Z]+)", ref or "")
    if not m:
        return 0
    n = 0
    for ch in m.group(1):
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def serial_to_date(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if f < 1 or f > 80000:
        return None
    # Excel's 1900 epoch, with its deliberate leap-year bug
    return (datetime.date(1899, 12, 30) + datetime.timedelta(days=int(f))).isoformat()


def read(path, want_sheet=None, max_rows=None):
    z = zipfile.ZipFile(path)

    shared = []
    if "xl/sharedStrings.xml" in z.namelist():
        root = ET.fromstring(z.read("xl/sharedStrings.xml"))
        for si in root.findall(f"{NS}si"):
            shared.append("".join(t.text or "" for t in si.iter(f"{NS}t")))

    wb = ET.fromstring(z.read("xl/workbook.xml"))
    rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
    target = {r.get("Id"): r.get("Target") for r in rels}

    # which cell formats are dates
    date_styles = set()
    if "xl/styles.xml" in z.namelist():
        st = ET.fromstring(z.read("xl/styles.xml"))
        numfmt = {}
        for nf in st.iter(f"{NS}numFmt"):
            numfmt[nf.get("numFmtId")] = nf.get("formatCode", "")
        xfs = st.find(f"{NS}cellXfs")
        if xfs is not None:
            for i, xf in enumerate(xfs.findall(f"{NS}xf")):
                fid = xf.get("numFmtId", "0")
                code = numfmt.get(fid, "")
                if fid in {"14", "15", "16", "17", "22"} or re.search(r"[dmy]{2}", code or "", re.I):
                    date_styles.add(str(i))

    sheets = []
    for sh in wb.iter(f"{NS}sheet"):
        t = target.get(sh.get(f"{REL}id"), "")
        sheets.append((sh.get("name"), "xl/" + t.lstrip("/")))

    out = {}
    for name, part in sheets:
        if want_sheet and name != want_sheet:
            continue
        if part not in z.namelist():
            continue
        rows = []
        root = ET.fromstring(z.read(part))
        for row in root.iter(f"{NS}row"):
            cells = {}
            for c in row.findall(f"{NS}c"):
                idx = col_index(c.get("r"))
                t = c.get("t")
                s = c.get("s")
                v = c.find(f"{NS}v")
                isel = c.find(f"{NS}is")
                if t == "s" and v is not None:
                    val = shared[int(v.text)] if v.text and int(v.text) < len(shared) else ""
                elif t == "inlineStr" and isel is not None:
                    val = "".join(x.text or "" for x in isel.iter(f"{NS}t"))
                elif v is not None:
                    val = v.text
                    if s in date_styles:
                        val = serial_to_date(val) or val
                else:
                    val = ""
                cells[idx] = (val or "").strip()
            if cells:
                width = max(cells) + 1
                rows.append([cells.get(i, "") for i in range(width)])
            if max_rows and len(rows) >= max_rows:
                break
        out[name] = rows
    return out


def _cli_json():
    """Emit one sheet as JSON rows — the interface import-gov-real.js uses, so
    the importer needs no xlsx dependency of its own."""
    import json
    path, sheet = sys.argv[1], sys.argv[2]
    print(json.dumps(read(path, want_sheet=sheet).get(sheet, [])))


if __name__ == "__main__":
    if len(sys.argv) > 2 and not sys.argv[2].isdigit():
        _cli_json()
        sys.exit(0)
    path = sys.argv[1]
    limit = int(sys.argv[2]) if len(sys.argv) > 2 else 12
    data = read(path, max_rows=limit)
    for sheet, rows in data.items():
        print(f"\n=== SHEET: {sheet}  ({len(rows)} rows shown) ===")
        for r in rows[:limit]:
            print(" | ".join(x[:28] for x in r[:12]))
