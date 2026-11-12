import React from "react";
import { api } from "../../api.js";
import { useAsync, Modal } from "../../components/bits.jsx";
import { StatCard, StatGrid, Button, Badge, EmptyState, Skeleton } from "../../components/ui.jsx";
import { toast } from "../../components/toast.jsx";
import Icon from "../../icons.jsx";
import { CarArt } from "../../components/car.jsx";
import { rupees } from "./_shared.jsx";

const CLASS_TONE = { Hatchback: "ok", Sedan: "info", SUV: "violet" };

export default function RentalRateCard() {
  const q = useAsync(() => api("/rental/rate-plans"), []);
  const [edit, setEdit] = React.useState(null);
  const plans = q.data?.rate_plans || [];
  const loading = q.loading && !q.data;
  const byClass = plans.filter((p) => p.scope === "class").length;
  const perCar = plans.filter((p) => p.scope !== "class").length;
  const minDay = plans.reduce((m, p) => (p.daily_rate != null && (m == null || Number(p.daily_rate) < m) ? Number(p.daily_rate) : m), null);
  return (
    <>
      <div className="page-head">
        <div><h1>Rate Card</h1><div className="sub">Manual rates per car or class. The office quotes from here over the phone; the bill uses exactly these numbers. Rates never appear on the website.</div></div>
        <div className="page-head__actions"><Button primary icon="plus" onClick={() => setEdit({})}>Add rate plan</Button></div>
      </div>
      <StatGrid cols={4}>
        <StatCard label="Rate plans" value={plans.length} icon="receipt" tone="brand" loading={loading} />
        <StatCard label="By class" value={byClass} icon="tag" tone="info" sub="Hatchback, Sedan, SUV" loading={loading} />
        <StatCard label="Per car" value={perCar} icon="car" tone="violet" sub="override for a specific car" loading={loading} />
        <StatCard label="Lowest 24 hr rate" value={minDay != null ? rupees(minDay) : "-"} icon="rupee" tone="ok" loading={loading} />
      </StatGrid>
      {loading ? <Skeleton rows={4} /> : !plans.length ? (
        <EmptyState icon="receipt" title="No rate plans yet" hint="Add one per class to start quoting, then per-car overrides for premium cars." action={<Button primary icon="plus" onClick={() => setEdit({})}>Add rate plan</Button>} />
      ) : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Plan</th><th>Scope</th><th className="num">12 hr</th><th className="num">24 hr</th><th className="num">Extra km</th><th className="num">Extra hr</th><th className="num">Extra day</th><th className="num">KM / day</th><th className="num">Deposit</th><th className="num">GST</th><th></th></tr></thead>
          <tbody>
            {plans.map((p) => (
              <tr key={p.id} className="row-click" onClick={() => setEdit(p)}>
                <td><div className="tbl-user"><CarArt cls={p.vehicle_class || p.name} width={46} /><div><b>{p.name}</b>{p.sac_code && <small className="mono">SAC {p.sac_code}</small>}</div></div></td>
                <td><Badge tone={p.scope === "class" ? CLASS_TONE[p.vehicle_class] || "muted" : "ink"} dot>{p.scope === "class" ? p.vehicle_class || "class" : "per car"}</Badge></td>
                <td className="num">{p.hourly_rate != null ? rupees(p.hourly_rate) : <span className="sub">-</span>}</td>
                <td className="num"><strong>{p.daily_rate != null ? rupees(p.daily_rate) : "-"}</strong></td>
                <td className="num">{p.extra_km_rate != null ? "₹" + p.extra_km_rate : <span className="sub">-</span>}</td>
                <td className="num">{p.extra_hour_rate != null ? "₹" + p.extra_hour_rate : <span className="sub">-</span>}</td>
                <td className="num">{p.extra_day_rate != null ? rupees(p.extra_day_rate) : <span className="sub">-</span>}</td>
                <td className="num">{p.unlimited_km ? <Badge tone="ok" tiny>unlimited</Badge> : (p.km_allowance_day ?? <span className="sub">-</span>)}</td>
                <td className="num">{p.deposit != null ? rupees(p.deposit) : <span className="sub">-</span>}</td>
                <td className="num">{p.gst_pct != null ? p.gst_pct + "%" : <span className="sub">-</span>}</td>
                <td className="u-right"><Button small icon="edit" onClick={(e) => { e.stopPropagation(); setEdit(p); }}>Edit</Button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      {edit && <RateModal plan={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); q.reload?.(); toast.ok("Rate plan saved"); }} />}
    </>
  );
}

const F = [["name", "Plan name", "text"], ["vehicle_class", "Class", "select"], ["hourly_rate", "12 hr rate (₹)", "num"], ["daily_rate", "24 hr rate (₹)", "num"], ["extra_km_rate", "Extra km rate (₹)", "num"], ["extra_hour_rate", "Extra hour rate (₹)", "num"], ["extra_day_rate", "Extra day rate (₹)", "num"], ["km_allowance_day", "KM allowance per day", "num"], ["deposit", "Deposit (₹)", "num"], ["gst_pct", "GST %", "num"]];
function RateModal({ plan, onClose, onSaved }) {
  const [f, setF] = React.useState(() => ({ scope: plan.scope || "class", vehicle_class: plan.vehicle_class || "Sedan", sac_code: "9973", ...Object.fromEntries(F.map(([k]) => [k, plan[k] ?? ""])) }));
  const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState("");
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  async function save() {
    setErr(""); setBusy(true);
    const body = { name: f.name, scope: f.scope, vehicle_class: f.vehicle_class, sac_code: "9973" };
    for (const [k, , t] of F) if (t === "num" && f[k] !== "") body[k] = Number(f[k]);
    try { if (plan.id) await api(`/rental/rate-plans/${plan.id}`, { method: "PATCH", body }); else await api("/rental/rate-plans", { method: "POST", body }); onSaved(); }
    catch (e) { setErr(e.message); setBusy(false); }
  }
  return (
    <Modal title={plan.id ? "Edit rate plan" : "Add rate plan"} onClose={onClose} actions={<><Button onClick={onClose}>Cancel</Button><Button primary icon="checkSmall" busy={busy} disabled={!f.name} onClick={save}>Save plan</Button></>}>
      {err && <div className="error-note" style={{ marginBottom: 12 }}>{err}</div>}
      <div className="rental-grid2">
        {F.map(([k, label, t]) => t === "select" ? (
          <label key={k} className="field">{label}<select value={f[k]} onChange={set(k)}>{["Hatchback", "Sedan", "SUV"].map((c) => <option key={c}>{c}</option>)}</select></label>
        ) : (
          <label key={k} className="field" style={k === "name" ? { gridColumn: "1 / -1" } : undefined}>{label}<input value={f[k]} onChange={set(k)} inputMode={t === "num" ? "decimal" : "text"} placeholder={t === "num" ? "0" : "Sedan standard"} /></label>
        ))}
      </div>
      <div className="callout" style={{ marginTop: 14 }}><Icon name="info" size={15} /><div>SAC code 9973 (renting of vehicles without operator) is stamped on every bill from this plan. GST is CA-set; leave it empty to inherit the tenant default.</div></div>
    </Modal>
  );
}
