import React, { useEffect, useMemo, useRef, useState } from "react";
import { api, getToken } from "../../api.js";
import { useAsync, WaIcon } from "../../components/bits.jsx";
import { GovCard, inr, dmy } from "./govui.jsx";
import "./contract-reports.css";

/**
 * REPORTS ON ONE CONTRACT.
 *
 * Pick a report on the left, a period on top, and the filters that fit that
 * report. Every figure comes from GET /gov/contracts/:id/reports/:type, the
 * same rows the CSV download carries. A vendor's statement can be shared with
 * that vendor as a read-only link (/s/<token>) that expires.
 */
const GROUPS = [
  {
    label: "Money in",
    items: [
      { key: "invoiced", label: "Invoiced (sales)", desc: "Every invoice raised in the period, by cycle." },
      { key: "collections", label: "Collections", desc: "What the department paid in, with TDS and days taken." },
      { key: "pending", label: "Pending", desc: "Invoices not fully paid yet, oldest first." },
      { key: "overdue", label: "Overdue", desc: "Pending longer than the days you pick, with ageing." },
      { key: "in-vs-out", label: "Invoiced vs received", desc: "Month by month: what we billed against what came in." },
    ],
  },
  {
    label: "Money out",
    items: [
      { key: "payouts", label: "Vendor payouts", desc: "Every payment to a driver or vendor, with TDS and UTR." },
      { key: "vendor-statement", label: "Vendor statement", desc: "One vendor, cycle by cycle. You can share it with them." },
    ],
  },
  {
    label: "Overall",
    items: [
      { key: "margin", label: "Margin by cycle", desc: "What came in against what went out, for each cycle." },
      { key: "tds", label: "TDS register", desc: "TDS deducted from us and TDS we withheld, for filing." },
    ],
  },
];
const ALL = GROUPS.flatMap((g) => g.items);
const AS_ON = new Set(["pending", "overdue"]);

const PRESETS = [
  { key: "month", label: "This month" },
  { key: "last-month", label: "Last month" },
  { key: "quarter", label: "This quarter" },
  { key: "fy", label: "This financial year" },
  { key: "last-fy", label: "Last financial year" },
  { key: "all", label: "All time" },
  { key: "custom", label: "Custom" },
];
const OVERDUE_DAYS = [30, 45, 60, 90];
const SHARE_DAYS = [7, 15, 30, 60, 90];

const pad = (n) => String(n).padStart(2, "0");
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function presetRange(key, now = new Date()) {
  const y = now.getFullYear(), m = now.getMonth();
  const span = (a, b) => ({ from: isoOf(a), to: isoOf(b) });
  const fyStart = m >= 3 ? y : y - 1; // the Indian financial year runs 1 April to 31 March
  switch (key) {
    case "month": return span(new Date(y, m, 1), new Date(y, m + 1, 0));
    case "last-month": return span(new Date(y, m - 1, 1), new Date(y, m, 0));
    case "quarter": { const q = Math.floor(m / 3) * 3; return span(new Date(y, q, 1), new Date(y, q + 3, 0)); }
    case "fy": return span(new Date(fyStart, 3, 1), new Date(fyStart + 1, 2, 31));
    case "last-fy": return span(new Date(fyStart - 1, 3, 1), new Date(fyStart, 2, 31));
    default: return { from: "", to: "" };
  }
}

// small per-viewer memory of the last report and period; never required
const MEMO = "zf_contract_reports";
const recall = () => { try { return JSON.parse(localStorage.getItem(MEMO) || "{}") || {}; } catch { return {}; } };
const remember = (v) => { try { localStorage.setItem(MEMO, JSON.stringify(v)); } catch { /* storage blocked: fine */ } };

const money = (v) => (Number(v) < 0 ? "-" + inr(-Number(v)) : inr(v));
const NIL = { date: "Not recorded", money: "Not recorded", text: "Not recorded", days: "Not known", pct: "Not known", int: "0" };
function cell(v, t, header) {
  if (v == null || v === "") {
    const word = header === "Agreed" || header === "Balance" ? "Not set" : NIL[t] || "Not recorded";
    return <span className="cr-nil">{word}</span>;
  }
  if (t === "money") return money(v);
  if (t === "date") return dmy(v);
  if (t === "pct") return `${v}%`;
  if (t === "int" || t === "days") return Number(v).toLocaleString("en-IN");
  return String(v);
}
const isNum = (t) => t === "money" || t === "int" || t === "days" || t === "pct";
function kpiValue(k) {
  if (k.value == null) return k.kind === "money" ? "Not recorded" : "Not known";
  if (k.kind === "money") return money(k.value);
  if (k.kind === "days") return `${k.value} days`;
  if (k.kind === "pct") return `${k.value}%`;
  return Number(k.value).toLocaleString("en-IN");
}
const periodText = (from, to) => (from && to ? `${dmy(from)} to ${dmy(to)}` : from ? `From ${dmy(from)}` : to ? `Up to ${dmy(to)}` : "All time");

export default function ContractReports({ contractId, contract }) {
  const memo = useMemo(recall, []);
  const [type, setType] = useState(ALL.some((r) => r.key === memo.type) ? memo.type : "invoiced");
  const [preset, setPreset] = useState(PRESETS.some((p) => p.key === memo.preset) ? memo.preset : "all");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [vendor, setVendor] = useState("");
  const [payType, setPayType] = useState("");
  const [days, setDays] = useState(45);
  const [sharing, setSharing] = useState(false);
  const [busy, setBusy] = useState("");
  const [actionErr, setActionErr] = useState("");

  useEffect(() => { remember({ type, preset }); }, [type, preset]);

  const { data: opts } = useAsync(() => api(`/gov/contracts/${contractId}/reports`), [contractId]);
  const vendors = opts?.vendors || [];
  const payTypes = opts?.pay_types || [];

  const range = preset === "custom" ? custom : presetRange(preset);
  const badRange = !!(range.from && range.to && range.from > range.to);
  const needVendor = type === "vendor-statement" && !vendor;
  const meta = ALL.find((r) => r.key === type);

  const qs = useMemo(() => {
    const q = new URLSearchParams();
    if (range.from) q.set("from", range.from);
    if (range.to) q.set("to", range.to);
    if ((type === "payouts" || type === "vendor-statement") && vendor) q.set("vendor", vendor);
    if (type === "payouts" && payType) q.set("pay_type", payType);
    if (type === "overdue") q.set("days", String(days));
    return q.toString();
  }, [range.from, range.to, type, vendor, payType, days]);
  const url = `/gov/contracts/${contractId}/reports/${type}${qs ? `?${qs}` : ""}`;
  const ready = !badRange && !needVendor;

  const [rep, setRep] = useState({ status: "idle", data: null, error: "" });
  useEffect(() => {
    if (!ready) { setRep({ status: "idle", data: null, error: "" }); return undefined; }
    let live = true;
    setRep((r) => ({ status: "loading", data: r.data && r.data.type === type ? r.data : null, error: "" }));
    api(url)
      .then((j) => { if (live) setRep({ status: "ok", data: j, error: "" }); })
      .catch((e) => { if (live) setRep({ status: "error", data: null, error: e.message }); });
    return () => { live = false; };
  }, [url, ready, type]);
  const data = rep.data && rep.data.type === type ? rep.data : null;

  const pickType = (k) => { setType(k); setActionErr(""); if (k !== "payouts" && k !== "vendor-statement") setVendor(""); if (k !== "payouts") setPayType(""); };

  async function downloadCsv() {
    setBusy("csv"); setActionErr("");
    try {
      const res = await fetch(`/admin/v1${url}${qs ? "&" : "?"}format=csv`, { headers: { Authorization: `Bearer ${getToken()}` } });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.message || `Download failed (${res.status})`);
      }
      const blob = await res.blob();
      const name = ((res.headers.get("content-disposition") || "").match(/filename="([^"]+)"/) || [])[1] || `${type}.csv`;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (e) { setActionErr(e.message); } finally { setBusy(""); }
  }

  // Print only the report: a static copy goes into a top-level holder and the
  // print stylesheet hides everything else, whatever the console shell's layout.
  const printRef = useRef(null);
  function printReport() {
    if (!printRef.current) return;
    const holder = document.createElement("div");
    holder.className = "cr-printroot";
    holder.appendChild(printRef.current.cloneNode(true));
    document.body.appendChild(holder);
    document.body.classList.add("cr-printing");
    let cleaned = false;
    const done = () => {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove("cr-printing");
      holder.remove();
      window.removeEventListener("afterprint", done);
    };
    window.addEventListener("afterprint", done);
    window.print();
    setTimeout(done, 60000); // a browser that never fires afterprint
  }

  const asOn = data?.period?.as_of;
  const caption = AS_ON.has(type)
    ? `As on ${dmy(asOn || range.to || isoOf(new Date()))}`
    : periodText(range.from, range.to);
  const vendorRow = vendors.find((v) => v.name === vendor);

  return (
    <GovCard
      title="Reports"
      sub="Pick a report and a period. Download, print, or share a vendor's statement with that vendor."
    >
      <div className="cr" id="contract-reports">
        <nav className="cr-list cr-noprint" aria-label="Reports">
          {GROUPS.map((g) => (
            <div key={g.label} className="cr-group">
              <div className="cr-group__label">{g.label}</div>
              {g.items.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  className={`cr-item${r.key === type ? " cr-item--on" : ""}`}
                  aria-current={r.key === type ? "true" : undefined}
                  onClick={() => pickType(r.key)}
                >
                  <span className="cr-item__label">{r.label}</span>
                  <span className="cr-item__desc">{r.desc}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>

        <label className="cr-picker cr-noprint">
          <span className="cr-field__label">Report</span>
          <select className="input" value={type} onChange={(e) => pickType(e.target.value)}>
            {GROUPS.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.items.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
              </optgroup>
            ))}
          </select>
        </label>

        <section className="cr-main cr-printable" aria-live="polite" ref={printRef}>
          <div className="cr-printhead">
            <div className="cr-printhead__title">{meta.label}</div>
            <div>{contract?.gemc_no}{contract?.department ? `, ${contract.department}` : ""}</div>
            <div>{caption}{vendor && (type === "payouts" || type === "vendor-statement") ? `, ${vendor}` : ""}</div>
            <div>Printed on {dmy(isoOf(new Date()))}</div>
          </div>

          <div className="cr-bar cr-noprint">
            <div className="cr-presets" role="group" aria-label={AS_ON.has(type) ? "As on" : "Period"}>
              {PRESETS.map((p) => (
                <button key={p.key} type="button" className={`cr-chip${preset === p.key ? " cr-chip--on" : ""}`}
                  aria-pressed={preset === p.key} onClick={() => setPreset(p.key)}>{p.label}</button>
              ))}
            </div>
            {preset === "custom" && (
              <div className="cr-custom">
                <label className="cr-field"><span className="cr-field__label">From</span>
                  <input type="date" className="input" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
                </label>
                <label className="cr-field"><span className="cr-field__label">To</span>
                  <input type="date" className="input" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
                </label>
              </div>
            )}

            {(type === "payouts" || type === "vendor-statement" || type === "overdue") && (
              <div className="cr-filters">
                {(type === "payouts" || type === "vendor-statement") && (
                  <label className="cr-field cr-field--wide"><span className="cr-field__label">{type === "payouts" ? "Driver or vendor" : "Vendor"}</span>
                    <select className="input" value={vendor} onChange={(e) => setVendor(e.target.value)}>
                      <option value="">{type === "payouts" ? "All drivers and vendors" : "Pick a vendor"}</option>
                      {vendors.map((v) => (
                        <option key={v.name} value={v.name}>{v.name}{v.payouts ? ` (${v.payouts} payment${v.payouts === 1 ? "" : "s"})` : " (agreement only)"}</option>
                      ))}
                    </select>
                  </label>
                )}
                {type === "payouts" && payTypes.length > 1 && (
                  <label className="cr-field"><span className="cr-field__label">Payment type</span>
                    <select className="input" value={payType} onChange={(e) => setPayType(e.target.value)}>
                      <option value="">All types</option>
                      {payTypes.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
                    </select>
                  </label>
                )}
                {type === "overdue" && (
                  <div className="cr-field"><span className="cr-field__label">Overdue after</span>
                    <div className="cr-presets" role="group" aria-label="Overdue after">
                      {OVERDUE_DAYS.map((d) => (
                        <button key={d} type="button" className={`cr-chip${days === d ? " cr-chip--on" : ""}`} aria-pressed={days === d} onClick={() => setDays(d)}>{d} days</button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="cr-head">
            <div>
              <h3 className="cr-title">{meta.label}</h3>
              <div className="cr-caption">
                {caption}
                {AS_ON.has(type) && preset !== "all" && <span className="cr-caption__hint"> (money still due on the last day of the period you picked)</span>}
              </div>
            </div>
            <div className="cr-actions cr-noprint">
              <button type="button" className="btn small" onClick={downloadCsv} disabled={!data || busy === "csv"}>
                {busy === "csv" ? "Preparing" : "Download CSV"}
              </button>
              <button type="button" className="btn small" onClick={printReport} disabled={!data}>Print</button>
              {type === "vendor-statement" && (
                <button type="button" className="btn primary small" onClick={() => setSharing(true)} disabled={!data || needVendor}>
                  Share with vendor
                </button>
              )}
            </div>
          </div>
          {actionErr && <div className="error-note cr-noprint">{actionErr}</div>}

          {badRange && <div className="cr-empty"><b>The start date is after the end date.</b><span>Swap the two dates to see the report.</span></div>}
          {needVendor && !badRange && (
            <div className="cr-empty">
              <b>Pick a vendor to see the statement.</b>
              <span>{vendors.length ? `${vendors.length} vendor${vendors.length === 1 ? " is" : "s are"} paid on this contract.` : "No vendor has been paid on this contract yet."}</span>
            </div>
          )}
          {rep.status === "error" && <div className="error-note">{rep.error}</div>}
          {ready && !data && rep.status === "loading" && <div className="cr-loading">Loading the report</div>}

          {data && (
            <div className={rep.status === "loading" ? "cr-body cr-body--stale" : "cr-body"}>
              {type === "vendor-statement" && (data.vehicles?.length > 0) && (
                <div className="cr-who">
                  <b>{data.vendor}</b>
                  <span>Vehicle{data.vehicles.length === 1 ? "" : "s"}: {data.vehicles.join(", ")}</span>
                </div>
              )}
              {data.kpis?.length > 0 && (
                <div className="cr-kpis">
                  {data.kpis.map((k) => (
                    <div key={k.label} className="cr-kpi">
                      <span className="cr-kpi__label">{k.label}</span>
                      <span className={`cr-kpi__val${k.kind === "money" && Number(k.value) < 0 ? " cr-neg" : ""}`}>{kpiValue(k)}</span>
                      {k.sub && <span className="cr-kpi__sub">{k.sub}</span>}
                    </div>
                  ))}
                </div>
              )}
              {data.notes?.length > 0 && (
                <ul className="cr-notes">{data.notes.map((n) => <li key={n}>{n}</li>)}</ul>
              )}

              {data.sections
                ? data.sections.map((s) => (
                  <div key={s.key} className="cr-section">
                    <h4 className="cr-section__title">{s.title}</h4>
                    {s.sub && <div className="cr-section__sub">{s.sub}</div>}
                    <ReportTable t={s} empty={emptyFor(type, { vendor, payType, days, caption, allTime: !range.from && !range.to })} />
                  </div>
                ))
                : <ReportTable t={data} empty={emptyFor(type, { vendor, payType, days, caption, allTime: !range.from && !range.to })} />}

              {data.detail && data.detail.rows.length > 0 && (
                <div className="cr-section">
                  <h4 className="cr-section__title">{data.detail.title}</h4>
                  <div className="cr-section__sub">Each payment, so the vendor can match it to the bank.</div>
                  <ReportTable t={data.detail} />
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {sharing && data && (
        <ShareDialog
          contractId={contractId}
          contract={contract}
          vendor={data.vendor || vendor}
          vendorKey={vendor}
          phone={vendorRow?.phone || null}
          range={range}
          onClose={() => setSharing(false)}
        />
      )}
    </GovCard>
  );
}

function emptyFor(type, { vendor, payType, days, caption, allTime }) {
  const wider = allTime ? "Nothing of this kind is recorded on this contract yet." : "Try a wider period, such as This financial year or All time.";
  switch (type) {
    case "invoiced": return { title: "No invoices in this period.", hint: wider };
    case "collections": return { title: "No money came in during this period.", hint: wider };
    case "pending": return { title: `Nothing pending ${caption.replace(/^As on/, "as on")}.`, hint: "Every invoice raised by then is fully received." };
    case "overdue": return { title: `Nothing pending for more than ${days} days.`, hint: "Pick a shorter window, such as 30 days, or open Pending for everything still due." };
    case "in-vs-out": return { title: "No invoices in this period.", hint: wider };
    case "payouts": return { title: "No payments in this period.", hint: vendor || payType ? "Clear the vendor or payment type filter, or try a wider period." : wider };
    case "vendor-statement": return { title: `Nothing for ${vendor || "this vendor"} in this period.`, hint: wider };
    case "margin": return { title: "No cycles in this period.", hint: wider };
    case "tds": return { title: allTime ? "No TDS recorded on this contract." : "No TDS recorded in this period.", hint: allTime ? "Record the TDS amounts on the invoices and payouts and they appear here." : wider };
    default: return { title: "Nothing to show.", hint: wider };
  }
}

function ReportTable({ t, empty }) {
  if (!t.rows.length) {
    return (
      <div className="cr-empty">
        <b>{empty?.title || "Nothing here for this period."}</b>
        {empty?.hint && <span>{empty.hint}</span>}
      </div>
    );
  }
  const showTotals = t.totals_row && t.totals_row.some((v, i) => i > 0 && v != null);
  return (
    <div className="cr-tablewrap">
      <table className="cr-table">
        <thead>
          <tr>{t.headers.map((h, i) => <th key={h + i} className={isNum(t.types[i]) ? "cr-num" : ""} scope="col">{h}</th>)}</tr>
        </thead>
        <tbody>
          {t.rows.map((r, ri) => (
            <tr key={ri}>
              {r.map((v, ci) => (
                <td key={ci} className={isNum(t.types[ci]) ? "cr-num" : t.types[ci] === "text" ? "cr-text" : undefined}>
                  {cell(v, t.types[ci], t.headers[ci])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {showTotals && (
          <tfoot>
            <tr>
              {t.totals_row.map((v, i) => (
                <td key={i} className={isNum(t.types[i]) ? "cr-num" : ""}>
                  {i === 0 ? "Total" : v == null ? "" : cell(v, t.types[i], t.headers[i])}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/**
 * SHARE A VENDOR STATEMENT.
 * Makes a read-only link for this vendor and this period, shows it with Copy
 * and WhatsApp, and lists the links already sent so any can be stopped.
 */
function ShareDialog({ contractId, contract, vendor, vendorKey, phone, range, onClose }) {
  const [days, setDays] = useState(30);
  const [made, setMade] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState("");
  const listKey = `/gov/contracts/${contractId}/shares?vendor=${encodeURIComponent(vendorKey || vendor)}`;
  const { data, reload } = useAsync(() => api(listKey), [listKey]);
  const shares = data?.shares || [];
  const period = periodText(range.from, range.to);
  const fullUrl = (path) => `${window.location.origin}${path}`;

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function create() {
    setBusy(true); setErr("");
    try {
      const j = await api(`/gov/contracts/${contractId}/shares`, {
        method: "POST",
        body: { vendor: vendorKey || vendor, from: range.from || null, to: range.to || null, days },
      });
      setMade(j);
      reload();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  async function stop(s) {
    if (!window.confirm(`Stop sharing this link with ${s.vendor_name}? Anyone who opens it after this sees that it was stopped.`)) return;
    try {
      await api(`/gov/contracts/${contractId}/shares/${s.id}`, { method: "DELETE" });
      if (made && made.share && made.share.id === s.id) setMade(null);
      reload();
    } catch (e) { setErr(e.message); }
  }
  async function copy(text, tag) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } catch { /* nothing more to try */ }
      ta.remove();
    }
    setCopied(tag);
    setTimeout(() => setCopied(""), 1800);
  }
  const waHref = (link, expires) => {
    const span = range.from || range.to ? period : "all cycles to date";
    const msg = `Hello ${vendor}, here is your payment statement for contract ${contract?.gemc_no || ""} (${span}): ${link}\nThe link works until ${dmy(expires)}.`;
    return `https://wa.me/${phone || ""}?text=${encodeURIComponent(msg)}`;
  };
  const link = made ? fullUrl(made.url_path) : "";

  return (
    <div className="gmodal-wrap" onClick={onClose}>
      <div className="gmodal cr-share" role="dialog" aria-modal="true" aria-labelledby="cr-share-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="cr-share-title">Share statement with vendor</h2>
        <div className="gmodal__sub">
          The vendor gets a read-only page with only their own cycles and payments for this period.
          It never shows other vendors or your margins.
        </div>

        <dl className="cr-share__facts">
          <div><dt>Vendor</dt><dd>{vendor}</dd></div>
          <div><dt>Period</dt><dd>{period}</dd></div>
          <div><dt>Contract</dt><dd className="mono">{contract?.gemc_no}</dd></div>
        </dl>

        {!made ? (
          <div className="cr-share__make">
            <label className="cr-field"><span className="cr-field__label">Link works for</span>
              <select className="input" value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {SHARE_DAYS.map((d) => <option key={d} value={d}>{d} days</option>)}
              </select>
            </label>
            <button type="button" className="btn primary" onClick={create} disabled={busy}>{busy ? "Creating" : "Create link"}</button>
          </div>
        ) : (
          <div className="cr-share__made">
            <label className="cr-field cr-field--wide"><span className="cr-field__label">Link</span>
              <div className="cr-share__linkrow">
                <input className="input mono" readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Statement link" />
                <button type="button" className="btn small" onClick={() => copy(link, "new")}>{copied === "new" ? "Copied" : "Copy"}</button>
              </div>
            </label>
            <div className="cr-share__send">
              <a className="btn small cr-wa" href={waHref(link, made.expires_at)} target="_blank" rel="noreferrer">
                <WaIcon size={15} /> Send on WhatsApp
              </a>
              <span className="cr-share__hint">
                {phone ? `Opens a chat with +${phone.slice(0, 2)} ${phone.slice(2, 7)} ${phone.slice(7)}.` : "No phone on file for this vendor, so WhatsApp asks you to pick the chat."}
              </span>
            </div>
            <div className="cr-share__valid">Valid until <b>{dmy(made.expires_at)}</b></div>
          </div>
        )}
        {err && <div className="error-note" style={{ marginTop: 10 }}>{err}</div>}

        <div className="gmodal__label">Links already sent to this vendor</div>
        {!shares.length ? (
          <div className="cr-share__none">None yet.</div>
        ) : (
          <ul className="cr-share__list">
            {shares.map((s) => (
              <li key={s.id} className="cr-share__item">
                <div className="cr-share__itemmain">
                  <span className="cr-share__period">{periodText(s.from_date, s.to_date)}</span>
                  <span className="cr-share__meta">
                    Sent {dmy(s.created_at)}{s.created_by ? ` by ${s.created_by}` : ""}
                    {", "}{s.view_count} view{s.view_count === 1 ? "" : "s"}
                  </span>
                </div>
                <span className={`cr-status cr-status--${s.status}`}>
                  {s.status === "active" ? `Valid until ${dmy(s.expires_at)}` : s.status === "expired" ? "Expired" : "Stopped"}
                </span>
                {s.status === "active" && (
                  <span className="cr-share__itemacts">
                    <button type="button" className="btn small" onClick={() => copy(fullUrl(s.url_path), `s${s.id}`)}>{copied === `s${s.id}` ? "Copied" : "Copy"}</button>
                    <button type="button" className="btn small" onClick={() => stop(s)}>Stop sharing</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}

        <div className="gmodal__foot">
          <button type="button" className="btn" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
