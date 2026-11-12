import React from "react";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { Button, Switch, SwitchRow, Badge, Skeleton, StatCard, StatGrid, EmptyState, Callout } from "../../components/ui.jsx";
import { toast } from "../../components/toast.jsx";
import Icon from "../../icons.jsx";

const GROUPS = [
  { key: "Booking", icon: "calendar", title: "Booking rules", sub: "How a reservation is shaped before a car is promised" },
  { key: "Tracking", icon: "navigation", title: "Tracking thresholds", sub: "When the control tower raises an alert" },
  { key: "Compliance", icon: "shield", title: "Compliance gates", sub: "What must be true before a car goes out" },
  { key: "Finance", icon: "rupee", title: "Finance defaults", sub: "Tax defaults your CA sets, applied to every bill" },
];
const NUM_FIELDS = [
  { k: "min_booking_hours", label: "Minimum booking", hint: "Shortest rental the desk may confirm", unit: "hours", group: "Booking" },
  { k: "default_buffer_min", label: "Turnaround buffer", hint: "Cleaning and inspection gap between two bookings", unit: "min", group: "Booking" },
  { k: "default_deposit", label: "Default deposit", hint: "Used when the rate plan has no deposit of its own", unit: "₹", group: "Booking" },
  { k: "min_driver_age", label: "Minimum driver age", hint: "Younger renters are refused at KYC", unit: "years", group: "Booking" },
  { k: "overspeed_kmph", label: "Overspeed alert", hint: "A ping above this speed raises an alert", unit: "km/h", group: "Tracking" },
  { k: "offline_min", label: "Offline after", hint: "No ping for this long marks the car offline", unit: "min", group: "Tracking" },
  { k: "overdue_grace_min", label: "Overdue grace", hint: "How late a return may run before it is flagged", unit: "min", group: "Tracking" },
  { k: "online_min", label: "Online window", hint: "A ping inside this window counts as online", unit: "min", group: "Tracking" },
  { k: "default_gst_pct", label: "Default GST", hint: "CA-set. Empty means no GST is assumed", unit: "%", group: "Finance" },
];
const BOOL_FIELDS = [
  { k: "police_gate_handover", label: "Require cleared police verification at handover", hint: "Handover is blocked until the renter's verification is cleared", group: "Compliance" },
  { k: "require_onboarding_photos", label: "Require the stamped photo set to onboard", hint: "A car cannot be listed without its full photo set", group: "Compliance" },
];
const SECTIONS = [
  { key: "business", label: "Business", sub: "numbering, pricing, loyalty, integrations", icon: "store" },
  { key: "rules", label: "Rules", sub: "booking, tracking, compliance, finance", icon: "sliders" },
  { key: "roles", label: "Roles & Access", sub: "role templates in RBAC", icon: "shield" },
  { key: "notify", label: "Notifications", sub: "channels per event", icon: "bell" },
];

export default function RentalSettings() {
  const [tab, setTab] = React.useState("business");
  return (
    <>
      <div className="page-head">
        <div><h1>Configuration</h1><div className="sub">Tenant rules, role templates and notification channels for the rental workspace. Engines pick up changes within 30 seconds.</div></div>
      </div>
      <div className="settings">
        <nav className="settings__nav" aria-label="Settings sections">
          {SECTIONS.map((s) => (
            <button key={s.key} type="button" className={`settings__link ${tab === s.key ? "on" : ""}`} onClick={() => setTab(s.key)}>
              <Icon name={s.icon} size={16} /><span>{s.label}<small>{s.sub}</small></span>
            </button>
          ))}
        </nav>
        <div className="settings__body">
          {tab === "business" && <BusinessTab />}
          {tab === "rules" && <RulesTab />}
          {tab === "roles" && <RolesTab />}
          {tab === "notify" && <NotifyTab />}
        </div>
      </div>
    </>
  );
}

/**
 * How THIS operator runs its rental business: booking numbers, the pricing
 * model of its rate card, loyalty terms, and the keys other systems use to
 * reach it (GPS trackers, the website's call-back form). Stored as tenant
 * flags; the engine reads them within 30 seconds.
 */
function BusinessTab() {
  const q = useAsync(() => api("/rental/config"), []);
  const me = useAsync(() => api("/me").catch(() => null), []);
  const [f, setF] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [dirty, setDirty] = React.useState(false);
  const [showKey, setShowKey] = React.useState(false);
  React.useEffect(() => { if (q.data?.config && !f) setF({ ...(q.data.config.flags || {}) }); }, [q.data]); // eslint-disable-line
  if (!f) return <div className="card"><Skeleton lines={4} /></div>;
  const set = (k, v) => { setF((s) => ({ ...s, [k]: v })); setDirty(true); };
  const tenant = me.data?.tenant || null;
  const origin = window.location.origin;
  const newKey = () => { const a = new Uint8Array(20); (window.crypto || window.msCrypto).getRandomValues(a); set("gps_ingest_key", Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("")); setShowKey(true); };
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); toast.ok("Copied"); } catch { toast.info("Select and copy", text); } };
  async function save() {
    setBusy(true);
    try {
      const flags = { ...(q.data?.config?.flags || {}), ...f };
      for (const k of ["loyalty_pct", "referral_pct", "code_valid_days", "fuel_price_per_litre"]) flags[k] = flags[k] === "" || flags[k] == null ? null : Number(flags[k]);
      flags.booking_prefix = (flags.booking_prefix || "").trim().toUpperCase() || null;
      flags.code_prefix = (flags.code_prefix || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "") || null;
      await api("/rental/config", { method: "PATCH", body: { flags } });
      q.reload?.(); setDirty(false); toast.ok("Business settings saved", "New bookings and codes use them within 30 seconds");
    } catch (e) { toast.bad("Could not save", e.message); } finally { setBusy(false); }
  }
  const Row = ({ label, hint, children }) => <div className="settings__row"><div><b>{label}</b><small>{hint}</small></div><div className="u-flex" style={{ justifyContent: "flex-end", gap: 8 }}>{children}</div></div>;
  const gpsUrl = tenant ? `${origin}/gps/v1/${tenant.slug || tenant.id}/generic` : "";
  const intakeUrl = `${origin}/intake/v1/inquiry`;
  return (
    <>
      <section className="card settings__group">
        <div className="settings__group-head"><span className="settings__group-ic"><Icon name="receipt" size={17} /></span><div><b>Bookings and pricing</b><small>How a booking is numbered and how the rate card prices it</small></div></div>
        <div className="settings__group-body">
          <Row label="Booking number prefix" hint="Sequential numbers like YT-1011. Leave empty for random REN codes"><input className="input mono" style={{ maxWidth: 160, textAlign: "right" }} value={f.booking_prefix || ""} onChange={(e) => set("booking_prefix", e.target.value)} placeholder="YT-" /></Row>
          <Row label="Pricing model" hint="Packages: 12 hr and 24 hr slabs with up to 3 extra hours before the next slab (12 hr price = the plan's 12 hr rate)">
            <select className="input" style={{ maxWidth: 260 }} value={f.pricing_model || "daily"} onChange={(e) => set("pricing_model", e.target.value === "daily" ? null : e.target.value)}>
              <option value="daily">Per day (days rounded up)</option>
              <option value="packages">12 hr / 24 hr packages</option>
            </select>
          </Row>
          <Row label="Fuel price" hint="Charged per litre short at return, on full-to-full cars"><input className="input" style={{ maxWidth: 160, textAlign: "right" }} inputMode="decimal" value={f.fuel_price_per_litre ?? ""} onChange={(e) => set("fuel_price_per_litre", e.target.value)} placeholder="100" /><span className="sub" style={{ width: 44, fontWeight: 600 }}>₹ / L</span></Row>
          <Row label="Inquiry only" hint="Customers never see a rate before the office confirms it on a call; the website and app only raise inquiries"><Switch checked={!!f.inquiry_only} onChange={(v) => set("inquiry_only", v)} /></Row>
        </div>
      </section>

      <section className="card settings__group">
        <div className="settings__group-head"><span className="settings__group-ic"><Icon name="gift" size={17} /></span><div><b>Loyalty and referral</b><small>Codes issued on completed rentals and to referred customers</small></div></div>
        <div className="settings__group-body">
          <Row label="Loyalty code" hint="Off the base fare of the next booking, issued on every completed rental. 0 turns it off"><input className="input" style={{ maxWidth: 160, textAlign: "right" }} inputMode="decimal" value={f.loyalty_pct ?? ""} onChange={(e) => set("loyalty_pct", e.target.value)} placeholder="5" /><span className="sub" style={{ width: 44, fontWeight: 600 }}>%</span></Row>
          <Row label="Referral code" hint="Off a referred customer's first booking; the referrer earns the same after it completes"><input className="input" style={{ maxWidth: 160, textAlign: "right" }} inputMode="decimal" value={f.referral_pct ?? ""} onChange={(e) => set("referral_pct", e.target.value)} placeholder="10" /><span className="sub" style={{ width: 44, fontWeight: 600 }}>%</span></Row>
          <Row label="Codes valid for" hint="Days before an unused code expires"><input className="input" style={{ maxWidth: 160, textAlign: "right" }} inputMode="numeric" value={f.code_valid_days ?? ""} onChange={(e) => set("code_valid_days", e.target.value)} placeholder="90" /><span className="sub" style={{ width: 44, fontWeight: 600 }}>days</span></Row>
          <Row label="Code prefix" hint="Letters at the start of every code. Empty uses the first letters of your business name"><input className="input mono" style={{ maxWidth: 160, textAlign: "right" }} value={f.code_prefix || ""} onChange={(e) => set("code_prefix", e.target.value)} placeholder={(tenant?.name || "RNT").replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase()} /></Row>
        </div>
      </section>

      <section className="card settings__group">
        <div className="settings__group-head"><span className="settings__group-ic"><Icon name="navigation" size={17} /></span><div><b>Connections</b><small>How GPS trackers and your website reach this console</small></div></div>
        <div className="settings__group-body">
          <Row label="GPS device key" hint="Trackers (Traccar, Wialon, LocoNav or any generic device) send it in the X-Device-Key header. Without a key the webhook stays closed">
            <input className="input mono" style={{ maxWidth: 260 }} readOnly value={f.gps_ingest_key ? (showKey ? f.gps_ingest_key : "•".repeat(12) + String(f.gps_ingest_key).slice(-4)) : "not set"} />
            {f.gps_ingest_key && <Button small plain onClick={() => setShowKey((v) => !v)}>{showKey ? "Hide" : "Show"}</Button>}
            {f.gps_ingest_key && <Button small plain icon="copy" onClick={() => copy(f.gps_ingest_key)}>Copy</Button>}
            <Button small icon="refresh" onClick={newKey}>{f.gps_ingest_key ? "Rotate" : "Generate"}</Button>
          </Row>
          {gpsUrl && <Row label="GPS webhook" hint="POST positions here, one payload or a batch of up to 200; swap generic for traccar, wialon or loconav"><code className="mono" style={{ fontSize: 12 }}>{gpsUrl}</code><Button small plain icon="copy" onClick={() => copy(gpsUrl)}>Copy</Button></Row>}
          <Row label="Website call-back form" hint={`POST name, phone, vehicle_type, pickup_at, return_at with tenant "${tenant?.slug || tenant?.id || ""}"; the lead lands in Inquiries with the call clock running`}><code className="mono" style={{ fontSize: 12 }}>{intakeUrl}</code><Button small plain icon="copy" onClick={() => copy(intakeUrl)}>Copy</Button></Row>
        </div>
      </section>

      <div className="savebar">
        <span className="savebar__msg">{dirty ? <><Icon name="alertCircle" size={14} style={{ color: "var(--warn)", verticalAlign: -2, marginRight: 6 }} />Unsaved changes{f.gps_ingest_key && showKey ? ". Copy the new GPS key before you save" : ""}</> : "All changes saved"}</span>
        <div className="u-flex">
          {dirty && <Button onClick={() => { setF({ ...(q.data?.config?.flags || {}) }); setDirty(false); }}>Discard</Button>}
          <Button primary icon="checkSmall" busy={busy} disabled={!dirty} onClick={save}>Save business settings</Button>
        </div>
      </div>
    </>
  );
}

function RulesTab() {
  const q = useAsync(() => api("/rental/config"), []);
  const [f, setF] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [dirty, setDirty] = React.useState(false);
  React.useEffect(() => { if (q.data?.config && !f) setF({ ...q.data.config }); }, [q.data]); // eslint-disable-line
  if (!f) return <div className="card"><Skeleton lines={4} /></div>;
  const set = (k, v) => { setF((s) => ({ ...s, [k]: v })); setDirty(true); };
  async function save() {
    setBusy(true);
    try {
      const body = {}; for (const n of NUM_FIELDS) body[n.k] = f[n.k] === "" || f[n.k] == null ? null : Number(f[n.k]);
      for (const b of BOOL_FIELDS) body[b.k] = f[b.k] ? 1 : 0;
      body.default_sac_code = f.default_sac_code || null;
      await api("/rental/config", { method: "PATCH", body });
      setDirty(false); toast.ok("Configuration saved", "Engines pick this up within 30 seconds");
    } catch (e) { toast.bad("Could not save", e.message); } finally { setBusy(false); }
  }
  return (
    <>
      {GROUPS.map((g) => (
        <section key={g.key} className="card settings__group">
          <div className="settings__group-head">
            <span className="settings__group-ic"><Icon name={g.icon} size={17} /></span>
            <div><b>{g.title}</b><small>{g.sub}</small></div>
          </div>
          <div className="settings__group-body">
            {NUM_FIELDS.filter((n) => n.group === g.key).map((n) => (
              <div key={n.k} className="settings__row">
                <div><b>{n.label}</b><small>{n.hint}</small></div>
                <div className="u-flex" style={{ justifyContent: "flex-end", gap: 8 }}>
                  <input className="input" style={{ maxWidth: 160, textAlign: "right" }} inputMode="decimal" value={f[n.k] ?? ""} onChange={(e) => set(n.k, e.target.value)} placeholder="not set" />
                  <span className="sub" style={{ width: 44, fontWeight: 600 }}>{n.unit}</span>
                </div>
              </div>
            ))}
            {g.key === "Finance" && (
              <div className="settings__row">
                <div><b>Default SAC code</b><small>Services Accounting Code printed on every rental invoice</small></div>
                <div className="u-flex" style={{ justifyContent: "flex-end", gap: 8 }}>
                  <input className="input mono" style={{ maxWidth: 160, textAlign: "right" }} value={f.default_sac_code ?? ""} onChange={(e) => set("default_sac_code", e.target.value)} placeholder="9973" />
                  <span className="sub" style={{ width: 44 }} />
                </div>
              </div>
            )}
            {BOOL_FIELDS.filter((b) => b.group === g.key).map((b) => (
              <div key={b.k} className="settings__row">
                <div><b>{b.label}</b><small>{b.hint}</small></div>
                <div className="u-flex" style={{ justifyContent: "flex-end" }}><Switch checked={!!f[b.k]} onChange={(v) => set(b.k, v)} /></div>
              </div>
            ))}
          </div>
        </section>
      ))}
      <div className="savebar">
        <span className="savebar__msg">{dirty ? <><Icon name="alertCircle" size={14} style={{ color: "var(--warn)", verticalAlign: -2, marginRight: 6 }} />Unsaved changes</> : "All changes saved"}</span>
        <div className="u-flex">
          {dirty && <Button onClick={() => { setF({ ...q.data.config }); setDirty(false); }}>Discard</Button>}
          <Button primary icon="checkSmall" busy={busy} disabled={!dirty} onClick={save}>Save configuration</Button>
        </div>
      </div>
    </>
  );
}

function RolesTab() {
  const q = useAsync(() => api("/rental/config/roles"), []);
  const [busy, setBusy] = React.useState(false);
  const templates = q.data?.templates || [];
  const seeded = q.data?.seeded || 0;
  async function seed() { setBusy(true); try { await api("/rental/config/seed-roles", { method: "POST" }); q.reload?.(); toast.ok("Role templates synced"); } catch (e) { toast.bad("Sync failed", e.message); } finally { setBusy(false); } }
  return (
    <>
      <StatGrid>
        <StatCard label="Role templates" value={templates.length} icon="shield" tone="brand" sub="ready-made rental roles" />
        <StatCard label="Active in RBAC" value={seeded} icon="checkCircle" tone={seeded < templates.length ? "warn" : "ok"} sub={seeded < templates.length ? "some templates not yet seeded" : "all templates present"} />
      </StatGrid>
      <div className="card card--flush">
        <div className="settings__group-head">
          <span className="settings__group-ic"><Icon name="users" size={17} /></span>
          <div style={{ flex: 1 }}><b>Role templates</b><small>Seeds these roles into the tenant RBAC. Location Supervisor is scoped by the Locations grant.</small></div>
          <Button primary small icon="refresh" busy={busy} onClick={seed}>{seeded ? "Re-sync templates" : "Seed templates"}</Button>
        </div>
        {q.loading && !templates.length ? <div style={{ padding: 20 }}><Skeleton rows={3} /></div> : (
          <div className="table-wrap" style={{ border: 0, borderRadius: 0, boxShadow: "none" }}><table className="table">
            <thead><tr><th>Role</th><th>Scope</th><th>Modules</th><th>In RBAC</th></tr></thead>
            <tbody>
              {templates.map((t) => (
                <tr key={t.key}>
                  <td><strong>{t.label}</strong>{t.is_admin ? <Badge tone="info" tiny style={{ marginLeft: 6 }}>admin</Badge> : ""}<div className="sub">{t.sub}</div></td>
                  <td>{t.key === "rental_location_supervisor" ? <Badge tone="violet" dot>Location-scoped</Badge> : <span className="sub">All locations</span>}</td>
                  <td><div className="chiprow" style={{ gap: 4 }}>{(t.granted_modules || []).map((m) => <span key={m} className="pill tiny">{m.replace("rental.", "")}</span>)}</div></td>
                  <td>{t.present ? <Badge tone="ok" dot>Yes</Badge> : <Badge>No</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
    </>
  );
}

const CH_ICON = { inapp: "bell", email: "mail", sms: "message", whatsapp: "message" };
function NotifyTab() {
  const q = useAsync(() => api("/rental/config/notifications"), []);
  const [map, setMap] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [dirty, setDirty] = React.useState(false);
  React.useEffect(() => { if (q.data?.events && !map) { const m = {}; for (const e of q.data.events) m[e.key] = { ...e.channels }; setMap(m); } }, [q.data]); // eslint-disable-line
  if (!map) return <div className="card"><Skeleton lines={4} /></div>;
  const channels = q.data.channels || ["inapp", "email", "sms", "whatsapp"];
  const events = q.data.events || [];
  const toggle = (ek, ch) => { setMap((s) => ({ ...s, [ek]: { ...s[ek], [ch]: !s[ek][ch] } })); setDirty(true); };
  const onCount = (ch) => events.filter((e) => map[e.key]?.[ch]).length;
  async function save() { setBusy(true); try { await api("/rental/config/notifications", { method: "PUT", body: { notifications: map } }); setDirty(false); toast.ok("Notification channels saved"); } catch (e) { toast.bad("Could not save", e.message); } finally { setBusy(false); } }
  return (
    <>
      <Callout icon="info" brand>In-app is always on. Email, SMS and WhatsApp deliver only once the tenant's channel is connected; until then a switched-on event is queued, not lost.</Callout>
      <div className="card card--flush">
        <div className="settings__group-head">
          <span className="settings__group-ic"><Icon name="bell" size={17} /></span>
          <div style={{ flex: 1 }}><b>Channels per event</b><small>Who hears about what, and where</small></div>
          <div className="chiprow">{channels.map((c) => <span key={c} className="pill" style={{ textTransform: "capitalize" }}><Icon name={CH_ICON[c] || "bell"} size={12} />{c} <b style={{ marginLeft: 2 }}>{onCount(c)}</b></span>)}</div>
        </div>
        {!events.length ? <EmptyState compact icon="bell" title="No events defined" /> : (
          <div className="table-wrap" style={{ border: 0, borderRadius: 0, boxShadow: "none" }}><table className="table matrix">
            <thead><tr><th>Event</th>{channels.map((c) => <th key={c} style={{ textTransform: "capitalize" }}>{c}</th>)}</tr></thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.key}>
                  <td><strong>{e.label}</strong>{e.sub && <div className="sub">{e.sub}</div>}</td>
                  {channels.map((c) => (
                    <td key={c}><Switch small checked={!!map[e.key]?.[c]} disabled={c === "inapp"} onChange={() => toggle(e.key, c)} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
      <div className="savebar">
        <span className="savebar__msg">{dirty ? <><Icon name="alertCircle" size={14} style={{ color: "var(--warn)", verticalAlign: -2, marginRight: 6 }} />Unsaved changes</> : "All changes saved"}</span>
        <Button primary icon="checkSmall" busy={busy} disabled={!dirty} onClick={save}>Save channels</Button>
      </div>
    </>
  );
}
