import React, { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, inr, TRIP_TYPES, istDate, istTime, istDateTime, currentUser } from "../api.js";
import { ContactStatusPill, PaymentPill, Modal, useAsync, WaLink, WaIcon, MobileField } from "../components/bits.jsx";
import { fareWorking } from "../lib/fareWorking.js";
import { customerBrandName } from "../workspaces.js";

/**
 * Visitors: the follow-up queue. Every website fare search, plus the manual
 * quotes the desk raises for people who phone in.
 */
const SOURCE_FILTERS = [
  { key: "", label: "All" },
  { key: "whatsapp", label: "WhatsApp" },
  { key: "paid_ads", label: "Paid ads" },
  { key: "web", label: "Web only" },
  { key: "link", label: "Estimate link" },
  { key: "corporate", label: "Corporate" },
  { key: "admin", label: "Admin" },
];

const CREATED = [
  { key: "", label: "Any time" }, { key: "today", label: "Created today" },
  { key: "yesterday", label: "Created yesterday" }, { key: "week", label: "Created this week" },
  { key: "month", label: "Created this month" },
];
// "Travel date passed" is deliberately NOT here: that concept is owned by the
// Active / Past scope toggle now, so it can't be set two different ways.
const TRAVEL = [
  { key: "", label: "Any travel date" }, { key: "today", label: "Travelling today" },
  { key: "tomorrow", label: "Travelling tomorrow" }, { key: "week", label: "Travelling this week" },
];

/** +91 in front, spaced for reading, and always the same shape in every row. */
export function fmtPhone(p) {
  const d = String(p || "").replace(/\D/g, "");
  if (!d) return "-";
  const ten = d.length > 10 ? d.slice(-10) : d;
  if (ten.length !== 10) return `+${d}`;
  return `+91 ${ten.slice(0, 5)} ${ten.slice(5)}`;
}
export function waNumber(p) {
  const d = String(p || "").replace(/\D/g, "");
  if (!d) return null;
  const ten = d.length > 10 ? d.slice(-10) : d;
  return ten.length === 10 ? `91${ten}` : d.length >= 11 ? d : null;
}

export default function Visitors() {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") || "");
  const [source, setSource] = useState(params.get("source") || "");
  const [tripType, setTripType] = useState(params.get("trip_type") || "0");
  const [created, setCreated] = useState(params.get("created") || "");
  const [travel, setTravel] = useState(params.get("travel") || "");
  const [payment, setPayment] = useState(params.get("payment") || "");
  const [contact, setContact] = useState(params.get("contact") || "");
  // Active (default) hides enquiries whose travel date has already passed; Past
  // shows only those; All shows everything. Derived from the date every load:
  // nothing is ever "moved", it simply reclassifies the day the date passes.
  const [scope, setScope] = useState(params.get("scope") || "active");
  const [page, setPage] = useState(1);

  const bind = (setter, key) => (value) => {
    setter(value); setPage(1);
    const next = new URLSearchParams(params);
    if (value && value !== "0") next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  };

  const query = new URLSearchParams({ q, source, trip_type: tripType, created, travel, payment, contact, scope, page });
  const { loading, data, error, reload } = useAsync(
    () => api(`/visitors?${query.toString()}`),
    [q, source, tripType, created, travel, payment, contact, scope, page]
  );
  const today = data?.today;
  // The signed-in company's own brand name for the WhatsApp texts (public branding).
  const { data: branded } = useAsync(() => api(`/branding?tenant_id=${currentUser()?.tenant_id || ""}`), []);
  const brand = customerBrandName(branded?.branding);
  const [contactFor, setContactFor] = useState(null);
  const [quoteFor, setQuoteFor] = useState(null);
  const [visitsFor, setVisitsFor] = useState(null);
  const [actionFor, setActionFor] = useState(null); // {} = new manual quote

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Trip Booking Visitors</h1>
          <div className="sub">Every website fare search and corporate enquiry: the follow-up queue (junk numbers hidden, like live)</div>
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          <button className="btn" onClick={() => setActionFor({})}>New manual quote</button>
          <button className="btn ghost small" onClick={reload}>Refresh</button>
        </div>
      </div>

      {/* Active / Past inquiries. The badge on Past shows how many leads have
          expired under the current filters, so the desk knows the bucket exists
          without having to go looking. */}
      <div className="scopebar">
        <div className="scopeseg">
          {[
            ["active", "Active"],
            ["past", `Past inquiries${data?.past_count ? ` · ${data.past_count}` : ""}`],
            ["all", "All"],
          ].map(([k, label]) => (
            <button key={k} className={`scopeseg__btn ${scope === k ? "on" : ""}`}
              onClick={() => bind(setScope, "scope")(k)}>{label}</button>
          ))}
        </div>
        {scope === "past" && (
          <span className="scopebar__hint">
            Travel date already passed: these leads can no longer be sold. Kept for the record and reporting.
          </span>
        )}
      </div>

      <div className="toolbar">
        <input className="input" placeholder="Search name, phone, route, date, note…" value={q}
          onChange={(e) => bind(setQ, "q")(e.target.value)} />
        <select className="input" style={{ width: 150 }} value={tripType} onChange={(e) => bind(setTripType, "trip_type")(e.target.value)}>
          <option value="0">All trip types</option>
          <option value="3">Outstation</option>
          <option value="1">Local</option>
          <option value="2">Rental</option>
        </select>
        <select className="input" style={{ width: 175 }} value={created} onChange={(e) => bind(setCreated, "created")(e.target.value)}>
          {CREATED.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
        <select className="input" style={{ width: 185 }} value={travel} onChange={(e) => bind(setTravel, "travel")(e.target.value)}>
          {TRAVEL.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
        <select className="input" style={{ width: 130 }} value={payment} onChange={(e) => bind(setPayment, "payment")(e.target.value)}>
          <option value="">Paid & unpaid</option>
          <option value="paid">Paid</option>
          <option value="unpaid">Unpaid</option>
        </select>
        <select className="input" style={{ width: 165 }} value={contact} onChange={(e) => bind(setContact, "contact")(e.target.value)}>
          <option value="">Any contact status</option>
          <option value="pending">Not contacted yet</option>
          <option value="done">Team reached out</option>
        </select>
      </div>
      <div className="toolbar" style={{ marginTop: -6 }}>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {SOURCE_FILTERS.map((s) => (
            <button key={s.key} className={`fpill ${source === s.key ? "active" : ""}`}
              onClick={() => bind(setSource, "source")(s.key)}>{s.label}</button>
          ))}
        </div>
      </div>

      {error && <div className="error-note">{error}</div>}
      {loading ? <div className="empty">Loading…</div> : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>ID</th><th>Created</th><th>Type</th><th>Route</th><th>Travel</th>
                <th>Customer</th><th>Phone</th><th>Quote</th><th>Payment</th><th>Contact</th><th>Source</th><th></th>
              </tr>
            </thead>
            <tbody>
              {(data?.visitors || []).map((v) => (
                <tr key={v.id}>
                  <td className="num">#{v.id}</td>
                  <td className="num">{istDate(v.created_at)}
                    <div style={{ fontSize: 11, color: "var(--ink-faint)" }}>{istTime(v.created_at)} IST</div>
                  </td>
                  <td><TypeCell v={v} /></td>
                  <td>
                    {(v.pickup_address || "").split(",")[0]}
                    {v.drop_address ? ` → ${v.drop_address.split(",")[0]}` : ""}
                    <VisitsChip v={v} onOpen={() => setVisitsFor(v.phone_number)} />
                    <StageLine v={v} onOpen={() => setQuoteFor(v)} />
                  </td>
                  {/* A round trip has two dates and two times, and the desk has to
                      read both out. Showing only booked_date was the gap. */}
                  <td className="num" style={{ whiteSpace: "nowrap" }}>
                    {v.booked_date || "-"} {String(v.booked_time || "").slice(0, 5)}
                    {/* A completed booking that has travelled is history, not a
                        lost lead, so the "passed" tag is only for the ones that
                        never converted. */}
                    {today && v.booked_date && v.booked_date < today && !v.journey?.complete && (
                      <span className="tag-expired" title="Travel date has passed: lead can no longer be sold">passed</span>
                    )}
                    {Number(v.is_round_trip) === 1 && (
                      <div style={{ fontSize: 11, color: "var(--ink-faint)" }}>
                        back {v.return_date || "date not given"}
                      </div>
                    )}
                  </td>
                  <td>{v.first_name ? `${v.first_name} ${v.last_name || ""}` : "-"}
                    {v.source === "corporate" && v.email && <div className="cmut" style={{ fontSize: 11 }}>{v.email}</div>}
                  </td>
                  <td className="num" style={{ whiteSpace: "nowrap" }}>
                    {fmtPhone(v.phone_number)}
                    <WaButton v={v} brand={brand} />
                  </td>
                  <td className="num">{v.grand_total ? inr(v.grand_total) : v.estimate_fare ? inr(v.estimate_fare) : "-"}</td>
                  <td><PaymentPill status={v.payment_status} /></td>
                  <td>
                    <button style={{ all: "unset", cursor: "pointer" }} onClick={() => setContactFor(v)} title={v.reason || "Set contact status"}>
                      <ContactStatusPill status={v.status} />
                    </button>
                    {v.reason && <div className="cmut" style={{ fontSize: 11, maxWidth: 160 }}>{v.reason}</div>}
                  </td>
                  <td><SourceCell v={v} /></td>
                  {/* No delete. An enquiry is the lead record AND the attribution
                      trail: quote shown, drop-off point, campaign. Removing one
                      loses evidence that can't be reconstructed, and "contacted /
                      not interested" is a contact status, not a deletion. */}
                  <td style={{ whiteSpace: "nowrap" }}>
                    <button className="btn ghost small" onClick={() => setActionFor(v)}>Action</button>
                  </td>
                </tr>
              ))}
              {!(data?.visitors || []).length && <tr><td colSpan="12" className="empty">No visitors match.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      <div className="toolbar" style={{ marginTop: 14, justifyContent: "flex-end" }}>
        <button className="btn ghost small" disabled={page <= 1} onClick={() => setPage(page - 1)}>Prev</button>
        <span style={{ color: "var(--ink-faint)" }}>Page {page} · {data?.total ?? 0} total</span>
        <button className="btn ghost small" disabled={(data?.total || 0) <= page * (data?.limit || 25)} onClick={() => setPage(page + 1)}>Next</button>
      </div>

      {contactFor && (
        <ContactModal visitor={contactFor} onClose={() => setContactFor(null)} onDone={() => { setContactFor(null); reload(); }} />
      )}
      {visitsFor && <VisitsModal phone={visitsFor} onClose={() => setVisitsFor(null)} />}
      {quoteFor && <QuoteModal visitor={quoteFor} onClose={() => setQuoteFor(null)} />}
      {actionFor && (
        <ActionModal visitor={actionFor} brand={brand} onClose={() => setActionFor(null)} onDone={() => { setActionFor(null); reload(); }} />
      )}
    </>
  );
}

function TypeCell({ v }) {
  if (v.source === "corporate") return <span className="pill accent">Corporate</span>;
  const t = Number(v.trip_type);
  if (t !== 3) return <span className="pill muted">{TRIP_TYPES[t] || t}</span>;
  const rt = Number(v.is_round_trip) === 1;
  return <span className={`pill ${rt ? "accent" : "muted"}`}>Outstation {rt ? "RT" : "OW"}</span>;
}

/**
 * One tap to WhatsApp them, with the quote already written out.
 *
 * A wa.me link, not an integration: it opens the operator's own WhatsApp with
 * the text ready. Template sending through the business API is a separate,
 * approval-gated thing that is not wired up, and a button that pretended
 * otherwise would be worse than no button.
 */
function WaButton({ v, brand }) {
  const route = `${(v.pickup_address || "").split(",")[0]}${v.drop_address ? ` to ${v.drop_address.split(",")[0]}` : ""}`;
  const fare = v.grand_total || v.estimate_fare;
  const text =
    `Hello${v.first_name ? ` ${v.first_name}` : ""}, this is ${brand || "us"} about your ${route} enquiry` +
    `${v.booked_date ? ` on ${v.booked_date}` : ""}.` +
    `${fare ? ` The fare we showed you was \u20b9${Math.round(fare)}.` : ""}` +
    ` Shall I confirm the booking for you?`;
  return <WaLink phone={v.phone_number} text={text} title={`WhatsApp ${fmtPhone(v.phone_number)}: follow-up message ready`} />;
}

function VisitsChip({ v, onOpen }) {
  const n = v.total_visit || 1;
  if (n <= 1) return <span className="vchip vchip--one">(V · 1×)</span>;
  return <button className="vchip vchip--many" onClick={onOpen} title={`${n} searches from ${v.phone_number}: see them all`}>(V · {n}×)</button>;
}

function StageLine({ v, onOpen }) {
  const j = v.journey;
  if (!j) return null;
  const dots = j.steps.filter((s) => !s.optional);
  return (
    <button className="stageline" onClick={onOpen} title="Open the full enquiry analysis">
      <span className="stageline__dots">
        {dots.map((s) => <i key={s.key} className={s.done ? "on" : ""} />)}
      </span>
      {j.complete
        ? <span className="stageline__ok">Completed · paid</span>
        : <><span className="stageline__at">left at {j.left_at}</span>
           <span className="stageline__mut">· before {j.dropped_before}</span></>}
      {v.reengaged_via && <span className="stageline__mut">· returned via {SOURCE_LABEL[v.reengaged_via] || v.reengaged_via}</span>}
    </button>
  );
}

/**
 * The stored quote, whichever shape it was written in: v1 was a bare array of
 * cards, v2 wraps them in the trip context so the booking screen can show the
 * per-km working. Both are still on file, so both are read.
 */
const parseQuote = (v) => {
  if (!v.quoted_fares) return null;
  try {
    const j = JSON.parse(v.quoted_fares);
    const rows = Array.isArray(j) ? j : Array.isArray(j?.cards) ? j.cards : null;
    return rows && rows.length ? rows : null;
  } catch { return null; }
};

/** The quote exactly as the website rendered it, per vehicle class. */
function QuoteModal({ visitor, onClose }) {
  const rows = parseQuote(visitor) || [];
  const TIER = {
    route_override: "Fixed route price", fixed_city: "Fixed-city rate",
    default: "Standard outstation rate card", local_bands: "Local distance slab", rental_slab: "Rental package",
  };
  return (
    <Modal title={`Enquiry #${visitor.id}: what the customer saw and did`} onClose={onClose}
      actions={<button className="btn ghost" onClick={onClose}>Close</button>}>
      {visitor.journey && (
        <div className="jrny">
          <div className="jrny__head">
            {visitor.journey.complete
              ? <b style={{ color: "#0d9488" }}>Completed: booking paid</b>
              : <><b style={{ color: "#b45309" }}>Left at {visitor.journey.left_at}</b>
                  <span className="cmut">: never reached {visitor.journey.dropped_before}</span></>}
            <span className="cmut"> · {visitor.journey.reached} of {visitor.journey.total} steps</span>
          </div>
          <ol className="jrny__steps">
            {visitor.journey.steps.map((s) => (
              <li key={s.key} className={s.done ? "done" : "miss"}>
                <span className="jrny__mark">{s.done ? "✓" : "·"}</span>
                <span><b>{s.label}</b>{s.optional && !s.done ? " (skipped)" : ""}<div className="cmut">{s.page}</div></span>
              </li>
            ))}
          </ol>
          {(visitor.click_id || visitor.utm_source || visitor.referrer) && (
            <div className="adattr">
              <b>{visitor.click_id ? "Paid click" : "Organic / referral"}</b>
              {visitor.click_id && <> · <span className="mono">{visitor.click_id_type}</span> <span className="mono cmut">{visitor.click_id.slice(0, 28)}{visitor.click_id.length > 28 ? "…" : ""}</span></>}
              <div className="cmut">
                {[
                  visitor.utm_source && `source ${visitor.utm_source}`,
                  visitor.utm_medium && `medium ${visitor.utm_medium}`,
                  visitor.utm_campaign && `campaign ${visitor.utm_campaign}`,
                  visitor.utm_term && `term ${visitor.utm_term}`,
                  visitor.utm_content && `ad ${visitor.utm_content}`,
                ].filter(Boolean).join(" · ") || "no campaign tags on the landing URL"}
              </div>
              <div className="cmut">
                {visitor.landing_page ? `landed on ${visitor.landing_page}` : ""}
                {visitor.referrer ? ` · from ${visitor.referrer.replace(/^https?:\/\//, "").slice(0, 60)}` : ""}
                {visitor.ga_client_id ? ` · GA ${visitor.ga_client_id}` : ""}
              </div>
            </div>
          )}
          <div className="cmut" style={{ marginTop: 8 }}>
            Searched {istDateTime(visitor.created_at)} IST
            {visitor.quoted_at ? ` · quote shown ${istDateTime(visitor.quoted_at)}` : ""}
            {visitor.total_visit > 1 ? ` · ${visitor.total_visit} searches from this number` : ""}
            {visitor.reengaged_via ? ` · came back via ${SOURCE_LABEL[visitor.reengaged_via] || visitor.reengaged_via}` : ""}
            {visitor.source_campaign ? ` · campaign ${visitor.source_campaign}` : ""}
          </div>
        </div>
      )}
      <div className="cmut" style={{ margin: "14px 0 10px" }}>
        {(visitor.pickup_address || "").split(",")[0]}
        {visitor.drop_address ? ` → ${visitor.drop_address.split(",")[0]}` : ""}
        {visitor.KM ? ` · ${visitor.KM} km` : ""}
        {visitor.quote_source ? ` · priced by: ${TIER[visitor.quote_source] || visitor.quote_source}` : ""}
        {visitor.quoted_at ? ` · shown ${istDateTime(visitor.quoted_at)}` : ""}
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Class</th><th>Base</th><th>GST</th><th>Total shown</th><th>Advance</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const picked = visitor.grand_total && r.vehicle_id === visitor.vehicle_id;
              return (
                <tr key={r.vehicle_id} style={picked ? { background: "var(--teal-wash)" } : undefined}>
                  <td><b>{r.name}</b>{picked && <span className="pill ok" style={{ marginLeft: 6 }}>picked</span>}</td>
                  <td className="num">{inr(r.subtotal)}</td>
                  <td className="num">{inr(r.gst)}</td>
                  <td className="num"><b>{inr(r.total)}</b></td>
                  <td className="num">{r.advance_booking ? `${r.advance_booking}% · ${inr(r.total * r.advance_booking / 100)}` : "-"}</td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan="5" className="empty">Prices weren't captured for this enquiry: it predates quote capture. The customer was quoted; we just didn't record the numbers.</td></tr>}
          </tbody>
        </table>
      </div>
      <FareWorking visitor={visitor} />
    </Modal>
  );
}

/**
 * How each price was built, as a receipt: one column per class, one line per
 * item (rate, km charged with any minimum noted, distance fare, allowance or
 * base fare, subtotal, GST, total, advance). Read from the stored snapshot,
 * never re-priced, so it is what the customer saw even after the card changed.
 */
function FareWorking({ visitor }) {
  const w = fareWorking(visitor.quoted_fares, visitor);
  if (!w) return null;
  const { head, rows, warnings, matrix, facts } = w;
  return (
    <div className="jrny fw" style={{ marginTop: 14 }}>
      <div className="jrny__head"><b>How each price was calculated</b></div>
      <div className="fw__facts">{facts.map((f) => <span key={f} className="pill muted">{f}</span>)}</div>
      {head.recorded && matrix.length > 0 ? (
        <div className="table-wrap">
          <table className="fw__table">
            <thead>
              <tr><th></th>{rows.map((r) => <th key={r.vehicle_id} className="num">{r.name}</th>)}</tr>
            </thead>
            <tbody>
              {matrix.map((line) => (
                <tr key={line.key} className={line.strong ? "fw__total" : line.key === "subtotal" ? "fw__sub" : ""}>
                  <td className="fw__label">{line.label}</td>
                  {line.cells.map((cell, i) => (
                    <td key={rows[i].vehicle_id} className="num">
                      {cell ? (
                        <>
                          <div>{cell.amount != null ? inr(cell.amount) : cell.text}</div>
                          {cell.detail && <div className="fw__detail">{cell.detail}</div>}
                        </>
                      ) : "-"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="cmut" style={{ marginTop: 8 }}>This enquiry predates the working snapshot; only the totals were stored.</div>
      )}
      {warnings.map((t) => (
        <div key={t} className="adattr" style={{ marginTop: 10 }}><span className="pill warn">check rate card</span> {t}</div>
      ))}
    </div>
  );
}
const SOURCE_LABEL = { whatsapp: "WhatsApp", link: "Estimate link", api: "API", web: "Web", corporate: "Corporate" };
const SOURCE_TONE = { whatsapp: "ok", link: "info", api: "info", web: "muted", corporate: "accent" };

function SourceCell({ v }) {
  if (v.booked_by === "Admin") return <span className="pill info">Admin</span>;
  const born = v.source || "web";
  const back = v.reengaged_via;
  const pill = (s) => <span className={`pill ${SOURCE_TONE[s] || "muted"}`}>{SOURCE_LABEL[s] || s}</span>;
  const campaign = v.source_campaign ? ` · ${v.source_campaign}` : "";
  if (back && back !== born) {
    return (
      <span style={{ whiteSpace: "nowrap" }} title={`Started on ${SOURCE_LABEL[born] || born} · came back via ${SOURCE_LABEL[back] || back}${campaign}`}>
        {pill(born)} <span style={{ color: "var(--ink-faint)" }}>↩</span> {pill(back)}
      </span>
    );
  }
  return <span title={v.source_campaign || undefined}>{pill(born)}</span>;
}

/**
 * Contact status: and, when the booking was not completed, WHY.
 *
 * The reasons are offered as a list because free text alone is unanalysable:
 * "too costly" typed forty different ways can never be counted, and the whole
 * point of asking is to find out what is losing the sales. The free-text note
 * stays, for the detail a list can never hold.
 */
const NOT_COMPLETED_REASONS = [
  "Fare too high, comparing with others",
  "Wanted a different cab type",
  "Trip postponed / dates changed",
  "Trip cancelled, no longer travelling",
  "Booked with another operator",
  "Just checking prices for later",
  "Wanted to pay the driver directly / cash",
  "Payment failed or the page did not work",
  "No answer / number unreachable",
  "Wrong or junk number",
];

function ContactModal({ visitor, onClose, onDone }) {
  const [status, setStatus] = useState(visitor.status || 1);
  // reasons saved before 2026-10-27 used an em dash (U+2014) as the separator; read them in today's spelling
  const existing = (visitor.reason || "").replace(/ \u2014 /g, ", ");
  const preset = NOT_COMPLETED_REASONS.find((r) => existing.startsWith(r)) || "";
  const [why, setWhy] = useState(preset);
  const [note, setNote] = useState(preset ? existing.slice(preset.length).replace(/^\s*[,:\u2014-]\s*/, "") : existing);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const completed = visitor.journey?.complete;
  const reason = [why, note].filter(Boolean).join(": ");

  const save = async () => {
    setBusy(true);
    try {
      const res = await api(`/visitors/${visitor.id}/team_contact`, { method: "POST", body: { status, reason } });
      setMsg(res.message);
      setTimeout(onDone, 700);
    } catch (err) {
      setMsg(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal title={`Contact: enquiry #${visitor.id}`} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Close</button>
        <button className="btn" onClick={save}
          disabled={busy || (Number(status) === 2 && !completed && !why)}>{busy ? "Saving…" : "Save"}</button>
      </>}>
      {msg && <div className="error-note" style={{ background: "var(--teal-wash)", color: "var(--teal-dark)", marginBottom: 12 }}>{msg}</div>}

      <div className="cmut" style={{ marginBottom: 12 }}>
        {(visitor.pickup_address || "").split(",")[0]}
        {visitor.drop_address ? ` → ${visitor.drop_address.split(",")[0]}` : ""}
        {visitor.booked_date ? ` · travelling ${visitor.booked_date}` : ""}
        {visitor.journey && !completed ? ` · left at ${visitor.journey.left_at}` : ""}
      </div>

      <label className="field">Status</label>
      <select className="input" value={status} onChange={(e) => setStatus(Number(e.target.value))}>
        <option value={1}>Contact incomplete</option>
        <option value={2}>Team has reached out</option>
      </select>

      {/* Asked only when there is something to explain: a paid booking needs no
          post-mortem, and prompting for one trains people to type nonsense. */}
      {!completed && (
        <div style={{ marginTop: 14 }}>
          <label className="field">Why was the booking not completed?{Number(status) === 2 && " *"}</label>
          <select className="input" value={why} onChange={(e) => setWhy(e.target.value)}>
            <option value="">- pick the closest reason -</option>
            {NOT_COMPLETED_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </div>
      )}

      <div style={{ marginTop: 12 }}>
        <label className="field">Note {completed ? "" : "(what they actually said)"}</label>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)}
          placeholder="Quoted 4200 by a local operator, will call back Monday" />
      </div>

      {Number(status) === 2 && !completed && !why && (
        <div className="cmut" style={{ marginTop: 10 }}>
          Marking an enquiry as contacted needs a reason: it is the only record of why the sale was lost.
        </div>
      )}
    </Modal>
  );
}

/** live: show_visitors_details, all searches by one phone */
function VisitsModal({ phone, onClose }) {
  const { loading, data } = useAsync(() => api(`/visitors_by_phone/${encodeURIComponent(phone)}`), [phone]);
  return (
    <Modal title={`All visits: ${fmtPhone(phone)}`} onClose={onClose}
      actions={<button className="btn ghost" onClick={onClose}>Close</button>}>
      {loading ? <div className="empty">Loading…</div> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>When</th><th>Type</th><th>Route</th><th>Travel</th><th>Quote</th><th>Payment</th></tr></thead>
            <tbody>
              {(data?.visits || []).map((v) => (
                <tr key={v.id}>
                  <td className="num">{istDateTime(v.created_at)}</td>
                  <td>{TRIP_TYPES[Number(v.trip_type)]}{Number(v.is_round_trip) === 1 ? " RT" : ""}</td>
                  <td>{(v.pickup_address || "").split(",")[0]}{v.drop_address ? ` → ${v.drop_address.split(",")[0]}` : ""}</td>
                  <td className="num">{v.booked_date || "-"}</td>
                  <td className="num">{v.grand_total ? inr(v.grand_total) : "-"}</td>
                  <td><PaymentPill status={v.payment_status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

/**
 * Manual quote: the call-booking path.
 *
 * Somebody rings wanting Ahmedabad → Surat. "Get live fare" prices it off the
 * SAME rate cards pulpitcabs.com uses, the operator picks a cab from the real
 * cab list, and the quote goes out by WhatsApp or becomes a booking. The fare is
 * never typed from memory, so a phone customer and a web customer are quoted the
 * same number.
 */
function ActionModal({ visitor, brand, onClose, onDone }) {
  const isNew = !visitor.id;
  const [f, setF] = useState({
    trip_type: visitor.trip_type ? Number(visitor.trip_type) : 3,
    is_round_trip: visitor.is_round_trip || 0,
    first_name: visitor.first_name || "",
    last_name: visitor.last_name || "",
    phone_number: visitor.phone_number || "",
    pickup_address: visitor.pickup_address || "",
    drop_address: visitor.drop_address || "",
    booked_date: visitor.booked_date || "",
    booked_time: (visitor.booked_time || "").slice(0, 5),
    return_date: visitor.return_date || "",
    return_time: "",
    KM: visitor.KM || "",
    vehicle_id: visitor.vehicle_id || "",
    grand_total: visitor.grand_total || "",
    is_full_payment: visitor.is_full_payment || 0,
    reason: visitor.reason || "",
    package: "",
  });
  const { data: typesData } = useAsync(() => api("/vehicle_types"), []);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [quote, setQuote] = useState(null);
  const [quoting, setQuoting] = useState(false);
  const [quoteErr, setQuoteErr] = useState("");
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));

  const getFare = async () => {
    setQuoting(true); setQuoteErr(""); setQuote(null);
    try {
      const res = await api("/manual_quote", {
        method: "POST",
        body: {
          trip_type: f.trip_type, is_round_trip: f.is_round_trip,
          pickup_city: f.pickup_address, drop_city: f.drop_address,
          KM: f.KM, booked_date: f.booked_date, return_date: f.return_date,
          package_type_in_hours: parseInt(f.package, 10) || 8,
        },
      });
      setQuote(res);
      if (res.distance && !f.KM) set("KM", res.distance);
    } catch (err) { setQuoteErr(err.message); }
    finally { setQuoting(false); }
  };

  const pickCard = (c) => {
    set("vehicle_id", c.vehicle_id);
    set("grand_total", c.total);
  };

  const save = async (is_sent) => {
    setBusy(true);
    setNote("");
    try {
      const res = await api("/visitors/action_save", {
        method: "POST",
        body: { ...f, id: visitor.id, is_sent, sent_payment_amount: f.grand_total },
      });
      if (is_sent === 1) {
        setNote(`Payment link: ${res.payment_link}`);
        setBusy(false);
      } else if (is_sent === 2) {
        // QA-2026-11 P1-4: a second click returns the booking already made
        setNote(res.already ? `Already a booking: ${res.order_id}` : `Booking created: ${res.order_id}`);
        setTimeout(onDone, 900);
      } else {
        setNote(res.message);
        setTimeout(onDone, 700);
      }
    } catch (err) {
      setNote(err.message);
      setBusy(false);
    }
  };

  const wa = waNumber(f.phone_number);
  const waText =
    `Hello${f.first_name ? ` ${f.first_name}` : ""}, thanks for calling${brand ? ` ${brand}` : ""}.\n\n` +
    `${f.pickup_address || "?"} → ${f.drop_address || "?"}${f.booked_date ? `\nTravel: ${f.booked_date}${f.booked_time ? ` at ${f.booked_time}` : ""}` : ""}` +
    `${Number(f.is_round_trip) === 1 && f.return_date ? `\nReturn: ${f.return_date}${f.return_time ? ` at ${f.return_time}` : ""}` : ""}` +
    `${f.KM ? `\nDistance: ${f.KM} km` : ""}` +
    `${f.grand_total ? `\n\nTotal fare: ₹${Math.round(f.grand_total)} (all inclusive)` : ""}` +
    `${f.grand_total && !Number(f.is_full_payment) ? `\nAdvance to confirm: ₹${Math.round(f.grand_total * 0.2)}` : ""}` +
    `\n\nShall I confirm this booking?`;

  return (
    <Modal title={isNew ? "New manual quote (call booking)" : `Enquiry #${visitor.id}: action`} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Close</button>
        <button className="btn ghost" onClick={() => save(1)} disabled={busy || !f.grand_total}>Send payment link</button>
        <button className="btn ghost" onClick={() => save(2)} disabled={busy || !f.grand_total}>Mark paid → booking</button>
        <button className="btn" onClick={() => save(0)} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
      </>}>
      {note && <div className="error-note" style={{ background: "var(--teal-wash)", color: "var(--teal-dark)", marginBottom: 12, wordBreak: "break-all" }}>{note}</div>}

      <div className="form-grid">
        <div>
          <label className="field">Trip type</label>
          <select className="input" value={f.trip_type} onChange={(e) => { set("trip_type", Number(e.target.value)); setQuote(null); }}>
            <option value={3}>Outstation</option><option value={1}>Local</option><option value={2}>Rental</option>
          </select>
        </div>
        {f.trip_type === 3 && (
          <div>
            <label className="field">One way or round trip</label>
            <select className="input" value={f.is_round_trip} onChange={(e) => { set("is_round_trip", Number(e.target.value)); setQuote(null); }}>
              <option value={0}>One way</option><option value={1}>Round trip</option>
            </select>
          </div>
        )}
        {f.trip_type === 2 && (
          <div><label className="field">Package hours</label><input className="input" placeholder="8" value={f.package} onChange={(e) => set("package", e.target.value)} /></div>
        )}
        <div><label className="field">First name</label><input className="input" value={f.first_name} onChange={(e) => set("first_name", e.target.value)} /></div>
        <div><label className="field">Last name</label><input className="input" value={f.last_name} onChange={(e) => set("last_name", e.target.value)} /></div>
        <div>
          <MobileField value={f.phone_number} onChange={(val) => set("phone_number", val)} />
        </div>
        <div><label className="field">Pickup city / address</label><input className="input" value={f.pickup_address} onChange={(e) => { set("pickup_address", e.target.value); setQuote(null); }} placeholder="Ahmedabad" /></div>
        <div><label className="field">Drop city / address</label><input className="input" value={f.drop_address} onChange={(e) => { set("drop_address", e.target.value); setQuote(null); }} placeholder="Surat" /></div>
        <div><label className="field">Travel date</label><input className="input" type="date" value={f.booked_date || ""} onChange={(e) => set("booked_date", e.target.value)} /></div>
        <div><label className="field">Pickup time</label><input className="input" type="time" value={f.booked_time || ""} onChange={(e) => set("booked_time", e.target.value)} /></div>
        {f.trip_type === 3 && Number(f.is_round_trip) === 1 && (
          <>
            <div><label className="field">Return date</label><input className="input" type="date" value={f.return_date || ""} onChange={(e) => set("return_date", e.target.value)} /></div>
            <div><label className="field">Return time</label><input className="input" type="time" value={f.return_time || ""} onChange={(e) => set("return_time", e.target.value)} /></div>
          </>
        )}
        <div><label className="field">Distance km {quote?.entered_km ? "" : "(leave blank for fixed routes)"}</label><input className="input" type="number" value={f.KM} onChange={(e) => set("KM", e.target.value)} /></div>
      </div>

      {/* The live fare, from the same engine the website uses. */}
      <div className="quotebar">
        <button className="btn" onClick={getFare} disabled={quoting || !f.pickup_address || !f.drop_address}>
          {quoting ? "Getting fare…" : "Get live fare"}
        </button>
        <span className="cmut">Prices come from the live rate cards, never typed by hand.</span>
      </div>
      {quoteErr && <div className="error-note" style={{ marginTop: 10 }}>{quoteErr}</div>}
      {quote && (
        <div style={{ marginTop: 12 }}>
          <div className="cmut" style={{ marginBottom: 8 }}>
            <b>{quote.source_label}</b>
            {quote.distance ? ` · ${quote.distance} km` : ""}
            {quote.chargeable_km && quote.chargeable_km !== quote.entered_km
              ? ` (charged on ${quote.chargeable_km} km: round-trip minimum)` : ""}
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Cab</th><th>Base</th><th>GST</th><th>Total</th><th>Advance 20%</th><th></th></tr></thead>
              <tbody>
                {quote.cards.map((c) => {
                  const picked = String(c.vehicle_id) === String(f.vehicle_id);
                  return (
                    <tr key={c.vehicle_id} style={picked ? { background: "var(--teal-wash)" } : undefined}>
                      <td><b>{c.name}</b>{c.seat_capacity ? <div className="cmut">{c.seat_capacity} seats</div> : null}</td>
                      <td className="num">{inr(c.subtotal)}</td>
                      <td className="num">{inr(c.gst)}</td>
                      <td className="num"><b>{inr(c.total)}</b></td>
                      <td className="num">{inr(c.total * 0.2)}</td>
                      <td>
                        <button className={`btn small ${picked ? "" : "ghost"}`} onClick={() => pickCard(c)}>
                          {picked ? "Selected" : "Use this"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="form-grid" style={{ marginTop: 14 }}>
        <div>
          <label className="field">Vehicle class</label>
          <select className="input" value={f.vehicle_id} onChange={(e) => set("vehicle_id", e.target.value)}>
            <option value="">- select -</option>
            {(typesData?.vehicle_types || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
        <div><label className="field">Quoted fare ₹ (GST 5% & 20% advance auto-computed)</label><input className="input" type="number" value={f.grand_total} onChange={(e) => set("grand_total", e.target.value)} /></div>
        <div>
          <label className="field">Payment plan</label>
          <select className="input" value={f.is_full_payment} onChange={(e) => set("is_full_payment", Number(e.target.value))}>
            <option value={0}>20% advance</option><option value={1}>Full payment</option>
          </select>
        </div>
        <div><label className="field">Note</label><input className="input" value={f.reason} onChange={(e) => set("reason", e.target.value)} /></div>
      </div>

      {wa && f.grand_total && (
        <div className="quotebar" style={{ marginTop: 12 }}>
          <a className="btn ghost wa-btn" href={`https://wa.me/${wa}?text=${encodeURIComponent(waText)}`} target="_blank" rel="noreferrer">
            <WaIcon /> Send this quote on WhatsApp
          </a>
          <span className="cmut">Opens WhatsApp with the fare written out. Save first so the enquiry is on record.</span>
        </div>
      )}
    </Modal>
  );
}
