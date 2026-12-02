import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, inr } from "../../api.js";
import { Modal, useAsync, MobileField, MOBILE_LABEL } from "../../components/bits.jsx";
import DocPack from "../../components/DocPack.jsx";

const AVATAR = ["#4f46e5", "#0f9d8f", "#a21caf", "#e4572e", "#d97706", "#0b8f80"];
const cap = (s) => (s ? s.replace(/^\w/, (c) => c.toUpperCase()) : s);
const fdate = (d) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : null);

export default function CorporateClients() {
  const { loading, data, error, reload } = useAsync(() => api("/corporate/clients"), []);
  const [addOpen, setAddOpen] = useState(false);
  const [onboard, setOnboard] = useState(null); // client being onboarded/updated
  const [portalFor, setPortalFor] = useState(null); // client whose portal logins are being managed
  const [msgsFor, setMsgsFor] = useState(null);     // client whose portal thread is open
  const [manageFor, setManageFor] = useState(null); // offboard / merge / delete
  const { data: unreadData, reload: reloadUnread } = useAsync(() => api("/corporate/portal-messages/unread"), []);
  const unreadBy = unreadData?.by_customer || {};
  const navigate = useNavigate();
  const clients = data?.clients || [];
  const pending = clients.filter((c) => c.contract_status !== "live");

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Clients &amp; Contracts</h1>
          <div className="sub">Registry · rate cards · credit terms</div>
        </div>
        <button className="btn" style={{ background: "var(--indigo)" }} onClick={() => setAddOpen(true)}>+ New client &amp; contract</button>
      </div>

      {error && <div className="error-note">{error}</div>}
      {loading ? <div className="empty">Loading…</div> : (
        <div className="reg-list">
          {clients.map((c, i) => {
            const live = c.contract_status === "live";
            return (
              <div className="reg-card" key={c.id}>
                <div className="reg-card__top">
                  <span className="reg-mark" style={{ background: AVATAR[i % AVATAR.length] }}>{initials(c.name)}</span>
                  <div className="reg-card__id">
                    <div className="reg-card__name">
                      {c.name}
                      {live
                        ? <span className="pill ok">Rate card live · {c.rate_card_states} states</span>
                        : <span className="pill warn">Rate card pending</span>}
                    </div>
                    <div className="reg-card__meta">
                      {c.entity_type || "-"} · {c.gstin || "GST: pending"} · PAN {c.pan || "Pending"} · {c.address || "-"}
                    </div>
                    <div className="reg-card__chips">
                      {(c.service_types || []).map((s) => <span key={s} className={`pill ${/nemt|ambul/i.test(s) ? "bad" : "muted"}`} style={{ fontWeight: 600 }}>{s}</span>)}
                    </div>
                  </div>
                  <div className="reg-card__cta">
                    {live
                      ? <>
                          <button className="btn small" style={{ background: "var(--indigo)" }} onClick={() => navigate("/corporate/rate-cards")}>View rate card →</button>
                          <button className="btn ghost small" style={{ color: "var(--indigo-dark)", borderColor: "var(--indigo)" }} onClick={() => setOnboard(c)}>Docs &amp; details</button>
                        </>
                      : <button className="btn small" style={{ background: "var(--amber)" }} onClick={() => setOnboard(c)}>Onboard contract →</button>}
                    <button className="btn ghost small" onClick={() => setPortalFor(c)}>Portal access</button>
                    <button className="btn ghost small" onClick={() => setMsgsFor(c)}>
                      Messages{unreadBy[c.id] ? <span style={{ marginLeft: 5, background: "var(--indigo)", color: "#fff", borderRadius: 999, fontSize: 10, fontWeight: 800, padding: "1px 6px" }}>{unreadBy[c.id]}</span> : null}
                    </button>
                    <button className="btn ghost small" style={{ color: "#b45309", borderColor: "#e5c49a" }} onClick={() => setManageFor(c)}>Manage ⚙</button>
                  </div>
                </div>
                <div className="reg-row">
                  <Field k="Work order">{c.work_order_no ? <span className="reg-wo">{c.work_order_no}</span> : <span className="pill warn">Contract pending</span>}</Field>
                  <Field k="Validity">{c.contract_start ? `${fdate(c.contract_start)} → ${fdate(c.contract_end)}` : "-"}</Field>
                  <Field k="Billing">{cap(c.billing_cycle)} · {c.credit_days}-day credit</Field>
                  <Field k="Dispute window">{c.dispute_window_days} working days</Field>
                  <Field k="Travel desk">{c.travel_desk_name}{c.travel_desk_role ? ` · ${c.travel_desk_role}` : ""}<div className="reg-desk-ph">{c.travel_desk_phone}</div></Field>
                  <Field k="This month"><b>{c.month_trips} trips</b> · {inr(c.month_billed)}</Field>
                </div>
              </div>
            );
          })}
          {!clients.length && <div className="empty">No clients yet.</div>}
        </div>
      )}

      {pending.length > 0 && (
        <div className="reg-note">
          ⚠ {pending.map((c) => c.name.split(/\s+/)[0]).join(" & ")} {pending.length > 1 ? "are" : "is"} live client{pending.length > 1 ? "s" : ""} but their contracts aren't ingested yet: their trips bill <b>manually</b> until a work order &amp; rate card are attached. Signed rate cards are never copied across clients without review.
        </div>
      )}

      {addOpen && <OnboardModal client={null} clients={clients} onClose={() => setAddOpen(false)} onDone={() => { setAddOpen(false); reload(); }} />}
      {onboard && <OnboardModal client={onboard} clients={clients} onClose={() => setOnboard(null)} onDone={() => { setOnboard(null); reload(); }} />}
      {portalFor && <PortalAccessModal client={portalFor} onClose={() => setPortalFor(null)} />}
      {msgsFor && <PortalMessagesModal client={msgsFor} onClose={() => { setMsgsFor(null); reloadUnread(); }} />}
      {manageFor && <ManageClientModal client={manageFor} clients={clients} onClose={() => setManageFor(null)} onDone={() => { setManageFor(null); reload(); }} />}
    </>
  );
}

function Field({ k, children }) {
  return <div className="reg-field"><div className="reg-field__k">{k}</div><div className="reg-field__v">{children}</div></div>;
}
function initials(name) {
  return String(name || "?").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
}

// The checklist used to be hardcoded here. It now comes from /docs/catalog, so
// the slots on screen are the ones the server enforces: including which of
// them refuse an upload without an expiry date.

const DEFAULT_RATES = {
  // Rental
  rental_sedan_8h: 1800, rental_sedan_12h: 2400, rental_sedan_km: 14, rental_sedan_hr: 150,
  rental_suv_8h: 2200, rental_suv_12h: 3000, rental_suv_km: 18, rental_suv_hr: 200,
  rental_crysta_8h: 3000, rental_crysta_12h: 4000, rental_crysta_km: 24, rental_crysta_hr: 300,
  // Airport
  airport_sedan_15: 850, airport_sedan_25: 1200, airport_sedan_50: 1800, airport_sedan_km: 14,
  airport_suv_15: 1100, airport_suv_25: 1500, airport_suv_50: 2200, airport_suv_km: 18,
  airport_crysta_15: 1600, airport_crysta_25: 2100, airport_crysta_50: 2900, airport_crysta_km: 24,
  // Outstation
  outstation_sedan_km: 14, outstation_sedan_min: 300, outstation_sedan_allow: 400, outstation_sedan_night: 300,
  outstation_suv_km: 18, outstation_suv_min: 300, outstation_suv_allow: 400, outstation_suv_night: 300,
  outstation_crysta_km: 24, outstation_crysta_min: 300, outstation_crysta_allow: 500, outstation_crysta_night: 400,
};

function ratesToCells(r, homeState = "Gujarat") {
  return [
    { state: homeState, state_code: "GJ", region_label: "Home State", is_home_state: true, border_levy: "No permit levy (home)", service: "rental", vehicle_class: "Sedan", vehicle_examples: "Dzire, Etios, Aura", slab1: Number(r.rental_sedan_8h) || 1800, slab2: Number(r.rental_sedan_12h) || 2400, extra_km: Number(r.rental_sedan_km) || 14, extra_hr: Number(r.rental_sedan_hr) || 150 },
    { state: homeState, state_code: "GJ", region_label: "Home State", is_home_state: true, border_levy: "No permit levy (home)", service: "rental", vehicle_class: "SUV", vehicle_examples: "Ertiga, Carens, Rumion", slab1: Number(r.rental_suv_8h) || 2200, slab2: Number(r.rental_suv_12h) || 3000, extra_km: Number(r.rental_suv_km) || 18, extra_hr: Number(r.rental_suv_hr) || 200 },
    { state: homeState, state_code: "GJ", region_label: "Home State", is_home_state: true, border_levy: "No permit levy (home)", service: "rental", vehicle_class: "Innova Crysta", vehicle_examples: "Innova Crysta, Hycross", slab1: Number(r.rental_crysta_8h) || 3000, slab2: Number(r.rental_crysta_12h) || 4000, extra_km: Number(r.rental_crysta_km) || 24, extra_hr: Number(r.rental_crysta_hr) || 300 },
    { state: homeState, state_code: "GJ", region_label: "Home State", is_home_state: true, border_levy: "No permit levy (home)", service: "airport", vehicle_class: "Sedan", vehicle_examples: "Dzire, Etios, Aura", slab1: Number(r.airport_sedan_15) || 850, slab2: Number(r.airport_sedan_25) || 1200, slab3: Number(r.airport_sedan_50) || 1800, extra_km: Number(r.airport_sedan_km) || 14 },
    { state: homeState, state_code: "GJ", region_label: "Home State", is_home_state: true, border_levy: "No permit levy (home)", service: "airport", vehicle_class: "SUV", vehicle_examples: "Ertiga, Carens, Rumion", slab1: Number(r.airport_suv_15) || 1100, slab2: Number(r.airport_suv_25) || 1500, slab3: Number(r.airport_suv_50) || 2200, extra_km: Number(r.airport_suv_km) || 18 },
    { state: homeState, state_code: "GJ", region_label: "Home State", is_home_state: true, border_levy: "No permit levy (home)", service: "airport", vehicle_class: "Innova Crysta", vehicle_examples: "Innova Crysta, Hycross", slab1: Number(r.airport_crysta_15) || 1600, slab2: Number(r.airport_crysta_25) || 2100, slab3: Number(r.airport_crysta_50) || 2900, extra_km: Number(r.airport_crysta_km) || 24 },
    { state: homeState, state_code: "GJ", region_label: "Home State", is_home_state: true, border_levy: "No permit levy (home)", service: "outstation", vehicle_class: "Sedan", vehicle_examples: "Dzire, Etios, Aura", extra_km: Number(r.outstation_sedan_km) || 14, min_km_day: Number(r.outstation_sedan_min) || 300, driver_allow: Number(r.outstation_sedan_allow) || 400, night_charge: Number(r.outstation_sedan_night) || 300 },
    { state: homeState, state_code: "GJ", region_label: "Home State", is_home_state: true, border_levy: "No permit levy (home)", service: "outstation", vehicle_class: "SUV", vehicle_examples: "Ertiga, Carens, Rumion", extra_km: Number(r.outstation_suv_km) || 18, min_km_day: Number(r.outstation_suv_min) || 300, driver_allow: Number(r.outstation_suv_allow) || 400, night_charge: Number(r.outstation_suv_night) || 300 },
    { state: homeState, state_code: "GJ", region_label: "Home State", is_home_state: true, border_levy: "No permit levy (home)", service: "outstation", vehicle_class: "Innova Crysta", vehicle_examples: "Innova Crysta, Hycross", extra_km: Number(r.outstation_crysta_km) || 24, min_km_day: Number(r.outstation_crysta_min) || 300, driver_allow: Number(r.outstation_crysta_allow) || 500, night_charge: Number(r.outstation_crysta_night) || 400 },
  ];
}

function OnboardModal({ client, clients, onClose, onDone }) {
  const editing = !!client;
  const [f, setF] = useState({
    name: client?.name || "", entity_type: client?.entity_type || "Pvt Ltd",
    gstin: client?.gstin || "", pan: client?.pan || "", address: client?.address || "", home_state: client?.home_state || "Gujarat",
    billing_cycle: client?.billing_cycle || "monthly", work_order_no: client?.work_order_no || "",
    contract_start: client?.contract_start || "", contract_end: client?.contract_end || "",
    credit_days: client?.credit_days ?? 30, dispute_window_days: client?.dispute_window_days ?? 7,
    travel_desk_name: client?.travel_desk_name || "", travel_desk_phone: client?.travel_desk_phone || "",
  });
  // a brand-new client has no id yet: documents attach once the row exists
  const [savedId, setSavedId] = useState(client?.id || null);
  const [copyFrom, setCopyFrom] = useState("");
  const [copyMsg, setCopyMsg] = useState(client?.contract_status === "live" ? `Rate card live · ${client.rate_card_states} states · standard card` : "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showCustomRates, setShowCustomRates] = useState(false);
  const [customRates, setCustomRates] = useState(DEFAULT_RATES);
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  const setRate = (k, v) => setCustomRates((s) => ({ ...s, [k]: v }));

  const sources = clients.filter((c) => c.has_rate_card && c.id !== client?.id);

  const applyStandardTemplate = async () => {
    if (!savedId) { setError("Save client details first, then attach rate card."); return; }
    setBusy(true); setError("");
    try {
      const cells = ratesToCells(DEFAULT_RATES, f.home_state || "Gujarat");
      await api("/corporate/rate-cards/ingest", { method: "POST", body: { client_id: savedId, cells } });
      setCopyMsg("Rate card live · 1 state · Standard Gujarat rates attached");
      setShowCustomRates(false);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  const saveCustomRates = async () => {
    if (!savedId) { setError("Save client details first, then attach rate card."); return; }
    setBusy(true); setError("");
    try {
      const cells = ratesToCells(customRates, f.home_state || "Gujarat");
      await api("/corporate/rate-cards/ingest", { method: "POST", body: { client_id: savedId, cells } });
      setCopyMsg("Rate card live · 1 state · Custom pricing saved");
      setShowCustomRates(false);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  const copyCard = async () => {
    if (!copyFrom || !savedId) { setError("Save the client first, then copy a card."); return; }
    setBusy(true); setError("");
    try {
      const r = await api("/corporate/rate-cards/copy", { method: "POST", body: { from_client_id: Number(copyFrom), to_client_id: savedId } });
      setCopyMsg(`Rate card live · ${r.states} states · cloned as-is`);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  const submit = async () => {
    if (!f.name) { setError("Legal entity name is required"); return; }
    setBusy(true); setError("");
    try {
      const body = { ...f };
      if (savedId) {
        await api(`/corporate/clients/${savedId}`, { method: "PATCH", body });
        onDone();
      } else {
        // keep the modal open after creating so documents can be attached right away
        const r = await api("/corporate/clients", { method: "POST", body: { ...body, service_types: client?.service_types || [] } });
        setSavedId(r.client.id);
        setBusy(false);
      }
    } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <Modal title={editing ? `Onboard / update contract` : "New client & contract"} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" style={{ background: "var(--indigo)" }} onClick={submit} disabled={busy}>
          {busy ? "Saving…" : savedId ? "Save contract" : "Create client & attach documents"}
        </button>
      </>}>
      {editing && <div className="ob-sub">{client.name}</div>}
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}

      {/* documents */}
      <div className="ob-label">Documents · upload from device</div>
      {savedId ? (
        <DocPack ownerType="corporate_client" ownerId={savedId} freeform
          note="Stored files: click a filename to open it. PDF / DOC / XLS / JPG ≤ 10 MB each." />
      ) : (
        <div className="ob-hint">Save the contract first: documents attach to the client record once it exists.</div>
      )}

      {/* rate card */}
      <div className="ob-label" style={{ marginTop: 16 }}>Contract rate card &amp; pricing</div>
      {copyMsg && (
        <div className="ob-ok" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
          <span>✓ {copyMsg}</span>
          <button
            type="button"
            className="btn ghost small"
            style={{ fontSize: 11, padding: "2px 8px" }}
            onClick={() => setShowCustomRates(!showCustomRates)}
          >
            {showCustomRates ? "Hide Rate Editor ▲" : "✏️ View / Edit Custom Rates ▼"}
          </button>
        </div>
      )}

      {(!copyMsg || showCustomRates) && (
        <div style={{ background: "var(--surface-2)", border: "1px solid var(--line)", borderRadius: 8, padding: 12, marginBottom: 14 }}>
          {/* Quick Action Buttons */}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: showCustomRates ? 12 : 6, alignItems: "center" }}>
            <button
              type="button"
              className="btn small"
              style={{ background: "var(--indigo)", fontWeight: 700 }}
              onClick={applyStandardTemplate}
              disabled={busy || !savedId}
              title="Auto-attach standard Gujarat pricing (Sedan ₹14/km, SUV ₹18/km, Crysta ₹24/km)"
            >
              ⚡ Pre-fill Standard Template (Gujarat)
            </button>
            <button
              type="button"
              className="btn ghost small"
              style={{ fontWeight: 700 }}
              onClick={() => setShowCustomRates(!showCustomRates)}
            >
              {showCustomRates ? "▲ Close Custom Form" : "✏️ Enter / Edit Custom Rates Manually"}
            </button>

            {sources.length > 0 && (
              <div style={{ display: "inline-flex", gap: 6, alignItems: "center", marginLeft: "auto" }}>
                <span style={{ fontSize: 11, color: "var(--text-3)" }}>or clone:</span>
                <select className="input" style={{ width: "auto", padding: "3px 8px", fontSize: 11 }} value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
                  <option value="">Select client…</option>
                  {sources.map((s) => <option key={s.id} value={s.id}>{s.name.split(/\s+/).slice(0, 2).join(" ")}</option>)}
                </select>
                <button type="button" className="btn ghost small" onClick={copyCard} disabled={busy || !copyFrom}>Copy</button>
              </div>
            )}
          </div>

          {/* Custom Editable Pricing Table */}
          {showCustomRates && (
            <div style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 8, padding: 12 }}>
              <div style={{ fontSize: 12, fontWeight: 800, color: "var(--text-1)", marginBottom: 6 }}>
                🏢 1. Local Rental Packages (8H/80KM, 12H/120KM, Extra Rates)
              </div>
              <div style={{ overflowX: "auto", marginBottom: 14 }}>
                <table className="etms-table" style={{ fontSize: 11 }}>
                  <thead>
                    <tr>
                      <th>Vehicle Class</th>
                      <th>8 Hr / 80 KM (₹)</th>
                      <th>12 Hr / 120 KM (₹)</th>
                      <th>Extra ₹/KM</th>
                      <th>Extra ₹/HR</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td><b><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>Sedan</b> (Dzire, Etios)</td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.rental_sedan_8h} onChange={(e) => setRate("rental_sedan_8h", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.rental_sedan_12h} onChange={(e) => setRate("rental_sedan_12h", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 70, padding: 4 }} type="number" value={customRates.rental_sedan_km} onChange={(e) => setRate("rental_sedan_km", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 70, padding: 4 }} type="number" value={customRates.rental_sedan_hr} onChange={(e) => setRate("rental_sedan_hr", e.target.value)} /></td>
                    </tr>
                    <tr>
                      <td><b><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>SUV</b> (Ertiga, Carens)</td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.rental_suv_8h} onChange={(e) => setRate("rental_suv_8h", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.rental_suv_12h} onChange={(e) => setRate("rental_suv_12h", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 70, padding: 4 }} type="number" value={customRates.rental_suv_km} onChange={(e) => setRate("rental_suv_km", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 70, padding: 4 }} type="number" value={customRates.rental_suv_hr} onChange={(e) => setRate("rental_suv_hr", e.target.value)} /></td>
                    </tr>
                    <tr>
                      <td><b><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>Innova Crysta</b></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.rental_crysta_8h} onChange={(e) => setRate("rental_crysta_8h", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.rental_crysta_12h} onChange={(e) => setRate("rental_crysta_12h", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 70, padding: 4 }} type="number" value={customRates.rental_crysta_km} onChange={(e) => setRate("rental_crysta_km", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 70, padding: 4 }} type="number" value={customRates.rental_crysta_hr} onChange={(e) => setRate("rental_crysta_hr", e.target.value)} /></td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div style={{ fontSize: 12, fontWeight: 800, color: "var(--text-1)", marginBottom: 6 }}>
                ✈️ 2. Airport Transfer Slabs (Fixed Transfers &amp; Extra KM)
              </div>
              <div style={{ overflowX: "auto", marginBottom: 14 }}>
                <table className="etms-table" style={{ fontSize: 11 }}>
                  <thead>
                    <tr>
                      <th>Vehicle Class</th>
                      <th>≤ 15 KM (₹)</th>
                      <th>15 - 25 KM (₹)</th>
                      <th>25 - 50 KM (₹)</th>
                      <th>50 KM+ (₹/KM)</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td><b><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>Sedan</b> (Dzire, Etios)</td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.airport_sedan_15} onChange={(e) => setRate("airport_sedan_15", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.airport_sedan_25} onChange={(e) => setRate("airport_sedan_25", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.airport_sedan_50} onChange={(e) => setRate("airport_sedan_50", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 80, padding: 4 }} type="number" value={customRates.airport_sedan_km} onChange={(e) => setRate("airport_sedan_km", e.target.value)} /></td>
                    </tr>
                    <tr>
                      <td><b><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>SUV</b> (Ertiga, Carens)</td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.airport_suv_15} onChange={(e) => setRate("airport_suv_15", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.airport_suv_25} onChange={(e) => setRate("airport_suv_25", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.airport_suv_50} onChange={(e) => setRate("airport_suv_50", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 80, padding: 4 }} type="number" value={customRates.airport_suv_km} onChange={(e) => setRate("airport_suv_km", e.target.value)} /></td>
                    </tr>
                    <tr>
                      <td><b><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>Innova Crysta</b></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.airport_crysta_15} onChange={(e) => setRate("airport_crysta_15", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.airport_crysta_25} onChange={(e) => setRate("airport_crysta_25", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.airport_crysta_50} onChange={(e) => setRate("airport_crysta_50", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 80, padding: 4 }} type="number" value={customRates.airport_crysta_km} onChange={(e) => setRate("airport_crysta_km", e.target.value)} /></td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div style={{ fontSize: 12, fontWeight: 800, color: "var(--text-1)", marginBottom: 6 }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>�️ 3. Outstation Pricing (Per KM + Driver Allowances)
              </div>
              <div style={{ overflowX: "auto", marginBottom: 14 }}>
                <table className="etms-table" style={{ fontSize: 11 }}>
                  <thead>
                    <tr>
                      <th>Vehicle Class</th>
                      <th>Per KM (₹)</th>
                      <th>Min KM / Day</th>
                      <th>Driver Bata (₹/Day)</th>
                      <th>Night Charge (₹)</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td><b><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>Sedan</b></td>
                      <td><input className="input" style={{ width: 80, padding: 4 }} type="number" value={customRates.outstation_sedan_km} onChange={(e) => setRate("outstation_sedan_km", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.outstation_sedan_min} onChange={(e) => setRate("outstation_sedan_min", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.outstation_sedan_allow} onChange={(e) => setRate("outstation_sedan_allow", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.outstation_sedan_night} onChange={(e) => setRate("outstation_sedan_night", e.target.value)} /></td>
                    </tr>
                    <tr>
                      <td><b><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>SUV</b></td>
                      <td><input className="input" style={{ width: 80, padding: 4 }} type="number" value={customRates.outstation_suv_km} onChange={(e) => setRate("outstation_suv_km", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.outstation_suv_min} onChange={(e) => setRate("outstation_suv_min", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.outstation_suv_allow} onChange={(e) => setRate("outstation_suv_allow", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.outstation_suv_night} onChange={(e) => setRate("outstation_suv_night", e.target.value)} /></td>
                    </tr>
                    <tr>
                      <td><b><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>Innova Crysta</b></td>
                      <td><input className="input" style={{ width: 80, padding: 4 }} type="number" value={customRates.outstation_crysta_km} onChange={(e) => setRate("outstation_crysta_km", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.outstation_crysta_min} onChange={(e) => setRate("outstation_crysta_min", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.outstation_crysta_allow} onChange={(e) => setRate("outstation_crysta_allow", e.target.value)} /></td>
                      <td><input className="input" style={{ width: 90, padding: 4 }} type="number" value={customRates.outstation_crysta_night} onChange={(e) => setRate("outstation_crysta_night", e.target.value)} /></td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Save or Reset Buttons */}
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => setCustomRates(DEFAULT_RATES)}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>� Reset to Standard Values
                </button>
                <button
                  type="button"
                  className="btn small"
                  style={{ background: "#059669", color: "#fff", fontWeight: 800 }}
                  onClick={saveCustomRates}
                  disabled={busy || !savedId}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{verticalAlign:"-2px",marginRight:4}}><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>� Save Custom Rate Card
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* statutory & billing */}
      <div className="ob-label" style={{ marginTop: 16 }}>Statutory &amp; billing details</div>
      <div className="form-grid">
        <div style={{ gridColumn: "1 / -1" }}><label className="field">Legal entity name</label><input className="input" value={f.name} onChange={(e) => set("name", e.target.value)} /></div>
        <div><label className="field">Entity type</label>
          <select className="input" value={f.entity_type} onChange={(e) => set("entity_type", e.target.value)}>
            <option>Pvt Ltd</option><option>Public Ltd</option><option>LLP</option><option>Proprietorship</option><option>Partnership</option>
          </select></div>
        <div><label className="field">Home state (GST)</label><input className="input" value={f.home_state} onChange={(e) => set("home_state", e.target.value)} /></div>
        <div><label className="field">GSTIN</label><input className="input" value={f.gstin} onChange={(e) => set("gstin", e.target.value)} /></div>
        <div><label className="field">PAN</label><input className="input" value={f.pan} onChange={(e) => set("pan", e.target.value)} /></div>
        <div style={{ gridColumn: "1 / -1" }}><label className="field">Registered address</label><input className="input" value={f.address} onChange={(e) => set("address", e.target.value)} /></div>
        <div><label className="field">Billing cycle</label>
          <select className="input" value={f.billing_cycle} onChange={(e) => set("billing_cycle", e.target.value)}>
            <option value="monthly">Monthly</option><option value="fortnightly">Fortnightly</option><option value="weekly">Weekly</option>
          </select></div>
        <div><label className="field">Work order no.</label><input className="input" value={f.work_order_no} onChange={(e) => set("work_order_no", e.target.value)} /></div>
        <div><label className="field">Contract start</label><input className="input" type="date" value={f.contract_start || ""} onChange={(e) => set("contract_start", e.target.value)} /></div>
        <div><label className="field">Contract end</label><input className="input" type="date" value={f.contract_end || ""} onChange={(e) => set("contract_end", e.target.value)} /></div>
        <div><label className="field">Credit days</label><input className="input" type="number" value={f.credit_days} onChange={(e) => set("credit_days", Number(e.target.value))} /></div>
        <div><label className="field">Dispute window (days)</label><input className="input" type="number" value={f.dispute_window_days} onChange={(e) => set("dispute_window_days", Number(e.target.value))} /></div>
        <div><label className="field">Travel desk contact</label><input className="input" value={f.travel_desk_name} onChange={(e) => set("travel_desk_name", e.target.value)} /></div>
        <div><MobileField label={`Travel desk · ${MOBILE_LABEL}`} value={f.travel_desk_phone} onChange={(val) => set("travel_desk_phone", val)} /></div>
      </div>
    </Modal>
  );
}


/**
 * The client's logins to THEIR portal (client.zeniafleets.com).
 *
 * The ops desk issues the first admin; that admin invites their own colleagues
 * from inside the portal. Hand-over model: the operator types a temporary
 * password (min 8) and tells the client to change it: nothing is generated
 * or emailed by the platform.
 */
/** The ops side of the portal thread: a client message never lands in a void. */
function PortalMessagesModal({ client, onClose }) {
  const [msgs, setMsgs] = useState(null);
  const [body, setBody] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => api(`/corporate/clients/${client.id}/messages`).then((j) => setMsgs(j.messages)).catch((e) => setErr(e.message));
  React.useEffect(() => { load(); }, []); // eslint-disable-line
  const send = async (e) => {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true); setErr("");
    try { await api(`/corporate/clients/${client.id}/messages`, { method: "POST", body: { body } }); setBody(""); load(); }
    catch (ex) { setErr(ex.message); }
    setBusy(false);
  };
  const KIND_TONE = { dispute: ["#b91c1c", "#fee2e2"], support: ["#0369a1", "#e0f2fe"] };
  return (
    <Modal title={`Portal messages: ${client.name}`} onClose={onClose}
      footer={<button className="btn ghost" onClick={onClose}>Close</button>}>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: "48vh", overflowY: "auto", marginBottom: 12 }}>
        {msgs === null ? <div style={{ color: "var(--ink-soft)" }}>Loading…</div>
          : msgs.length === 0 ? <div style={{ color: "var(--ink-soft)" }}>Nothing yet: messages their portal users send land here.</div>
          : msgs.map((m) => (
            <div key={m.id} style={{
              alignSelf: m.direction === "ops" ? "flex-end" : "flex-start", maxWidth: "78%",
              background: m.direction === "ops" ? "#eef0fe" : "#f5f6fb",
              border: "1px solid #e6e8f4", borderRadius: 10, padding: "8px 12px", fontSize: 13,
            }}>
              {m.kind !== "chat" && <span style={{ display: "inline-block", marginBottom: 3, borderRadius: 999, padding: "1px 8px", fontSize: 10, fontWeight: 800, color: (KIND_TONE[m.kind] || [])[0], background: (KIND_TONE[m.kind] || [])[1] }}>{m.kind}{m.trip_code ? ` · ${m.trip_code}` : ""}</span>}
              <div>{m.body}</div>
              <div style={{ fontSize: 10.5, color: "var(--ink-soft)", marginTop: 3 }}>{m.sender} · {new Date(m.at).toLocaleString("en-GB")}</div>
            </div>
          ))}
      </div>
      {err && <div className="error-note">{err}</div>}
      <form onSubmit={send} style={{ display: "flex", gap: 8 }}>
        <input className="input" style={{ flex: 1 }} value={body} onChange={(e) => setBody(e.target.value)} placeholder={`Reply to ${client.name}…`} />
        <button className="btn" disabled={busy}>{busy ? "Sending…" : "Send"}</button>
      </form>
    </Modal>
  );
}

/**
 * The master admin's client housekeeping: end a contract, fold a duplicate
 * into the real row, or delete an unreferenced leftover. Each action explains
 * itself and the server enforces every rule again.
 */
function ManageClientModal({ client, clients, onClose, onDone }) {
  const [mergeTarget, setMergeTarget] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const run = async (label, fn) => {
    setBusy(label); setErr("");
    try { await fn(); onDone(); } catch (e) { setErr(e.message); setBusy(""); }
  };
  const offboard = () => window.confirm(
    `Offboard ${client.name}? The contract flips to ENDED and the rate card comes off: no new booking auto-prices for them. Trips, invoices and history stay.`)
    && run("offboard", () => api(`/corporate/clients/${client.id}/offboard`, { method: "POST" }));
  const merge = () => mergeTarget && window.confirm(
    `Merge ${client.name} INTO ${clients.find((x) => String(x.id) === mergeTarget)?.name}? Every trip, invoice, guest and login moves across, then this duplicate is deleted. Cannot be undone.`)
    && run("merge", () => api(`/core/customers/${client.id}/merge-into`, { method: "POST", body: { target_id: Number(mergeTarget) } }));
  const del = () => window.confirm(`Delete ${client.name} permanently? Only possible when nothing references it.`)
    && run("delete", () => api(`/core/customers/${client.id}`, { method: "DELETE" }));
  return (
    <Modal title={`Manage: ${client.name}`} onClose={onClose}
      actions={<button className="btn ghost" onClick={onClose}>Close</button>}>
      {err && <div className="error-note">{err}</div>}
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div>
          <b>Offboard contract</b>
          <div className="cb-ref">Ends the engagement: contract → ended, rate card removed (re-ingestable from the signed PDF). All history stays.</div>
          <button className="btn small" style={{ background: "#b45309", marginTop: 6 }} disabled={!!busy} onClick={offboard}>
            {busy === "offboard" ? "Offboarding…" : "Offboard contract"}
          </button>
        </div>
        <div>
          <b>Merge into another client</b>
          <div className="cb-ref">For duplicate rows: everything moves to the survivor (Zoho link included), this row is deleted.</div>
          <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
            <select className="input" value={mergeTarget} onChange={(e) => setMergeTarget(e.target.value)}>
              <option value="">- pick the surviving client -</option>
              {clients.filter((x) => x.id !== client.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
            <button className="btn small" style={{ background: "var(--indigo)" }} disabled={!mergeTarget || !!busy} onClick={merge}>
              {busy === "merge" ? "Merging…" : "Merge"}
            </button>
          </div>
        </div>
        <div>
          <b>Delete</b>
          <div className="cb-ref">Only for an untouched leftover: the server refuses if any trip, invoice, guest, contract or login still points here.</div>
          <button className="btn small" style={{ background: "#b91c1c", marginTop: 6 }} disabled={!!busy} onClick={del}>
            {busy === "delete" ? "Deleting…" : "Delete client"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function PortalAccessModal({ client, onClose }) {
  const [users, setUsers] = useState(null);
  const [f, setF] = useState({ role: "admin" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [logo, setLogo] = useState(null);
  const load = () => api(`/corporate/clients/${client.id}/portal-users`).then((j) => setUsers(j.users)).catch((e) => setErr(e.message));
  React.useEffect(() => { load(); api(`/corporate/clients/${client.id}/logo`).then((j) => setLogo(j.logo)).catch(() => {}); }, []); // eslint-disable-line
  const pickLogo = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 512 * 1024) { setErr("Logo must be under 512 KB"); return; }
    const reader = new FileReader();
    reader.onload = () =>
      api(`/corporate/clients/${client.id}/logo`, { method: "POST", body: { image: reader.result } })
        .then((j) => { setLogo(j.logo); setErr(""); })
        .catch((ex) => setErr(ex.message));
    reader.readAsDataURL(file);
  };
  const dropLogo = () =>
    api(`/corporate/clients/${client.id}/logo`, { method: "DELETE" }).then(() => setLogo(null)).catch((ex) => setErr(ex.message));
  const add = async (e) => {
    e.preventDefault(); setBusy(true); setErr("");
    try {
      await api(`/corporate/clients/${client.id}/portal-users`, { method: "POST", body: f });
      setF({ role: "admin" }); load();
    } catch (ex) { setErr(ex.message); }
    setBusy(false);
  };
  const toggle = (u) => api(`/corporate/clients/${client.id}/portal-users/${u.id}`, { method: "PATCH", body: { status: u.status ? 0 : 1 } }).then(load).catch((e) => setErr(e.message));
  return (
    <Modal title={`Portal access: ${client.name}`} onClose={onClose}
      footer={<button className="btn ghost" onClick={onClose}>Close</button>}>
      <div style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 10 }}>
        They sign in at <b>client.zeniafleets.com</b>. Give the first login the <b>admin</b> role: they invite their own colleagues after that.
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12, border: "1px solid var(--line)", borderRadius: 10, padding: "10px 12px", marginBottom: 14 }}>
        {logo
          ? <img src={logo} alt="Client logo" style={{ height: 34, maxWidth: 150, objectFit: "contain" }} />
          : <span style={{ fontSize: 12, color: "var(--ink-soft)" }}>No logo yet: it appears on their sign-in screen once their email is recognised.</span>}
        <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
          <label className="btn ghost small" style={{ cursor: "pointer", margin: 0 }}>
            {logo ? "Replace logo" : "Upload logo"}
            <input type="file" accept="image/png,image/jpeg,image/webp" style={{ display: "none" }} onChange={pickLogo} />
          </label>
          {logo && <button type="button" className="btn ghost small" onClick={dropLogo}>Remove</button>}
        </div>
      </div>
      {users === null ? <div style={{ color: "var(--ink-soft)" }}>Loading…</div> : users.length === 0 ? (
        <div style={{ color: "var(--ink-soft)", marginBottom: 10 }}>No portal logins yet.</div>
      ) : (
        <table className="table" style={{ marginBottom: 12 }}>
          <thead><tr><th>User</th><th>Role</th><th>Last sign-in</th><th></th></tr></thead>
          <tbody>{users.map((u) => (
            <tr key={u.id}>
              <td><b>{u.name}</b><div style={{ fontSize: 11, color: "var(--ink-soft)" }}>{u.email}</div></td>
              <td>{u.role}</td>
              <td>{u.last_login_at ? new Date(u.last_login_at).toLocaleString("en-GB") : "never"}</td>
              <td><button className="btn ghost small" onClick={() => toggle(u)}>{u.status ? "Disable" : "Enable"}</button></td>
            </tr>))}</tbody>
        </table>
      )}
      <form onSubmit={add} className="grid2">
        <label>Name<input className="input" value={f.name || ""} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
        <label>Email<input className="input" type="email" value={f.email || ""} onChange={(e) => setF({ ...f, email: e.target.value })} required /></label>
        <label>Role
          <select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
            <option value="admin">Admin</option><option value="desk">Desk</option>
            <option value="finance">Finance</option><option value="viewer">Viewer</option>
          </select></label>
        <label>Temporary password (min 8)<input className="input" value={f.password || ""} onChange={(e) => setF({ ...f, password: e.target.value })} required minLength={8} /></label>
        {err && <div className="error-note" style={{ gridColumn: "1 / -1" }}>{err}</div>}
        <div style={{ gridColumn: "1 / -1" }}><button className="btn" disabled={busy}>{busy ? "Creating…" : "Create portal login"}</button></div>
      </form>
    </Modal>
  );
}
