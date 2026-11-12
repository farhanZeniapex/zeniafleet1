import React, { useState } from "react";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { GovKpis, GovHead, GovAddModal, Pill, dmy, MasterLink } from "./govui.jsx";
import { DocPackModal } from "../../components/DocPack.jsx";

const AV = ["#1e3a8a", "#0e7490", "#7c3aed", "#b45309", "#15803d", "#be185d"];

export default function GovDrivers() {
  // the signed-in company: a new driver's city defaults to the company's own city
  const me = useAsync(() => api("/me"), []);
  const [q, setQ] = useState("");
  const [hideBlocked, setHideBlocked] = useState(false);
  const { loading, data, error, reload } = useAsync(
    () => api(`/gov/drivers?q=${encodeURIComponent(q)}${hideBlocked ? "&blocked=0" : ""}`),
    [q, hideBlocked]
  );

  const [docsFor, setDocsFor] = useState(null); // driver whose document pack is open
  // The form lives here; the row lands in the Driver Master. One registry.
  const [adding, setAdding] = useState(false);
  // the vendors on government work (the master also holds ~9,300 imported cab owners)
  const vendors = useAsync(() => api("/gov/vendors"), []);

  return (
    <div className="gov">
      <GovHead
        crumb="Government Contracts › Driver Management"
        title="Driver Management"
        sub="A driver is Blocked automatically while any mandatory document is missing: tap a document to correct it"
        actions={<button className="btn" onClick={() => setAdding(true)}>+ New driver</button>}
      />
      <div className="gconsumer">
        Drivers are read from the <b>Driver Master</b> in Enterprise Core: adding one here saves
        it there, so Fleet Ops and Corporate can allot the same person straight away.
        <MasterLink to="/core/drivers">Driver Master</MasterLink>
      </div>
      {error && <div className="error-note">{error}</div>}
      {data && <GovKpis items={data.kpis} />}

      <div className="toolbar">
        <input className="input" placeholder="Search driver, phone, vendor, vehicle…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className={`btn ${hideBlocked ? "" : "ghost"} small`} onClick={() => setHideBlocked(!hideBlocked)}>
          {hideBlocked ? "Hiding blocked" : "Hide blocked"}
        </button>
        {data && <span className="gmuted" style={{ marginLeft: "auto" }}>{data.drivers.length} of {data.total} drivers</span>}
      </div>

      {loading ? <div className="empty">Loading drivers…</div> : (
        <div className="gcards">
          {data.drivers.map((d, i) => {
            const blocked = d.computedStatus === "Blocked";
            return (
              <div key={d.id} className={`gcard2${blocked ? " gcard2--bad" : ""}`}>
                <div className="gcard2__head">
                  <span className="gav" style={{ background: blocked ? "var(--bad)" : AV[i % AV.length] }}>
                    {d.name.split(" ").map((w) => w[0]).join("").slice(0, 2)}
                  </span>
                  <div style={{ flex: 1 }}>
                    <b>{d.name}</b>
                    <div className="gmuted mono">{d.phone}</div>
                    <MasterLink to="/core/drivers">Driver Master</MasterLink>
                  </div>
                  <Pill>{d.computedStatus}</Pill>
                </div>
                <div className="gcard2__meta">
                  <span>Vendor<b>{d.vendor}</b></span>
                  <span>Vehicle<b className="mono">{d.vehicle}</b></span>
                  <span>Client<b>{d.client}</b></span>
                  <span>Trips<b>{d.trips_count} · ★{d.rating}</b></span>
                </div>
                <div className={`gcard2__lic${d.licenceDays != null && d.licenceDays <= 90 ? " gwarn" : ""}`}>
                  Licence {dmy(d.licence_expiry)}
                  {d.licenceDays != null && d.licenceDays <= 90 ? ` · ${d.licenceDays}d left` : ""}
                </div>
                <div className="gpackrow">
                  <span className={d.docsMissing.length ? "gwarn" : "gok"}>
                    {d.docs.filter((x) => x.on).length}/4 documents
                    {d.docsMissing.length ? ` · missing ${d.docsMissing.join(", ")}` : " · pack complete"}
                  </span>
                  <button className={`docbtn ${d.docsMissing.length ? "docbtn--bad" : "docbtn--go"}`} onClick={() => setDocsFor(d)}>
                    Documents
                  </button>
                </div>
              </div>
            );
          })}
          {!data.drivers.length && <div className="empty">No drivers match.</div>}
        </div>
      )}

      {adding && (
        <GovAddModal
          title="New driver"
          sub="Saved to the Driver Master: available to every workspace at once"
          fields={[
            ["name", "Driver name", "text", true],
            ["phone_number", "Mobile No · 10 DIGIT only", "mobile", true],
            ["licence_number", "Licence no.", "text"],
            ["dl_expiry", "DL expiry", "date"],
            ["home_city", "City", "text"],
            ["vendor_id", "Vendor", "select", false, [["", "- In-house -"], ...((vendors.data?.vendors) || []).map((v) => [v.id, v.name])]],
          ]}
          initial={{ home_city: me.data?.tenant?.city || "", vendor_id: "" }}
          onClose={() => setAdding(false)}
          onSaved={async (f) => {
            const picked = ((vendors.data?.vendors) || []).find((v) => String(v.id) === String(f.vendor_id));
            await api("/core/drivers", { method: "POST", body: { ...f, vendor_id: f.vendor_id || null, vendor: picked ? picked.name : "In-house" } });
            setAdding(false); reload();
          }}
        />
      )}

      <DocPackModal
        open={!!docsFor}
        onClose={() => { setDocsFor(null); reload(); }}
        title={docsFor ? `Document pack: ${docsFor.name}` : ""}
        sub="Cleared for government duty only once all four mandatory documents are on file: one from the Driver Master, three for this contract."
        onChange={reload}
        packs={docsFor ? [
          {
            label: "Driver Master",
            note: "identity documents: the same file every workspace sees",
            ownerType: "core_driver",
            ownerId: docsFor.driver_id,
            slots: ["PAN card"],
          },
          {
            label: "This contract",
            note: "the department accepts its own verification",
            ownerType: "gov_driver_enrolment",
            ownerId: docsFor.id,
            slots: ["Vendor agreement", "Police verification", "Affidavit"],
          },
        ] : []}
      />
    </div>
  );
}
