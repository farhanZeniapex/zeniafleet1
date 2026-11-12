import React, { useState } from "react";
import { api } from "../api.js";
import { Modal, useAsync, MobileField, MOBILE_LABEL } from "../components/bits.jsx";

const AVAIL_TONE = { available: "ok", on_trip: "accent", maintenance: "warn", inactive: "muted" };

export default function Fleet() {
  const [tab, setTab] = useState("drivers");
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Drivers &amp; Vehicles</h1>
          <div className="sub">Fleet master records used for trip assignment</div>
        </div>
      </div>
      <div className="tabs">
        <button className={tab === "drivers" ? "active" : ""} onClick={() => setTab("drivers")}>Drivers</button>
        <button className={tab === "vehicles" ? "active" : ""} onClick={() => setTab("vehicles")}>Vehicles</button>
      </div>
      {tab === "drivers" ? <Drivers /> : <Vehicles />}
    </>
  );
}

function Drivers() {
  const { loading, data, error, reload } = useAsync(() => api("/drivers"), []);
  const [modal, setModal] = useState(null); // null | {} | driver

  return (
    <>
      <div className="toolbar">
        <button className="btn" onClick={() => setModal({})}>Add driver</button>
        <button className="btn ghost small" onClick={reload}>Refresh</button>
      </div>
      {error && <div className="error-note">{error}</div>}
      {loading ? <div className="empty">Loading…</div> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Name</th><th>Phone</th><th>Licence</th><th>City</th><th>Availability</th><th></th></tr></thead>
            <tbody>
              {(data?.drivers || []).map((d) => (
                <tr key={d.id}>
                  <td>{d.name}</td>
                  <td className="num">{d.phone_number}</td>
                  <td className="num">{d.licence_number || "-"}</td>
                  <td>{d.home_city || "-"}</td>
                  <td><span className={`pill ${AVAIL_TONE[d.availability] || "muted"}`}>{d.availability}</span></td>
                  <td><button className="btn ghost small" onClick={() => setModal(d)}>Edit</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {modal && (
        <EditModal
          title={modal.id ? `Edit ${modal.name}` : "Add driver"}
          fields={[
            ["name", "Name"], ["phone_number", MOBILE_LABEL, null, "mobile"], ["licence_number", "Licence number"], ["home_city", "Home city"],
          ]}
          extra={modal.id ? [["availability", "Availability", ["available", "on_trip", "inactive"]]] : []}
          initial={modal}
          onSave={async (values) => {
            if (modal.id) await api(`/drivers/${modal.id}`, { method: "PATCH", body: values });
            else await api("/drivers", { method: "POST", body: values });
            setModal(null);
            reload();
          }}
          onClose={() => setModal(null)}
        />
      )}
    </>
  );
}

function Vehicles() {
  const { loading, data, error, reload } = useAsync(
    async () => ({
      vehicles: (await api("/vehicles")).vehicles,
      types: (await api("/vehicle_types")).vehicle_types,
    }),
    []
  );
  const [modal, setModal] = useState(null);
  const typeName = (id) => data?.types?.find((t) => t.id === id)?.name || id;

  return (
    <>
      <div className="toolbar">
        <button className="btn" onClick={() => setModal({})}>Add vehicle</button>
        <button className="btn ghost small" onClick={reload}>Refresh</button>
      </div>
      {error && <div className="error-note">{error}</div>}
      {loading ? <div className="empty">Loading…</div> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Registration</th><th>Class</th><th>Model</th><th>Fuel</th><th>City</th><th>Availability</th><th></th></tr></thead>
            <tbody>
              {(data?.vehicles || []).map((v) => (
                <tr key={v.id}>
                  <td className="num">{v.registration_number}</td>
                  <td>{typeName(v.vehicle_type_id)}</td>
                  <td>{v.brand_model || "-"}</td>
                  <td>{v.fuel_type || "-"}</td>
                  <td>{v.home_city || "-"}</td>
                  <td><span className={`pill ${AVAIL_TONE[v.availability] || "muted"}`}>{v.availability}</span></td>
                  <td><button className="btn ghost small" onClick={() => setModal(v)}>Edit</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {modal && (
        <EditModal
          title={modal.id ? `Edit ${modal.registration_number}` : "Add vehicle"}
          fields={[
            ["registration_number", "Registration number"],
            ["vehicle_type_id", "Class", (data?.types || []).map((t) => [t.id, t.name])],
            ["brand_model", "Brand / model"], ["fuel_type", "Fuel"], ["home_city", "Home city"],
          ]}
          extra={modal.id ? [["availability", "Availability", ["available", "on_trip", "maintenance"]]] : []}
          initial={modal}
          onSave={async (values) => {
            if (values.vehicle_type_id) values.vehicle_type_id = Number(values.vehicle_type_id);
            if (modal.id) await api(`/vehicles/${modal.id}`, { method: "PATCH", body: values });
            else await api("/vehicles", { method: "POST", body: values });
            setModal(null);
            reload();
          }}
          onClose={() => setModal(null)}
        />
      )}
    </>
  );
}

function EditModal({ title, fields, extra = [], initial, onSave, onClose }) {
  const [values, setValues] = useState(() => {
    const v = {};
    for (const [key] of [...fields, ...extra]) v[key] = initial[key] ?? "";
    return v;
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k, val) => setValues((s) => ({ ...s, [k]: val }));

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await onSave(values);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={title}
      onClose={onClose}
      actions={
        <>
          <button className="btn ghost" onClick={onClose}>Close</button>
          <button className="btn" onClick={submit} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </>
      }
    >
      {error && <div className="error-note" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="form-grid">
        {[...fields, ...extra].map(([key, label, options, kind]) => (
          <div key={key}>
            {kind === "mobile" ? <MobileField label={label} value={values[key]} onChange={(val) => set(key, val)} /> : <label className="field">{label}</label>}
            {kind === "mobile" ? null : options ? (
              <select className="input" value={values[key]} onChange={(e) => set(key, e.target.value)}>
                <option value="">- select -</option>
                {options.map((o) =>
                  Array.isArray(o)
                    ? <option key={o[0]} value={o[0]}>{o[1]}</option>
                    : <option key={o} value={o}>{o}</option>
                )}
              </select>
            ) : (
              <input className="input" value={values[key]} onChange={(e) => set(key, e.target.value)} />
            )}
          </div>
        ))}
      </div>
    </Modal>
  );
}
