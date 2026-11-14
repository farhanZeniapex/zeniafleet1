import React, { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { GovKpis, GovHead, GovCard, GovTable, GovAddModal, Pill, inr, inrShort, MasterLink } from "./govui.jsx";

const VENDOR_TYPES = ["cab_supplier", "driver_supplier", "garage", "parts", "fuel", "insurance", "other"];

export default function GovVendors() {
  const nav = useNavigate();
  const [duesOnly, setDuesOnly] = useState(false);
  const [q, setQ] = useState("");
  const [cityF, setCityF] = useState("All");
  const [adding, setAdding] = useState(false);
  const [toast, setToast] = useState("");
  const { loading, data, error, reload } = useAsync(() => api(`/gov/vendors${duesOnly ? "?dues=1" : ""}`), [duesOnly]);
  const confirmedRef = useRef(""); // QA-2026-11b: the same-name question is asked once per name

  const cities = useMemo(
    () => [...new Set((data?.vendors || []).map((v) => v.city).filter(Boolean))].sort(),
    [data]
  );
  const rows = useMemo(() => {
    let list = data?.vendors || [];
    if (cityF !== "All") list = list.filter((v) => v.city === cityF);
    if (q.trim()) {
      const s = q.toLowerCase();
      list = list.filter((v) => [v.name, v.phone, v.city, v.default_vehicle, v.clients].filter(Boolean).some((x) => String(x).toLowerCase().includes(s)));
    }
    return list;
  }, [data, cityF, q]);

  const say = (m) => { setToast(m); setTimeout(() => setToast((t) => (t === m ? "" : t)), 3000); };

  if (loading) return <div className="empty">Loading vendors…</div>;
  if (error) return <div className="error-note">{error}</div>;

  return (
    <div className="gov">
      <GovHead
        crumb="Government Contracts › Vendor Management"
        title="Vendor Management"
        hint="the cab owners and suppliers who work your government contracts. A vendor is added once, in the Vendor Master; this screen checks for an existing one before it saves."
        sub="Sub-vendors & owner-drivers supplying vehicles onto GeM contracts"
        actions={
          <>
            <button className={`btn ${duesOnly ? "" : "ghost"}`} onClick={() => setDuesOnly(!duesOnly)}>
              {duesOnly ? "Showing dues only" : "Show dues only"}
            </button>
            <button className="btn" onClick={() => setAdding(true)}>+ New vendor</button>
          </>
        }
      />
      <div className="gconsumer">
        Vendors are read from the <b>Vendor Master</b> in Enterprise Core: the same registry
        Fleet Ops and Corporate reconciliation use. Adding one here writes to that master, so
        there is never a second copy. Payouts and dues are computed from the reconciliation
        ledger, not stored here. <MasterLink to="/core/vendors">Vendor Master</MasterLink>
      </div>
      {toast && <div className="gtoast">{toast}</div>}
      <GovKpis items={data.kpis} />

      {/* vendor-wise / vehicle-wise / city filtering: the doc asked for all three */}
      <div className="gchips">
        {["All", ...cities].map((c) => (
          <button key={c} className={`gchip gchip--city${c === cityF ? " gchip--on" : ""}`} onClick={() => setCityF(c)}>{c}</button>
        ))}
        <input className="input" style={{ marginLeft: "auto", maxWidth: 300 }}
          placeholder="Search vendor, phone, cab no., client…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      <GovCard
        title={duesOnly ? "Vendors with pending dues" : "Vendor directory & payments"}
        sub={`${rows.length} of ${data.vendors.length} · click a vendor to open his full record: cabs, drivers, documents and ledger`}
      >
        <GovTable
          cols={["Vendor", "Phone", "Location", "Default cab", "Govt clients", { label: "Fleet", num: true }, { label: "Payout / mo", num: true }, "Pay date", { label: "Pending due", num: true }, "Status"]}
          rows={rows.map((v) => ({
            __row: v.id,
            cells: [
              <>
                <b>{v.name}</b>
                <div className="gmuted">
                  {v.is_driver ? <span className="gcum">Vendor cum Driver</span> : v.vendor_type} · {v.language || "-"}
                </div>
              </>,
              <span className="mono">{v.phone || "-"}</span>,
              v.city || "-",
              v.default_vehicle ? <span className="mono">{v.default_vehicle}</span> : <span className="gmuted">not set</span>,
              v.clients,
              v.fleetCount,
              inr(v.monthly_payout),
              <span className="mono">{v.pay_day || "-"}</span>,
              <span className={Number(v.pending_due) > 0 ? "gwarn" : "gok"}>{inrShort(v.pending_due)}</span>,
              <Pill>{v.payStatus}</Pill>,
            ],
          }))}
          onRow={(id) => nav(`/core/vendors?ws=gov_contracts&open=${id}`)}
          empty="No vendors match."
        />
      </GovCard>

      {adding && (
        <GovAddModal
          title="New vendor"
          sub="Saved to the Vendor Master: Fleet Ops and Corporate reconciliation see him at once"
          endpoint="/core/vendors"
          fields={[
            ["name", "Vendor name", "text", true],
            ["phone", "Mobile No · 10 DIGIT only", "mobile"],
            ["vendor_type", "Type", "select", false, VENDOR_TYPES],
            ["city", "City", "text"],
            ["gstin", "GSTIN", "text"],
            ["pan", "PAN", "text"],
            ["bank_name", "Bank", "text"],
            ["bank_ifsc", "IFSC", "text"],
            ["is_driver", "Drives his own cab?", "select", false, [["", "No: supplies only"], ["1", "Yes: Vendor cum Driver"]]],
          ]}
          initial={{ vendor_type: "cab_supplier", is_driver: "" }}
          onClose={() => setAdding(false)}
          onSaved={async (f) => {
            // QA-2026-11b: is he already in the master? Same phone, PAN or GSTIN stops the save
            // and names the existing vendor; the same name alone asks once, then lets it through.
            const q = new URLSearchParams({ kind: "vendor", name: f.name || "", phone: f.phone || "", pan: f.pan || "", gstin: f.gstin || "" });
            const dup = await api(`/gov/lookup/duplicates?${q}`);
            const hit = (dup.blocking || [])[0];
            if (hit) throw new Error(`${hit.name}${hit.sub ? " (" + hit.sub + ")" : ""} is already in the Vendor Master with the ${hit.why} (vendor #${hit.id}). Open him there instead of adding him again.`);
            const like = (dup.similar || [])[0];
            const askKey = `${f.name}|${like ? like.id : ""}`;
            if (like && confirmedRef.current !== askKey) {
              confirmedRef.current = askKey;
              throw new Error(`A vendor named ${like.name}${like.sub ? " (" + like.sub + ")" : ""} is already in the master (vendor #${like.id}). If this is a different person, press Save again.`);
            }
            const res = await api("/core/vendors", { method: "POST", body: { ...f, is_driver: f.is_driver === "1" } });
            setAdding(false);
            say(`${res.vendor.name} added to the Vendor Master: open him to attach a cab and driver`);
            reload();
          }}
        />
      )}
    </div>
  );
}
