import React from "react";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { StatCard, StatGrid, Card, Button, Badge, EmptyState, Skeleton } from "../../components/ui.jsx";
import { DonutChart } from "../../components/charts.jsx";
import { toast } from "../../components/toast.jsx";
import Icon from "../../icons.jsx";
import { fmtDate } from "./_shared.jsx";

const stTone = { active: "ok", used: "muted", void: "bad", expired: "muted" };

export default function RentalLoyalty() {
  const q = useAsync(() => api("/rental/loyalty/report"), []);
  const d = q.data;
  const t = d?.totals || {}; const rec = d?.recent || []; const ref = d?.referrals || {};
  const loading = q.loading && !d;
  async function voidCode(code) {
    if (!confirm("Void " + code + "? The customer will not be able to redeem it.")) return;
    try { await api("/rental/loyalty/void", { method: "POST", body: { code } }); q.reload?.(); toast.ok("Code voided", code); }
    catch (e) { toast.bad("Could not void", e.message); }
  }
  const copy = (code) => { navigator.clipboard?.writeText(code).then(() => toast.info("Copied " + code)).catch(() => {}); };
  return (
    <>
      <div className="page-head">
        <div><h1>Loyalty &amp; Referrals</h1><div className="sub">5% next-booking codes issued automatically when a trip completes, 10% referral codes on demand, and exactly what has been given away. Every redemption is a bill line.</div></div>
        <div className="page-head__actions"><Button icon="refresh" onClick={() => q.reload?.()}>Refresh</Button></div>
      </div>
      <StatGrid cols={5}>
        <StatCard label="Codes issued" value={t.issued ?? 0} icon="gift" tone="brand" loading={loading} />
        <StatCard label="Active" value={t.active ?? 0} icon="zap" tone="ok" sub="waiting to be redeemed" loading={loading} />
        <StatCard label="Redeemed" value={t.used ?? 0} icon="checkCircle" tone="info" sub="turned into repeat bookings" loading={loading} />
        <StatCard label="Referrals applied" value={ref.applied ?? 0} icon="users" tone="violet" loading={loading} />
        <StatCard label="Referrers rewarded" value={ref.rewarded ?? 0} icon="star" tone="warn" loading={loading} />
      </StatGrid>

      <div className="grid-2-1">
        <Card title="Recent codes" sub="Newest first. Void an active code if it was issued in error." flush>
          {loading ? <div style={{ padding: 20 }}><Skeleton rows={3} /></div> : !rec.length ? (
            <EmptyState compact icon="gift" title="No codes issued yet" hint="A 5% code is issued automatically when a booking completes; a customer's 10% referral code is created on demand." />
          ) : (
            <div className="table-wrap" style={{ border: 0, borderRadius: 0, boxShadow: "none" }}><table className="table">
              <thead><tr><th>Code</th><th>Kind</th><th>Value</th><th>Customer</th><th>Valid till</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {rec.map((c) => (
                  <tr key={c.code}>
                    <td><button type="button" className="linkish mono" title="Copy code" onClick={() => copy(c.code)} style={{ color: "var(--text-1)", fontWeight: 700, letterSpacing: ".04em" }}>{c.code} <Icon name="copy" size={12} style={{ color: "var(--text-4)", verticalAlign: -1 }} /></button></td>
                    <td><Badge tone={c.kind === "referral" ? "violet" : "brand"}>{c.kind}</Badge></td><td><strong>{c.pct}%</strong></td>
                    <td>{c.customer_ref ? "#" + c.customer_ref : <span className="sub">any</span>}</td>
                    <td>{c.valid_till ? fmtDate(c.valid_till) : <span className="sub">-</span>}</td>
                    <td><Badge tone={stTone[c.status] || "muted"} dot>{c.status}</Badge></td>
                    <td className="u-right">{c.status === "active" ? <Button small className="danger-soft" icon="x" onClick={() => voidCode(c.code)}>Void</Button> : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </Card>
        <Card title="Give-away mix" sub="Loyalty vs referral codes issued">
          {loading ? <Skeleton card style={{ height: 160 }} /> : (
            <DonutChart size={140} thickness={16} centerLabel="codes" segments={[
              { label: "Loyalty 5%", value: d?.by_kind?.loyalty ?? 0, color: "var(--brand)" },
              { label: "Referral 10%", value: d?.by_kind?.referral ?? 0, color: "var(--violet)" },
            ].filter((s) => s.value > 0)} />
          )}
          <div className="divider" />
          <div className="kv" style={{ margin: 0 }}>
            <div><span>Redemption rate</span><b>{t.issued ? Math.round(((t.used || 0) / t.issued) * 100) : 0}%</b></div>
            <div><span>Still active</span><b>{t.active ?? 0}</b></div>
          </div>
        </Card>
      </div>
    </>
  );
}
