import React, { useState } from "react";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { GovKpis, GovHead, GovAddModal, Pill, dmy, Meter, MasterLink } from "./govui.jsx";

const TABS = ["All Vehicles", "Available", "On Trip", "Under Maintenance", "Expiring Documents"];

export default function GovVehicles() {
  // the signed-in company: a new vehicle's city defaults to the company's own city
  const me = useAsync(() => api("/me"), []);
  const [status, setStatus] = useState("All Vehicles");
  const [city, setCity] = useState("All");
  const [q, setQ] = useState("");
  // "Give fil for vender wise, vehicle wise and All": vendor is its own filter,
  // because the question the desk asks is "what is Nileshbhai running for us?"
  const [vendorF, setVendorF] = useState("All");
  const [adding, setAdding] = useState(false);
  const { loading, data, error, reload } = useAsync(
    () => api(`/gov/vehicles?status=${encodeURIComponent(status)}&city=${encodeURIComponent(city)}&q=${encodeURIComponent(q)}`),
    [status, city, q]
  );
  const refs = useAsync(async () => ({
    // the vendors on government work (the master also holds ~9,300 imported cab owners)
    vendors: (await api("/gov/vendors")).vendors,
    classes: (await api("/core/vehicle-classes")).classes,
  }), []);
  const shown = (data?.vehicles || []).filter((v) => vendorF === "All" || v.vendor === vendorF);

  return (
    <div className="gov">
      <GovHead
        crumb="Government Contracts › Vehicle Management"
        title="Vehicle Management"
        hint="the cabs deployed on your government contracts, one card per cab, with their statutory documents. A new cab is saved to the Vehicle Master and, when you pick a contract, deployed on it."
        sub="Fleet & statutory documents: status is derived from insurance, permit, fitness and PUC dates"
        actions={<><MasterLink to="/core/vehicles">Vehicle Master</MasterLink><button className="btn" onClick={() => setAdding(true)}>+ New vehicle</button></>}
      />
      <div className="gconsumer">
        Registration, class, ownership and all four statutory expiry dates are read from the
        <b> Vehicle Master</b>: correct them there and every workspace sees it at once.
        Only the KM limit and the contract belong to this deployment.
      </div>
      {error && <div className="error-note">{error}</div>}
      {data && <GovKpis items={data.kpis} onPick={(k) => setStatus(k.status)} />}

      <div className="gchips">
        {TABS.map((t) => (
          <button key={t} className={`gchip${t === status ? " gchip--on" : ""}`} onClick={() => setStatus(t)}>{t}</button>
        ))}
      </div>
      <div className="gchips">
        {["All", ...(data?.cities || [])].map((c) => (
          <button key={c} className={`gchip gchip--city${c === city ? " gchip--on" : ""}`} onClick={() => setCity(c)}>{c}</button>
        ))}
        <input className="input" style={{ marginLeft: "auto", maxWidth: 280 }} placeholder="Search reg, model, vendor…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="gchips">
        <span className="gchip-lbl">Vendor</span>
        {["All", ...[...new Set((data?.vehicles || []).map((v) => v.vendor).filter((x) => x && x !== "-"))].sort()].map((vn) => (
          <button key={vn} className={`gchip${vn === vendorF ? " gchip--on" : ""}`} onClick={() => setVendorF(vn)}>{vn}</button>
        ))}
      </div>

      {loading ? <div className="empty">Loading vehicles…</div> : (
        <div className="gcards">
          {shown.map((v) => (
            <div key={v.id} className="gcard2">
              <div className="gcard2__banner" style={{ background: v.compliance.state === "bad" ? "var(--bad)" : "var(--navy)" }}>
                <span className="mono">{v.registration_number}</span>
                <Pill>{v.computedStatus}</Pill>
              </div>
              <div className="gcard2__meta">
                <span>Model<b>{v.vehicle_class} · {v.brand_model}</b></span>
                <span>Ownership<b>{v.ownership === "own" ? "Own" : "Vendor"}</b></span>
                <span>Vendor<b>{v.vendor}</b></span>
                <span>Client<b>{v.client}</b></span>
                <span>Contract<b className="mono">{v.contractNo || "-"}</b></span>
                <span>Driver<b>{v.driver}</b></span>
                <span>Seats<b>{v.seats || "-"}</b></span>
              </div>
              {/* QA-2026-11b: one card per cab; its other contracts are named, not repeated as cards */}
              {v.otherContracts && v.otherContracts.length > 0 && (
                <div className="gmuted" style={{ fontSize: 12, padding: "0 14px 6px" }}>Also served: {v.otherContracts.join(", ")}</div>
              )}
              <div className="gcard2__util">
                <div className="gcard2__utilrow"><span>{v.trips_count} trips</span><span className="mono">{(v.km_limit || 0).toLocaleString("en-IN")} km/mo</span></div>
                <Meter pct={Math.min(100, v.trips_count / 2.5)} />
              </div>
              <div className="gdoclist">
                {v.compliance.docs.map((d) => (
                  <span key={d.key} className={`gdocchip ${d.days == null ? "" : d.days < 0 ? "gdocchip--bad" : d.days <= 30 ? "gdocchip--warn" : "gdocchip--ok"}`}>
                    {d.key}<b>{d.days == null ? "-" : d.days < 0 ? "expired" : dmy(d.date)}</b>
                  </span>
                ))}
              </div>
            </div>
          ))}
          {!shown.length && <div className="empty">No vehicles match.</div>}
        </div>
      )}

      {adding && (
        <GovAddModal
          title="New vehicle"
          sub="Saved to the Vehicle Master: the registry every workspace reads"
          fields={[
            ["registration_number", "Registration No.", "text", true],
            ["vehicle_class", "Category", "select", false, ((refs.data?.classes) || []).map((c) => c.name)],
            ["brand_model", "Model", "text"],
            ["seats", "Seats", "text"],
            ["ownership", "Ownership", "select", false, [["owned", "Own"], ["vendor", "Vendor"]]],
            ["vendor_id", "Vendor", "select", false, [["", "- In-house -"], ...((refs.data?.vendors) || []).map((v) => [v.id, v.name])]],
            ["home_city", "City", "text"],
            ["insurance_expiry", "Insurance expiry", "date"],
            ["permit_expiry", "Permit expiry", "date"],
            ["fitness_expiry", "Fitness expiry", "date"],
            ["puc_expiry", "PUC expiry", "date"],
            ["contract_id", "Deploy on contract", "select", false, [["", "- Not yet -"], ...((data?.contractOptions) || []).map((c) => [c.id, c.label])]],
          ]}
          initial={{ ownership: "vendor", vendor_id: "", home_city: me.data?.tenant?.city || "", vehicle_class: "", contract_id: "" }}
          onClose={() => setAdding(false)}
          onSaved={async (f) => {
            const picked = ((refs.data?.vendors) || []).find((v) => String(v.id) === String(f.vendor_id));
            // QA-2026-11b: the Vehicle Master refuses a registration it already holds. When a
            // contract is picked, that is not an error here: the existing cab is deployed on the
            // contract instead of being added a second time.
            const { contract_id, ...master } = f;
            let res = null;
            try {
              res = await api("/core/vehicles", { method: "POST", body: { ...master, vendor_id: f.vendor_id || null, vendor: picked ? picked.name : "In-house" } });
            } catch (e) {
              if (!(contract_id && /already in the master/i.test(e.message))) throw e;
            }
            // a vendor's first cab becomes his default: nothing to choose between yet
            if (picked && !picked.default_vehicle_id && res?.vehicle?.id) {
              await api(`/core/vendors/${picked.id}`, { method: "PATCH", body: { default_vehicle_id: res.vehicle.id } }).catch(() => {});
            }
            if (contract_id) {
              await api("/gov/vehicles", { method: "POST", body: { ...(res?.vehicle?.id ? { vehicle_id: res.vehicle.id } : { registration_number: f.registration_number }), contract_id } });
            }
            setAdding(false); reload();
          }}
        />
      )}
    </div>
  );
}
