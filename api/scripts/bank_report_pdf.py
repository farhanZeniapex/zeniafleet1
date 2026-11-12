#!/usr/bin/env python3
"""ICICI bulk-payment report PDF (Report_341403) → JSON on stdout.

The PDF embeds a subsetted font with remapped glyph codes; the embedded
ToUnicode CMap is the decode key. Cells wrap across lines, so records are
rebuilt by column x-position: a new record starts on a line that has both a
pay-mode cell and an amount (which may itself wrap, ending in a bare dot).
"""
import sys, re, zlib, json

PAY_COLS = ["pay_mode", "file_seq", "debit_ac", "bene_name", "bene_account",
            "ifsc", "amount", "remark", "pay_date", "status", "customer_ref", "utr"]


def all_streams(data):
    for m in re.finditer(rb"stream\r?\n", data):
        start = m.end()
        end = data.find(b"endstream", start)
        if end < 0:
            continue
        try:
            yield zlib.decompress(data[start:end])
        except zlib.error:
            continue


def load_cmap(data):
    cmap = {}
    for s in all_streams(data):
        if b"beginbfrange" not in s and b"beginbfchar" not in s:
            continue
        for lo, hi, dst in re.findall(rb"<([0-9a-fA-F]{4})>\s*<([0-9a-fA-F]{4})>\s*<([0-9a-fA-F]{4,8})>", s):
            lo, hi = int(lo, 16), int(hi, 16)
            base = int(dst[:4], 16)
            for i in range(hi - lo + 1):
                cmap[lo + i] = chr(base + i)
        for src, dst in re.findall(rb"<([0-9a-fA-F]{4})>\s*<([0-9a-fA-F]{4,8})>(?!\s*<)", s):
            cmap.setdefault(int(src, 16), chr(int(dst[:4], 16)))
    return cmap


def unescape(s):
    out, i = [], 0
    while i < len(s):
        c = s[i]
        if c == 0x5C and i + 1 < len(s):
            n = s[i + 1]
            if n in b"nrtbf":
                out.append({0x6E: 10, 0x72: 13, 0x74: 9, 0x62: 8, 0x66: 12}[n]); i += 2; continue
            if n in b"()\\":
                out.append(n); i += 2; continue
            m = re.match(rb"\\([0-7]{1,3})", s[i:])
            if m:
                out.append(int(m.group(1), 8) & 0xFF); i += len(m.group(0)); continue
            i += 1; continue
        out.append(c); i += 1
    return bytes(out)


def decode_glyphs(raw, cmap):
    if len(raw) % 2 == 0:
        two, ok = [], 0
        for i in range(0, len(raw), 2):
            ch = cmap.get((raw[i] << 8) | raw[i + 1])
            two.append(ch if ch else "?")
            if ch:
                ok += 1
        if two and ok / len(two) > 0.8:
            return "".join(two)
    one = [cmap.get(b, "?") for b in raw]
    if one and sum(c != "?" for c in one) / len(one) > 0.5:
        return "".join(one)
    return None


TOK = re.compile(
    rb"(?:(-?[\d.]+)\s+(-?[\d.]+)\s+Td)"
    rb"|(?:[-\d. ]+?(-?[\d.]+)\s+(-?[\d.]+)\s+Tm)"
    rb"|(?:\((?P<lit>(?:[^()\\]|\\.)*)\)\s*Tj)"
    rb"|(?:\[(?P<arr>(?:[^\[\]\\]|\\.)*)\]\s*TJ)"
    rb"|(?P<bt>BT)"
)
ARRSTR = re.compile(rb"\((?P<s>(?:[^()\\]|\\.)*)\)")


def stream_rows(content, cmap):
    rows, x, y = {}, 0.0, 0.0

    def put(t):
        if t:
            rows.setdefault(round(y, 1), []).append((x, t))

    for m in TOK.finditer(content):
        if m.group(1) is not None:
            x += float(m.group(1)); y += float(m.group(2))
        elif m.group(3) is not None:
            x = float(m.group(3)); y = float(m.group(4))
        elif m.group("lit") is not None:
            put(decode_glyphs(unescape(m.group("lit")), cmap))
        elif m.group("arr") is not None:
            raw = b"".join(unescape(s.group("s")) for s in ARRSTR.finditer(m.group("arr")))
            put(decode_glyphs(raw, cmap))
        elif m.group("bt"):
            x = y = 0.0
    return [sorted(rows[yy], key=lambda p: p[0]) for yy in sorted(rows, reverse=True)]


AMT = re.compile(r"^\d+\.?\d*$")  # a wrapped amount may end in a bare dot
FOOTER = "This is a system generated report does not require signature."


def main(path):
    data = open(path, "rb").read()
    cmap = load_cmap(data)
    anchors = None
    records, open_rec = [], None
    for s in all_streams(data):
        if b"Tj" not in s and b"TJ" not in s:
            continue
        for row in stream_rows(s, cmap):
            if anchors is None:
                texts = [t for _, t in row]
                if any("Pymt_M" in t for t in texts) and any("Amount" in t for t in texts):
                    anchors = [px for px, _ in row]
                continue
            cells = {}
            for px, t in row:
                i = min(range(len(anchors)), key=lambda k: abs(px - anchors[k]))
                cells[i] = cells.get(i, "") + t
            joined = " ".join(cells.values())
            if "Pymt_M" in joined or "uence_N" in joined or joined.strip() in ("C", ""):
                continue
            is_new = bool(AMT.match(cells.get(6, ""))) and bool(cells.get(0))
            if is_new:
                open_rec = {c: "" for c in PAY_COLS}
                for i, v in cells.items():
                    open_rec[PAY_COLS[i]] = v
                records.append(open_rec)
            elif open_rec is not None:
                for i, v in cells.items():
                    open_rec[PAY_COLS[i]] += v
    for r in records:
        for k in r:
            r[k] = r[k].replace(FOOTER, "").strip()
    json.dump(records, sys.stdout)


if __name__ == "__main__":
    main(sys.argv[1])
