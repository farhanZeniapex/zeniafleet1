import React, { useState } from "react";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { useCustomer, CustomerBar, g } from "./_shared.jsx";

export default function EtmsEmployees() {
  const cust = useCustomer();
  const [q, setQ] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [err, setErr] = useState("");
  const { loading, data, reload } = useAsync(
    () => (cust.customerId ? api(`/etms/employees?customer_id=${cust.customerId}&q=${encodeURIComponent(q)}`) : Promise.resolve({ employees: [] })),
    [cust.customerId, q]
  );
  const employees = data?.employees || [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Employee Master</h1>
          <div className="sub">Home geo · shift eligibility · emergency contact</div>
        </div>
        <div className="chiprow" style={{ gap: 8 }}>
          <button className="btn" onClick={() => setImportOpen(true)}>Import CSV</button>
          <button className="btn" style={{ background: "var(--indigo)" }} onClick={() => setAddOpen(true)}>+ Employee</button>
        </div>
      </div>

      <CustomerBar {...cust}>
        <div className="field-block" style={{ marginBottom: 0, flex: 1, maxWidth: 320 }}>
          <label>Search</label>
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, code, phone" />
        </div>
      </CustomerBar>

      {err && <div className="error-note">{err}</div>}
      {loading ? <div className="empty">Loading…</div> : !employees.length ? <div className="empty">No employees yet.</div> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Code</th><th>Name</th><th>Gender</th><th>Dept</th><th>Phone</th><th>Home</th></tr></thead>
            <tbody>
              {employees.map((e) => (
                <tr key={e.id}>
                  <td>{e.emp_code}</td>
                  <td>{e.name}</td>
                  <td>{g(e.gender)}</td>
                  <td>{e.department || "-"}</td>
                  <td>{e.phone || "-"}</td>
                  <td>{e.home_lat ? `${Number(e.home_lat).toFixed(3)}, ${Number(e.home_lng).toFixed(3)}` : (e.home_address || "-")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {addOpen && <AddEmployee customerId={cust.customerId} onClose={() => setAddOpen(false)} onDone={() => { setAddOpen(false); reload(); }} setErr={setErr} />}
      {importOpen && <ImportEmployees customerId={cust.customerId} onClose={() => setImportOpen(false)} onDone={() => { setImportOpen(false); reload(); }} setErr={setErr} />}
    </>
  );
}

function AddEmployee({ customerId, onClose, onDone, setErr }) {
  const [f, setF] = useState({ emp_code: "", name: "", gender: "U", phone: "", department: "", home_address: "" });
  const up = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    try { await api("/etms/employees", { method: "POST", body: { customer_id: customerId, ...f } }); onDone(); }
    catch (e) { setErr(e.message); }
  };
  return (
    <Modal title="New employee" onClose={onClose} actions={<button className="btn" style={{ background: "var(--indigo)" }} onClick={save}>Save</button>}>
      <div className="field-block"><label>Employee code</label><input className="input" value={f.emp_code} onChange={up("emp_code")} /></div>
      <div className="field-block"><label>Name</label><input className="input" value={f.name} onChange={up("name")} /></div>
      <div className="field-block"><label>Gender</label>
        <select className="input" value={f.gender} onChange={up("gender")}><option value="U">Unspecified</option><option value="F">Female</option><option value="M">Male</option><option value="O">Other</option></select>
      </div>
      <div className="field-block"><label>Phone</label><input className="input" value={f.phone} onChange={up("phone")} /></div>
      <div className="field-block"><label>Department</label><input className="input" value={f.department} onChange={up("department")} /></div>
      <div className="field-block"><label>Home address</label><input className="input" value={f.home_address} onChange={up("home_address")} /></div>
    </Modal>
  );
}

function ImportEmployees({ customerId, onClose, onDone, setErr }) {
  const [text, setText] = useState("emp_code,name,gender,phone,department\n");
  const [result, setResult] = useState(null);
  const run = async () => {
    const lines = text.trim().split(/\r?\n/);
    const header = lines.shift().split(",").map((h) => h.trim());
    const rows = lines.filter(Boolean).map((ln) => {
      const cells = ln.split(",");
      const o = {}; header.forEach((h, i) => (o[h] = (cells[i] || "").trim()));
      return o;
    });
    try { const r = await api("/etms/employees/import", { method: "POST", body: { customer_id: customerId, rows } }); setResult(r); }
    catch (e) { setErr(e.message); }
  };
  return (
    <Modal wide title="Import employees (CSV)" onClose={onClose}
      actions={result ? <button className="btn" style={{ background: "var(--indigo)" }} onClick={onDone}>Done</button> : <button className="btn" style={{ background: "var(--indigo)" }} onClick={run}>Import</button>}>
      <p className="sub">Paste rows. First line is the header. Columns: emp_code, name, gender, phone, department, home_address, home_lat, home_lng.</p>
      <textarea className="input" style={{ minHeight: 180, fontFamily: "monospace" }} value={text} onChange={(e) => setText(e.target.value)} />
      {result && <div className="card" style={{ marginTop: 12 }}>Created {result.created} · Updated {result.updated} · Errors {result.errors.length}</div>}
    </Modal>
  );
}
