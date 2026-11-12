import React, { useState } from "react";
import { api, istDate, istDateTime, openPdf } from "../api.js";
import { useAsync, Modal, WaLink } from "../components/bits.jsx";

/**
 * Vendor Registrations: the review inbox for partner/fleet applications
 * submitted at pulpitcabs.com/cab-driver-registration (partner_onboarding).
 * List, open the full application, and move it New -> Approved / Rejected.
 */
const STATUS = {
  draft:        { label: "Draft", tone: "" },
  submitted:    { label: "New", tone: "warn" },
  under_review: { label: "Under review", tone: "warn" },
  approved:     { label: "Approved", tone: "ok" },
  rejected:     { label: "Rejected", tone: "bad" },
};
const TYPE = { individual: "Individual driver", proprietor: "Proprietor / Agency", company: "Company / LLP" };

export default function VendorRegistrations() {
  const [status, setStatus] = useState("new");
  const [q, setQ] = useState("");
  const qs = `?status=${status}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  const isLeads = status === "leads";
  const { loading, data, error, reload } = useAsync(() => api(isLeads ? "/vendor-registrations/leads" : `/vendor-registrations${qs}`), [status, q]);
  const [open, setOpen] = useState(null);
  const rows = data?.registrations || [];
  const ql = q.trim().toLowerCase();
  const leads = (data?.leads || []).filter((l) => !ql || [l.name, l.phone, l.city, l.email].some((x) => String(x || "").toLowerCase().includes(ql)));
  const s = data?.summary || {};

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Vendor Registrations</h1>
          <div className="sub">Fleet &amp; driver applications from the website: review, then approve.</div>
        </div>
      </div>

      {error && <div className="error-note">{error}</div>}

      <div className="stat-row" style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
        <Stat label="Total" value={s.total ?? "-"} />
        <Stat label="Awaiting review" value={s.new ?? "-"} tone="warn" />
        <Stat label="Approved" value={s.approved ?? "-"} tone="ok" />
        <Stat label="Drafts" value={s.draft ?? "-"} />
      </div>

      <div className="statebar" style={{ marginBottom: 14 }}>
        <div className="tabs" style={{ margin: 0 }}>
          {[["new", "Awaiting review"], ["approved", "Approved"], ["rejected", "Rejected"], ["draft", "Drafts"], ["", "All"], ["leads", "Quick enquiries"]].map(([k, l]) => (
            <button key={k} className={status === k ? "active" : ""} onClick={() => setStatus(k)}>{l}</button>
          ))}
        </div>
        <input className="input" style={{ width: 240 }} placeholder="Search name, mobile, ref, city…"
          value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      {isLeads ? (
        <>
          <div className="sub" style={{ marginBottom: 10 }}>
            Short partner enquiries from the website (name, phone, city) left before or instead of the full application. Call them to complete it.
          </div>
          {loading && !leads.length ? <div className="empty">Loading…</div> : !leads.length ? <div className="empty">No quick enquiries.</div> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Received</th><th>Name</th><th>Mobile</th><th>City</th><th>Type</th><th>Full application</th></tr></thead>
                <tbody>
                  {leads.map((l) => (
                    <tr key={l.id}>
                      <td style={{ whiteSpace: "nowrap", fontSize: 13 }}>{istDate(l.created_at)}</td>
                      <td><div style={{ fontWeight: 600 }}>{l.name || "-"}</div>{l.email && <div className="cmut" style={{ fontSize: 12 }}>{l.email}</div>}</td>
                      <td>{l.phone ? <WaLink phone={l.phone} label={l.phone} /> : "-"}</td>
                      <td style={{ fontSize: 13 }}>{[l.city, l.state].filter(Boolean).join(", ") || "-"}</td>
                      <td style={{ fontSize: 13 }}>{l.partner_type || "-"}</td>
                      <td>{l.applied ? <span className="pill ok">Applied</span> : <span className="pill">Not yet</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : loading && !rows.length ? (
        <div className="empty">Loading…</div>
      ) : !rows.length ? (
        <div className="empty">No vendor registrations in this view.</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Received</th><th>Vendor</th><th>Type</th><th>Mobile</th><th>City</th><th>Fleet</th><th>Status</th><th></th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td style={{ whiteSpace: "nowrap", fontSize: 13 }}>{istDate(r.created_at)}<div className="cmut" style={{ fontSize: 11 }}>{r.partner_ref}</div></td>
                  <td><div style={{ fontWeight: 600 }}>{r.legal_name || r.contact_name || "-"}</div>{r.email && <div className="cmut" style={{ fontSize: 12 }}>{r.email}</div>}</td>
                  <td style={{ fontSize: 13 }}>{TYPE[r.business_type] || r.business_type || "-"}</td>
                  <td>{r.mobile_number ? <WaLink phone={r.mobile_number} label={r.mobile_number} /> : "-"}</td>
                  <td style={{ fontSize: 13 }}>{r.city || "-"}</td>
                  <td style={{ fontSize: 13 }}>{r.number_of_cabs ? `${r.number_of_cabs} cab${r.number_of_cabs > 1 ? "s" : ""}` : "-"}</td>
                  <td><span className={`pill ${STATUS[r.status]?.tone || ""}`}>{STATUS[r.status]?.label || r.status}</span></td>
                  <td><button className="btn ghost small" onClick={() => setOpen(r)}>View</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {open && <Detail row={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} />}
    </>
  );
}

function Stat({ label, value, tone }) {
  return (
    <div className="card" style={{ padding: "12px 16px", minWidth: 120 }}>
      <div className="cmut" style={{ fontSize: 12 }}>{label}</div>
      <div style={{ fontSize: 24, fontWeight: 700, color: tone === "ok" ? "#21a5a0" : tone === "warn" ? "#c98a2b" : "inherit" }}>{value}</div>
    </div>
  );
}

const jsonList = (obj) => (obj && typeof obj === "object" ? Object.entries(obj) : []);

function Detail({ row, onClose, onSaved }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [docState, setDocState] = useState(() => Object.fromEntries(jsonList(row.documents).map(([k, d]) => [k, (d && d.status) || "pending"])));
  const set = async (status) => {
    setBusy(true);
    try {
      const r = await api(`/vendor-registrations/${row.id}`, { method: "PATCH", body: { status } });
      const p = (r && (r.provisioned || (r.data && r.data.provisioned))) || null;
      if (status === "approved" && p) setResult(p); // show what approval created, then let them close
      else onSaved();
    } finally { setBusy(false); }
  };
  const setDoc = async (k, status) => {
    setDocState((s) => ({ ...s, [k]: status }));
    try { await api(`/vendor-registrations/${row.id}/documents/${k}`, { method: "PATCH", body: { status } }); } catch (e) { /* keep the optimistic value */ }
  };
  const docs = jsonList(row.documents);
  const rates = jsonList(row.rates);
  const bank = row.bank || {};
  const allVerified = docs.length > 0 && docs.every(([k]) => docState[k] === "verified");
  return (
    <Modal
      title={`${row.legal_name || row.contact_name || "Vendor"} · ${row.partner_ref}`}
      onClose={onClose}
      wide
      actions={
        <>
          <button className="btn ghost" onClick={onClose}>Close</button>
          <button className="btn ghost" disabled={busy} onClick={() => set("rejected")}>Reject</button>
          <button className="btn ghost" disabled={busy} onClick={() => set("under_review")}>Mark under review</button>
          <button className="btn" disabled={busy} onClick={() => set("approved")} title={docs.length && !allVerified ? "Some documents are not verified yet" : ""}>{busy ? "Saving…" : "Approve"}</button>
        </>
      }
    >
      <ApprovalBar status={row.status} docs={docs} docState={docState} row={row} allVerified={allVerified} />
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px 22px" }}>
        <Sec title="Business & tax">
          <Row k="Type" v={TYPE[row.business_type] || row.business_type} />
          <Row k="Legal name" v={row.legal_name} />
          <Row k="Contact" v={row.contact_name} />
          <Row k="Email" v={row.email} />
          <Row k="Mobile" v={`${row.mobile_number}${row.mobile_verified ? " ✓ verified" : ""}`} />
          <Row k="PAN" v={row.pan} /><Row k="GSTIN" v={row.gstin} /><Row k="CIN" v={row.cin} />
        </Sec>
        <Sec title="Address">
          <Row k="Address" v={row.address_line} />
          <Row k="City / State" v={[row.city, row.state].filter(Boolean).join(", ")} />
          <Row k="PIN" v={row.pincode} />
        </Sec>
        <Sec title="Fleet">
          <Row k="Cab types" v={(row.cab_types || []).join(", ")} />
          <Row k="Number of cabs" v={row.number_of_cabs} />
          {(row.vehicles || []).map((v, i) => (
            <VehicleRow key={i} v={v} />
          ))}
        </Sec>
        <Sec title="Rate card">
          {rates.length ? rates.map(([cab, r]) => (
            <div key={cab} className="cmut" style={{ fontSize: 12 }}><b style={{ color: "var(--ink)" }}>{cab}</b>: ₹{r?.perKmOneWay}/km OW{r?.perKmRoundTrip ? ` · ₹${r.perKmRoundTrip}/km RT` : ""}{r?.driverAllowance ? ` · DA ₹${r.driverAllowance}` : ""}</div>
          )) : <span className="cmut">-</span>}
        </Sec>
        <Sec title="Documents">
          {docs.length ? docs.map(([k, d]) => (
            <div key={k} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, marginBottom: 5 }}>
              <span style={{ minWidth: 64, fontWeight: 600, textTransform: "uppercase" }}>{k}</span>
              <span className="cmut" style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{(d && (d.filename || d.file_key)) || "uploaded"}{d && !d.file_key ? " (not uploaded: kept on the vendor's device)" : ""}</span>
              {d && d.file_key && <button className="btn ghost small" title="Open the document" onClick={() => openPdf(`/vendor-registrations/${row.id}/documents/${encodeURIComponent(k)}/file`).catch(() => {})}>View</button>}
              <span className={`pill ${docState[k] === "verified" ? "ok" : docState[k] === "rejected" ? "bad" : "warn"}`} style={{ fontSize: 10 }}>{docState[k]}</span>
              <button className="btn ghost small" disabled={busy} title="Verify" onClick={() => setDoc(k, "verified")}>✓</button>
              <button className="btn ghost small" disabled={busy} title="Reject" onClick={() => setDoc(k, "rejected")}>✕</button>
            </div>
          )) : <span className="cmut">None uploaded</span>}
        </Sec>
        <Sec title="Bank & payout">
          <Row k="Account name" v={bank.accountName} />
          <Row k="Account no." v={bank.accountNumber} />
          <Row k="IFSC" v={bank.ifsc} />
        </Sec>
      </div>
      {result && (
        <div className="note" style={{ marginTop: 14, fontSize: 13 }}>
          Approved. Created {result.vendor_created ? "a vendor" : "(vendor already existed)"}, {result.vehicles_created} vehicle(s){result.vehicles_skipped ? `, ${result.vehicles_skipped} already in the master` : ""}{result.driver_created ? ", and an owner-driver" : ""}.{" "}
          <button className="btn ghost small" onClick={onSaved}>Done</button>
        </div>
      )}
      <div className="cmut" style={{ marginTop: 14, fontSize: 12 }}>
        Submitted {row.submitted_at ? istDateTime(row.submitted_at) : "-"} · created {istDateTime(row.created_at)} · status <b>{STATUS[row.status]?.label || row.status}</b>
      </div>
    </Modal>
  );
}

function ApprovalBar({ status, docs, docState, row, allVerified }) {
  const verified = docs.filter(([k]) => docState[k] === "verified").length;
  const rejected = docs.filter(([k]) => docState[k] === "rejected").length;
  const steps = ["Submitted", "Under review", "Verified", "Approved"];
  const stepIdx = status === "approved" ? 3 : (allVerified && docs.length ? 2 : (status === "under_review" ? 1 : 0));
  const done = status === "approved";
  const nVeh = (row.vehicles || []).length || row.number_of_cabs || 0;
  const isInd = row.business_type === "individual";
  return (
    <div style={{ border: "1px solid var(--line, #eee)", borderRadius: 10, padding: "12px 14px", marginBottom: 16, background: "var(--surface, #fff)" }}>
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
        {steps.map((s, i) => {
          const on = i <= stepIdx;
          const isApprovedStep = done && i === 3;
          const dotBg = on ? (isApprovedStep ? "var(--ok, #1E8E5A)" : "var(--brand, #F94F10)") : "var(--line, #ccc)";
          return (
            <React.Fragment key={s}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: on ? 700 : 500, color: on ? "var(--ink, inherit)" : "var(--text-3, #999)" }}>
                <span style={{ width: 16, height: 16, borderRadius: "50%", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 10, color: "#fff", background: dotBg }}>{(i < stepIdx || isApprovedStep) ? "✓" : i + 1}</span>
                {s}
              </span>
              {i < steps.length - 1 && <span style={{ width: 22, height: 1, background: "var(--line, #eee)", margin: "0 8px" }} />}
            </React.Fragment>
          );
        })}
        {status === "rejected" && <span className="pill bad" style={{ marginLeft: 10, fontSize: 10 }}>Rejected</span>}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 12.5 }}>
        <span className={`pill ${allVerified ? "ok" : "warn"}`} style={{ fontSize: 10 }}>{docs.length ? `${verified}/${docs.length} documents verified` : "no documents"}</span>
        {rejected > 0 && <span className="pill bad" style={{ fontSize: 10 }}>{rejected} rejected</span>}
        <span className="cmut">
          {done
            ? "Approved and provisioned."
            : (allVerified || !docs.length)
              ? `Ready to approve. Creates a vendor${nVeh ? `, ${nVeh} vehicle${nVeh > 1 ? "s" : ""}` : ""}${isInd ? ", and an owner-driver login" : ""}.`
              : "Verify every document to authorise this partner before approving."}
        </span>
      </div>
    </div>
  );
}

function VehicleRow({ v }) {
  const [rc, setRc] = useState(null);
  const [busy, setBusy] = useState(false);
  const fetchRc = async () => {
    if (!v.rcNumber) return;
    setBusy(true);
    try { const r = await api(`/vendor-registrations/rc-lookup?reg=${encodeURIComponent(v.rcNumber)}`); setRc((r && (r.rc || (r.data && r.data.rc))) || null); }
    catch (e) { setRc({ error: e.message }); }
    finally { setBusy(false); }
  };
  return (
    <div className="cmut" style={{ fontSize: 12, marginBottom: 4 }}>
      {[v.cabType, v.makeModel, v.rcNumber, v.year, v.ac ? "AC" : ""].filter(Boolean).join(" · ")}
      {v.rcNumber && <button className="btn ghost small" style={{ marginLeft: 6 }} disabled={busy} onClick={fetchRc}>{busy ? "…" : "fetch RC"}</button>}
      {rc && !rc.error && <div style={{ marginTop: 2 }}>{rc.source === "mock" ? "RC (mock): " : "RC: "}{[rc.owner_name, rc.maker_model, rc.fuel_type].filter(Boolean).join(" · ")}</div>}
      {rc && rc.error && <div style={{ marginTop: 2, color: "var(--bad, #b91c1c)" }}>{rc.error}</div>}
    </div>
  );
}

function Sec({ title, children }) {
  return (
    <div>
      <div style={{ fontFamily: "var(--disp, inherit)", fontWeight: 700, fontSize: 12, letterSpacing: ".04em", textTransform: "uppercase", color: "var(--teal, #21a5a0)", marginBottom: 6 }}>{title}</div>
      {children}
    </div>
  );
}
function Row({ k, v }) {
  if (!v && v !== 0) return null;
  return <div style={{ fontSize: 13, marginBottom: 3 }}><span className="cmut" style={{ display: "inline-block", minWidth: 96 }}>{k}</span> {v}</div>;
}
