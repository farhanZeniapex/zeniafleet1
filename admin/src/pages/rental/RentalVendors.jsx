import React from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../api.js";
import { Modal, useAsync } from "../../components/bits.jsx";
import { StatCard, StatGrid, Card, Button, Tabs, Badge, Avatar, EmptyState, Skeleton, Progress, Segmented } from "../../components/ui.jsx";
import { toast } from "../../components/toast.jsx";
import { CarArt, Plate } from "../../components/car.jsx";
import Icon from "../../icons.jsx";
import { rupees, fmtDateTime, ago } from "./_shared.jsx";

const vStatus = { pending: "warn", approved: "ok", rejected: "bad", suspended: "muted" };
const pStatus = { open: "warn", assigned: "ok", expired: "muted", cancelled: "bad" };
const MIN_DEFAULT = 1500;
const CLASSES = ["Hatchback", "Sedan", "SUV", "MUV", "Luxury"];

/** The tenant's cities (City nodes of the location tree), for sensible defaults. */
function useCities() {
  const q = useAsync(() => api("/rental/locations").catch(() => ({ locations: [] })), []);
  return (q.data?.locations || []).filter((l) => l.kind === "city").map((l) => l.name);
}

/**
 * Partner Network: car owners who supply cars for duties. Every partner is a
 * row in the shared Vendor Master (one vendor code, one bank account, one TDS
 * profile across rental, corporate and employee transport); this screen adds
 * the rental side: approval, wallet, duty push and settlement.
 */
export default function RentalVendors() {
  const navigate = useNavigate();
  const [tab, setTab] = React.useState("vendors");
  const vq = useAsync(() => api("/rental/vendors"), []);
  const pq = useAsync(() => api("/rental/duty-push"), []);
  const rq = useAsync(() => api("/rental/settlements/runs"), []);
  const [onboard, setOnboard] = React.useState(false);
  const [wallet, setWallet] = React.useState(null);
  const [push, setPush] = React.useState(false);
  const [offers, setOffers] = React.useState(null);
  const [settling, setSettling] = React.useState(false);

  const vendors = vq.data?.vendors || [];
  const pushes = pq.data?.pushes || [];
  const runs = rq.data?.runs || [];
  const approved = vendors.filter((v) => v.status === "approved").length;
  const pending = vendors.filter((v) => v.status === "pending").length;
  const low = vendors.filter((v) => v.status === "approved" && Number(v.wallet?.balance || 0) < Number(v.wallet?.min_balance || MIN_DEFAULT)).length;
  const walletTotal = vendors.reduce((s, v) => s + Number(v.wallet?.balance || 0), 0);
  const openPushes = pushes.filter((p) => p.status === "open").length;
  const loading = vq.loading && !vq.data;

  async function decide(id, approve) {
    try { await api(`/rental/vendors/${id}/decide`, { method: "POST", body: { approve } }); vq.reload?.(); toast.ok(approve ? "Partner approved" : "Application declined", approve ? "Active in the Vendor Master and eligible for duties" : undefined); }
    catch (e) { toast.bad("Could not update the partner", e.message); }
  }
  async function runSettle() {
    setSettling(true);
    try { const r = await api("/rental/settlements/run", { method: "POST" }); rq.reload?.(); vq.reload?.(); toast.ok("Settlement run complete", `${r.run.vendors_paid} paid ${rupees(r.run.total_paid)} · ${r.run.vendors_demand} owe ${rupees(r.run.total_demand)}`); }
    catch (e) { toast.bad("Settlement failed", e.message); } finally { setSettling(false); }
  }

  return (
    <>
      <div className="page-head">
        <div><h1>Partner Network</h1><div className="sub">Car owners who supply cars for your duties. Each partner is one vendor in the Vendor Master, so bank details and TDS are shared with every other workspace. A partner accepts duties only while the wallet holds the minimum.</div></div>
        <div className="page-head__actions">
          <Button icon="send" onClick={() => setPush(true)}>Push a duty</Button>
          <Button primary icon="plus" onClick={() => setOnboard(true)}>Add partner</Button>
        </div>
      </div>

      <StatGrid cols={5}>
        <StatCard label="Partners" value={vendors.length} icon="store" tone="brand" sub={`${approved} approved`} loading={loading} />
        <StatCard label="Pending approval" value={pending} icon="clock" tone={pending ? "warn" : "ink"} sub={pending ? "review GST, RC and photos" : "queue is clear"} onClick={() => setTab("vendors")} loading={loading} />
        <StatCard label="Low wallets" value={low} icon="alertCircle" tone={low ? "bad" : "ok"} sub={low ? "cannot accept duties" : "all above minimum"} loading={loading} />
        <StatCard label="Wallets held" value={rupees(walletTotal)} icon="wallet" tone="info" sub="across all partners" loading={loading} />
        <StatCard label="Open duty pushes" value={openPushes} icon="send" tone={openPushes ? "warn" : "ink"} sub="first to accept wins" onClick={() => setTab("push")} loading={loading} />
      </StatGrid>

      <Tabs value={tab} onChange={setTab} options={[
        { value: "vendors", label: "Partners", icon: "store", count: vendors.length },
        { value: "push", label: "Duty push", icon: "send", count: pushes.length },
        { value: "settle", label: "Settlements", icon: "recon", count: runs.length },
      ]} />

      {tab === "vendors" && (
        loading ? <Skeleton rows={4} /> : !vendors.length ? (
          <EmptyState icon="store" title="No partners yet" hint="Add a partner car owner, or bring in a supplier you already have in the Vendor Master. Partners get a wallet and duty pushes for their city." action={<Button primary icon="plus" onClick={() => setOnboard(true)}>Add partner</Button>} />
        ) : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Partner</th><th>City</th><th>Cabs</th><th>GST</th><th style={{ minWidth: 200 }}>Wallet</th><th>Reliability</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {vendors.map((v) => {
                const bal = Number(v.wallet?.balance || 0), min = Number(v.wallet?.min_balance || MIN_DEFAULT);
                const isLow = bal < min;
                return (
                  <tr key={v.id}>
                    <td><div className="tbl-user"><Avatar name={v.name} square soft /><div><b>{v.name}</b><small><span className="mono">{v.vendor_code || `#${v.id}`}</span>{v.owner_name ? " · " + v.owner_name : ""}{v.phone ? " · " + v.phone : ""}</small></div></div></td>
                    <td>{v.city || <span className="sub">-</span>}{v.state ? <div className="sub">{v.state}</div> : null}</td>
                    <td>{v.num_cabs ?? <span className="sub">-</span>}</td>
                    <td>{v.gstin ? <Badge tone="ok" tiny>GST</Badge> : <span className="sub">none</span>}</td>
                    <td>
                      <div className="u-between" style={{ gap: 8 }}><span className={`num ${isLow ? "money-neg" : ""}`} style={{ fontWeight: 650 }}>{rupees(bal)}</span>{isLow && <Badge tone="bad" tiny>below min</Badge>}</div>
                      <Progress value={Math.min(100, (bal / Math.max(min, 1)) * 50)} tone={isLow ? "bad" : "ok"} style={{ marginTop: 6, height: 5 }} />
                      <div className="sub" style={{ fontSize: 11, marginTop: 3 }}>minimum {rupees(min)}</div>
                    </td>
                    <td>{v.reliability_score != null ? <span className={`num ${v.reliability_score < 70 ? "money-neg" : ""}`}>{Math.round(v.reliability_score)}</span> : <span className="sub">-</span>}{v.no_shows ? <div className="sub">{v.no_shows} no-show{v.no_shows > 1 ? "s" : ""}</div> : null}</td>
                    <td><Badge tone={vStatus[v.status] || "muted"} dot>{v.status}</Badge>{v.vendor_status === "on_hold" && <div className="sub" style={{ fontSize: 11 }}>on hold in master</div>}</td>
                    <td className="u-right">
                      <div className="tbl-actions">
                        {v.status === "pending" && <><Button small className="ok-soft" icon="checkSmall" onClick={() => decide(v.id, true)}>Approve</Button><Button small className="danger-soft" icon="x" onClick={() => decide(v.id, false)}>Decline</Button></>}
                        <Button small icon="wallet" onClick={() => setWallet(v)}>Wallet</Button>
                        <Button small plain icon="external" title="Open in the Vendor Master" onClick={() => navigate("/core/vendors?ws=vehicle_rental")}>Master</Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        ))}

      {tab === "push" && (
        pq.loading && !pq.data ? <Skeleton rows={3} /> : !pushes.length ? (
          <EmptyState icon="send" title="No duties pushed yet" hint="Push a duty and every eligible partner in that city gets a buzzer. For a customer's inquiry, push it from the Inquiries screen: the booking is created on the car the winning partner names." action={<Button primary icon="send" onClick={() => setPush(true)}>Push a duty</Button>} />
        ) : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Duty</th><th>For</th><th>City</th><th>Class</th><th className="num">Partner rate</th><th>Notified</th><th>Won by</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {pushes.map((p) => (
                <tr key={p.id}>
                  <td><strong>#{p.id}</strong>{p.created_at && <div className="sub">{ago(p.created_at)}</div>}</td>
                  <td>{p.customer_name ? <><b>{p.customer_name}</b><div className="sub">{p.booking_no ? p.booking_no : "customer inquiry"}</div></> : <span className="sub">open duty</span>}</td>
                  <td>{p.city || ""}</td><td><Badge>{p.vehicle_class || "any"}</Badge></td>
                  <td className="num">{p.vendor_rate != null ? rupees(p.vendor_rate) : <span className="sub">-</span>}</td>
                  <td><span className="u-flex" style={{ gap: 5 }}><Icon name="users" size={13} style={{ color: "var(--text-4)" }} />{p.notified_count}</span></td>
                  <td>{p.assigned_vendor_id ? <Badge tone="ok" dot>{p.assigned_vendor_name || `partner #${p.assigned_vendor_id}`}</Badge> : <span className="sub">waiting</span>}</td>
                  <td><Badge tone={pStatus[p.status] || "muted"} dot>{p.status}</Badge></td>
                  <td className="u-right"><Button small icon="eye" onClick={() => setOffers(p)}>Offers</Button></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        ))}

      {tab === "settle" && (
        <>
          <Card style={{ marginBottom: 14 }} className="u-between">
            <div className="u-flex" style={{ gap: 12 }}>
              <span className="sc__icon" style={{ width: 40, height: 40 }}><Icon name="recon" size={18} /></span>
              <div><b style={{ fontSize: 14 }}>Settlement run</b><div className="sub">Pays every positive wallet down to its minimum and flags partners who owe you. Runs against the live ledger.</div></div>
            </div>
            <Button primary icon="zap" busy={settling} onClick={runSettle}>Run settlement</Button>
          </Card>
          {rq.loading && !rq.data ? <Skeleton rows={3} /> : !runs.length ? <EmptyState icon="recon" title="No settlement runs yet" hint="The first run appears here with who was paid and who owes." /> : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Run</th><th>When</th><th>Partners paid</th><th className="num">Total paid</th><th>Owe you</th><th className="num">Demand</th></tr></thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id}><td><strong>#{r.id}</strong></td><td>{fmtDateTime(r.created_at)}</td><td>{r.vendors_paid}</td><td className="num money-pos">{rupees(r.total_paid)}</td><td>{r.vendors_demand}</td><td className={`num ${r.total_demand > 0 ? "money-neg" : ""}`}>{rupees(r.total_demand)}</td></tr>
                ))}
              </tbody>
            </table></div>
          )}
        </>
      )}

      {onboard && <OnboardModal onClose={() => setOnboard(false)} onSaved={(v) => { setOnboard(false); vq.reload?.(); toast.ok(v?.reused_master ? "Existing vendor joined the network" : "Partner added", "Approve once GST, RC and photos check out"); }} />}
      {wallet && <WalletModal vendor={wallet} onClose={() => setWallet(null)} onChange={() => vq.reload?.()} />}
      {push && <PushModal onClose={() => setPush(false)} onSaved={() => { setPush(false); pq.reload?.(); vq.reload?.(); }} />}
      {offers && <OffersModal push={offers} onClose={() => setOffers(null)} onAccepted={() => { pq.reload?.(); }} />}
    </>
  );
}

function Field({ label, hint, ...p }) { return <label className="field">{label}<input {...p} />{hint && <div className="field-hint">{hint}</div>}</label>; }

/** Join an existing Vendor Master supplier to the network, or register a new business. */
function OnboardModal({ onClose, onSaved }) {
  const cities = useCities();
  const [mode, setMode] = React.useState("new");
  const [q, setQ] = React.useState("");
  const jq = useAsync(() => (mode === "existing" ? api(`/rental/vendors/joinable?q=${encodeURIComponent(q)}`) : Promise.resolve({ vendors: [] })), [mode, q]);
  const [picked, setPicked] = React.useState(null);
  const [f, setF] = React.useState({ name: "", owner_name: "", phone: "", city: "", state: "", num_cabs: "", gstin: "", pan: "", bank_account: "", bank_ifsc: "" });
  React.useEffect(() => { if (!f.city && cities[0]) setF((s) => ({ ...s, city: cities[0] })); }, [cities.join("|")]); // eslint-disable-line
  const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState("");
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  async function save() {
    setErr(""); setBusy(true);
    try {
      const body = mode === "existing"
        ? { name: picked.name, phone: picked.phone, city: picked.city, owner_name: f.owner_name, num_cabs: f.num_cabs ? Number(f.num_cabs) : null }
        : { ...f, num_cabs: f.num_cabs ? Number(f.num_cabs) : null };
      const r = await api("/rental/vendors", { method: "POST", body });
      onSaved(r.vendor);
    } catch (e) { setErr(e.message); setBusy(false); }
  }
  const canSave = mode === "existing" ? !!(picked && picked.phone) : !!(f.name && f.phone);
  return (
    <Modal title="Add a partner" onClose={onClose} actions={<><Button onClick={onClose}>Cancel</Button><Button primary busy={busy} disabled={!canSave} onClick={save} icon="checkSmall">{mode === "existing" ? "Join the network" : "Add partner"}</Button></>}>
      {err && <div className="error-note" style={{ marginBottom: 12 }}>{err}</div>}
      <Segmented value={mode} onChange={(m) => { setMode(m); setPicked(null); }} options={[{ value: "new", label: "New business", icon: "plus" }, { value: "existing", label: "From the Vendor Master", icon: "store" }]} />
      <div style={{ height: 14 }} />
      {mode === "existing" ? (
        <>
          <label className="field">Search suppliers you already have<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="name, mobile, vendor code or city" autoFocus /></label>
          <div className="vehpick" style={{ maxHeight: 260, overflow: "auto", marginTop: 8 }}>
            {jq.loading && !jq.data ? <Skeleton rows={2} /> : !(jq.data?.vendors || []).length ? <EmptyState compact icon="store" title="No matching supplier outside the network" hint="Every master vendor that matches is already a partner, or try another search." /> :
              (jq.data.vendors || []).map((v) => (
                <button type="button" key={v.id} className={`notif ${picked?.id === v.id ? "notif--info" : ""}`} onClick={() => setPicked(v)} style={{ width: "100%" }}>
                  <span className="notif__ic"><Icon name="store" size={15} /></span>
                  <span className="notif__body"><span className="notif__t">{v.name}<small className="mono">{v.vendor_code || ""}</small></span><span className="notif__s">{[v.phone, v.city, (v.vendor_type || "").replace(/_/g, " ")].filter(Boolean).join(" · ")}{!v.phone ? " · no mobile on file, add one in the Vendor Master first" : ""}</span></span>
                </button>
              ))}
          </div>
          {picked && <div className="rental-grid2" style={{ marginTop: 12 }}>
            <Field label="Owner name" value={f.owner_name} onChange={set("owner_name")} />
            <Field label="Number of cars for rental" value={f.num_cabs} onChange={set("num_cabs")} inputMode="numeric" />
          </div>}
          <div className="sub" style={{ marginTop: 10 }}>Their master record (bank, GST, TDS) stays exactly as it is; the network only adds approval, wallet and duties.</div>
        </>
      ) : (
        <>
          <div className="eyebrow" style={{ marginBottom: 8 }}>Business</div>
          <div className="rental-grid2">
            <Field label="Business name" value={f.name} onChange={set("name")} placeholder="Sai Travels" />
            <Field label="Owner name" value={f.owner_name} onChange={set("owner_name")} />
            <Field label="Mobile" value={f.phone} onChange={set("phone")} inputMode="numeric" placeholder="10-digit mobile" hint="If this number is already a vendor, that record is reused" />
            <Field label="Number of cars" value={f.num_cabs} onChange={set("num_cabs")} inputMode="numeric" />
            <label className="field">City<input list="partner-cities" value={f.city} onChange={set("city")} /><datalist id="partner-cities">{cities.map((c) => <option key={c} value={c} />)}</datalist></label>
            <Field label="State" value={f.state} onChange={set("state")} />
          </div>
          <div className="eyebrow" style={{ margin: "16px 0 8px" }}>Tax &amp; bank</div>
          <div className="rental-grid2">
            <Field label="GSTIN" value={f.gstin} onChange={set("gstin")} className="mono" />
            <Field label="PAN" value={f.pan} onChange={set("pan")} className="mono" />
            <Field label="Bank account" value={f.bank_account} onChange={set("bank_account")} className="mono" />
            <Field label="IFSC" value={f.bank_ifsc} onChange={set("bank_ifsc")} className="mono" />
          </div>
          <div className="sub" style={{ marginTop: 10 }}>A new business is created in the Vendor Master on hold, and becomes active when you approve it here.</div>
        </>
      )}
    </Modal>
  );
}

function WalletModal({ vendor, onClose, onChange }) {
  const q = useAsync(() => api(`/rental/vendors/${vendor.id}/wallet`), [vendor.id]);
  const [amt, setAmt] = React.useState("");
  const [ref, setRef] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const w = q.data?.wallet; const entries = q.data?.entries || [];
  const bal = Number(w?.balance || 0), min = Number(w?.min_balance || MIN_DEFAULT);
  async function topup() {
    if (!(Number(amt) > 0)) return; setBusy(true);
    try { await api(`/rental/vendors/${vendor.id}/topup`, { method: "POST", body: { amount: Number(amt), ref: ref || "manual" } }); toast.ok("Wallet topped up", rupees(amt) + " credited"); setAmt(""); setRef(""); q.reload?.(); onChange?.(); }
    catch (e) { toast.bad("Top up failed", e.message); } finally { setBusy(false); }
  }
  return (
    <Modal title={<span className="mh"><Avatar name={vendor.name} square soft /><span>{vendor.name}<small>{vendor.vendor_code ? vendor.vendor_code + " · " : ""}Wallet and ledger</small></span></span>} wide onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}>
      <StatGrid cols={3} style={{ marginBottom: 14 }}>
        <StatCard compact label="Balance" value={rupees(bal)} icon="wallet" tone={bal < min ? "bad" : "ok"} sub={bal < min ? "below minimum, cannot accept duties" : "eligible for duties"} />
        <StatCard compact label="Minimum to accept" value={rupees(min)} icon="lock" tone="ink" />
        <StatCard compact label="Movements" value={entries.length} icon="activity" tone="info" />
      </StatGrid>
      <div className="callout" style={{ marginBottom: 14, alignItems: "flex-end", gap: 10 }}>
        <label className="field" style={{ flex: "0 0 160px" }}>Top up amount<input value={amt} onChange={(e) => setAmt(e.target.value)} placeholder="2000" inputMode="numeric" onKeyDown={(e) => e.key === "Enter" && topup()} /></label>
        <label className="field" style={{ flex: "0 0 180px" }}>UTR / reference<input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="UPI reference" /></label>
        <Button primary icon="plus" busy={busy} onClick={topup}>Top up</Button>
        <span className="sub" style={{ marginLeft: "auto" }}>Cash collected by the partner is debited automatically at trip close.</span>
      </div>
      <div className="eyebrow" style={{ marginBottom: 8 }}>Ledger</div>
      {q.loading && !q.data ? <Skeleton rows={3} /> : !entries.length ? <EmptyState compact icon="wallet" title="No wallet movements yet" /> : (
        <div className="table-wrap" style={{ boxShadow: "none" }}><table className="table">
          <thead><tr><th>Type</th><th>When</th><th className="num">Amount</th><th className="num">Balance after</th><th>Note</th></tr></thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id}>
                <td><Badge tone={e.direction === "credit" ? "ok" : "bad"} dot>{e.entry_type.replace(/_/g, " ")}</Badge></td><td>{fmtDateTime(e.at)}</td>
                <td className={`num ${e.direction === "credit" ? "money-pos" : "money-neg"}`}>{e.direction === "credit" ? "+" : "-"}{rupees(e.amount)}</td>
                <td className="num">{rupees(e.balance_after)}</td>
                <td className="sub">{e.note || e.ref || ""}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </Modal>
  );
}

function PushModal({ onClose, onSaved }) {
  const cities = useCities();
  const [f, setF] = React.useState({ city: "", vehicle_class: "SUV", vendor_rate: "", pickup_at: "", return_at: "" });
  React.useEffect(() => { if (!f.city && cities[0]) setF((s) => ({ ...s, city: cities[0] })); }, [cities.join("|")]); // eslint-disable-line
  const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState(""); const [res, setRes] = React.useState(null);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  async function push() { setErr(""); setBusy(true); try { const r = await api("/rental/duty-push", { method: "POST", body: { ...f, vendor_rate: f.vendor_rate ? Number(f.vendor_rate) : null } }); setRes(r); } catch (e) { setErr(e.message); } setBusy(false); }
  return (
    <Modal title="Push a duty to partners" onClose={onClose} actions={res ? <Button primary onClick={onSaved}>Done</Button> : <><Button onClick={onClose}>Cancel</Button><Button primary icon="send" busy={busy} disabled={!f.city} onClick={push}>Push</Button></>}>
      {err && <div className="error-note" style={{ marginBottom: 12 }}>{err}</div>}
      {res ? (
        <div className="ok-note" style={{ alignItems: "center" }}><Icon name="checkCircle" size={18} /><div>Pushed to <b>{res.notified}</b> partners ({res.eligible} eligible to accept). First to accept wins, within 10 minutes. Partners with WhatsApp or SMS set up in the Notification Center get the buzzer on their phone.</div></div>
      ) : (
        <>
          <div className="callout" style={{ marginBottom: 12 }}><Icon name="info" size={15} /><span>For a customer's inquiry, use <b>Push to partners</b> on the Inquiries screen instead: the booking is then created on the car the winning partner names.</span></div>
          <div className="rental-grid2">
            <label className="field">City<input list="push-cities" value={f.city} onChange={set("city")} /><datalist id="push-cities">{cities.map((c) => <option key={c} value={c} />)}</datalist></label>
            <label className="field">Class<select value={f.vehicle_class} onChange={set("vehicle_class")}>{CLASSES.map((c) => <option key={c}>{c}</option>)}</select></label>
            <Field label="Partner rate (₹)" value={f.vendor_rate} onChange={set("vendor_rate")} placeholder="4800" inputMode="numeric" hint="What the partner earns for this duty" />
            <div />
            <label className="field">Pickup<input type="datetime-local" value={f.pickup_at} onChange={set("pickup_at")} /></label>
            <label className="field">Return<input type="datetime-local" value={f.return_at} onChange={set("return_at")} /></label>
          </div>
        </>
      )}
    </Modal>
  );
}

/** Offers on a duty; the office can accept on a partner's behalf (and name their car for a customer deal). */
function OffersModal({ push, onClose, onAccepted }) {
  const q = useAsync(() => api(`/rental/duty-push/${push.id}/offers`), [push.id]);
  const offers = q.data?.offers || [];
  const [picking, setPicking] = React.useState(null); // vendor id whose car is being chosen
  const cq = useAsync(() => (picking ? api(`/rental/duty-push/${push.id}/cars?vendor_id=${picking}`) : Promise.resolve({ cars: [] })), [picking]);
  const isDeal = !!(push.inquiry_id || push.customer_name);
  async function accept(vid, vehicleId) {
    try {
      const r = await api(`/rental/duty-push/${push.id}/accept`, { method: "POST", body: { vendor_id: vid, vehicle_id: vehicleId || null } });
      q.reload?.(); onAccepted?.(); setPicking(null);
      toast.ok("Duty assigned", r.booking ? `Booking ${r.booking.booking_no} created on the partner's car` : undefined);
    } catch (e) { toast.bad("Could not accept", e.message); }
  }
  const stTone = { notified: "info", accepted: "ok", lost: "muted", declined: "bad", expired: "muted" };
  return (
    <Modal title={`Duty #${push.id} · offers`} wide={!!picking} onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}>
      {isDeal && <div className="callout" style={{ marginBottom: 12 }}><Icon name="users" size={15} /><span>Customer deal{push.customer_name ? ` for ${push.customer_name}` : ""}. Accepting asks which of the partner's cars will serve it; the booking is created on that car.</span></div>}
      {q.loading && !q.data ? <Skeleton rows={3} /> : !offers.length ? <EmptyState compact icon="users" title="No eligible partners were in range" hint="Partners need an approved profile in this city and a wallet above the minimum." /> : (
        <div className="table-wrap" style={{ boxShadow: "none" }}><table className="table">
          <thead><tr><th>Partner</th><th>Eligible</th><th>State</th><th></th></tr></thead>
          <tbody>
            {offers.map((o) => (
              <tr key={o.id}>
                <td><div className="tbl-user"><Avatar name={o.vendor_name} size="sm" square soft /><b>{o.vendor_name}</b></div></td>
                <td>{o.eligible ? <Badge tone="ok" dot>yes</Badge> : <Badge tone="bad" dot>low balance</Badge>}</td>
                <td><Badge tone={stTone[o.state] || "muted"}>{o.state}</Badge></td>
                <td className="u-right">{o.state === "notified" && o.eligible && push.status === "open" ? (isDeal
                  ? <Button small className="ok-soft" icon="car" onClick={() => setPicking(o.vendor_id)}>Choose car</Button>
                  : <Button small className="ok-soft" icon="checkSmall" onClick={() => accept(o.vendor_id)}>Accept for partner</Button>) : ""}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      {picking && (
        <div style={{ marginTop: 14 }}>
          <div className="eyebrow" style={{ marginBottom: 8 }}>The partner's cars</div>
          {cq.loading && !cq.data ? <Skeleton rows={2} /> : !(cq.data?.cars || []).length ? <EmptyState compact icon="car" title="This partner has no cars registered" hint="Add their car in Onboarding & Compliance with the partner as owner." /> : (
            <div className="car-grid">
              {(cq.data.cars || []).map((c) => (
                <div key={c.id} className="card" style={{ padding: 12, opacity: c.can_serve ? 1 : 0.6 }}>
                  <div className="u-between"><CarArt cls={c.vehicle_class || c.brand_model} width={84} /><Plate no={c.registration_number} /></div>
                  <b style={{ display: "block", marginTop: 6 }}>{c.brand_model}</b>
                  <div className="sub">{c.class_label}{c.home_location ? " · " + c.home_location : ""}</div>
                  {c.can_serve ? <Button small primary icon="checkSmall" style={{ marginTop: 8 }} onClick={() => accept(picking, c.id)}>Serve with this car</Button>
                    : <div className="sub" style={{ marginTop: 8, color: "var(--bad)" }}>{c.reason}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
