import React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../../api.js";
import { useAsync, Modal } from "../../components/bits.jsx";

/**
 * NOTIFICATION CENTER: the module that owns messaging for every workspace.
 *
 * Five surfaces, in the order an operator needs them:
 *   Overview   is it on, what went out, what broke
 *   Events     the catalogue, and the on/off + channel matrix
 *   Templates  the message itself, with variable validation and a live preview
 *   Outbox     the ledger: every message, why it did or did not go
 *   Providers  which driver carries which channel, and dry-run vs live
 *
 * The screen's job is to make one thing impossible to miss: whether messages are
 * actually reaching people. Dry-run is the default and it says so everywhere,
 * because a console that looks like it is sending when it is not is worse than
 * one that plainly is not.
 */

const TABS = [
  ["overview", "Overview"],
  ["inbox", "Inbox"],
  ["events", "Events"],
  ["templates", "Templates"],
  ["carousel", "Carousel"],
  ["outbox", "Outbox"],
  ["providers", "Providers"],
  ["team", "Team"],
  ["optouts", "Opt-outs"],
];

const CHANNELS = ["whatsapp", "email", "sms", "inapp"];
const CH_LABEL = { whatsapp: "WhatsApp", email: "Email", sms: "SMS", inapp: "In-app" };

// Every outbox status, with the tone it deserves. `dry_run` is deliberately
// "info" and not "ok": it did not fail, but nothing reached anyone either.
const STATUS_TONE = {
  queued: "muted", scheduled: "info", sending: "info",
  sent: "ok", delivered: "ok", read: "ok",
  failed: "bad", cancelled: "muted", dry_run: "info",
  skipped_no_contact: "warn", skipped_optout: "warn", skipped_quiet: "muted",
  skipped_dedupe: "muted", skipped_no_template: "warn",
  held: "warn",
};
const STATUS_LABEL = {
  held: "Awaiting release",
  dry_run: "Dry run", skipped_no_contact: "No contact", skipped_optout: "Opted out",
  skipped_dedupe: "Duplicate", skipped_no_template: "No template", skipped_quiet: "Quiet hours",
};
const label = (s) => STATUS_LABEL[s] || (s || "").replace(/_/g, " ");

const WS_LABEL = {
  fleet_ops: "Fleet Ops", corporate: "Corporate", corporate_live: "Employee Transport",
  gov_contracts: "Government", vehicle_rental: "Vehicle Rental", enterprise_core: "Enterprise Core",
};

const when = (v) => (v ? String(v).replace("T", " ").slice(0, 16) : "-");
// QA-2026-11: a check that contacted nothing is "configured, not verified"
// (last_check_ok null), never a green tick.
const checkTone = (v) => (v === true || v === 1 ? "ok" : v === false || v === 0 ? "bad" : "info");
const checkWord = (v) => (v === true || v === 1 ? "checked" : v === false || v === 0 ? "check failed" : "configured, not verified");
const mins = (m) => (m == null ? "-" : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
// How many distinct {{vars}} a body uses: the count of positional values it will send.
const renderVarCount = (body) => new Set((String(body || "").match(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g) || [])).size;

export default function Notifications() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") || "overview";
  const setTab = (t) => setParams((p) => { const n = new URLSearchParams(p); n.set("tab", t); return n; }, { replace: true });

  const { data: ov, reload: reloadOv } = useAsync(() => api("/notify/overview"), []);
  const live = ov?.live_channels || [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Notification Center</h1>
          <div className="sub">
            Modules emit events · this decides who hears about them, on which channel
          </div>
        </div>
        <LiveBadge live={live} />
      </div>

      <div className="tabs">
        {TABS.map(([k, t]) => (
          <button key={k} className={`tab${tab === k ? " on" : ""}`} onClick={() => setTab(k)}>{t}</button>
        ))}
      </div>

      {tab === "overview" && <Overview data={ov} reload={reloadOv} onTab={setTab} />}
      {tab === "inbox" && <Inbox />}
      {tab === "events" && <Events />}
      {tab === "templates" && <Templates />}
      {tab === "carousel" && <Carousel />}
      {tab === "outbox" && <Outbox onChanged={reloadOv} />}
      {tab === "providers" && <Providers onChanged={reloadOv} />}
      {tab === "team" && <Team />}
      {tab === "optouts" && <OptOuts />}
    </>
  );
}

/** The single most important fact on the screen. */
function LiveBadge({ live }) {
  const real = live.filter((c) => c !== "inapp");
  return real.length ? (
    <span className="pill ok" title={`Live: ${real.map((c) => CH_LABEL[c]).join(", ")}`}>
      Live · {real.map((c) => CH_LABEL[c]).join(", ")}
    </span>
  ) : (
    <span className="pill warn" title="Messages are rendered and logged, but nothing is delivered">
      Dry run: nothing is being sent
    </span>
  );
}

/* ------------------------------------------------------------------ overview */
function Overview({ data, reload, onTab }) {
  const [busy, setBusy] = React.useState("");
  const s = data?.outbox_7d?.by_status || {};
  const delivered = (s.sent || 0) + (s.delivered || 0) + (s.read || 0);
  const skipped = Object.entries(s).filter(([k]) => k.startsWith("skipped")).reduce((a, [, v]) => a + v, 0);

  const run = async (what, fn) => {
    setBusy(what);
    try { await fn(); await reload(); } finally { setBusy(""); }
  };

  return (
    <>
      {/* QA-2026-11: the manual gate is never invisible again */}
      {(data?.held || 0) > 0 && (
        <div className="warn-note">
          <b>{data.held}</b> {data.held === 1 ? "message is" : "messages are"} awaiting release
          {data.manual_approval ? " (manual approval is on for this company)" : ""}.{" "}
          <button className="btn ghost tiny" onClick={() => onTab("outbox")}>Review in the Outbox</button>
        </div>
      )}
      <div className="stat-row">
        <div className="stat accent">
          <div className="k">Events in the catalogue</div>
          <div className="v">{data?.catalogue?.events ?? "-"}</div>
          <div className="s">{data?.catalogue?.priority1 ?? 0} priority 1 · {data?.catalogue?.emitted ?? 0} with a sender wired</div>
        </div>
        <div className="stat">
          <div className="k">Rules switched on</div>
          <div className="v">{data?.rules?.enabled ?? "-"}</div>
          <div className="s">of {data?.rules?.total ?? 0}</div>
        </div>
        <div className="stat">
          <div className="k">Messages · last 7 days</div>
          <div className="v">{data?.outbox_7d?.total ?? "-"}</div>
          <div className="s">{delivered} sent · {skipped} skipped</div>
        </div>
        <div className="stat bad">
          <div className="k">Failed</div>
          <div className="v">{s.failed || 0}</div>
          <div className="s">{s.failed ? "needs a look" : "clean"}</div>
        </div>
      </div>

      <div className="notif-grid">
        <section className="card">
          <h3>Channels</h3>
          <table className="mini">
            <tbody>
              {(data?.providers || []).map((p) => (
                <tr key={p.channel}>
                  <td>{CH_LABEL[p.channel]}</td>
                  <td className="muted">{p.driver}</td>
                  <td>
                    <span className={`pill ${p.mode === "live" ? "ok" : "info"}`}>
                      {p.mode === "live" ? "Live" : "Dry run"}
                    </span>
                  </td>
                  <td className="num">{data?.outbox_7d?.by_channel?.[p.channel] || 0}</td>
                  <td>
                    {p.last_check_at
                      ? <span className={`pill ${checkTone(p.last_check_ok)}`} title={p.last_error || ""}>
                          {checkWord(p.last_check_ok)}
                        </span>
                      : <span className="muted small">never checked</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row-actions">
            <button className="btn ghost small" onClick={() => onTab("providers")}>Configure providers</button>
          </div>
        </section>

        <section className="card">
          <h3>Run now</h3>
          <p className="muted small">
            The scheduler drains the queue every minute and sweeps expiry dates every six hours.
            These do the same thing on demand.
          </p>
          <div className="row-actions">
            <button className="btn small" disabled={!!busy}
              onClick={() => run("queue", () => api("/notify/run-queue", { method: "POST" }))}>
              {busy === "queue" ? "Draining…" : "Drain the queue"}
            </button>
            <button className="btn small" disabled={!!busy}
              onClick={() => run("sweep", () => api("/notify/sweep", { method: "POST" }))}>
              {busy === "sweep" ? "Sweeping…" : "Run the date sweeps"}
            </button>
          </div>
          <p className="muted small">
            Sweeps are safe to repeat: every sweep event carries a dedupe window, so a second
            run inside it records duplicates rather than sending them.
          </p>
        </section>
      </div>

      <section className="card">
        <h3>Latest messages</h3>
        <table className="mini">
          <thead><tr><th>When</th><th>Event</th><th>To</th><th>Channel</th><th>Status</th></tr></thead>
          <tbody>
            {(data?.recent || []).map((m) => (
              <tr key={m.id}>
                <td className="num">{when(m.created_at)}</td>
                <td><code className="small">{m.event_key}</code></td>
                <td>{m.recipient_name || m.recipient_contact || <span className="muted">-</span>}</td>
                <td>{CH_LABEL[m.channel]}</td>
                <td><span className={`pill ${STATUS_TONE[m.status] || "muted"}`}>{label(m.status)}</span></td>
              </tr>
            ))}
            {!(data?.recent || []).length && <tr><td colSpan={5} className="empty">Nothing sent yet</td></tr>}
          </tbody>
        </table>
        <div className="row-actions"><button className="btn ghost small" onClick={() => onTab("outbox")}>Open the outbox</button></div>
      </section>
    </>
  );
}

/* --------------------------------------------------------------------- inbox */
/**
 * QA-2026-11: the in-app channel's reader. Messages addressed to the signed-in
 * user on the in-app channel land here; opening one marks it read.
 */
function Inbox() {
  const [unreadOnly, setUnreadOnly] = React.useState(false);
  const { loading, data, error, reload } = useAsync(() => api(`/notify/inbox${unreadOnly ? "?unread=1" : ""}`), [unreadOnly]);
  const rows = data?.messages || [];
  const markRead = async (id) => { try { await api(`/notify/inbox/${id}/read`, { method: "POST" }); } finally { reload(); } };
  const markAll = async () => { try { await api("/notify/inbox/read-all", { method: "POST" }); } finally { reload(); } };
  return (
    <>
      <div className="filters">
        <label className="small"><input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} /> Unread only</label>
        <span className="muted small">{data?.unread ?? 0} unread of {data?.total ?? 0}</span>
        <button className="btn ghost small" onClick={reload}>Refresh</button>
        {(data?.unread || 0) > 0 && <button className="btn ghost small" onClick={markAll}>Mark all read</button>}
      </div>
      <p className="muted small">
        In-app messages for you: events addressed to a team role you answer to (ops, accounts,
        compliance, admin) on the In-app channel.
      </p>
      {error && <div className="error-note">{error}</div>}
      {loading && !rows.length ? <div className="empty">Loading…</div> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>When</th><th>Event</th><th>Message</th><th></th></tr></thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id} className={m.unread ? "" : "off"}>
                  <td className="num small">{when(m.created_at)}</td>
                  <td className="small">{m.label}{m.unread && <span className="pill accent tiny">new</span>}</td>
                  <td className="small">{m.body}</td>
                  <td>{m.unread && <button className="btn ghost tiny" onClick={() => markRead(m.id)}>Mark read</button>}</td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={4} className="empty">Nothing for you yet</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/* -------------------------------------------------------------------- events */
function Events() {
  const [ws, setWs] = React.useState("");
  const [pri, setPri] = React.useState("");
  const [q, setQ] = React.useState("");
  const { loading, data, error, reload } = useAsync(
    () => api(`/notify/catalogue?${new URLSearchParams({ ...(ws ? { workspace: ws } : {}), ...(pri ? { priority: pri } : {}), ...(q ? { q } : {}) })}`),
    [ws, pri, q]
  );
  const events = data?.events || [];
  const [open, setOpen] = React.useState(null);

  const [toggleErr, setToggleErr] = React.useState("");
  const toggle = async (ev, patch) => {
    setToggleErr("");
    try { await api(`/notify/rules/${ev.key}`, { method: "PATCH", body: patch }); }
    catch (err) { setToggleErr(`${ev.label}: ${err.message}`); }
    reload();
  };

  const byModule = React.useMemo(() => {
    const m = new Map();
    for (const e of events) {
      if (!m.has(e.module_key)) m.set(e.module_key, []);
      m.get(e.module_key).push(e);
    }
    return [...m.entries()];
  }, [events]);

  return (
    <>
      <div className="filters">
        <select value={ws} onChange={(e) => setWs(e.target.value)}>
          <option value="">All workspaces</option>
          {Object.entries(WS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={pri} onChange={(e) => setPri(e.target.value)}>
          <option value="">Any priority</option>
          <option value="1">Priority 1: revenue, safety, compliance</option>
          <option value="2">Priority 2</option>
          <option value="3">Priority 3</option>
        </select>
        <input placeholder="Search events…" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="muted small">{events.length} events</span>
      </div>

      {error && <div className="error-note">{error}</div>}
      {toggleErr && <div className="error-note">{toggleErr}</div>}
      {loading && !events.length ? <div className="empty">Loading…</div> : byModule.map(([mod, list]) => (
        <section className="card" key={mod}>
          <h3>{mod} <span className="muted small">{WS_LABEL[list[0].workspace] || list[0].workspace}</span></h3>
          <table className="mini rules">
            <thead>
              <tr>
                <th>Event</th><th>Trigger</th><th>Recipients</th>
                {CHANNELS.map((c) => <th key={c} className="ch">{CH_LABEL[c]}</th>)}
                <th>On</th><th></th>
              </tr>
            </thead>
            <tbody>
              {list.map((e) => (
                <tr key={e.key} className={e.enabled ? "" : "off"}>
                  <td>
                    <div className="ev-label">
                      {e.label}
                      {e.priority === 1 && <span className="pill accent tiny">P1</span>}
                      {e.severity === "critical" && <span className="pill bad tiny">critical</span>}
                      {!e.producer_wired && (
                        <span className="pill muted tiny" title="No module emits this event yet, so it cannot be switched on. It is listed so templates and rules are ready when the module ships.">
                          No sender wired yet
                        </span>
                      )}
                    </div>
                    <code className="small muted">{e.key}</code>
                  </td>
                  <td className="small">{e.trigger_kind}</td>
                  <td className="small">{e.recipient_roles.join(", ")}</td>
                  {CHANNELS.map((c) => {
                    const on = e.channels.includes(c);
                    const offered = e.default_channels.includes(c);
                    const hasTpl = (e.has_templates || []).includes(c);
                    return (
                      <td key={c} className="ch">
                        <button
                          className={`chip${on ? " on" : ""}${on && !hasTpl ? " warn" : ""}`}
                          title={on && !hasTpl ? `On, but there is no ${CH_LABEL[c]} template: messages will be skipped` : offered ? "" : "Not a default for this event"}
                          onClick={() => toggle(e, { channels: on ? e.channels.filter((x) => x !== c) : [...e.channels, c] })}
                        >
                          {on ? (hasTpl ? "✓" : "!") : "·"}
                        </button>
                      </td>
                    );
                  })}
                  <td>
                    <label className="switch" title={!e.producer_wired && !e.enabled ? "No sender wired yet: nothing emits this event" : ""}>
                      <input type="checkbox" checked={e.enabled}
                        disabled={!e.producer_wired && !e.enabled}
                        onChange={() => toggle(e, { enabled: !e.enabled })} />
                      <span />
                    </label>
                  </td>
                  <td><button className="btn ghost tiny" onClick={() => setOpen(e.key)}>Tune</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}

      {open && <EventModal eventKey={open} onClose={() => { setOpen(null); reload(); }} />}
    </>
  );
}

function EventModal({ eventKey, onClose }) {
  const { data, reload } = useAsync(() => api(`/notify/events/${eventKey}`), [eventKey]);
  const ev = data?.event;
  const rule = data?.rule;
  const [form, setForm] = React.useState(null);
  const [saveErr, setSaveErr] = React.useState("");
  const [saveOk, setSaveOk] = React.useState("");
  React.useEffect(() => {
    if (!data?.event) return;
    setForm({
      delay_minutes: rule?.delay_minutes || 0,
      dedupe_window_minutes: rule?.dedupe_window_minutes || 0,
      quiet_start_min: rule ? rule.quiet_start_min : null,
      quiet_end_min: rule ? rule.quiet_end_min : null,
      // QA-2026-11: recipients and the fallback channel are editable here
      recipient_roles: (rule?.recipient_roles && rule.recipient_roles.length ? rule.recipient_roles : data.event.recipient_roles) || [],
      fallback_channel: rule?.fallback_channel || "",
    });
  }, [rule?.id, data?.event?.key]);

  const save = async () => {
    setSaveErr(""); setSaveOk("");
    try {
      await api(`/notify/rules/${eventKey}`, { method: "PATCH", body: { ...form, fallback_channel: form.fallback_channel || null } });
      setSaveOk("Rule saved");
      reload();
    } catch (e) { setSaveErr(e.message); }
  };
  const toggleRole = (r) => setForm((f) => ({
    ...f, recipient_roles: f.recipient_roles.includes(r) ? f.recipient_roles.filter((x) => x !== r) : [...f.recipient_roles, r],
  }));

  if (!ev) return <Modal title="Loading…" onClose={onClose}><div className="empty">Loading…</div></Modal>;

  return (
    <Modal
      title={ev.label}
      onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Close</button><button className="btn" onClick={save}>Save rule</button></>}
    >
      <p className="muted small">{ev.description || <code>{ev.key}</code>}</p>

      <div className="kv">
        <div><span>Module</span><b>{ev.module_key}</b></div>
        <div><span>Trigger</span><b>{ev.trigger_kind}</b></div>
        <div><span>Category</span><b>{ev.category}</b></div>
        <div><span>Recipients</span><b>{ev.recipient_roles.join(", ")}</b></div>
      </div>

      {form && (
        <>
          <div className="form-row">
            <label>Delay (minutes)
              <input type="number" min="0" value={form.delay_minutes}
                onChange={(e) => setForm({ ...form, delay_minutes: Number(e.target.value) })} />
            </label>
            <label>Don't repeat within (minutes)
              <input type="number" min="0" value={form.dedupe_window_minutes}
                onChange={(e) => setForm({ ...form, dedupe_window_minutes: Number(e.target.value) })} />
            </label>
          </div>
          <div className="form-row">
            <label>Quiet from (IST)
              <input type="time" value={form.quiet_start_min == null ? "" : mins(form.quiet_start_min)}
                onChange={(e) => {
                  const [h, m] = e.target.value.split(":").map(Number);
                  setForm({ ...form, quiet_start_min: e.target.value ? h * 60 + m : null });
                }} />
            </label>
            <label>Quiet until (IST)
              <input type="time" value={form.quiet_end_min == null ? "" : mins(form.quiet_end_min)}
                onChange={(e) => {
                  const [h, m] = e.target.value.split(":").map(Number);
                  setForm({ ...form, quiet_end_min: e.target.value ? h * 60 + m : null });
                }} />
            </label>
          </div>
          {ev.severity === "critical" || data?.event?.bypass_quiet_hours ? (
            <p className="muted small">This event is time-critical: it is delivered when it happens regardless of quiet hours.</p>
          ) : null}

          <h4>Who receives it</h4>
          <div className="varlist">
            {[...new Set([...(ev.recipient_roles || []), ...form.recipient_roles])].map((r) => (
              <label key={r} className="chip">
                <input type="checkbox" checked={form.recipient_roles.includes(r)} onChange={() => toggleRole(r)} /> {r}
              </label>
            ))}
          </div>
          <label className="block small">Add another recipient
            <select value="" onChange={(e) => e.target.value && toggleRole(e.target.value)}>
              <option value="">Pick a role…</option>
              {(data.role_options || []).filter((r) => !form.recipient_roles.includes(r) && !(ev.recipient_roles || []).includes(r))
                .map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>

          <label className="block">If a message fails for good, send it on
            <select value={form.fallback_channel} onChange={(e) => setForm({ ...form, fallback_channel: e.target.value })}>
              <option value="">No fallback</option>
              {CHANNELS.map((c) => <option key={c} value={c}>{CH_LABEL[c]}</option>)}
            </select>
            <span className="muted small">For example WhatsApp to SMS: when WhatsApp refuses a message (or every retry fails) the same message goes once on this channel.</span>
          </label>
          {saveErr && <div className="error-note">{saveErr}</div>}
          {saveOk && <div className="ok-note small">{saveOk}</div>}
        </>
      )}

      {ev.producer_wired === false && (
        <div className="warn-note small">No sender wired yet: no module emits this event today, so it cannot be switched on.</div>
      )}

      <h4>Variables a template may use</h4>
      <div className="varlist">{ev.variables.map((v) => <code key={v}>{`{{${v}}}`}</code>)}</div>

      <h4>Templates</h4>
      {(data.templates || []).length ? (
        <table className="mini">
          <tbody>
            {data.templates.map((t) => (
              <tr key={t.id}>
                <td>{CH_LABEL[t.channel]}</td>
                <td>{t.name}</td>
                <td className="small muted">{(t.recipient_roles || []).join(", ") || "any role"}</td>
                <td>{t.provider_template_id
                  ? <span className="pill ok tiny">bound</span>
                  : <span className="pill muted tiny" title="No approved provider template: WhatsApp will refuse this outside the 24h window">unbound</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="muted small">No templates yet: messages for this event will be skipped.</p>}

      <h4>Recent</h4>
      <table className="mini">
        <tbody>
          {(data.recent || []).slice(0, 6).map((m) => (
            <tr key={m.id}>
              <td className="num small">{when(m.created_at)}</td>
              <td className="small">{m.recipient_name || m.recipient_contact}</td>
              <td><span className={`pill ${STATUS_TONE[m.status] || "muted"} tiny`}>{label(m.status)}</span></td>
            </tr>
          ))}
          {!(data.recent || []).length && <tr><td className="empty">Never fired</td></tr>}
        </tbody>
      </table>
    </Modal>
  );
}

/* ----------------------------------------------------------------- templates */
function Templates() {
  const [channel, setChannel] = React.useState("");
  const { loading, data, error, reload } = useAsync(
    () => api(`/notify/templates${channel ? `?channel=${channel}` : ""}`), [channel]
  );
  const [edit, setEdit] = React.useState(null);
  const rows = data?.templates || [];

  return (
    <>
      <div className="filters">
        <select value={channel} onChange={(e) => setChannel(e.target.value)}>
          <option value="">All channels</option>
          {CHANNELS.map((c) => <option key={c} value={c}>{CH_LABEL[c]}</option>)}
        </select>
        <span className="muted small">{rows.length} templates</span>
      </div>

      {error && <div className="error-note">{error}</div>}
      {loading && !rows.length ? <div className="empty">Loading…</div> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Event</th><th>Channel</th><th>Name</th><th>For</th><th>Provider template</th><th>First line</th><th></th></tr></thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id}>
                  <td><code className="small">{t.event_key}</code></td>
                  <td>{CH_LABEL[t.channel]}</td>
                  <td>{t.name}</td>
                  <td className="small muted">{(t.recipient_roles || []).join(", ") || "any"}</td>
                  <td>
                    {t.provider_template_id
                      ? <span className="pill ok tiny">{t.provider_template_name || "bound"}</span>
                      : <span className="pill muted tiny">-</span>}
                  </td>
                  <td className="small muted">{(t.body || "").split("\n")[0].slice(0, 60)}</td>
                  <td><button className="btn ghost tiny" onClick={() => setEdit(t)}>Edit</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {edit && <TemplateModal template={edit} onClose={() => { setEdit(null); reload(); }} />}
    </>
  );
}

function TemplateModal({ template, onClose }) {
  const [body, setBody] = React.useState(template.body);
  const [subject, setSubject] = React.useState(template.subject || "");
  const [err, setErr] = React.useState("");
  const [saved, setSaved] = React.useState("");
  const [warn, setWarn] = React.useState("");
  const [preview, setPreview] = React.useState(null);
  const [testTo, setTestTo] = React.useState("");
  const [testNote, setTestNote] = React.useState("");
  const [bound, setBound] = React.useState({ id: template.provider_template_id, name: template.provider_template_name });
  // QA-2026-11: SMS go-live. DLT template id + sender header, read by the
  // 2Factor, MSG91 and generic HTTP drivers.
  const [dltId, setDltId] = React.useState(template.provider_template_id || "");
  const [sender, setSender] = React.useState(template.provider_phone_id || "");

  const { data: ev } = useAsync(() => api(`/notify/events/${template.event_key}`), [template.event_key]);
  const allowed = ev?.event?.variables || [];

  // Approved ZeniaChat templates this WhatsApp template can be bound to. Only
  // loaded for WhatsApp, and it fails softly: an unconnected provider is the
  // normal pre-go-live state, not an error to shout about.
  const [zt, setZt] = React.useState(null);
  React.useEffect(() => {
    if (template.channel !== "whatsapp") return;
    api("/notify/providers/whatsapp/zenia_templates")
      .then((r) => setZt(r.templates || []))
      .catch(() => setZt([]));
  }, [template.channel]);

  const myParamCount = preview?.positional?.length ?? renderVarCount(body);

  const bind = async (zTpl) => {
    setWarn(""); setErr("");
    try {
      const r = await api(`/notify/templates/${template.id}`, {
        method: "PATCH",
        body: zTpl
          ? { provider_template_id: String(zTpl.id), provider_template_name: zTpl.name, provider_param_count: zTpl.param_count }
          : { provider_template_id: null, provider_template_name: null },
      });
      setBound(zTpl ? { id: String(zTpl.id), name: zTpl.name } : { id: null, name: null });
      if (r.warning) setWarn(r.warning);
    } catch (e) { setErr(e.message); }
  };

  // Preview is debounced against the server so the "unknown variable" warning
  // appears while typing rather than only on save.
  React.useEffect(() => {
    const t = setTimeout(async () => {
      try {
        const r = await api("/notify/templates/preview", {
          method: "POST", body: { event_key: template.event_key, body, subject },
        });
        setPreview(r);
      } catch { /* preview is a nicety, not a gate */ }
    }, 350);
    return () => clearTimeout(t);
  }, [body, subject]);

  const save = async () => {
    setErr(""); setSaved("");
    try {
      const extra = template.channel === "sms"
        ? { provider_template_id: dltId.trim() || null, provider_phone_id: sender.trim() || null }
        : {};
      await api(`/notify/templates/${template.id}`, { method: "PATCH", body: { body, subject: subject || null, ...extra } });
      setSaved("Saved");
    } catch (e) { setErr(e.message); }
  };

  const sendTest = async () => {
    setTestNote("");
    try {
      const r = await api("/notify/test-send", { method: "POST", body: { template_id: template.id, to: testTo } });
      setTestNote(r.note);
    } catch (e) { setTestNote(e.message); }
  };

  const insert = (v) => setBody((b) => `${b}{{${v}}}`);

  return (
    <Modal
      title={`${template.name} · ${CH_LABEL[template.channel]}`}
      onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Close</button><button className="btn" onClick={save}>Save</button></>}
    >
      <code className="small muted">{template.event_key}</code>

      {template.channel === "email" && (
        <label className="block">Subject
          <input value={subject} onChange={(e) => setSubject(e.target.value)} />
        </label>
      )}

      <label className="block">Body
        <textarea rows={12} value={body} onChange={(e) => setBody(e.target.value)} />
      </label>

      {preview?.unknown?.length ? (
        <div className="error-note">
          Unknown variable{preview.unknown.length > 1 ? "s" : ""}: {preview.unknown.map((u) => `{{${u}}}`).join(", ")}: this event does not publish {preview.unknown.length > 1 ? "them" : "it"}, so the save will be refused.
        </div>
      ) : null}
      {err && <div className="error-note">{err}</div>}
      {saved && <div className="ok-note">{saved}</div>}

      <h4>Insert a variable</h4>
      <div className="varlist">
        {allowed.map((v) => <button key={v} className="chip" onClick={() => insert(v)}>{`{{${v}}}`}</button>)}
      </div>

      <h4>Preview</h4>
      <pre className="preview">{preview?.subject ? `Subject: ${preview.subject}\n\n` : ""}{preview?.body || "…"}</pre>
      {preview?.positional?.length ? (
        <p className="muted small">
          Sent to the provider as {preview.positional.map((p, i) => `{{${i + 1}}}=${p.name}`).join(" · ")}
        </p>
      ) : null}

      {template.channel === "whatsapp" && (
        <>
          <h4>WhatsApp template binding</h4>
          <p className="muted small">
            Business-initiated WhatsApp must use a Meta-approved template. Bind this to one whose
            body has exactly <b>{myParamCount}</b> {myParamCount === 1 ? "parameter" : "parameters"}
            {" "}(the {myParamCount} value{myParamCount === 1 ? "" : "s"} above), or Meta rejects the send.
          </p>
          {zt === null ? (
            <p className="muted small">Loading approved templates…</p>
          ) : zt.length === 0 ? (
            <div className="warn-note small">
              No approved ZeniaChat templates are reachable: set the WhatsApp API key on the Providers
              tab and Test connection first.
            </div>
          ) : (
            <div className="table-wrap">
              <table className="mini">
                <thead><tr><th>Template</th><th>Lang</th><th>Params</th><th></th></tr></thead>
                <tbody>
                  {zt.map((t) => {
                    const match = t.param_count === myParamCount;
                    const isBound = String(t.id) === String(bound.id);
                    return (
                      <tr key={t.id}>
                        <td>{t.name}{isBound && <span className="pill ok tiny">bound</span>}</td>
                        <td className="small">{t.language}</td>
                        <td>
                          <span className={`pill ${match ? "ok" : "warn"} tiny`}>{t.param_count}</span>
                        </td>
                        <td>
                          {isBound
                            ? <button className="btn ghost tiny" onClick={() => bind(null)}>Unbind</button>
                            : <button className="btn tiny" onClick={() => bind(t)}>Bind</button>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {bound.id && <p className="muted small">Bound to <b>{bound.name}</b>.</p>}
          {warn && <div className="warn-note">{warn}</div>}
        </>
      )}

      {template.channel === "sms" && (
        <>
          <h4>SMS (DLT) binding</h4>
          <p className="muted small">
            Transactional SMS in India must match a DLT-approved template. Register the text above
            (each {"{{variable}}"} becomes one {"{#var#}"}, in the same order), then enter the approved
            template id and the sender header your SMS provider shows. Without them a live SMS is refused.
          </p>
          <div className="form-row">
            <label>DLT template id
              <input value={dltId} placeholder="e.g. 1207161234567890123 or the 2Factor template name"
                onChange={(e) => setDltId(e.target.value)} />
            </label>
            <label>Sender header
              <input value={sender} placeholder="e.g. ZENIAF" maxLength={11}
                onChange={(e) => setSender(e.target.value.toUpperCase())} />
            </label>
          </div>
          {preview?.positional?.length ? (
            <p className="muted small">
              Values are sent in this order: {preview.positional.map((p, i) => `var${i + 1}=${p.name}`).join(", ")}
            </p>
          ) : null}
        </>
      )}

      <h4>Send a test</h4>
      <div className="form-row">
        <input placeholder={template.channel === "email" ? "you@example.com" : "98250 12345"}
          value={testTo} onChange={(e) => setTestTo(e.target.value)} />
        <button className="btn small" onClick={sendTest} disabled={!testTo}>Send test</button>
      </div>
      {testNote && <div className="ok-note small">{testNote}</div>}
    </Modal>
  );
}

/* -------------------------------------------------------------------- outbox */
function Outbox({ onChanged }) {
  const [status, setStatus] = React.useState("");
  const [busy, setBusy] = React.useState("");
  const [note, setNote] = React.useState("");
  const { data: st, reload: reloadSt } = useAsync(() => api("/notify/settings"), []);
  const gate = st?.settings;
  const [channel, setChannel] = React.useState("");
  const [q, setQ] = React.useState("");
  const [page, setPage] = React.useState(1);
  const { loading, data, error, reload } = useAsync(
    () => api(`/notify/outbox?${new URLSearchParams({ page, limit: 50, ...(status ? { status } : {}), ...(channel ? { channel } : {}), ...(q ? { q } : {}) })}`),
    [status, channel, q, page]
  );
  const [open, setOpen] = React.useState(null);
  const rows = data?.messages || [];
  // QA-2026-11: the held count for the "Awaiting release" filter is the whole
  // company's, not just the current filter's
  const { data: heldCount, reload: reloadHeld } = useAsync(() => api("/notify/outbox?status=held&limit=1"), []);
  const held = heldCount?.total || 0;

  const refreshAll = () => { reload(); reloadHeld(); onChanged?.(); };
  const release = async (id) => {
    setBusy(`r${id}`); setNote("");
    try { const r = await api(`/notify/outbox/${id}/release`, { method: "POST" }); setNote(r.note || "Released"); }
    catch (e) { setNote(e.message); }
    finally { setBusy(""); refreshAll(); }
  };
  const releaseAll = async () => {
    if (!window.confirm(`Release all ${held} held message${held === 1 ? "" : "s"}? They go to real people on every live channel.`)) return;
    setBusy("all"); setNote("");
    try {
      const r = await api("/notify/outbox/release-all", { method: "POST", body: {} });
      setNote(`Released ${r.released}: ${Object.entries(r.by_status || {}).map(([k, v]) => `${v} ${label(k)}`).join(", ") || "none"}${r.still_held ? `. ${r.still_held} still held, press again.` : "."}`);
    } catch (e) { setNote(e.message); }
    finally { setBusy(""); refreshAll(); }
  };
  const setGate = async (on) => {
    setNote("");
    try { const r = await api("/notify/settings", { method: "PUT", body: { manual_approval: on } }); setNote(r.note || "Saved"); }
    catch (e) { setNote(e.message); }
    reloadSt();
  };

  return (
    <>
      <div className="card">
        <div className="provider-head">
          <h3>Release of customer messages</h3>
          <label className="switch" title="When on, messages to customers, riders, drivers and guests wait here until someone releases them">
            <input type="checkbox" checked={!!gate?.manual_approval}
              disabled={gate?.manual_approval_source === "env"}
              onChange={(e) => setGate(e.target.checked)} />
            <span />
          </label>
        </div>
        <p className="muted small">
          {gate?.manual_approval
            ? "Manual approval is ON: messages to customers, riders, drivers and guests wait here for release. Team messages still go out on their own."
            : "Messages go out automatically. Turn this on to review customer, rider, driver and guest messages before they are sent."}
          {gate?.manual_approval_source === "env" ? " The server setting NOTIF_MANUAL_APPROVAL decides this for every company right now." : ""}
        </p>
        {held > 0 && (
          <div className="row-actions">
            <button className="btn small" onClick={() => { setStatus("held"); setPage(1); }}>Awaiting release ({held})</button>
            <button className="btn ghost small" disabled={busy === "all"} onClick={releaseAll}>
              {busy === "all" ? "Releasing…" : "Release all"}
            </button>
          </div>
        )}
        {note && <div className="ok-note small">{note}</div>}
      </div>

      <div className="filters">
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">Any status</option>
          <option value="held">Awaiting release ({held})</option>
          <option value="sent,delivered,read">Delivered</option>
          <option value="dry_run">Dry run</option>
          <option value="failed">Failed</option>
          <option value="scheduled,queued">Waiting</option>
          <option value="skipped_no_contact,skipped_optout,skipped_no_template,skipped_dedupe">Skipped</option>
        </select>
        <select value={channel} onChange={(e) => { setChannel(e.target.value); setPage(1); }}>
          <option value="">All channels</option>
          {CHANNELS.map((c) => <option key={c} value={c}>{CH_LABEL[c]}</option>)}
        </select>
        <input placeholder="Name, number, text…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <button className="btn ghost small" onClick={reload}>Refresh</button>
      </div>

      <div className="stat-row tight">
        {Object.entries(data?.by_status || {}).map(([k, v]) => (
          <button key={k} className={`stat mini-stat${status === k ? " on" : ""}`} onClick={() => { setStatus(k); setPage(1); }}>
            <div className="k">{label(k)}</div><div className="v">{v}</div>
          </button>
        ))}
      </div>

      {error && <div className="error-note">{error}</div>}
      {loading && !rows.length ? <div className="empty">Loading…</div> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>When</th><th>Event</th><th>To</th><th>Role</th><th>Ch</th><th>Status</th><th>Detail</th><th></th></tr></thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id} className={m.is_test ? "is-test" : ""}>
                  <td className="num small">{when(m.created_at)}</td>
                  <td><code className="small">{m.event_key}</code></td>
                  <td>
                    {m.recipient_name || <span className="muted">-</span>}
                    <div className="small muted">{m.recipient_contact}</div>
                  </td>
                  <td className="small">{m.recipient_role}</td>
                  <td className="small">{CH_LABEL[m.channel]}</td>
                  <td><span className={`pill ${STATUS_TONE[m.status] || "muted"}`}>{label(m.status)}</span></td>
                  <td className="small muted">{m.error || (m.body || "").split("\n")[0].slice(0, 50)}</td>
                  <td>
                    {m.status === "held" && (
                      <button className="btn tiny" disabled={busy === `r${m.id}`} onClick={() => release(m.id)}>
                        {busy === `r${m.id}` ? "Releasing…" : "Release"}
                      </button>
                    )}
                    <button className="btn ghost tiny" onClick={() => setOpen(m.id)}>Open</button>
                  </td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={8} className="empty">Nothing matches</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      <div className="pager">
        <button className="btn ghost small" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span className="muted small">Page {page} · {data?.total ?? 0} messages</span>
        <button className="btn ghost small" disabled={(data?.total || 0) <= page * 50} onClick={() => setPage(page + 1)}>Next</button>
      </div>

      {open && <MessageModal id={open} onClose={() => { setOpen(null); refreshAll(); }} />}
    </>
  );
}

function MessageModal({ id, onClose }) {
  const { data, reload } = useAsync(() => api(`/notify/outbox/${id}`), [id]);
  const m = data?.message;
  const [busy, setBusy] = React.useState("");
  const [actErr, setActErr] = React.useState("");
  if (!m) return <Modal title="Loading…" onClose={onClose}><div className="empty">Loading…</div></Modal>;

  const act = async (what, path) => {
    setBusy(what); setActErr("");
    try { const r = await api(path, { method: "POST" }); if (r?.note) setActErr(r.note); await reload(); }
    catch (e) { setActErr(e.message); }
    finally { setBusy(""); }
  };

  return (
    <Modal
      title={`Message #${m.id}`}
      onClose={onClose}
      actions={<>
        <button className="btn ghost" onClick={onClose}>Close</button>
        {m.status === "held" && (
          <button className="btn" disabled={!!busy} onClick={() => act("release", `/notify/outbox/${m.id}/release`)}>
            {busy === "release" ? "Releasing…" : "Release"}
          </button>
        )}
        {["failed", "scheduled", "dry_run"].includes(m.status) && (
          <button className="btn" disabled={!!busy} onClick={() => act("retry", `/notify/outbox/${m.id}/retry`)}>
            {busy === "retry" ? "Sending…" : "Retry now"}
          </button>
        )}
        {["queued", "scheduled", "failed", "held"].includes(m.status) && (
          <button className="btn ghost" disabled={!!busy} onClick={() => act("cancel", `/notify/outbox/${m.id}/cancel`)}>Cancel</button>
        )}
      </>}
    >
      {actErr && <div className="ok-note small">{actErr}</div>}
      <div className="kv">
        <div><span>Event</span><b>{m.event_key}</b></div>
        <div><span>Status</span><b><span className={`pill ${STATUS_TONE[m.status]}`}>{label(m.status)}</span></b></div>
        <div><span>Channel</span><b>{CH_LABEL[m.channel]}</b></div>
        <div><span>Recipient</span><b>{m.recipient_name || "-"} · {m.recipient_contact}</b></div>
        <div><span>Resolved from</span><b>{m.recipient_ref || "direct"}</b></div>
        <div><span>Role</span><b>{m.recipient_role}</b></div>
        <div><span>Provider</span><b>{m.provider || "-"}</b></div>
        <div><span>Provider id</span><b className="small">{m.provider_message_id || "-"}</b></div>
        <div><span>Attempts</span><b>{m.attempts}</b></div>
        <div><span>Created</span><b>{when(m.created_at)}</b></div>
        <div><span>Scheduled</span><b>{when(m.scheduled_at)}</b></div>
        <div><span>Sent</span><b>{when(m.sent_at)}</b></div>
        <div><span>Delivered</span><b>{when(m.delivered_at)}</b></div>
        <div><span>Read</span><b>{when(m.read_at)}</b></div>
      </div>

      {m.error && <div className={m.status === "failed" ? "error-note" : "warn-note"}>{m.error}</div>}

      {m.entity_type && (
        <p className="muted small">
          About: {m.entity_type} #{m.entity_id}
          {m.entity_type === "booking" && <> · <Link to={`/bookings/${m.entity_id}`}>open the booking</Link></>}
        </p>
      )}

      {m.subject && <><h4>Subject</h4><pre className="preview">{m.subject}</pre></>}
      <h4>Body as sent</h4>
      <pre className="preview">{m.body || "-"}</pre>

      <h4>Variables</h4>
      <div className="varlist">
        {Object.entries(data.variables || {}).filter(([, v]) => v !== "" && v != null).slice(0, 40)
          .map(([k, v]) => <code key={k}>{k}={String(v).slice(0, 30)}</code>)}
      </div>
    </Modal>
  );
}

/* ----------------------------------------------------------------- providers */
function Providers({ onChanged }) {
  const { loading, data, error, reload } = useAsync(() => api("/notify/providers"), []);
  const [edit, setEdit] = React.useState(null);
  const [checking, setChecking] = React.useState("");
  const [checkResult, setCheckResult] = React.useState({});

  const check = async (ch) => {
    setChecking(ch);
    try {
      const r = await api(`/notify/providers/${ch}/check`, { method: "POST" });
      setCheckResult((s) => ({ ...s, [ch]: r.check }));
      reload();
    } catch (e) {
      setCheckResult((s) => ({ ...s, [ch]: { ok: false, detail: e.message } }));
    } finally { setChecking(""); }
  };

  return (
    <>
      <p className="muted">
        Every channel starts in <b>dry run</b>: messages render, the outbox fills, and nothing
        leaves the building. Switching one to live is what makes it real.
      </p>
      {error && <div className="error-note">{error}</div>}
      {loading && !data ? <div className="empty">Loading…</div> : (
        <div className="notif-grid">
          {(data?.providers || []).map((p) => (
            <section className="card provider" key={p.channel}>
              <div className="provider-head">
                <h3>{CH_LABEL[p.channel]}</h3>
                <span className={`pill ${p.mode === "live" ? "ok" : "info"}`}>{p.mode === "live" ? "Live" : "Dry run"}</span>
              </div>
              <div className="kv">
                <div><span>Driver</span><b>{p.driver}</b></div>
                <div><span>Credential</span><b>{p.secret_set ? `set (${p.secret_source})` : <span className="muted">not set</span>}</b></div>
                {p.config?.base_url && <div><span>Endpoint</span><b className="small">{p.config.base_url}</b></div>}
                {p.config?.host && <div><span>Host</span><b className="small">{p.config.host}:{p.config.port || 587}</b></div>}
                <div><span>Last check</span><b className="small">{p.last_check_at ? `${when(p.last_check_at)} · ${checkWord(p.last_check_ok)}` : "never"}</b></div>
              </div>
              {checkResult[p.channel] && (
                <div className={checkResult[p.channel].ok ? "ok-note small" : checkResult[p.channel].ok === false ? "error-note small" : "warn-note small"}>
                  {checkResult[p.channel].detail}
                </div>
              )}
              {!checkResult[p.channel] && p.last_error && <div className="error-note small">{p.last_error}</div>}
              <div className="row-actions">
                <button className="btn ghost small" disabled={checking === p.channel} onClick={() => check(p.channel)}>
                  {checking === p.channel ? "Checking…" : "Test connection"}
                </button>
                <button className="btn small" onClick={() => setEdit(p)}>Configure</button>
              </div>
            </section>
          ))}
        </div>
      )}
      {edit && (
        <ProviderModal
          provider={edit}
          drivers={data?.available?.[edit.channel] || []}
          onClose={() => { setEdit(null); reload(); onChanged?.(); }}
        />
      )}
    </>
  );
}

function ProviderModal({ provider, drivers, onClose }) {
  const [driver, setDriver] = React.useState(provider.driver);
  const [mode, setMode] = React.useState(provider.mode);
  const [config, setConfig] = React.useState(provider.config || {});
  const [secret, setSecret] = React.useState("");
  const [err, setErr] = React.useState("");
  const [saved, setSaved] = React.useState("");
  const def = drivers.find((d) => d.key === driver);

  const save = async () => {
    setErr(""); setSaved("");
    try {
      await api(`/notify/providers/${provider.channel}`, {
        method: "PUT",
        body: { driver, mode, config, ...(secret ? { secret } : {}) },
      });
      setSecret("");
      setSaved("Saved");
    } catch (e) { setErr(e.message); }
  };

  return (
    <Modal
      title={`${CH_LABEL[provider.channel]} provider`}
      onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Close</button><button className="btn" onClick={save}>Save</button></>}
    >
      <label className="block">Driver
        <select value={driver} onChange={(e) => setDriver(e.target.value)}>
          {drivers.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
        </select>
      </label>

      {(def?.config_fields || []).map((f) => (
        <label className="block" key={f.key}>{f.label}
          {f.type === "boolean" ? (
            <input type="checkbox" checked={!!config[f.key]} onChange={(e) => setConfig({ ...config, [f.key]: e.target.checked })} />
          ) : (
            <input placeholder={f.placeholder || ""} value={config[f.key] ?? ""}
              onChange={(e) => setConfig({ ...config, [f.key]: e.target.value })} />
          )}
        </label>
      ))}

      {def?.secret_label && (
        <label className="block">{def.secret_label}
          <input type="password" autoComplete="new-password"
            placeholder={provider.secret_set ? "Saved: leave blank to keep it" : "Paste it here"}
            value={secret} onChange={(e) => setSecret(e.target.value)} />
          <span className="muted small">
            Sealed on the server and never shown again. {provider.secret_env ? `Falls back to the ${provider.secret_env} environment variable.` : ""}
          </span>
        </label>
      )}

      <label className="block">Mode
        <select value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="dry_run">Dry run: render and log, send nothing</option>
          <option value="live">Live: actually deliver</option>
        </select>
      </label>
      {mode === "live" && provider.mode !== "live" && (
        <div className="warn-note">
          Switching to live means the next matching event reaches a real person. Send a test
          from a template first.
        </div>
      )}

      {err && <div className="error-note">{err}</div>}
      {saved && <div className="ok-note">{saved}</div>}
    </Modal>
  );
}

/* ---------------------------------------------------------------------- team */
/**
 * Who the internal roles actually are, and whether they can be reached.
 *
 * This sits next to the outbox on purpose: the log says "no phone number" and
 * the fix is one tab away, on the same screen, instead of in Roles & Access.
 */
function Team() {
  const { loading, data, error, reload } = useAsync(() => api("/notify/team"), []);
  const [editing, setEditing] = React.useState(null);
  const [value, setValue] = React.useState("");
  const [err, setErr] = React.useState("");
  const rows = data?.team || [];
  const unreachable = rows.filter((u) => !u.phone && u.notification_roles.length);

  const save = async (u) => {
    setErr("");
    try {
      await api(`/notify/team/${u.id}`, { method: "PATCH", body: { phone: value } });
      setEditing(null); setValue(""); reload();
    } catch (e) { setErr(e.message); }
  };

  return (
    <>
      <p className="muted">
        Events addressed to <b>ops</b>, <b>accounts</b>, <b>compliance</b> or <b>tenant_admin</b> resolve
        to console users: and only to users whose role can open the module the event came from.
        A user without a number cannot be reached on WhatsApp or SMS; the outbox records that
        rather than failing quietly.
      </p>
      {unreachable.length > 0 && (
        <div className="warn-note">
          {unreachable.length} {unreachable.length === 1 ? "person answers" : "people answer"} to an internal
          role but {unreachable.length === 1 ? "has" : "have"} no phone number: every WhatsApp and SMS to
          {unreachable.length === 1 ? " them" : " them"} is skipped.
        </div>
      )}
      {err && <div className="error-note">{err}</div>}
      {loading && !rows.length ? <div className="empty">Loading…</div> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Name</th><th>Role</th><th>Answers to</th><th>Email</th><th>Phone</th><th></th></tr></thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <td>{u.name}</td>
                  <td>{u.role_label}{u.is_admin && <span className="pill accent tiny">admin</span>}</td>
                  <td className="small muted">{u.notification_roles.join(", ") || <span className="muted">-</span>}</td>
                  <td className="small">{u.email || <span className="pill warn tiny">none</span>}</td>
                  <td>
                    {editing === u.id ? (
                      <input autoFocus value={value} placeholder="98250 12345"
                        onChange={(e) => setValue(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && save(u)} />
                    ) : u.phone ? (
                      <span className="num small">+{u.phone}</span>
                    ) : (
                      <span className="pill warn tiny">no number</span>
                    )}
                  </td>
                  <td>
                    {editing === u.id ? (
                      <>
                        <button className="btn tiny" onClick={() => save(u)}>Save</button>
                        <button className="btn ghost tiny" onClick={() => setEditing(null)}>Cancel</button>
                      </>
                    ) : (
                      <button className="btn ghost tiny"
                        onClick={() => { setEditing(u.id); setValue(u.phone || ""); setErr(""); }}>
                        {u.phone ? "Change" : "Add number"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ opt-outs */
function OptOuts() {
  const { loading, data, error, reload } = useAsync(() => api("/notify/optouts"), []);
  const [contact, setContact] = React.useState("");
  const rows = data?.optouts || [];

  const add = async () => {
    await api("/notify/optouts", { method: "POST", body: { contact, channel: "whatsapp", category: "all" } });
    setContact("");
    reload();
  };

  return (
    <>
      <p className="muted">
        A refusal is legally binding, so it is checked before every send and the row is kept
        even after someone opts back in: consent history is not erasable.
      </p>
      <div className="filters">
        <input placeholder="Phone or email to opt out" value={contact} onChange={(e) => setContact(e.target.value)} />
        <button className="btn small" disabled={!contact} onClick={add}>Opt out</button>
      </div>
      {error && <div className="error-note">{error}</div>}
      {loading && !rows.length ? <div className="empty">Loading…</div> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Contact</th><th>Channel</th><th>Category</th><th>Source</th><th>When</th><th>State</th><th></th></tr></thead>
            <tbody>
              {rows.map((o) => (
                <tr key={o.id}>
                  <td>{o.contact}</td>
                  <td>{CH_LABEL[o.channel]}</td>
                  <td>{o.category}</td>
                  <td className="small muted">{o.source}{o.note ? ` · ${o.note}` : ""}</td>
                  <td className="num small">{when(o.opted_out_at)}</td>
                  <td>{o.opted_in_at
                    ? <span className="pill muted">opted back in</span>
                    : <span className="pill warn">opted out</span>}</td>
                  <td>
                    {!o.opted_in_at && (
                      <button className="btn ghost tiny"
                        onClick={async () => { await api(`/notify/optouts/${o.id}`, { method: "DELETE" }); reload(); }}>
                        Opt back in
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={7} className="empty">Nobody has opted out</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/* --------------------------------------------------------------- carousel */
/**
 * WhatsApp carousels: the swipeable card deck Meta renders from a CAROUSEL
 * template. Plain templates can't do it, so it rides ZeniaChat's dedicated
 * endpoint. This tab makes the cab carousel editable (which approved template,
 * language, sender, and each card's image + label + which priced vehicle it maps
 * to) and sends a live test to any number. Delivery still obeys the WhatsApp
 * provider's live/dry-run switch on the Providers tab.
 */
const _cx = {
  grid2: { display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 12, margin: "10px 0" },
  fld: { display: "flex", flexDirection: "column", gap: 4, fontSize: 13 },
  input: { padding: "8px 10px", border: "1px solid #d8dae0", borderRadius: 8, font: "inherit" },
  cardEdit: { display: "flex", gap: 14, padding: 12, border: "1px solid #eee", borderRadius: 10, marginBottom: 10, alignItems: "flex-start" },
  thumb: { width: 96, height: 96, objectFit: "cover", borderRadius: 8, background: "#f4f4f6", flex: "0 0 auto" },
  noimg: { width: 96, height: 96, borderRadius: 8, background: "#f4f4f6", display: "grid", placeItems: "center", color: "#aaa", fontSize: 12 },
  row: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" },
  msg: (tone) => ({ padding: "8px 10px", borderRadius: 8, marginTop: 8, fontSize: 13,
    background: tone === "bad" ? "#fdecec" : tone === "ok" ? "#e9f7ef" : "#eef3fb",
    color: tone === "bad" ? "#a12" : tone === "ok" ? "#1a7f4b" : "#2456a6" }),
};

function Carousel() {
  const { loading, data, error, reload } = useAsync(() => api("/notify/carousels"), []);
  const { data: evData } = useAsync(() => api("/notify/carousels/events"), []);
  const [creating, setCreating] = React.useState(false);
  if (loading) return <div className="card muted">Loading carousels…</div>;
  if (error) return <div className="card" style={_cx.msg("bad")}>{error.message}</div>;
  const list = data?.carousels || [];
  const wa = data?.whatsapp;
  const events = evData?.events || [];
  const tone = wa?.mode === "live" ? "ok" : "info";
  const create = async () => {
    setCreating(true);
    try { await api("/notify/carousels", { method: "POST", body: { name: "New carousel" } }); reload(); }
    catch (e) { alert(e.message); } finally { setCreating(false); }
  };
  return (
    <div>
      <div className="card" style={_cx.msg(tone)}>
        {wa
          ? (wa.mode === "live"
              ? `WhatsApp is LIVE (${wa.driver}): carousels and test sends deliver for real.`
              : "WhatsApp is in DRY-RUN: carousels are configured but nothing is sent. Switch it to live on the Providers tab.")
          : "No WhatsApp provider is configured yet: set one up on the Providers tab."}
      </div>
      <div style={{ margin: "0 0 12px" }}>
        <button className="btn" disabled={creating} onClick={create}>{creating ? "Creating…" : "+ New carousel"}</button>
      </div>
      {list.length === 0 && <div className="card muted">No carousels yet.</div>}
      {list.map((c) => <CarouselCard key={c.id} c={c} wa={wa} events={events} reload={reload} />)}
    </div>
  );
}

function CarouselCard({ c, wa, events = [], reload }) {
  const [form, setForm] = React.useState(() => ({
    name: c.name, template_name: c.template_name, language: c.language || "en",
    phone_number_id: c.phone_number_id || "", fire_on_search: !!c.fire_on_search,
    status: !!c.status, cards: (c.cards || []).map((x) => ({ ...x })),
    trigger_events: c.trigger_events || [],
  }));
  const [evFilter, setEvFilter] = React.useState("");
  const toggleEvent = (k) => setForm((f) => ({
    ...f, trigger_events: f.trigger_events.includes(k) ? f.trigger_events.filter((e) => e !== k) : [...f.trigger_events, k],
  }));
  const [saving, setSaving] = React.useState(false);
  const [err, setErr] = React.useState("");
  const [note, setNote] = React.useState("");
  const [testTo, setTestTo] = React.useState("");
  const [testing, setTesting] = React.useState(false);
  const [testNote, setTestNote] = React.useState("");

  const setCard = (i, patch) => setForm((f) => ({ ...f, cards: f.cards.map((x, j) => (j === i ? { ...x, ...patch } : x)) }));

  const save = async () => {
    setSaving(true); setErr(""); setNote("");
    try {
      await api(`/notify/carousels/${c.id}`, { method: "PATCH", body: {
        name: form.name, template_name: form.template_name, language: form.language,
        phone_number_id: form.phone_number_id || null,
        fire_on_search: form.fire_on_search ? 1 : 0, status: form.status ? 1 : 0,
        cards: form.cards, trigger_events: form.trigger_events,
      } });
      setNote("Saved."); reload();
    } catch (e) { setErr(e.message); } finally { setSaving(false); }
  };

  const sendTest = async () => {
    setTesting(true); setTestNote("");
    try {
      const r = await api(`/notify/carousels/${c.id}/test-send`, { method: "POST", body: { to: testTo } });
      setTestNote(r.note || "Sent.");
    } catch (e) { setTestNote(e.message); } finally { setTesting(false); }
  };

  return (
    <section className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h3 style={{ margin: 0 }}>{form.name} <span className="muted small">· {c.ckey}</span></h3>
        <label style={{ ..._cx.row, cursor: "pointer" }}>
          <input type="checkbox" checked={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.checked }))} />
          <span className="small">{form.status ? "On" : "Off"}</span>
        </label>
      </div>

      <div style={_cx.grid2}>
        <label style={_cx.fld}><span className="muted">Approved template name</span>
          <input style={_cx.input} value={form.template_name} onChange={(e) => setForm((f) => ({ ...f, template_name: e.target.value }))} placeholder="e.g. cab_offers_carousel_v1" /></label>
        <label style={_cx.fld}><span className="muted">Language</span>
          <input style={_cx.input} value={form.language} onChange={(e) => setForm((f) => ({ ...f, language: e.target.value }))} placeholder="en" /></label>
        <label style={_cx.fld}><span className="muted">Sender number id (optional)</span>
          <input style={_cx.input} value={form.phone_number_id} onChange={(e) => setForm((f) => ({ ...f, phone_number_id: e.target.value }))} placeholder="provider default" /></label>
        <label style={_cx.fld}><span className="muted">Display name</span>
          <input style={_cx.input} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></label>
      </div>

      <label style={{ ..._cx.row, cursor: "pointer", margin: "4px 0 12px" }}>
        <input type="checkbox" checked={form.fire_on_search} onChange={(e) => setForm((f) => ({ ...f, fire_on_search: e.target.checked }))} />
        <span className="small">Fire automatically when a rider searches on the website</span>
      </label>

      <h4 style={{ margin: "10px 0 4px" }}>Fires on these events <span className="muted small">{form.trigger_events.length} selected</span></h4>
      <div className="muted small" style={{ marginBottom: 6 }}>
        When a selected event fires, this carousel is sent to the customer on that event (each card uses its Caption). The event must carry a customer phone.
      </div>
      <input style={{ ..._cx.input, marginBottom: 8, maxWidth: 320 }} value={evFilter} onChange={(e) => setEvFilter(e.target.value)} placeholder="Filter events…" />
      <div style={{ maxHeight: 180, overflowY: "auto", border: "1px solid #eee", borderRadius: 8, padding: 8, marginBottom: 6 }}>
        {events
          .filter((ev) => !evFilter || (ev.key + " " + ev.name).toLowerCase().includes(evFilter.toLowerCase()))
          .slice(0, 250)
          .map((ev) => (
            <label key={ev.key} style={{ display: "flex", gap: 8, alignItems: "center", padding: "3px 0", cursor: "pointer" }}>
              <input type="checkbox" checked={form.trigger_events.includes(ev.key)} onChange={() => toggleEvent(ev.key)} />
              <span className="small">{ev.name}</span>
              <span className="muted small">· {ev.key}</span>
            </label>
          ))}
        {events.length === 0 && <div className="muted small">No events loaded.</div>}
      </div>

      <h4 style={{ margin: "6px 0" }}>Cards <span className="muted small">order fixed at Meta approval</span></h4>
      {form.cards.map((card, i) => (
        <div style={_cx.cardEdit} key={i}>
          {card.image_link
            ? <img src={card.image_link} alt={card.label} style={_cx.thumb} onError={(e) => { e.currentTarget.style.opacity = 0.25; }} />
            : <div style={_cx.noimg}>no image</div>}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, flex: 1 }}>
            <label style={_cx.fld}><span className="muted">Label</span>
              <input style={_cx.input} value={card.label || ""} onChange={(e) => setCard(i, { label: e.target.value })} /></label>
            <label style={_cx.fld}><span className="muted">Vehicle id</span>
              <input style={_cx.input} value={card.vehicle_id ?? ""} onChange={(e) => setCard(i, { vehicle_id: e.target.value })} placeholder="49" /></label>
            <label style={_cx.fld}><span className="muted">Name keyword</span>
              <input style={_cx.input} value={card.keyword || ""} onChange={(e) => setCard(i, { keyword: e.target.value })} placeholder="sedan" /></label>
            <label style={_cx.fld}><span className="muted">Caption (event sends)</span>
              <input style={_cx.input} value={card.caption || ""} onChange={(e) => setCard(i, { caption: e.target.value })} placeholder="From ₹1,499" /></label>
            <label style={_cx.fld}><span className="muted">Image URL</span>
              <input style={_cx.input} value={card.image_link || ""} onChange={(e) => setCard(i, { image_link: e.target.value })} placeholder="https://…/sedan.png" /></label>
          </div>
        </div>
      ))}

      {err && <div style={_cx.msg("bad")}>{err}</div>}
      {note && <div style={_cx.msg("ok")}>{note}</div>}
      <div style={{ marginTop: 10 }}>
        <button className="btn primary" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save carousel"}</button>
      </div>

      <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid #eee" }}>
        <h4 style={{ margin: "0 0 8px" }}>Send a test</h4>
        <div style={_cx.row}>
          <input style={_cx.input} value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="Phone (10 digits)" />
          <button className="btn" disabled={testing || !testTo} onClick={sendTest}>{testing ? "Sending…" : "Send test carousel"}</button>
        </div>
        {testNote && <div style={_cx.msg(wa?.mode === "live" ? "ok" : "info")}>{testNote}</div>}
        <div className="muted small" style={{ marginTop: 6 }}>A test uses sample fares and the images above, to prove the template, sender and images render.</div>
      </div>
    </section>
  );
}
