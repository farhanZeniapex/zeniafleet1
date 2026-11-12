import React from "react";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { StatCard, StatGrid, Card, Button, Tabs, EmptyState, Skeleton, Progress, Badge, Switch } from "../../components/ui.jsx";
import { BarChart, HBarList, DonutChart } from "../../components/charts.jsx";
import { toast } from "../../components/toast.jsx";
import Icon from "../../icons.jsx";
import { rupees, rupeesShort, fmtDate, fmtDateTime } from "./_shared.jsx";

const pctTone = (p) => (p >= 40 ? "ok" : p >= 20 ? "warn" : "bad");

export default function RentalFinance() {
  const [tab, setTab] = React.useState("profit");
  const fleet = useAsync(() => api("/rental/finance/profitability/fleet"), []);
  const rules = useAsync(() => api("/rental/finance/cancellation-rules"), []);
  const [file, setFile] = React.useState("");
  const [showFile, setShowFile] = React.useState(false);

  const t = fleet.data?.totals || {};
  const rows = fleet.data?.rows || [];
  const loading = fleet.loading && !fleet.data;
  const costs = (Number(t.incident_cost) || 0) + (Number(t.maintenance_cost) || 0);
  const top = [...rows].sort((a, b) => (b.revenue || 0) - (a.revenue || 0)).slice(0, 6);

  return (
    <>
      <div className="page-head">
        <div><h1>Finance 360</h1><div className="sub">Profitability per car, the cancellation policy, and the complete Rental File for any booking.</div></div>
        <div className="page-head__actions"><Button icon="refresh" onClick={() => { fleet.reload?.(); rules.reload?.(); }}>Refresh</Button></div>
      </div>

      <StatGrid>
        <StatCard label="Fleet revenue" value={rupees(t.revenue)} icon="rupee" tone="brand" sub={`${t.bookings ?? 0} completed bookings`} loading={loading} />
        <StatCard label="Owner payouts" value={rupees(t.owner_payout)} icon="wallet" tone="info" sub="paid to partner car owners" loading={loading} />
        <StatCard label="Costs" value={rupees(costs)} icon="wrench" tone="warn" sub="incidents and maintenance" loading={loading} />
        <StatCard label="Net margin" value={rupees(t.net_margin)} icon="trendUp" tone={t.net_margin < 0 ? "bad" : "ok"} bar={t.margin_pct ?? 0} sub={`${t.margin_pct != null ? t.margin_pct : 0}% margin`} loading={loading} />
      </StatGrid>

      <Tabs value={tab} onChange={setTab} options={[
        { value: "profit", label: "Profitability", icon: "chart" },
        { value: "cancel", label: "Cancellation policy", icon: "fileText", count: (rules.data?.rules || []).length || undefined },
        { value: "file360", label: "Rental File 360", icon: "search" },
      ]} />

      {tab === "profit" && (
        loading ? <Skeleton rows={5} /> : !rows.length ? (
          <EmptyState icon="rupee" title="No rental-configured vehicles yet" hint="Once cars are listed and bookings complete, revenue, payouts and margin per car build up here." />
        ) : (
          <>
            <div className="grid-2-1" style={{ marginBottom: 16 }}>
              <Card title="Revenue vs owner payout, per car" sub="The gap is your gross margin before costs">
                <BarChart height={210} format={(v, axis) => (axis ? rupeesShort(v) : rupees(v))}
                  data={rows.flatMap((r) => [
                    { label: r.registration_number || "#" + r.vehicle_id, tip: (r.registration_number || "#" + r.vehicle_id) + " revenue", value: r.revenue || 0, color: "var(--brand)" },
                    { label: "", tip: (r.registration_number || "#" + r.vehicle_id) + " owner payout", value: r.owner_payout || 0, color: "var(--c2)" },
                  ])} barWidthRatio={.8} />
                <div className="chart__legend"><span><i style={{ background: "var(--brand)" }} />Revenue</span><span><i style={{ background: "var(--c2)" }} />Owner payout</span></div>
              </Card>
              <Card title="Where the money goes" sub="Fleet total, this period">
                <DonutChart size={140} thickness={16} centerValue={rupeesShort(t.revenue)} centerLabel="revenue" format={(v) => rupeesShort(v)} segments={[
                  { label: "Owner payout", value: Number(t.owner_payout) || 0, color: "var(--c2)" },
                  { label: "Costs", value: costs, color: "var(--warn)" },
                  { label: "Net margin", value: Math.max(0, Number(t.net_margin) || 0), color: "var(--ok)" },
                ].filter((s) => s.value > 0)} />
                <div className="divider" />
                <div className="eyebrow" style={{ marginBottom: 8 }}>Top earners</div>
                <HBarList items={top.map((r) => ({ label: r.registration_number || "#" + r.vehicle_id, sub: r.vehicle_class || "", value: r.revenue || 0 }))} format={rupees} />
              </Card>
            </div>

            <div className="table-wrap"><table className="table">
              <thead><tr><th>Vehicle</th><th>Bookings</th><th className="num">Revenue</th><th className="num">Owner payout</th><th className="num">Costs</th><th className="num">Net margin</th><th>Margin</th><th style={{ minWidth: 160 }}>Utilisation</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.vehicle_id}>
                    <td><strong>{r.registration_number || "#" + r.vehicle_id}</strong><div className="sub">{r.vehicle_class || ""}</div></td>
                    <td>{r.bookings}</td>
                    <td className="num">{rupees(r.revenue)}</td>
                    <td className="num">{rupees(r.owner_payout)}</td>
                    <td className="num">{rupees((r.incident_cost || 0) + (r.maintenance_cost || 0))}</td>
                    <td className={`num ${r.net_margin < 0 ? "money-neg" : "money-pos"}`}>{rupees(r.net_margin)}</td>
                    <td><Badge tone={pctTone(r.margin_pct)}>{r.margin_pct}%</Badge></td>
                    <td><div className="meter-row"><Progress value={r.utilization_pct} tone={r.utilization_pct >= 60 ? "ok" : r.utilization_pct >= 30 ? "warn" : "bad"} style={{ width: 110 }} /><span className="num" style={{ fontSize: 12, fontWeight: 600 }}>{r.utilization_pct}%</span></div></td>
                  </tr>
                ))}
                <tr className="total">
                  <td>Total ({rows.length})</td><td>{t.bookings}</td>
                  <td className="num">{rupees(t.revenue)}</td>
                  <td className="num">{rupees(t.owner_payout)}</td>
                  <td className="num">{rupees(costs)}</td>
                  <td className="num">{rupees(t.net_margin)}</td>
                  <td>{t.margin_pct}%</td><td></td>
                </tr>
              </tbody>
            </table></div>
          </>
        ))}

      {tab === "cancel" && <CancellationRules rules={rules} />}

      {tab === "file360" && (
        <Card title="Rental File 360" sub="The complete file for a booking: customer and KYC, vehicle, agreement, inspections, damage map, the money trail, owner settlement, incidents, GPS and profitability in one view.">
          <div className="u-flex" style={{ gap: 10, maxWidth: 480, alignItems: "flex-end" }}>
            <label className="field" style={{ flex: 1 }}>Booking ID<input value={file} onChange={(e) => setFile(e.target.value)} placeholder="e.g. 151" inputMode="numeric" onKeyDown={(e) => e.key === "Enter" && file && setShowFile(true)} /></label>
            <Button primary icon="search" disabled={!file} onClick={() => setShowFile(true)}>Open file</Button>
          </div>
        </Card>
      )}

      {showFile && <File360Modal bookingId={Number(file)} onClose={() => setShowFile(false)} />}
    </>
  );
}

function CancellationRules({ rules }) {
  const rows = rules.data?.rules || [];
  const [edit, setEdit] = React.useState(null);
  return (
    <Card title="Cancellation tiers" sub="A tier applies when a cancellation lands within its window of pickup. The tightest matching tier wins; no match means a free cancellation."
      actions={<Button primary small icon="plus" onClick={() => setEdit({})}>Add tier</Button>} flush>
      {rules.loading && !rows.length ? <div style={{ padding: 20 }}><Skeleton rows={3} /></div> : !rows.length ? <EmptyState compact icon="fileText" title="No tiers yet" hint="Add the first tier, for example 50% within 24 hours of pickup." /> : (
        <div className="table-wrap" style={{ border: 0, borderRadius: 0, boxShadow: "none" }}><table className="table">
          <thead><tr><th>Tier</th><th>Applies within</th><th>Fee</th><th>Active</th><th></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><strong>{r.name}</strong>{r.no_show ? <Badge tone="bad" tiny style={{ marginLeft: 6 }}>no show</Badge> : ""}</td>
                <td>{r.no_show ? "At pickup, customer absent" : (r.within_hours != null ? `${r.within_hours} h of pickup` : "Any time (free)")}</td>
                <td><strong>{r.fee_type === "flat" ? rupees(r.fee_value) : Number(r.fee_value) + "%"}</strong></td>
                <td>{r.active ? <Badge tone="ok" dot>Active</Badge> : <Badge>Off</Badge>}</td>
                <td className="u-right"><Button small icon="edit" onClick={() => setEdit(r)}>Edit</Button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      {edit && <RuleModal rule={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); rules.reload?.(); toast.ok("Cancellation tier saved"); }} />}
    </Card>
  );
}

function RuleModal({ rule, onClose, onSaved }) {
  const [f, setF] = React.useState({ name: rule.name || "", within_hours: rule.within_hours ?? "", fee_type: rule.fee_type || "percent", fee_value: rule.fee_value ?? 0, no_show: !!rule.no_show, active: rule.active != null ? !!rule.active : true });
  const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState("");
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  async function save() {
    setErr(""); setBusy(true);
    try { await api("/rental/finance/cancellation-rules", { method: "POST", body: { id: rule.id || null, name: f.name, within_hours: f.no_show ? null : (f.within_hours === "" ? null : Number(f.within_hours)), fee_type: f.fee_type, fee_value: Number(f.fee_value), no_show: f.no_show ? 1 : 0, active: f.active ? 1 : 0 } }); onSaved(); }
    catch (e) { setErr(e.message); setBusy(false); }
  }
  return (
    <Modal title={rule.id ? "Edit tier" : "Add cancellation tier"} onClose={onClose}
      actions={<><Button onClick={onClose}>Cancel</Button><Button primary busy={busy} disabled={!f.name} onClick={save}>Save tier</Button></>}>
      {err && <div className="error-note" style={{ marginBottom: 12 }}>{err}</div>}
      <div className="rental-grid2">
        <label className="field" style={{ gridColumn: "1 / -1" }}>Name<input value={f.name} onChange={set("name")} placeholder="Under 24h before pickup" /></label>
        <label className="field">Within hours of pickup<input value={f.within_hours} onChange={set("within_hours")} disabled={f.no_show} placeholder="24" inputMode="numeric" /></label>
        <label className="field">Fee type<select value={f.fee_type} onChange={set("fee_type")}><option value="percent">Percent of total</option><option value="flat">Flat amount</option></select></label>
        <label className="field">Fee value<input value={f.fee_value} onChange={set("fee_value")} inputMode="decimal" /></label>
        <div />
        <div className="switch-row"><div><b>No-show tier</b><small>Applies when the customer never turns up</small></div><Switch checked={f.no_show} onChange={(v) => setF((s) => ({ ...s, no_show: v }))} /></div>
        <div className="switch-row"><div><b>Active</b><small>Inactive tiers are kept but never applied</small></div><Switch checked={f.active} onChange={(v) => setF((s) => ({ ...s, active: v }))} /></div>
      </div>
    </Modal>
  );
}

const partSev = { minor: "var(--warn)", moderate: "#e8590c", major: "var(--bad)", critical: "var(--bad)" };
function File360Modal({ bookingId, onClose }) {
  const q = useAsync(() => api(`/rental/finance/file360/${bookingId}`), [bookingId]);
  const d = q.data;
  return (
    <Modal title={`Rental File 360 · booking #${bookingId}`} wide onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}>
      {q.loading && !d ? <Skeleton rows={4} /> : q.error ? <div className="error-note">{String(q.error.message || q.error)}</div> : d && (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="grid-3">
            <Mini title="Booking" icon="calendar"><b>{d.booking.booking_no || "#" + d.booking.id}</b><div className="sub">{(d.booking.status || "").replace(/_/g, " ")}</div><div className="sub">{fmtDate(d.booking.pickup_at)} to {fmtDate(d.booking.return_at)}</div></Mini>
            <Mini title="Customer" icon="user">{d.customer ? <><b>{d.customer.name}</b><div className="sub">{d.customer.phone}</div>{d.kyc && <div className="sub">DL {d.kyc.dl_number || "-"} · {d.kyc.kyc_status}</div>}</> : <span className="sub">walk-in</span>}</Mini>
            <Mini title="Vehicle" icon="car">{d.vehicle ? <><b>{d.vehicle.registration_number}</b><div className="sub">{d.vehicle.brand_model} · {d.vehicle.vehicle_class}</div>{d.gps && <div className="sub">GPS {d.gps.provider} · {d.gps.last_ping_at ? fmtDateTime(d.gps.last_ping_at) : "no ping"}</div>}</> : <span className="sub">-</span>}</Mini>
          </div>

          {d.profitability && (
            <div>
              <div className="eyebrow" style={{ marginBottom: 8 }}>Profitability</div>
              <div className="grid-4">
                <Mini title="Gross revenue"><b>{rupees(d.profitability.gross_revenue)}</b></Mini>
                <Mini title="Owner payout"><b>{rupees(d.profitability.owner_payout)}</b></Mini>
                <Mini title="Costs"><b>{rupees(d.profitability.total_cost)}</b></Mini>
                <Mini title="Net margin"><b className={d.profitability.net_margin < 0 ? "money-neg" : "money-pos"}>{rupees(d.profitability.net_margin)}</b><div className="sub">{d.profitability.margin_pct}%</div></Mini>
              </div>
            </div>
          )}

          <div className="grid-2">
            <div>
              <div className="eyebrow" style={{ marginBottom: 8 }}>Money trail</div>
              {d.ledger_summary && <div className="sub" style={{ marginBottom: 6 }}>Charged {rupees(d.ledger_summary.charged)} · Paid {rupees(d.ledger_summary.paid)} · Balance <b>{rupees(d.ledger_summary.balance)}</b></div>}
              <div className="table-wrap" style={{ boxShadow: "none" }}><table className="table mini"><tbody>
                {(d.payments || []).map((p) => <tr key={p.id}><td>{p.method === "cancel_fee" ? "Cancellation fee" : (p.is_deposit ? "Deposit" : "Payment " + (p.method || ""))}</td><td className="num">{rupees(p.amount)}</td><td className="sub">{(p.pay_status || "")}</td></tr>)}
                {d.deposit && <tr><td>Deposit held</td><td className="num">{rupees(d.deposit.held_amount)}</td><td className="sub">refunded {rupees(d.deposit.refunded_amount)}</td></tr>}
                {d.invoice && <tr><td>Invoice {d.invoice.invoice_no}</td><td className="num">{rupees(d.invoice.total)}</td><td className="sub">GST {d.invoice.gst_pct}%</td></tr>}
                {(d.owner_settlements || []).map((o) => <tr key={o.id}><td>Owner payout</td><td className="num">{rupees(o.owner_share)}</td><td className="sub">{o.payout_status}</td></tr>)}
              </tbody></table></div>
            </div>
            <div>
              <div className="eyebrow" style={{ marginBottom: 8 }}>Damage &amp; incidents</div>
              {(!d.damage_points || !d.damage_points.length) && (!d.incidents || !d.incidents.length) ? <EmptyState compact icon="checkCircle" title="None recorded" /> : (
                <>
                  {d.damage_points && d.damage_points.length > 0 && (
                    <div style={{ display: "flex", gap: 12 }}>
                      <CarBody points={d.damage_points} />
                      <div style={{ flex: 1 }}>{d.damage_points.map((p) => <div key={p.id} className="sub" style={{ marginBottom: 6 }}><span className="pill" style={{ background: partSev[p.severity] || "#999", color: "#fff" }}>{p.severity}</span> {(p.part || "").replace(/_/g, " ")} · {p.damage_type} {p.est_cost != null ? "· " + rupees(p.est_cost) : ""}</div>)}</div>
                    </div>
                  )}
                  {(d.incidents || []).map((i) => <div key={i.id} className="sub" style={{ marginTop: 6 }}><b>{i.title}</b> · {i.type} · {i.status}{i.cost != null ? " · " + rupees(i.cost) : ""}</div>)}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

function Mini({ title, icon, children }) {
  return <div className="mini-card"><div className="mini-card__t">{icon && <Icon name={icon} size={11} style={{ marginRight: 4, verticalAlign: -1 }} />}{title}</div>{children}</div>;
}

function CarBody({ points }) {
  const W = 130, H = 220;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: 110, flex: "0 0 auto", border: "1px solid var(--line)", borderRadius: 12, background: "var(--surface-2)" }}>
      <rect x="30" y="10" width="70" height="200" rx="22" fill="#fff" stroke="#c7d0d8" strokeWidth="1.5" />
      <rect x="40" y="34" width="50" height="30" rx="7" fill="#eef2f6" stroke="#c7d0d8" />
      <rect x="40" y="146" width="50" height="30" rx="7" fill="#eef2f6" stroke="#c7d0d8" />
      {points.filter((p) => p.pos_x != null && p.pos_y != null).map((p) => (
        <circle key={p.id} cx={30 + p.pos_x * 70} cy={10 + p.pos_y * 200} r="6" fill={partSev[p.severity] || "#999"} stroke="#fff" strokeWidth="1.5" />
      ))}
    </svg>
  );
}
