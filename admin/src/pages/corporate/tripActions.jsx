import React, { useEffect, useMemo, useState } from "react";
import { api, inr, openPdf } from "../../api.js";
import { Modal, useAsync, MobileField, SearchSelect } from "../../components/bits.jsx";
import { DriverPicker, VehiclePicker, ClashConfirm, needsAck } from "../../components/AllotPickers.jsx";

// The vendor master holds ~9,300 cab owners since the partner-app import, so the
// picker searches it on the server instead of loading every row.
const vendorLabel = (v) => `${v.name}${v.rate_per_km ? ` · ₹${v.rate_per_km}/km` : " · no rate on file"}`;
const searchVendors = async (q) => ((await api(`/core/vendors?q=${encodeURIComponent(q)}`)).vendors || [])
  .map((v) => ({ label: v.name, sub: [v.phone, v.city, v.rate_per_km ? `₹${v.rate_per_km}/km` : "no rate on file"].filter(Boolean).join(" · "), id: v.id, vendor: v }));

/**
 * TRIP ACTIONS: allot, dispatch, close.
 *
 * These three lived only on the kanban board, so Booking Management: the
 * screen the desk actually works in: had to send people to a second screen to
 * allot a cab or close a trip, and the driver's duty-slip link existed only on
 * the board. One trip, one place to act on it: both screens now mount the same
 * components, and there is no second copy to drift.
 */
/* ---------------- Assign (2-step: picker → confirm) ---------------- */
export function AssignModal({ trip, onClose, onDone }) {
  // Drivers and cabs come from the server for this trip's dates
  // (components/AllotPickers.jsx): the whole master is searchable and a driver
  // already out that day says so before the allotment, not after.
  const [stepC, setStepC] = useState(1);
  const [picked, setPicked] = useState(null);
  const [vehicle, setVehicle] = useState(null);
  const [ack, setAck] = useState(false);
  const [newDriver, setNewDriver] = useState(null); // {name,phone_number,vehicle_label,home_city,home_state}
  const [addOpen, setAddOpen] = useState(false);

  const choose = (d) => { setPicked(d); setNewDriver(null); setAck(false); setVehicle(null); };
  const clash = needsAck(picked, vehicle);

  if (stepC === 2) return <ConfirmStep trip={trip} driver={picked} vehicle={vehicle} newDriver={newDriver} clashAck={clash && ack} onBack={() => setStepC(1)} onClose={onClose} onDone={onDone} />;

  return (
    <Modal title={<span className="mh"><span className="mh-ic" style={{ background: "#fde5e5", color: "#e4572e" }}>👤+</span> Assign Driver<small>{trip.trip_code} · {trip.guest_name} · {trip.customer?.name?.split(/\s+/).slice(0, 2).join(" ")}</small></span>} onClose={onClose}
      actions={picked && !newDriver ? <>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={clash && !ack} onClick={() => setStepC(2)}>Continue with {picked.name.split(/\s+/)[0]} →</button>
      </> : null}>
      <div className="asec">
        <div className="asec__t">Who is driving</div>
        <DriverPicker kind="corporate_trip" id={trip.id} value={picked?.id || ""} onPick={choose} />
      </div>

      {picked && !newDriver && (
        <div className="asec">
          <div className="asec__t">The cab</div>
          <VehiclePicker kind="corporate_trip" id={trip.id} driverId={picked.id} value={vehicle?.id || ""} onPick={(o) => { setVehicle(o); setAck(false); }} />
          <div className="cmut" style={{ marginTop: 6 }}>No cab picked: the driver's own cab text is used on the slip and the messages, as before.</div>
          <ClashConfirm driver={picked} vehicle={vehicle} ack={ack} onAck={setAck} />
        </div>
      )}

      {addOpen
        ? <AddDriverForm state={trip.state} onCancel={() => setAddOpen(false)} onAdd={(nd) => { setNewDriver(nd); setPicked({ name: nd.name, phone_number: nd.phone_number, vehicle_label: nd.vehicle_label, home_city: nd.home_city, home_state: nd.home_state }); setStepC(2); }} />
        : <button className="asg-add" onClick={() => setAddOpen(true)}>+ Add new driver</button>}
    </Modal>
  );
}

function AddDriverForm({ state, onCancel, onAdd }) {
  const [f, setF] = useState({ name: "", phone_number: "", vehicle_label: "", home_city: "", home_state: state || "" });
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  const ok = f.name && f.phone_number;
  return (
    <div className="asg-newform">
      <div className="asg-newform__t">Add a new driver: saved to the fleet for future trips</div>
      <div className="form-grid">
        <div><label className="field">Name</label><input className="input" value={f.name} onChange={(e) => set("name", e.target.value)} /></div>
        <div><MobileField value={f.phone_number} onChange={(val) => set("phone_number", val)} /></div>
        <div><label className="field">Home city</label><input className="input" value={f.home_city} onChange={(e) => set("home_city", e.target.value)} /></div>
        <div><label className="field">Home state</label><input className="input" value={f.home_state} onChange={(e) => set("home_state", e.target.value)} /></div>
        <div style={{ gridColumn: "1 / -1" }}><label className="field">Vehicle (reg · model)</label><input className="input" value={f.vehicle_label} onChange={(e) => set("vehicle_label", e.target.value)} placeholder="GJ-01-AB-1234 · Toyota Innova Crysta" /></div>
      </div>
      <div className="actions">
        <button className="btn ghost" onClick={onCancel}>Cancel</button>
        <button className="btn" style={{ background: "var(--indigo)" }} disabled={!ok} onClick={() => onAdd(f)}>Add &amp; continue →</button>
      </div>
    </div>
  );
}

/** Pay the vendor, pay the driver, or hold it against a bill still to come. */
const PARTIES = [
  ["driver", "Pay the driver", "straight to the man who drove it"],
  ["vendor", "Pay the vendor", "his cab, his driver: he invoices us"],
  ["to_bill", "To be billed", "nothing goes out until the bill arrives"],
];

function ConfirmStep({ trip, driver, vehicle, newDriver, clashAck, onBack, onClose, onDone }) {
  const { data: q } = useAsync(() => api(`/corporate/clients/${trip.client_id}/quote?service=${encodeURIComponent(trip.service_type || "")}&vehicle_class=${encodeURIComponent(trip.vehicle_class || "")}&state=${encodeURIComponent(trip.state || "")}&distance_km=${trip.est_distance_km || 0}&trip_date=${trip.trip_date || ""}&trip_end_date=${trip.trip_end_date || ""}&rental_package=${encodeURIComponent(trip.rental_package || "")}`), []);
  // QA-2026-11: a driver swap on a running trip records the odometer at the handover
  const swapping = trip.status === "on_trip" && trip.driver_id && (newDriver || Number(driver?.id) !== Number(trip.driver_id));
  const [handoverKm, setHandoverKm] = useState("");
  const [party, setParty] = useState(driver?.vendor_id ? "vendor" : "driver");
  const [vendorId, setVendorId] = useState(driver?.vendor_id ? String(driver.vendor_id) : "");
  // the picked vendor row (with his rates); the driver's own vendor is loaded up front
  const [vendorRow, setVendorRow] = useState(null);
  const [vendorText, setVendorText] = useState("");
  useEffect(() => {
    if (!driver?.vendor_id) return;
    api(`/core/vendors?ids=${driver.vendor_id}`).then((r) => {
      const v = (r.vendors || [])[0];
      if (v) { setVendorRow(v); setVendorText(v.name); }
    }).catch(() => {});
  }, [driver?.vendor_id]);
  const [flat, setFlat] = useState("");            // a lump sum agreed on the phone, overriding the card
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const card = q?.card;
  const clientBilling = q?.quote?.base_fare ?? trip.client_billing;
  // A rental cab is bought as a package (8h/80km or 12h/120km) + extra km + extra
  // hours: not per running km. The "we pay" side becomes that same card, so the
  // payout is a rate the business agreed rather than one flat number.
  const isRental = /rent|local/i.test(trip.service_type || "");
  const is12 = /12|120|slab2/i.test(trip.rental_package || "");

  const supplier = party === "vendor" ? (vendorRow && String(vendorRow.id) === vendorId ? vendorRow : null) : driver;

  /**
   * THE COST SIDE AS A RATE CARD, NOT A LUMP SUM.
   *
   * The client is on ₹22/km with a 250 km minimum and a ₹500 allowance. We buy
   * the same cab at ₹20/km: and the margin lives in that ₹2, not in a total
   * somebody worked out on a phone. Typing one number threw the working away:
   * nobody could answer "what are we paying him per km" a week later, and the
   * gap between the two cards was invisible on the screen where it is decided.
   *
   * Each line is editable and each shows its own difference against the
   * contract, so the bifurcation is the interface.
   */
  const [pay, setPay] = useState({ per_km: "", min_km: "", allow: "", night: "", slab1: "", slab2: "", extra_hr: "" });
  const [saveRates, setSaveRates] = useState(false);

  /**
   * Seed from the supplier's standing rate: ONCE per supplier.
   *
   * Keyed on who is being paid rather than on a boolean, so a re-render (or a
   * hot reload while someone is mid-form) cannot re-run it and wipe figures
   * already typed. Never seeded from the CLIENT's card: a payout equal to what
   * we charge is a zero-margin trip that looks deliberate.
   */
  const supplierKey = party === "vendor" ? `v${vendorId || ""}` : `d${driver?.id || ""}`;
  const seededFor = React.useRef(null);
  useEffect(() => {
    if (!supplier || seededFor.current === supplierKey) return;
    seededFor.current = supplierKey;
    // Masters carry only the per-km (outstation) rates; the rental package slabs
    // live on the trip, so keep whatever was typed there.
    setPay((p) => ({
      ...p,
      per_km: supplier.rate_per_km ?? "",
      min_km: supplier.min_km_day ?? "",
      allow: supplier.driver_allowance ?? "",
      night: supplier.night_charge ?? "",
    }));
    setSaveRates(false);
  }, [supplier, supplierKey]);

  const km = Number(trip.est_distance_km) || 0;
  // A four-day job buys four days of minimum km and four days of allowance:
  // the cost side is per-day for exactly the same reason the client side is.
  const span = useMemo(() => {
    if (!trip.trip_date || !trip.trip_end_date) return { days: 1, nights: 0 };
    const a = new Date(`${String(trip.trip_date).slice(0, 10)}T00:00:00`);
    const b = new Date(`${String(trip.trip_end_date).slice(0, 10)}T00:00:00`);
    if (isNaN(a) || isNaN(b) || b < a) return { days: 1, nights: 0 };
    const days = Math.round((b - a) / 86400000) + 1;
    return { days, nights: days > 1 ? days - 1 : 0 };
  }, [trip.trip_date, trip.trip_end_date]);

  const computed = useMemo(() => {
    const D = span.days;
    if (isRental) {
      // priced on the booked package; extra hours are unknown until Close
      const base = Number(is12 ? pay.slab2 : pay.slab1) || 0;
      if (!base) return null;
      const inclKm = is12 ? 120 : 80;
      const pkgAmount = base * D;
      const exKm = Math.max(0, km - inclKm * D);
      const exKmAmount = Math.round(exKm * (Number(pay.per_km) || 0));
      return { isRental: true, base, inclKm, pkgAmount, exKm, exKmAmount, days: D, amount: pkgAmount + exKmAmount };
    }
    const perKm = Number(pay.per_km) || 0;
    if (!perKm) return null;
    const minKm = (Number(pay.min_km) || 0) * D;
    const chargeable = Math.max(km, minKm);
    const kmAmount = Math.round(chargeable * perKm);
    const allow = (Number(pay.allow) || 0) * D;
    const night = (Number(pay.night) || 0) * (span.nights || (trip.night ? 1 : 0));
    return { chargeable, perKm, minKm, allow, night, kmAmount, days: D, nights: span.nights, amount: kmAmount + allow + night };
  }, [pay, km, trip.night, span, isRental, is12]);

  const supplierLabel = party === "vendor" ? (supplier?.name || "this vendor") : (driver?.name || "this driver");
  // Only offer to write back when the typed terms actually differ from the master
  const RATE_FIELDS = [["per_km", "rate_per_km"], ["min_km", "min_km_day"], ["allow", "driver_allowance"], ["night", "night_charge"]];
  const ratesDiffer = RATE_FIELDS.some(([mine, master]) => String(pay[mine] ?? "") !== String(supplier?.[master] ?? ""));

  const payout = flat !== "" ? Number(flat) : computed?.amount ?? null;
  const margin = payout != null ? clientBilling - payout : null;
  const marginPct = payout != null && clientBilling ? Math.round(((clientBilling - payout) / clientBilling) * 100) : null;

  /** One row of the bifurcation: what the client pays, what we pay, the gap. */
  const LINES = isRental
    ? [
        { key: "slab1", label: "8H / 80 KM", client: card?.slab1 },
        { key: "slab2", label: "12H / 120 KM", client: card?.slab2 },
        { key: "per_km", label: "Extra / km", client: card?.extra_km, suffix: "/km" },
        { key: "extra_hr", label: "Extra / hr", client: card?.extra_hr, suffix: "/hr" },
      ]
    : [
        { key: "per_km", label: "Rate / km", client: card?.extra_km, suffix: "/km" },
        { key: "min_km", label: "Min km / day", client: card?.min_km_day, plain: true },
        { key: "allow", label: "Driver allowance", client: card?.driver_allow },
        { key: "night", label: "Night charge", client: card?.night_charge },
      ];

  const confirm = async () => {
    if (party !== "to_bill" && !payout) return setErr("Set the ₹/km we pay, or enter a flat amount");
    if (party === "vendor" && !vendorId) return setErr("Pick the vendor who is supplying this cab");
    if (swapping && handoverKm === "") return setErr("Enter the odometer reading at the handover");
    setBusy(true); setErr("");
    try {
      const vendorName = party === "vendor" ? (supplier?.name || "Vendor") : "Own fleet";
      const body = newDriver
        ? { new_driver: newDriver, driver_amount: Number(payout) || 0, vendor_name: vendorName }
        : { driver_id: driver.id, driver_amount: Number(payout) || 0, vendor_name: vendorName, vehicle_id: vehicle?.id || undefined };
      // the clash was shown and acknowledged on the previous step
      if (clashAck) body.allow_clash = true;
      if (swapping) body.handover_km = Number(handoverKm);
      const res = await api(`/corporate/trips/${trip.id}/assign`, { method: "POST", body });
      // The terms travel with the trip, so closing re-prices on the ACTUAL km
      // at the rate that was agreed: not at whatever the master says later.
      await api(`/corporate/trips/${trip.id}/payout`, {
        method: "POST",
        body: {
          payout_party: party,
          vendor_id: party === "vendor" ? vendorId : null,
          // extra-km rate is shared by both shapes; the rest are per-shape
          payout_rate_per_km: flat === "" ? pay.per_km || null : null,
          payout_min_km: flat === "" && !isRental ? pay.min_km || null : null,
          payout_allowance: flat === "" && !isRental ? pay.allow || null : null,
          payout_night: flat === "" && !isRental ? pay.night || null : null,
          payout_slab1: flat === "" && isRental ? pay.slab1 || null : null,
          payout_slab2: flat === "" && isRental ? pay.slab2 || null : null,
          payout_extra_hr: flat === "" && isRental ? pay.extra_hr || null : null,
          apply: false,   // the amount is already set by the assign above
        },
      }).catch(() => undefined);
      // "if no vendor rates: add them from here": one tick keeps what was just
      // agreed on the master, so the next trip for this supplier prices itself.
      if (saveRates && supplier?.id && flat === "" && !isRental) {
        const path = party === "vendor" ? `/core/vendors/${supplier.id}` : `/core/drivers/${supplier.id}`;
        await api(path, {
          method: "PATCH",
          body: {
            rate_per_km: pay.per_km || null, min_km_day: pay.min_km || null,
            driver_allowance: pay.allow || null, night_charge: pay.night || null,
          },
        }).catch(() => undefined);   // the dispatch is the point; this must never break it
      }
      onDone(res);
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <Modal title={<span className="mh"><span className="mh-ic" style={{ background: "#fde5e5", color: "#e4572e" }}>👤+</span> Assign Driver<small>{trip.trip_code} · {driver?.name} · {trip.customer?.name?.split(/\s+/).slice(0, 2).join(" ")}</small></span>} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onBack}>← Back</button>
        <button className="btn" style={{ background: "var(--indigo)" }} onClick={confirm} disabled={busy || (party !== "to_bill" && !payout)}>
          {busy ? "Dispatching…" : (payout || party === "to_bill") ? "Confirm & dispatch" : "Set the rate to continue"}
        </button>
      </>}>
      <div className="cf-title">Confirm details before booking</div>
      {swapping && (
        <div className="warn-note" style={{ marginBottom: 10 }}>
          This trip is on the road. The current driver's day is closed at the handover reading and the new driver continues from it.
          <div style={{ marginTop: 6 }}><label className="field">Odometer at handover (km) *</label>
            <input className="input" inputMode="numeric" value={handoverKm} onChange={(e) => setHandoverKm(e.target.value.replace(/[^0-9]/g, ""))} /></div>
        </div>
      )}
      <div className="cf-recap">
        {[["Guest", trip.guest_name], ["Company", trip.customer?.name], ["Pickup", trip.pickup_address], ["Drop", trip.drop_address], ["Reporting", trip.reporting_at || trip.trip_date], ["Driver & cab", `${driver?.name}${driver?.vehicle_label ? " · " + driver.vehicle_label.split(" · ")[0] : ""}`]].map(([k, v]) => (
          <div key={k} className="cf-cell"><div className="cf-k">{k.toUpperCase()}</div><div className="cf-v">{v || "-"}</div></div>
        ))}
      </div>

      {card && (() => {
        const svc = (trip.service_type || "").toLowerCase();
        // Every product is quoted per KM at some point in the conversation, so
        // the ₹/km band is shown for all three: it used to appear only on
        // outstation, which is the one place nobody had to ask.
        const bands = svc.includes("out")
          ? [["RATE / KM", `₹${card.extra_km}`], ["MIN KM/DAY", `${card.min_km_day} km`], ["DRIVER", inr(card.driver_allow)], ["NIGHT", inr(card.night_charge)]]
          : (svc.includes("rent") || svc.includes("local"))
            ? [["8H/80KM", inr(card.slab1)], ["12H/120KM", inr(card.slab2)], ["RATE / KM", `₹${card.extra_km}`], ["EXTRA/HR", `₹${card.extra_hr}`]]
            : [["≤15 KM", inr(card.slab1)], ["15-25 KM", inr(card.slab2)], ["25-50 KM", inr(card.slab3)], ["RATE / KM", `₹${card.extra_km}`]];
        return (
          <div className="cf-card">
            <div className="cf-card__h">Contract rate card · {trip.service_type} · {trip.state} · {trip.vehicle_class}</div>
            <div className="cf-bands">{bands.map(([k, v]) => <div key={k}><span>{k}</span><b>{v}</b></div>)}</div>
            <div className="cf-est">{trip.est_distance_km ? `Est. distance ${trip.est_distance_km} km → ` : ""}contracted client billing <b>{inr(clientBilling)}</b></div>
          </div>
        );
      })()}

      {/* who actually gets the money for this cab */}
      <div className="cf-party">
        {PARTIES.map(([key, label, hint]) => (
          <button key={key} type="button" className={`cf-partybtn ${party === key ? "on" : ""}`} onClick={() => setParty(key)}>
            <b>{label}</b><span>{hint}</span>
          </button>
        ))}
      </div>
      {party === "vendor" && (
        <div style={{ marginBottom: 10 }}>
          <label className="field">Vendor supplying this cab</label>
          <SearchSelect value={vendorText} placeholder="Type the vendor's name, phone or city…"
            options={vendorRow ? [{ label: vendorRow.name, sub: vendorLabel(vendorRow).slice(vendorRow.name.length + 3), id: vendorRow.id, vendor: vendorRow }] : []}
            search={searchVendors}
            onChange={(val) => { setVendorText(val); setVendorId(""); }}
            onPick={(o) => { setVendorText(o.label); setVendorRow(o.vendor); setVendorId(String(o.id)); }} />
        </div>
      )}

      {/* ── the two cards side by side: what we charge, what we pay, the gap ── */}
      {card && flat === "" && !Number(pay.per_km) && !Number(pay.slab1) && !Number(pay.slab2) && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "6px 0 8px" }}>
          <button type="button" className="btn ghost small"
            onClick={() => setPay((p) => isRental
              ? { ...p, slab1: card.slab1 ?? "", slab2: card.slab2 ?? "", per_km: card.extra_km ?? "", extra_hr: card.extra_hr ?? "" }
              : { ...p, per_km: card.extra_km ?? "", min_km: card.min_km_day ?? "", allow: card.driver_allow ?? "", night: card.night_charge ?? "" })}>
            Start from client card →
          </button>
          <span className="cb-ref">{isRental
            ? `copies the client card · then lower each to what the supplier actually gets`
            : `copies ₹${card.extra_km}/km · then lower it to what the supplier actually gets (e.g. 24 → 22)`}</span>
        </div>
      )}
      <div className="bif">
        <div className="bif__row bif__head">
          <span>Terms</span>
          <span>Client pays</span>
          <span>We pay {supplier?.name ? `· ${supplier.name.split(/\s+/).slice(0, 2).join(" ")}` : ""}</span>
          <span>Our margin</span>
        </div>
        {LINES.map((l) => {
          const mine = pay[l.key] === "" ? null : Number(pay[l.key]);
          const theirs = l.client == null ? null : Number(l.client);
          const gap = mine != null && theirs != null ? theirs - mine : null;
          return (
            <div key={l.key} className="bif__row">
              <span className="bif__lbl">{l.label}</span>
              <span className="bif__client">{theirs != null ? (l.plain ? `${theirs} km` : `₹${theirs}${l.suffix || ""}`) : "-"}</span>
              <span>
                <input className="bif__in" inputMode="decimal" value={pay[l.key] ?? ""} disabled={flat !== ""}
                  placeholder="-"
                  onChange={(e) => setPay((s) => ({ ...s, [l.key]: e.target.value.replace(/[^0-9.]/g, "") }))} />
              </span>
              <span className={`bif__gap ${gap != null && gap < 0 ? "neg" : ""}`}>
                {gap == null ? "-" : l.plain ? (gap === 0 ? "same" : `${gap > 0 ? "+" : ""}${gap} km`) : `${gap > 0 ? "+" : ""}₹${gap}${l.suffix || ""}`}
              </span>
            </div>
          );
        })}
      </div>

      {computed && flat === "" && computed.isRental && (
        <div className="cf-calc">
          {computed.days > 1 && <b>{computed.days} days: </b>}
          {is12 ? "12h/120km" : "8h/80km"} package {inr(computed.pkgAmount)}
          {computed.exKmAmount ? ` + ${computed.exKm} extra km × ₹${pay.per_km} = ${inr(computed.exKmAmount)}` : ""}
          <div>Extra hours (and any further km) are added on the ACTUAL time when the trip closes, at these same terms.</div>
        </div>
      )}
      {computed && flat === "" && !computed.isRental && (
        <div className="cf-calc">
          {computed.days > 1 && <b>{computed.days} days · {computed.nights} nights: </b>}
          {computed.chargeable} km{km < computed.minKm ? ` (minimum ${pay.min_km}/day × ${computed.days})` : ""} × ₹{computed.perKm} = {inr(computed.kmAmount)}
          {computed.allow ? ` + ${inr(computed.allow)} allowance${computed.days > 1 ? ` (× ${computed.days} days)` : ""}` : ""}
          {computed.night ? ` + ${inr(computed.night)} night${computed.nights > 1 ? `s (× ${computed.nights})` : ""}` : ""}
          <div>Re-priced on the ACTUAL km when the trip closes, at these same terms.</div>
        </div>
      )}
      {!computed && flat === "" && (
        <div className="cf-calc warn">
          {isRental
            ? `No package rate for ${supplierLabel} yet: type the 8H/12H package in the “we pay” column above,`
            : `No ₹/km on file for ${supplierLabel} yet: type it in the “we pay” column above,`}
          {" "}or enter a flat amount below if this job was agreed as a lump sum.
        </div>
      )}

      {/* A rate typed here is a rate the business has just agreed. Offer to keep
          it on the master so the NEXT trip prices itself: the alternative is
          retyping the same ₹/km every week and drifting a rupee at a time. */}
      {!isRental && supplier?.id && flat === "" && Number(pay.per_km) > 0 && ratesDiffer && (
        <label className="cf-saverate">
          <input type="checkbox" checked={saveRates} onChange={(e) => setSaveRates(e.target.checked)} />
          <span>
            {supplier.rate_per_km ? "Update" : "Save"} these rates on <b>{supplierLabel}</b>'s master
            {supplier.rate_per_km ? ` (now ₹${supplier.rate_per_km}/km)` : ": every future trip then prices itself"}
          </span>
        </label>
      )}

      <div className="cf-pay">
        <div style={{ flex: 1 }}>
          <label className="field">Flat amount instead (₹) <span className="cb-ref">(only if the job was agreed as a lump sum)</span></label>
          <input className="input" inputMode="numeric" value={flat}
            onChange={(e) => setFlat(e.target.value.replace(/[^0-9]/g, ""))}
            placeholder={party === "to_bill" ? "leave blank until the bill arrives" : "leave blank to use the rate above"} />
        </div>
        <div className="cf-money"><span>Client billing</span><b>{inr(clientBilling)}</b></div>
        <div className="cf-money"><span>We pay</span><b>{payout != null ? inr(payout) : "-"}</b></div>
        <div className={`cf-money ${margin != null && margin < 0 ? "neg" : "pos"}`}>
          <span>Est. margin{marginPct != null ? ` · ${marginPct}%` : ""}</span>
          <b>{margin != null ? inr(margin) : "-"}</b>
        </div>
        <div className="cb-ref" style={{ marginTop: 4, fontSize: 11 }}>
          Estimate only: the final margin is set from the actual invoice &amp; the actual driver payment, and can be adjusted later in the Margin Register.
        </div>
      </div>

      <div className="cf-pdf">📄 On confirm, a trip-confirmation PDF is generated and shared to <b>{trip.guest_name}</b>{trip.guest_email ? ` (${trip.guest_email})` : ""} &amp; the travel desk via <b>WhatsApp + Email</b>, and the driver gets the duty-slip link.</div>
      {err && <div className="error-note" style={{ marginTop: 10 }}>{err}</div>}
    </Modal>
  );
}

/* ---------------- Dispatch success ---------------- */
export function DispatchModal({ trip, res, onClose }) {
  const [pdfErr, setPdfErr] = useState("");
  const notes = res?.notifications || [];
  const wa = notes.filter((n) => n.channel === "whatsapp");
  const em = notes.filter((n) => n.channel === "email");
  const t = res?.trip || trip;
  const payout = t.vendor_cost, bill = t.client_billing, margin = bill - payout;
  return (
    <Modal title={<span className="mh"><span className="mh-ic" style={{ background: "#dcf5ec", color: "#0b8f80" }}>✓</span> Driver assigned · trip dispatched</span>} onClose={onClose}
      actions={<><button className="btn" style={{ background: "var(--indigo)" }} onClick={onClose}>Done</button></>}>
      <div className="dsp-ok">✓ <b>{t.driver_name}</b> · {t.vehicle_label}</div>

      {wa.length > 0 && <>
        <div className="dsp-lbl">Auto-sent via official WhatsApp API</div>
        {wa.map((n) => <div key={n.id} className="dsp-row"><span className="dsp-ic wa">✔</span><div><b>{roleLabel(n.recipient_role)} · {n.recipient_name}</b><div className="ds-muted">{n.recipient_contact}</div></div><span className="pill ok">{n.status}</span></div>)}
      </>}
      {em.length > 0 && <>
        <div className="dsp-lbl">Also emailed · PDF confirmation attached</div>
        {em.map((n) => <div key={n.id} className="dsp-row"><span className="dsp-ic em">✉</span><div><b>{roleLabel(n.recipient_role)} · {n.recipient_name}</b><div className="ds-muted">{n.recipient_contact}</div></div><span className="pill info">{n.status}</span></div>)}
      </>}

      {/* This used to be a filename with nothing behind it. It is now the real
          document, and it lists the addresses and mobile numbers it went to. */}
      <div className="dsp-pdf">
        <span className="dsp-pdf__ic">📄</span>
        <div>
          <b>{t.trip_code}-confirmation.pdf</b>
          <div className="ds-muted">{wa.length + em.length} recipient{wa.length + em.length === 1 ? "" : "s"} named inside</div>
        </div>
        <button className="btn small" style={{ background: "#4f46e5", marginLeft: "auto" }}
          onClick={() => openPdf(`/corporate/trips/${t.id}/confirmation.pdf`).catch((e) => setPdfErr(e.message))}>
          Open PDF ↗
        </button>
      </div>
      {pdfErr && <div className="error-note" style={{ marginTop: 8 }}>{pdfErr}</div>}

      <div className="dsp-money">
        <div><span>Driver payout</span><b>{inr(payout)}</b></div>
        <div><span>Client billing</span><b>{inr(bill)}</b></div>
        <div className="good"><span>Margin</span><b>{inr(margin)}</b></div>
      </div>

      <div className="dsp-slip">
        <div><b>Driver duty-slip link sent</b><div className="ds-muted">{res?.slip_display || `${window.location.host}/d/${t.slip_code}`}</div></div>
        <a className="btn" style={{ background: "#4f46e5" }} href={`/d/${t.slip_code}`} target="_blank" rel="noreferrer">Preview driver's web slip ↗</a>
      </div>
    </Modal>
  );
}
const roleLabel = (r) => (r === "travel_desk" ? "Travel desk" : r === "guest" ? "Guest" : "Driver");

/**
 * Rental money, one place for both sides at Close.
 *
 * Base package × days + extra km beyond the package × per-km + extra hours
 * beyond the package × per-hour. `card` is a client cell (slab1/slab2/extra_km/
 * extra_hr) or a payout rate ({slab1, slab2, rate_per_km, extra_hr}); the field
 * names line up so the same helper prices both.
 */
function rentalMoney({ slab1, slab2, extra_km, extra_hr }, { is12, days, km, hours }) {
  const D = Math.max(1, Number(days) || 1);
  const base = (is12 ? Number(slab2) : Number(slab1)) || 0;
  if (!base) return null;
  const inclKm = is12 ? 120 : 80, inclHr = is12 ? 12 : 8;
  const pkg = base * D;
  const exKm = Math.max(0, (Number(km) || 0) - inclKm * D);
  const exKmAmt = Math.round(exKm * (Number(extra_km) || 0));
  const exHr = Math.max(0, (Number(hours) || 0) - inclHr * D);
  const exHrAmt = Math.round(exHr * (Number(extra_hr) || 0));
  return { base, pkg, exKm, exKmAmt, exHr, exHrAmt, days: D, amount: pkg + exKmAmt + exHrAmt };
}

/* ---------------- Close trip ---------------- */
/**
 * CLOSING IS A CHECK, NOT A FORM.
 *
 * Whoever closes a trip is answering one question: is what the driver typed
 * what actually happened. That is impossible against a list of filenames, so
 * the odometer photographs, the guest's signature and the places the duty
 * started and ended are all on this screen beside the numbers they support.
 */
export function CloseTripModal({ trip, onClose, onDone }) {
  const { data, reload } = useAsync(() => api(`/corporate/trips/${trip.id}`), []);
  const t = data?.trip || trip;
  const [upBusy, setUpBusy] = useState("");   // which receipt kind is uploading
  const [upErr, setUpErr] = useState("");
  const receiptOf = (kind) => (data?.media || []).find((m) => m.kind === kind && m.data_url);
  const attachReceipt = (kind, file) => {
    if (!file) return;
    if (!/^image\//.test(file.type)) return setUpErr("Attach an image (photo/scan) of the receipt");
    if (file.size > 6 * 1024 * 1024) return setUpErr("Image too large: keep it under ~6 MB");
    setUpErr(""); setUpBusy(kind);
    const fr = new FileReader();
    fr.onload = async () => {
      try {
        await api(`/corporate/trips/${trip.id}/slip-media`, { method: "POST", body: { kind, data_url: fr.result } });
        reload();
      } catch (e) { setUpErr(e.message); }
      setUpBusy("");
    };
    fr.onerror = () => { setUpErr("Could not read that file"); setUpBusy(""); };
    fr.readAsDataURL(file);
  };
  const removeReceipt = async (id) => {
    setUpBusy("del"); setUpErr("");
    try { await api(`/corporate/trips/${trip.id}/slip-media/${id}`, { method: "DELETE" }); reload(); }
    catch (e) { setUpErr(e.message); }
    setUpBusy("");
  };
  const [startKm, setStartKm] = useState("");
  const [endKm, setEndKm] = useState("");
  const [garageKm, setGarageKm] = useState("");
  const [actualHours, setActualHours] = useState("");
  const [toll, setToll] = useState("");
  const [parking, setParking] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  React.useEffect(() => {
    if (data?.trip) {
      const x = data.trip;
      setStartKm(x.start_km ?? ""); setEndKm(x.end_km ?? "");
      setGarageKm(x.garage_km ?? ""); setActualHours(x.actual_hours ?? "");
      setToll(x.toll ?? ""); setParking(x.parking ?? "");
    }
  }, [data]);

  // A rental cab is billed on hours as well as km, so both sides re-price on the
  // ACTUAL time entered here: beyond the booked package's inclusions.
  const svcRental = /rent|local/i.test(t.service_type || "");
  const is12 = /12|120|slab2/i.test(t.rental_package || "");
  const days = React.useMemo(() => {
    if (!t.trip_date || !t.trip_end_date) return 1;
    const a = new Date(`${String(t.trip_date).slice(0, 10)}T00:00:00`);
    const b = new Date(`${String(t.trip_end_date).slice(0, 10)}T00:00:00`);
    if (isNaN(a) || isNaN(b) || b < a) return 1;
    return Math.round((b - a) / 86400000) + 1;
  }, [t.trip_date, t.trip_end_date]);

  const guestKm = startKm !== "" && endKm !== "" ? Math.max(0, Number(endKm) - Number(startKm)) : (t.distance_km ?? null);
  const garage = Number(garageKm) || 0;
  const totalKm = (guestKm || 0) + garage;

  // live final CLIENT billing: rental re-prices on actual km + hours (garage km
  // is ours, never billed), everything else keeps the backend's base slab.
  const clientCard = data?.card;
  const finalBill = React.useMemo(() => {
    const extras = (Number(toll) || 0) + (Number(parking) || 0) + (t.other_charges || 0);
    if (svcRental && clientCard) {
      const m = rentalMoney(clientCard, { is12, days, km: guestKm || 0, hours: Number(actualHours) || 0 });
      if (m) return m.amount + extras;
    }
    return (data?.quote?.base_fare ?? t.client_billing ?? 0) + extras;
  }, [svcRental, clientCard, is12, days, guestKm, actualHours, toll, parking, t.other_charges, data, t.client_billing]);

  // What the supplier will be paid, worked out by the same engine as the client
  // side rather than typed from memory: rental on the package + extras, others
  // per km.
  const rate = data?.payout?.rate;
  const payout = React.useMemo(() => {
    if (svcRental) {
      const m = rentalMoney(
        { slab1: rate?.slab1, slab2: rate?.slab2, extra_km: rate?.rate_per_km, extra_hr: rate?.extra_hr },
        { is12, days, km: totalKm, hours: Number(actualHours) || 0 }
      );
      return m ? { rental: true, ...m } : null;
    }
    const perKm = Number(rate?.rate_per_km) || 0;
    if (!perKm) return null;
    const chargeable = Math.max(totalKm, Number(rate.min_km_day) || 0);
    return {
      chargeable,
      amount: Math.round(chargeable * perKm) + (Number(rate.driver_allowance) || 0),
      perKm, minKm: Number(rate.min_km_day) || 0, allow: Number(rate.driver_allowance) || 0,
    };
  }, [rate, totalKm, svcRental, is12, days, actualHours]);

  const shots = (data?.media || []).filter((m) => m.data_url && m.kind !== "signature");
  const sign = (data?.media || []).find((m) => m.kind === "signature" && m.data_url);
  const loc = data?.locations || {};

  const submit = async () => {
    setBusy(true); setErr("");
    try {
      await api(`/corporate/trips/${trip.id}/close`, {
        method: "POST",
        body: {
          start_km: Number(startKm), end_km: Number(endKm),
          garage_km: garageKm === "" ? null : Number(garageKm),
          actual_hours: actualHours === "" ? null : Number(actualHours),
          toll: Number(toll) || 0, parking: Number(parking) || 0, notes,
        },
      });
      onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <Modal title={<span className="mh"><span className="mh-ic" style={{ background: "#efe7fb", color: "#7c3aed" }}>☑</span> Close Trip<small>{t.trip_code} · {t.guest_name} · {t.customer?.name?.split(/\s+/).slice(0, 2).join(" ")}</small></span>} onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
        <button className="btn" style={{ background: "#7c3aed" }} onClick={submit} disabled={busy}>{busy ? "Completing…" : "Confirm & complete trip"}</button>
      </>}>
      {t.slip_submitted_at
        ? <div className="ob-ok" style={{ marginBottom: 14 }}>✓ Duty slip signed by rider · {t.slip_signed_by}: synced from the driver's phone</div>
        : <div className="ds-note warn" style={{ marginBottom: 14 }}>Rider hasn't submitted the web slip yet: you can still close manually.</div>}

      {/* where the duty actually began and ended, in words */}
      {(loc.start || loc.end) && (
        <div className="cl-locs">
          {[["Started", loc.start], ["Ended", loc.end]].map(([label, l]) => l && (
            <a key={label} className="cl-loc" href={l.google_url} target="_blank" rel="noreferrer">
              {l.tile_url && <img src={l.tile_url} alt="" loading="lazy" />}
              <div>
                <span>{label}</span>
                <b>{l.address || l.coords}</b>
                <em>{l.coords} ↗</em>
              </div>
            </a>
          ))}
        </div>
      )}

      <div className="ob-label">Trip meter &amp; charges</div>
      <div className="form-grid">
        <div><label className="field">KM start</label><input className="input" inputMode="numeric" value={startKm} onChange={(e) => setStartKm(e.target.value.replace(/[^0-9]/g, ""))} /></div>
        <div><label className="field">KM end</label><input className="input" inputMode="numeric" value={endKm} onChange={(e) => setEndKm(e.target.value.replace(/[^0-9]/g, ""))} /></div>
        {/* the running before the guest gets in and after they get out: ours to
            pay for, and it was on no document anywhere */}
        <div>
          <label className="field">Garage KM <span className="cb-ref">(yard → pickup → yard)</span></label>
          <input className="input" inputMode="numeric" value={garageKm} onChange={(e) => setGarageKm(e.target.value.replace(/[^0-9]/g, ""))} placeholder="0" />
        </div>
        {/* Rental is billed on hours as well as km: the actual time out re-prices
            both the client bill and the payout beyond the package. */}
        <div>
          <label className="field">Actual hours {svcRental ? <span className="cb-ref">(package is {is12 ? "12h" : "8h"}{days > 1 ? ` × ${days} days` : ""})</span> : <span className="cb-ref">(optional)</span>}</label>
          <input className="input" inputMode="decimal" value={actualHours} onChange={(e) => setActualHours(e.target.value.replace(/[^0-9.]/g, ""))} placeholder={svcRental ? (is12 ? "12" : "8") : "-"} />
        </div>
        <div><label className="field">Toll (₹)</label><input className="input" inputMode="numeric" value={toll} onChange={(e) => setToll(e.target.value.replace(/[^0-9]/g, ""))} /></div>
        <div><label className="field">Parking (₹)</label><input className="input" inputMode="numeric" value={parking} onChange={(e) => setParking(e.target.value.replace(/[^0-9]/g, ""))} /></div>
      </div>

      {/* No receipt, no charge: a toll/parking/other amount only reaches the bill
          if its receipt is on file. Let the office attach one here when the
          driver didn't photograph it. */}
      {[["Toll", "toll_receipt", Number(toll) > 0], ["Parking", "parking_receipt", Number(parking) > 0], ["Other charges", "other_receipt", Number(t.other_charges) > 0]]
        .some(([, , show]) => show) && (
        <div className="cl-receipts" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
          {[["Toll", "toll_receipt", Number(toll) > 0], ["Parking", "parking_receipt", Number(parking) > 0], ["Other charges", "other_receipt", Number(t.other_charges) > 0]]
            .filter(([, , show]) => show).map(([label, kind]) => {
              const r = receiptOf(kind);
              return (
                <div key={kind} style={{ display: "flex", alignItems: "center", gap: 8, border: "1px solid var(--rule)", borderRadius: 10, padding: "6px 10px", background: r ? "var(--teal-wash)" : "#fff" }}>
                  <span style={{ fontWeight: 700, fontSize: 12 }}>{label} receipt</span>
                  {r ? (
                    <>
                      <a href={r.data_url} target="_blank" rel="noreferrer" style={{ fontSize: 12, color: "var(--teal-dark)", fontWeight: 700 }}>✓ on file ↗</a>
                      <button type="button" className="btn ghost small" disabled={upBusy === "del"} onClick={() => removeReceipt(r.id)}>Remove</button>
                    </>
                  ) : (
                    <label className="btn ghost small" style={{ cursor: "pointer", margin: 0 }}>
                      {upBusy === kind ? "Uploading…" : "Attach receipt"}
                      <input type="file" accept="image/*" style={{ display: "none" }}
                        onChange={(e) => { attachReceipt(kind, e.target.files?.[0]); e.target.value = ""; }} />
                    </label>
                  )}
                </div>
              );
            })}
        </div>
      )}
      {upErr && <div className="error-note" style={{ marginTop: 8 }}>{upErr}</div>}

      {/* the photographs, not a checklist of their names */}
      {shots.length > 0 && (
        <>
          <div className="ob-label" style={{ marginTop: 14 }}>From the driver's phone</div>
          <div className="cl-shots">
            {shots.map((m) => (
              <a key={m.id} className="cl-shot" href={m.data_url} target="_blank" rel="noreferrer">
                <img src={m.data_url} alt={m.kind} />
                <span>{m.kind.replace(/_/g, " ")}{m.label ? ` · ${m.label}` : ""}</span>
              </a>
            ))}
          </div>
        </>
      )}

      {sign && (
        <>
          <div className="ob-label" style={{ marginTop: 12 }}>Guest's signature</div>
          <div className="cl-sign">
            <img src={sign.data_url} alt="guest signature" />
            <div className="cb-ref">{t.slip_signed_by || t.guest_name}{t.slip_submitted_at ? ` · ${new Date(t.slip_submitted_at).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}` : ""}</div>
          </div>
        </>
      )}
      {!sign && t.auth_method === "otp" && <div className="ds-note" style={{ marginTop: 10 }}>Authorised by OTP to the guest's mobile: no signature was taken.</div>}

      <div className="ob-label" style={{ marginTop: 14 }}>Notes / remarks</div>
      <textarea className="input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Waiting time, route change, guest remarks, anything to flag for Finance…" />

      <div className="close-totals">
        <div><span>GUEST RUN</span><b>{guestKm != null ? `${guestKm} km` : "-"}</b></div>
        {Number(garageKm) > 0 && <div><span>+ GARAGE</span><b>{garageKm} km</b></div>}
        <div><span>TOTAL RUN</span><b>{totalKm} km</b></div>
        <div className="hl"><span>FINAL CLIENT BILLING</span><b>{inr(finalBill)}</b></div>
      </div>

      <div className="cl-payout">
        {payout && payout.rental ? (
          <>
            <div><span>Payout to {data.payout.label || "the supplier"}</span><b>{inr(payout.amount)}</b></div>
            <div className="cb-ref">
              {is12 ? "12h/120km" : "8h/80km"} package {inr(payout.pkg)}
              {payout.exKmAmt ? ` + ${payout.exKm} extra km ${inr(payout.exKmAmt)}` : ""}
              {payout.exHrAmt ? ` + ${payout.exHr} extra hr ${inr(payout.exHrAmt)}` : ""}: recalculated when you close
            </div>
          </>
        ) : payout ? (
          <>
            <div><span>Payout to {data.payout.label || "the supplier"}</span><b>{inr(payout.amount)}</b></div>
            <div className="cb-ref">
              {payout.chargeable} km{totalKm < payout.minKm ? ` (minimum ${payout.minKm})` : ""} × ₹{payout.perKm}
              {payout.allow ? ` + ${inr(payout.allow)} allowance` : ""}: recalculated when you close
            </div>
          </>
        ) : (
          <>
            <div><span>Payout to {data?.payout?.label || "the supplier"}</span><b>{inr(t.vendor_cost)}</b></div>
            <div className="cb-ref">
              No ₹/km on file for {data?.payout?.party === "vendor" ? "this vendor" : "this driver"}: the figure agreed at allotment stands.
              {data?.payout?.unlinked ? " This vendor is free text, not a row in the Vendor Master." : ""}
            </div>
          </>
        )}
      </div>
      {err && <div className="error-note" style={{ marginTop: 10 }}>{err}</div>}
    </Modal>
  );
}

