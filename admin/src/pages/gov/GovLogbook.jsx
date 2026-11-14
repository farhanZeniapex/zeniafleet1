import React, { useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, openDoc } from "../../api.js";
import { DocPackModal } from "../../components/DocPack.jsx";
import { useAsync } from "../../components/bits.jsx";
import { GovKpis, GovHead, GovCard, GovTable, Pill, InfoGrid, dmy, Meter } from "./govui.jsx";

export default function GovLogbook() {
  const { vehicleId } = useParams();
  const [params] = useSearchParams();
  if (!vehicleId) return <FleetLog />;
  return params.get("print") ? <MonthSheet vehicleId={vehicleId} /> : <VehicleLog vehicleId={vehicleId} />;
}

function FleetLog() {
  const nav = useNavigate();
  const { loading, data, error } = useAsync(() => api("/gov/logbook"), []);
  if (loading) return <div className="empty">Loading logbooks…</div>;
  if (error) return <div className="error-note">{error}</div>;

  return (
    <div className="gov">
      <GovHead
        crumb="Government Contracts › Digital Logbook"
        title="Digital Logbook"
        hint="the daily duty record of each deployed cab: kilometres, photos and the officer's signature. Attendance for a billing cycle is counted from here."
        sub="Daily KM · photos · officer signature: the evidence pack a GeM bill cannot be submitted without"
      />
      <GovKpis items={data.kpis} />
      <GovCard title="All vehicles: digital logbooks" sub="One line per vehicle · click a row to open its daily logbook">
        <GovTable
          cols={["Vehicle", "Driver", "Client", "Cycle", { label: "KM used / limit", num: true }, { label: "Remaining", num: true }, { label: "Days", num: true }, "Officer sign", "KM photos"]}
          rows={data.vehicles.map((v) => ({
            __row: v.vehicle_id,
            cells: [
              <span className="mono">{v.registration_number}</span>,
              v.driver,
              <b>{v.client}</b>,
              <span className="mono">{v.cycle}</span>,
              <>
                <span className="mono">{v.used.toLocaleString("en-IN")} / {v.limit.toLocaleString("en-IN")}</span>
                <Meter pct={v.usedPct} />
              </>,
              <span className="mono">{v.remaining.toLocaleString("en-IN")} km</span>,
              v.days,
              <>
                <Pill>{v.signState}</Pill>
                {!!v.unsigned && <div className="gwarn">{v.unsigned} day(s) pending</div>}
              </>,
              v.noPhoto ? <span className="gbad">{v.noPhoto} missing</span> : <span className="gok">All ✓</span>,
            ],
          }))}
          onRow={(id) => nav(`/gov/logbook/${id}`)}
          empty="No logbooks yet."
        />
      </GovCard>
    </div>
  );
}

/* ------------------------------------------------------------------------ */

const ALL_COLS = [
  ["date", "Date", true], ["start_time", "Start Time", true], ["end_time", "End Time", true],
  ["total_time", "Total Time", true], ["start_km", "Start Km", true], ["end_km", "End Km", true],
  ["total_km", "Total Km", true], ["from", "From", true], ["to", "To", true],
  ["purpose", "Purpose", true], ["used_by", "User's name", true],
  ["user_sign", "User's Sign", true], ["driver_sign", "Driver's Sign", true],
];

function thisMonth() { return new Date().toISOString().slice(0, 7); }

function VehicleLog({ vehicleId }) {
  const nav = useNavigate();
  const [docDay, setDocDay] = useState(null);
  const [dayModal, setDayModal] = useState(null);
  const [optModal, setOptModal] = useState(false);
  const [month, setMonth] = useState(thisMonth());
  const [cols, setCols] = useState(() => Object.fromEntries(ALL_COLS.map(([k, , on]) => [k, on])));
  const [copied, setCopied] = useState(false);

  const { loading, data, error, reload } = useAsync(() => api(`/gov/logbook/${vehicleId}`), [vehicleId]);
  const sheet = useAsync(() => api(`/gov/logbook/${vehicleId}/sheet?month=${month}`), [vehicleId, month]);
  const opts = useAsync(() => api("/gov/logbook/options"), []);

  if (loading) return <div className="empty">Loading logbook…</div>;
  if (error) return <div className="error-note">{error}</div>;
  const { vehicle, contract, officer, driver, entries, summary } = data;

  const driverLink = vehicle.log_token ? `${window.location.origin}/l/${vehicle.log_token}` : null;
  // the column choice travels to the print view in the URL, so the sheet opens
  // already looking the way the operator set it up
  const colParam = ALL_COLS.filter(([k]) => cols[k]).map(([k]) => k).join(",");

  return (
    <div className="gov">
      <GovHead
        crumb="Government Contracts › Digital Logbook › Vehicle"
        title={`Daily logbook: ${vehicle.registration_number}`}
        hint="one cab's day-by-day duty on its contract. One line per day: a day that is already there is opened and corrected, never added again."
        sub={`${driver} · ${contract ? contract.department : "-"}`}
        onBack={() => nav("/gov/logbook")}
        actions={<>
          <button className="btn ghost" onClick={() => setOptModal(true)}>Day options</button>
          <button className="btn" onClick={() => setDayModal({})}>+ Add day</button>
        </>}
      />

      <GovKpis items={[
        { label: `Cycle KM (${contract ? contract.billing_cycle : "-"})`, val: `${summary.used.toLocaleString("en-IN")} km`, sub: `of ${summary.limit.toLocaleString("en-IN")} km included` },
        { label: "Remaining KM", val: `${summary.remaining.toLocaleString("en-IN")} km`, sub: `${summary.usedPct}% of limit used` },
        { label: "Officer signed", val: `${summary.signed} / ${summary.days}`, sub: `${summary.unsigned} pending signature` },
        { label: "KM photos", val: `${summary.photos} / ${summary.photosExpected}`, sub: summary.photosMissing ? `${summary.photosMissing} photo missing` : "all uploaded ✓" },
      ]} />

      <div className="ggrid-2">
        <GovCard title="Duty particulars">
          <InfoGrid items={[
            { k: "Vehicle", v: `${vehicle.registration_number} · ${vehicle.vehicle_class} ${vehicle.brand_model}`, mono: true },
            { k: "Driver", v: driver },
            { k: "Client · Site", v: contract ? contract.department : "-" },
            { k: "Signing officer", v: officer },
            { k: "Billing cycle", v: contract ? contract.billing_cycle : "-", mono: true },
            { k: "GeM contract", v: contract ? contract.gemc_no : "-", mono: true },
            { k: "Docs", v: vehicle.compliance.note },
          ]} />
        </GovCard>

        {/* The whole point of the link: the driver logs his own day, instead of
            the office reconstructing a month from memory at billing time. */}
        <GovCard title="Driver's logbook link" sub="Send this once: it works for the whole deployment">
          {driverLink ? (
            <div style={{ padding: "0 18px 16px" }}>
              <div className="glink-box">
                <span className="mono">{driverLink}</span>
                <button className="btn ghost small" onClick={() => { navigator.clipboard?.writeText(driverLink); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>
                  {copied ? "Copied ✓" : "Copy"}
                </button>
                <a className="btn ghost small" href={`/l/${vehicle.log_token}`} target="_blank" rel="noreferrer">Open ↗</a>
              </div>
              <div className="gmuted" style={{ marginTop: 8 }}>
                He enters start/end KM, where he went and why, who used the cab, and both signatures:
                with optional odometer photos. Everything he saves lands in the table below, marked
                <b> by driver</b>, and the office can correct any of it.
              </div>
            </div>
          ) : (
            <div className="empty">This deployment has no link yet: re-run the logbook migration to issue one.</div>
          )}
        </GovCard>
      </div>

      <GovCard title="Monthly aggregation → billing" sub="Auto-generated for the GeM bill">
        <GovTable
          cols={[{ label: "Total KM", num: true }, { label: "Days logged", num: true }, { label: "Officer signed", num: true }, { label: "Missing photos", num: true }, "Monthly logbook"]}
          rows={[{
            cells: [
              <span className="mono">{summary.used.toLocaleString("en-IN")} km</span>,
              <span className="mono">{summary.days}</span>,
              <span className="mono">{summary.signed}</span>,
              <span className={summary.photosMissing ? "gbad" : "gok"}>{summary.photosMissing || 0}</span>,
              <Pill>{summary.ready ? "Ready" : "Pending"}</Pill>,
            ],
          }]}
        />
        {!summary.ready && (
          <div className="gnote gnote--warn">
            Blocked: {summary.unsigned ? `${summary.unsigned} day(s) unsigned` : ""}{summary.unsigned && summary.photosMissing ? " · " : ""}
            {summary.photosMissing ? `${summary.photosMissing} KM photo(s) missing` : ""}: the department will reject an incomplete pack.
          </div>
        )}
      </GovCard>

      {/* ---- the printed sheet: month, columns, then print ---- */}
      <GovCard
        title="Monthly sheet: print / save as PDF"
        sub="The same layout as the paper logbook: company header, one row per day, Total Kms and Total Hrs"
        right={
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input className="input" type="month" style={{ width: 160 }} value={month} onChange={(e) => setMonth(e.target.value)} />
            <a className="btn" href={`/gov/logbook/${vehicleId}?print=1&month=${month}&cols=${colParam}`} target="_blank" rel="noreferrer">Open sheet ↗</a>
          </div>
        }
      >
        <div style={{ padding: "0 18px 14px" }}>
          <div className="gmodal__label" style={{ margin: "2px 0 8px" }}>Columns to print</div>
          <div className="gchips">
            {ALL_COLS.map(([k, label]) => (
              <button key={k} className={`gchip${cols[k] ? " gchip--on" : ""}`} onClick={() => setCols((s) => ({ ...s, [k]: !s[k] }))}>{label}</button>
            ))}
          </div>
          {sheet.data && (
            <div className="gmuted" style={{ marginTop: 10 }}>
              {sheet.data.month}: <b>{sheet.data.totals.days_logged}</b> of {sheet.data.totals.days_in_month} days logged
              {sheet.data.totals.days_missing > 0 && <span className="gwarn"> · {sheet.data.totals.days_missing} day(s) blank</span>}
              {" · "}<b>{sheet.data.totals.km.toLocaleString("en-IN")} km</b>
              {" · "}<b>{sheet.data.totals.hours}h {sheet.data.totals.minutes}m</b>
            </div>
          )}
          <div className="gmuted" style={{ marginTop: 6, fontSize: 11.5 }}>
            Column choices apply to the printed sheet: the stored day always keeps every field.
          </div>
        </div>
      </GovCard>

      <GovCard
        title="Daily log"
        sub="Each day's evidence is the uploaded file: open a day to add the odometer photos and the officer's signed sheet"
      >
        <GovTable
          cols={["Date", "Day", "Start", "End", { label: "Start KM", num: true }, { label: "End KM", num: true }, { label: "Total", num: true }, "From → To", "Purpose", "Used by", "Signs", "KM photos", "Officer sign", "Evidence", ""]}
          rows={entries.map((e) => ({
            cells: [
              <>
                <b>{dmy(e.log_date)}</b>
                {e.entered_by === "driver" && <div className="gmuted">by driver</div>}
              </>,
              e.day_status ? <Pill>{e.day_status}</Pill> : <span className="gmuted">-</span>,
              <span className="mono">{e.start_time || "-"}</span>,
              <span className="mono">{e.end_time || "-"}</span>,
              <span className="mono">{(e.start_km ?? 0).toLocaleString("en-IN")}</span>,
              <span className="mono">{(e.end_km ?? 0).toLocaleString("en-IN")}</span>,
              <span className="mono">{e.total_km} km</span>,
              e.from_place || e.to_place
                ? <>{e.from_place || "-"} → {e.to_place || "-"}</>
                : <span className="gmuted">-</span>,
              e.purpose || <span className="gmuted">-</span>,
              e.used_by || <span className="gmuted">-</span>,
              <span className="gphotos">
                <span className={`gtoggle ${e.user_signed ? "gtoggle--on" : "gtoggle--off"}`}>User {e.user_signed ? "✓" : "✗"}</span>
                <span className={`gtoggle ${e.driver_signed ? "gtoggle--on" : "gtoggle--off"}`}>Driver {e.driver_signed ? "✓" : "✗"}</span>
              </span>,
              <span className="gphotos">
                <EvidenceDot on={!!e.photo_start} label="Start" doc={e.docs?.start} />
                <EvidenceDot on={!!e.photo_end} label="End" doc={e.docs?.end} />
              </span>,
              <EvidenceDot on={!!e.officer_signed} label={e.officer_signed ? "Signed" : "Pending"} doc={e.docs?.sign} />,
              <button className="gtoggle" onClick={() => setDocDay(e)}>
                {e.docCount ? `${e.docCount} file${e.docCount === 1 ? "" : "s"}` : "Upload"}
              </button>,
              <button className="btn ghost small" onClick={() => setDayModal({ entry: e })}>Edit</button>,
            ],
          }))}
          empty="No duty days logged: add one, or send the driver his link above."
        />
      </GovCard>

      {dayModal && (
        <DayForm
          vehicleId={vehicleId}
          entry={dayModal.entry}
          options={opts.data}
          onDone={() => { setDayModal(null); reload(); sheet.reload(); }}
          onClose={() => setDayModal(null)}
        />
      )}

      {optModal && (
        <DayOptions options={opts.data} onChanged={() => opts.reload()} onClose={() => setOptModal(false)} />
      )}

      <DocPackModal
        open={!!docDay}
        onClose={() => setDocDay(null)}
        title={docDay ? `Logbook evidence: ${dmy(docDay.log_date)}` : ""}
        sub={docDay ? `${vehicle.registration_number} · ${docDay.total_km} km · ${driver}` : ""}
        ownerType="gov_logbook_entry"
        ownerId={docDay?.id}
        onChange={reload}
      />
    </div>
  );
}

/**
 * A day's own row, editable by the office.
 *
 * The office corrects what the driver typed on a phone: that is the whole
 * reason both exist. Total KM is derived from the two readings so the column
 * cannot disagree with them.
 */
function DayForm({ vehicleId, entry, options, onDone, onClose }) {
  const editing = !!entry;
  const [v, setV] = useState(() => ({
    log_date: entry?.log_date || new Date().toISOString().slice(0, 10),
    day_status: entry?.day_status || "Duty",
    start_time: entry?.start_time || "", end_time: entry?.end_time || "",
    start_km: entry?.start_km ?? "", end_km: entry?.end_km ?? "",
    from_place: entry?.from_place || "", to_place: entry?.to_place || "",
    purpose: entry?.purpose || "", used_by: entry?.used_by || "", remarks: entry?.remarks || "",
  }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const km = v.start_km !== "" && v.end_km !== "" ? Math.max(0, Number(v.end_km) - Number(v.start_km)) : null;

  const save = async () => {
    setBusy(true); setErr("");
    try {
      if (editing) await api(`/gov/logbook/entries/${entry.id}`, { method: "PATCH", body: v });
      else await api(`/gov/logbook/${vehicleId}/entries`, { method: "POST", body: v });
      onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <div className="gmodal-wrap" onClick={onClose}>
      <div className="gmodal" onClick={(e) => e.stopPropagation()}>
        <h2>{editing ? `Edit ${dmy(entry.log_date)}` : "Add a logbook day"}</h2>
        <div className="gmodal__sub">One row of the printed sheet: the department signs against these fields</div>
        <div className="gform">
          <label>Date<input className="input" type="date" value={v.log_date} onChange={set("log_date")} disabled={editing} /></label>
          <label>Day
            <select className="input" value={v.day_status} onChange={set("day_status")}>
              {(options?.statuses || [{ label: "Duty" }]).map((s) => <option key={s.label} value={s.label}>{s.label}</option>)}
            </select>
          </label>
          <label>Start time<input className="input" type="time" value={v.start_time} onChange={set("start_time")} /></label>
          <label>End time<input className="input" type="time" value={v.end_time} onChange={set("end_time")} /></label>
          <label>Start KM<input className="input" type="number" value={v.start_km} onChange={set("start_km")} /></label>
          <label>End KM<input className="input" type="number" value={v.end_km} onChange={set("end_km")} /></label>
          <label>From<input className="input" value={v.from_place} onChange={set("from_place")} /></label>
          <label>To<input className="input" value={v.to_place} onChange={set("to_place")} /></label>
          <label>Purpose
            <input className="input" list="dayPurposes" value={v.purpose} onChange={set("purpose")} />
            <datalist id="dayPurposes">{(options?.purposes || []).map((p) => <option key={p.label} value={p.label} />)}</datalist>
          </label>
          <label>User's name<input className="input" value={v.used_by} onChange={set("used_by")} /></label>
          <label style={{ gridColumn: "1 / -1" }}>Remarks<input className="input" value={v.remarks} onChange={set("remarks")} /></label>
        </div>
        {km != null && <div className="gnote">Total for the day: <b>{km} km</b>, computed from the two readings, never typed.</div>}
        {err && <div className="error-note" style={{ marginTop: 10 }}>{err}</div>}
        <div className="gmodal__foot">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy || !v.log_date} onClick={save}>{busy ? "Saving…" : editing ? "Save day" : "Add day"}</button>
        </div>
      </div>
    </div>
  );
}

/** The operator's own day-status and purpose words, added once for everyone. */
function DayOptions({ options, onChanged, onClose }) {
  const [kind, setKind] = useState("status");
  const [label, setLabel] = useState("");
  const [duty, setDuty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const list = kind === "status" ? (options?.statuses || []) : (options?.purposes || []);

  const add = async () => {
    setBusy(true); setErr("");
    try {
      await api("/gov/logbook/options", { method: "POST", body: { kind, label, counts_as_duty: duty } });
      setLabel(""); setDuty(false); onChanged();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const remove = async (id) => {
    try { await api(`/gov/logbook/options/${id}`, { method: "DELETE" }); onChanged(); }
    catch (e) { setErr(e.message); }
  };

  return (
    <div className="gmodal-wrap" onClick={onClose}>
      <div className="gmodal" onClick={(e) => e.stopPropagation()}>
        <h2>Day options</h2>
        <div className="gmodal__sub">
          What a day can be called, and why the cab went out. Add your own: it appears for every
          vehicle and on the driver's phone at once.
        </div>
        <div className="gchips" style={{ marginBottom: 12 }}>
          <button className={`gchip${kind === "status" ? " gchip--on" : ""}`} onClick={() => setKind("status")}>Day status</button>
          <button className={`gchip${kind === "purpose" ? " gchip--on" : ""}`} onClick={() => setKind("purpose")}>Purpose</button>
        </div>
        <div className="gdocs" style={{ display: "block" }}>
          {list.map((o) => (
            <div key={o.id} className="docrow">
              <span><b>{o.label}</b></span>
              {kind === "status" && <span className="gmuted">{o.counts_as_duty ? "counts as a duty day" : "no running"}</span>}
              {o.is_seed
                ? <span className="gmuted" style={{ marginLeft: "auto" }}>comes with the sheet</span>
                : <button className="btn ghost small" style={{ marginLeft: "auto" }} onClick={() => remove(o.id)}>Remove</button>}
            </div>
          ))}
        </div>
        <div className="gform" style={{ marginTop: 14 }}>
          <label style={{ gridColumn: kind === "status" ? "1 / 2" : "1 / -1" }}>
            New {kind}
            <input className="input" placeholder={kind === "status" ? "e.g. Standby" : "e.g. VIP movement"} value={label} onChange={(e) => setLabel(e.target.value)} />
          </label>
          {kind === "status" && (
            <label style={{ justifyContent: "flex-end" }}>
              <span style={{ display: "flex", gap: 8, alignItems: "center", fontWeight: 600 }}>
                <input type="checkbox" checked={duty} onChange={(e) => setDuty(e.target.checked)} />
                Counts as a duty day
              </span>
            </label>
          )}
        </div>
        {err && <div className="error-note" style={{ marginTop: 10 }}>{err}</div>}
        <div className="gmodal__foot">
          <button className="btn ghost" onClick={onClose}>Close</button>
          <button className="btn" disabled={!label.trim() || busy} onClick={add}>{busy ? "Adding…" : `Add ${kind}`}</button>
        </div>
      </div>
    </div>
  );
}

/**
 * THE PRINTED SHEET.
 *
 * Deliberately a faithful copy of the paper logbook the department signs:
 * company name and address at the top, the vehicle/month/location blanks, the
 * eleven columns, and Total Kms / Total Hrs at the foot. Every day of the month
 * appears: a blank row is what the officer signs against on paper too.
 */
function MonthSheet({ vehicleId }) {
  const [params] = useSearchParams();
  const month = params.get("month") || thisMonth();
  const wanted = params.get("cols");
  const { loading, data, error } = useAsync(() => api(`/gov/logbook/${vehicleId}/sheet?month=${month}`), [vehicleId, month]);
  const shown = useMemo(() => {
    if (!wanted) return ALL_COLS;
    const keep = new Set(wanted.split(","));
    return ALL_COLS.filter(([k]) => keep.has(k));
  }, [wanted]);

  if (loading) return <div className="empty">Preparing the sheet…</div>;
  if (error) return <div className="error-note">{error}</div>;

  const monthLabel = new Date(`${month}-01`).toLocaleString("en-GB", { month: "long", year: "numeric" });
  const cell = (r, key) => {
    if (!r.logged) return "";
    switch (key) {
      case "date": return new Date(r.log_date).getDate();
      case "start_time": return r.start_time || "";
      case "end_time": return r.end_time || "";
      case "total_time": return r.hours || "";
      case "start_km": return r.start_km ?? "";
      case "end_km": return r.end_km ?? "";
      case "total_km": return r.total_km || "";
      case "from": return r.from_place || "";
      case "to": return r.to_place || "";
      case "purpose": return r.purpose || (r.day_status && r.day_status !== "Duty" ? r.day_status : "");
      case "used_by": return r.used_by || "";
      case "user_sign": return r.user_signed ? "✓" : "";
      case "driver_sign": return r.driver_signed ? "✓" : "";
      default: return "";
    }
  };

  return (
    <div className="sheet">
      <div className="sheet__bar">
        <button className="btn" onClick={() => window.print()}>Print / Save as PDF</button>
        <span className="gmuted">
          {data.totals.days_logged} of {data.totals.days_in_month} days logged
          {data.totals.days_missing > 0 ? ` · ${data.totals.days_missing} blank` : ""}
        </span>
      </div>

      <div className="sheet__page">
        <div className="sheet__head">
          <div className="sheet__blanks">
            <div>Company Name <u>{data.company.name}</u></div>
            <div>Vehicle No <u>{data.vehicle.registration_number}</u></div>
            <div>Month <u>{monthLabel}</u> &nbsp; Location <u>{data.location || "-"}</u></div>
          </div>
          <div className="sheet__brand">
            {/* The operator's own wordmark: its short name, else the first word of its name, in capitals. */}
            <div className="sheet__logo">{String(data.company.short_name || String(data.company.name || "").trim().split(/\s+/)[0] || "").toUpperCase()}</div>
          </div>
          <div className="sheet__addr">
            {data.company.address.split(", ").map((line, i) => <div key={i}>{line}</div>)}
            <div>{data.company.phone}</div>
          </div>
        </div>

        <table className="sheet__table">
          <thead>
            <tr>{shown.map(([k, label]) => <th key={k}>{label}</th>)}</tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.log_date} className={r.logged ? "" : "sheet__blankrow"}>
                {shown.map(([k]) => <td key={k}>{k === "date" ? new Date(r.log_date).getDate() : cell(r, k)}</td>)}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={Math.max(1, Math.ceil(shown.length / 2))}>Total Kms &nbsp; <b>{data.totals.km.toLocaleString("en-IN")}</b></td>
              <td colSpan={Math.max(1, shown.length - Math.ceil(shown.length / 2))}>Total Hrs.: &nbsp; <b>{data.totals.hours}h {data.totals.minutes}m</b></td>
            </tr>
          </tfoot>
        </table>

        <div className="sheet__foot">
          <span>Driver: {data.driver}</span>
          <span>{data.contract ? `GeM ${data.contract.gemc_no}` : ""}</span>
          <span>Officer's signature ______________________</span>
        </div>
      </div>
    </div>
  );
}

/**
 * A slot's state as evidence rather than as a switch: on only when a file
 * exists, and clicking opens that file instead of flipping a boolean.
 */
function EvidenceDot({ on, label, doc }) {
  if (on && doc) {
    return (
      <button className="gtoggle gtoggle--on" title={`${doc.name}${doc.uploaded_by ? ` · ${doc.uploaded_by}` : ""}`} onClick={() => openDoc(doc.id)}>
        {label} ✓
      </button>
    );
  }
  return <span className="gtoggle gtoggle--off" title="No file uploaded">{label} ✗</span>;
}
