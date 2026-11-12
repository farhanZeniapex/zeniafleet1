#!/usr/bin/env python3
"""Minimal .xls (BIFF8 in OLE2) reader — enough for ICICI's statement export:
SST strings, LABELSST, NUMBER, RK, MULRK cells. No formulas, no rich text
beyond skipping its runs."""
import sys, struct, datetime


def ole_stream(data, want=("Workbook", "Book")):
    if data[:8] != b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1":
        raise SystemExit("not an OLE2 file")
    ssz = 1 << struct.unpack_from("<H", data, 30)[0]
    mssz = 1 << struct.unpack_from("<H", data, 32)[0]
    ndifat = struct.unpack_from("<I", data, 72)[0]
    dir_start = struct.unpack_from("<i", data, 48)[0]
    mini_start = struct.unpack_from("<i", data, 60)[0]
    mini_cutoff = struct.unpack_from("<I", data, 56)[0]

    difat = list(struct.unpack_from("<109i", data, 76))
    nxt = struct.unpack_from("<i", data, 68)[0]
    for _ in range(ndifat):
        if nxt < 0:
            break
        off = 512 + nxt * ssz
        entries = struct.unpack_from(f"<{ssz // 4}i", data, off)
        difat += entries[:-1]
        nxt = entries[-1]
    fat = []
    for s in difat:
        if s < 0:
            continue
        fat += struct.unpack_from(f"<{ssz // 4}i", data, 512 + s * ssz)

    def chain(start):
        out, s, seen = [], start, set()
        while s >= 0 and s not in seen and s < len(fat):
            seen.add(s)
            out.append(s)
            s = fat[s]
        return out

    def read_chain(start):
        return b"".join(data[512 + s * ssz: 512 + (s + 1) * ssz] for s in chain(start))

    directory = read_chain(dir_start)
    root_start = None
    target = None
    for off in range(0, len(directory), 128):
        e = directory[off:off + 128]
        if len(e) < 128:
            break
        nlen = struct.unpack_from("<H", e, 64)[0]
        name = e[: max(0, nlen - 2)].decode("utf-16-le", "ignore")
        etype = e[66]
        start = struct.unpack_from("<i", e, 116)[0]
        size = struct.unpack_from("<I", e, 120)[0]
        if etype == 5:
            root_start = start
        if name in want:
            target = (start, size)
    if not target:
        raise SystemExit("Workbook stream not found")
    start, size = target
    if size >= mini_cutoff:
        return read_chain(start)[:size]
    # minifat stream
    minifat = []
    for s in chain(mini_start):
        minifat += struct.unpack_from(f"<{ssz // 4}i", data, 512 + s * ssz)
    mini_data = read_chain(root_start)
    out, s, seen = b"", start, set()
    while s >= 0 and s not in seen and s < len(minifat):
        seen.add(s)
        out += mini_data[s * mssz:(s + 1) * mssz]
        s = minifat[s]
    return out[:size]


def records(wb):
    i = 0
    while i + 4 <= len(wb):
        rid, ln = struct.unpack_from("<HH", wb, i)
        yield rid, wb[i + 4:i + 4 + ln]
        i += 4 + ln


def parse_sst(chunks):
    """chunks: SST payload followed by its CONTINUE payloads."""
    strings = []
    buf = chunks[0]
    pos = 8  # total/unique counts
    ci = 0

    def more():
        nonlocal buf, pos, ci
        ci += 1
        if ci < len(chunks):
            buf = chunks[ci]
            pos = 0
            return True
        return False

    def need(n):
        nonlocal pos
        while len(buf) - pos < 1:
            if not more():
                return False
        return True

    total = struct.unpack_from("<I", chunks[0], 4)[0]
    while len(strings) < total:
        if not need(3):
            break
        if len(buf) - pos < 3:
            if not more():
                break
        clen, flags = struct.unpack_from("<HB", buf, pos)
        pos += 3
        rich = flags & 8
        ext = flags & 4
        wide = flags & 1
        nrich = 0
        szext = 0
        if rich:
            nrich = struct.unpack_from("<H", buf, pos)[0]; pos += 2
        if ext:
            szext = struct.unpack_from("<I", buf, pos)[0]; pos += 4
        s = ""
        remaining = clen
        while remaining > 0:
            if pos >= len(buf):
                if not more():
                    break
                # continuation starts with fresh grbit byte
                wide = buf[pos] & 1
                pos += 1
            take = min(remaining, (len(buf) - pos) // (2 if wide else 1))
            if take <= 0:
                continue
            raw = buf[pos:pos + take * (2 if wide else 1)]
            s += raw.decode("utf-16-le" if wide else "latin-1", "ignore")
            pos += take * (2 if wide else 1)
            remaining -= take
        skip = nrich * 4 + szext
        while skip > 0:
            if pos >= len(buf):
                if not more():
                    break
            step = min(skip, len(buf) - pos)
            pos += step
            skip -= step
        strings.append(s)
    return strings


def rk_value(rk):
    cents = rk & 1
    if rk & 2:
        v = float(struct.unpack("<i", struct.pack("<I", rk))[0] >> 2)
    else:
        v = struct.unpack("<d", b"\0\0\0\0" + struct.pack("<I", rk & 0xFFFFFFFC))[0]
    return v / 100 if cents else v


def read_xls(path):
    wb = ole_stream(open(path, "rb").read())
    recs = list(records(wb))
    # stitch SST + CONTINUEs
    sst = []
    for i, (rid, payload) in enumerate(recs):
        if rid == 0x00FC:
            chunks = [payload]
            j = i + 1
            while j < len(recs) and recs[j][0] == 0x003C:
                chunks.append(recs[j][1])
                j += 1
            sst = parse_sst(chunks)
            break
    cells = {}  # (row, col) -> value
    for rid, p in recs:
        if rid == 0x00FD and len(p) >= 10:  # LABELSST
            r, c, _, idx = struct.unpack_from("<HHHI", p)
            cells[(r, c)] = sst[idx] if idx < len(sst) else ""
        elif rid == 0x0203 and len(p) >= 14:  # NUMBER
            r, c, _ = struct.unpack_from("<HHH", p)
            cells[(r, c)] = struct.unpack_from("<d", p, 6)[0]
        elif rid == 0x027E and len(p) >= 10:  # RK
            r, c, _ = struct.unpack_from("<HHH", p)
            cells[(r, c)] = rk_value(struct.unpack_from("<I", p, 6)[0])
        elif rid == 0x00BD:  # MULRK
            r, c0 = struct.unpack_from("<HH", p)
            last = struct.unpack_from("<H", p, len(p) - 2)[0]
            for k in range(last - c0 + 1):
                rk = struct.unpack_from("<I", p, 4 + k * 6 + 2)[0]
                cells[(r, c0 + k)] = rk_value(rk)
        elif rid == 0x0204 and len(p) >= 8:  # LABEL (BIFF8 rare)
            r, c, _ = struct.unpack_from("<HHH", p)
            ln, fl = struct.unpack_from("<HB", p, 6)
            raw = p[9:]
            cells[(r, c)] = raw[:ln * 2].decode("utf-16-le", "ignore") if fl & 1 else raw[:ln].decode("latin-1", "ignore")
    if not cells:
        return []
    maxr = max(r for r, _ in cells)
    maxc = max(c for _, c in cells)
    grid = []
    for r in range(maxr + 1):
        row = [cells.get((r, c), "") for c in range(maxc + 1)]
        if any(x != "" for x in row):
            grid.append(row)
    return grid


if __name__ == "__main__":
    grid = read_xls(sys.argv[1])
    limit = int(sys.argv[2]) if len(sys.argv) > 2 else 20
    print(f"rows: {len(grid)}")
    for row in grid[:limit]:
        print(" | ".join(str(x)[:24] for x in row[:12]))
