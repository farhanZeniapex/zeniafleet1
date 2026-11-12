import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api.js";
import { Modal, Money, useAsync } from "../components/bits.jsx";
import Communications from "../components/Communications.jsx";
import { websiteTenantUser } from "../workspaces.js";

/**
 * RIDERS (RP4): the desk's window onto the rider portal's members.
 * The trip/spend numbers use the portal's own match (account, phone, email),
 * so this screen and the rider's portal always agree.
 */

const dt = (v, time = false) => {
  if (!v) return "-";
  const d = new Date(v);
  if (isNaN(d)) return String(v);
  const day = d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  return time ? `${day} ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : day;
};

const OUTBOX_TONE = { sent: "ok", delivered: "ok", read: "ok", dry_run: "accent", queued: "warn", scheduled: "warn", failed: "bad" };

function exportCsv(rows) {
  const cols = ["id", "name", "company_name", "email", "phone", "email_verified", "phone_verified", "gstin", "status", "member_since", "last_login_at", "trips", "total_spent", "pending"];
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = `riders-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/**
 * The rider portal belongs to the website tenant, so its members are that
 * company's customers. Anyone else gets a plain notice and no request is made
 * (the API refuses them too).
 */
export default function Riders() {
  if (!websiteTenantUser()) {
    return (
      <>
        <div className="page-head"><div><h1>Riders</h1></div></div>
        <div className="empty">The rider portal is not set up for your company, so there are no rider accounts to show here.</div>
      </>
    );
  }
  return <RidersList />;
}

function RidersList() {
  const { loading, data, error, reload } = useAsync(() => api("/riders"), []);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(null); // rider id

  const rows = useMemo(() => {
    const list = data?.riders || [];
    const needle = q.trim().toLowerCase();
    if (!needle) return list;
    return list.filter((r) =>
      [r.name, r.company_name, r.email, r.phone, r.gstin].some((v) => String(v || "").toLowerCase().includes(needle)));
  }, [data, q]);

  const totals = useMemo(() => rows.reduce((a, r) => ({
    riders: a.riders + 1, trips: a.trips + r.trips, spent: a.spent + r.total_spent, pending: a.pending + r.pending,
  }), { riders: 0, trips: 0, spent: 0, pending: 0 }), [rows]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Riders</h1>
          <div className="sub">Rider portal members: accounts, trips, and their emails</div>
        </div>
      </div>

      <div className="toolbar">
        <input className="input" style={{ maxWidth: 320 }} placeholder="Search name, email, phone, GSTIN…"
          value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn ghost small" onClick={() => exportCsv(rows)} disabled={!rows.length}>Export CSV</button>
        <button className="btn ghost small" onClick={reload}>Refresh</button>
        <div style={{ flex: 1 }} />
        <span className="sub">
          {totals.riders} rider{totals.riders === 1 ? "" : "s"} · {totals.trips} trips · <Money v={totals.spent} /> collected
          {totals.pending > 0 ? <> · <b><Money v={totals.pending} /> pending</b></> : null}
        </span>
      </div>

      {error && <div className="error-note">{error}</div>}
      {loading ? <div className="empty">Loading…</div> : rows.length === 0 ? (
        <div className="empty">No riders yet: accounts appear here the moment someone registers on the portal.</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Rider</th><th>Contact</th><th>Verified</th><th>Trips</th><th>Spent</th><th>Pending</th><th>Last sign-in</th><th>Member since</th><th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} style={r.status !== 1 ? { opacity: 0.55 } : undefined}>
                  <td>
                    <b>{r.name}</b>
                    {r.company_name ? <div className="sub">{r.company_name}</div> : null}
                    {r.status !== 1 ? <span className="pill bad" style={{ marginLeft: 6 }}>blocked</span> : null}
                  </td>
                  <td><div>{r.email}</div><div className="num sub">{r.phone}</div></td>
                  <td>
                    {r.email_verified ? <span className="pill ok">email</span> : <span className="pill warn">email ✗</span>}{" "}
                    {r.phone_verified ? <span className="pill ok">phone</span> : null}
                  </td>
                  <td className="num">{r.trips}</td>
                  <td className="num"><Money v={r.total_spent} /></td>
                  <td className="num">{r.pending > 0 ? <b style={{ color: "var(--warn, #b45309)" }}><Money v={r.pending} /></b> : "-"}</td>
                  <td>{r.last_login_at ? <>{dt(r.last_login_at, true)}{r.last_login_method ? <span className="sub"> · {r.last_login_method}</span> : null}</> : "never"}</td>
                  <td>{dt(r.member_since)}</td>
                  <td><button className="btn ghost small" onClick={() => setOpen(r.id)}>Open</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {open != null && <RiderDrawer id={open} onClose={() => { setOpen(null); reload(); }} />}
    </>
  );
}

function RiderDrawer({ id, onClose }) {
  const { loading, data, error, reload } = useAsync(() => api(`/riders/${id}`), [id]);
  const [tab, setTab] = useState("trips");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");

  const act = (tag, path, body) => async () => {
    setBusy(tag); setNote("");
    try {
      const j = await api(path, { method: "POST", body });
      setNote(j.message || "Done");
      reload();
    } catch (e) { setNote(e.message); }
    finally { setBusy(""); }
  };

  const r = data?.rider;
  return (
    <Modal title={r ? r.name : "Rider"} onClose={onClose} wide
      actions={<button className="btn ghost" onClick={onClose}>Close</button>}>
      {error && <div className="error-note">{error}</div>}
      {loading || !r ? <div className="empty">Loading…</div> : (
        <>
          <div className="form-grid" style={{ marginBottom: 10 }}>
            <div><label className="field">Email</label><div>{r.email} {r.email_verified ? <span className="pill ok">verified</span> : <span className="pill warn">unverified</span>}</div></div>
            <div><label className="field">Mobile</label><div className="num">{r.phone} {r.phone_verified ? <span className="pill ok">verified</span> : null}</div></div>
            <div><label className="field">Company / GSTIN</label><div>{r.company_name || "-"}{r.gstin ? <span className="num sub"> · {r.gstin}</span> : null}</div></div>
            <div><label className="field">Member since</label><div>{dt(r.member_since)}</div></div>
          </div>

          <div className="toolbar" style={{ flexWrap: "wrap" }}>
            {!r.email_verified && (
              <button className="btn ghost small" disabled={busy === "verify"} onClick={act("verify", `/riders/${id}/send-email`, { kind: "verify" })}>
                Send verification code
              </button>
            )}
            <button className="btn ghost small" disabled={busy === "welcome"} onClick={act("welcome", `/riders/${id}/send-email`, { kind: "welcome" })}>
              Send welcome email
            </button>
            <button className="btn ghost small" disabled={busy === "toggle"} onClick={act("toggle", `/riders/${id}/toggle`)}>
              {r.status === 1 ? "Block sign-in" : "Unblock sign-in"}
            </button>
            <Link className="btn ghost small" to="/core/notifications">Notification Center →</Link>
          </div>
          {note ? <div className="error-note" style={{ background: "var(--ok-bg, #eaf7ef)", color: "inherit" }}>{note}</div> : null}

          <div className="tabs" style={{ marginTop: 8 }}>
            <button className={tab === "trips" ? "active" : ""} onClick={() => setTab("trips")}>Trips ({data.bookings.length})</button>
            <button className={tab === "logins" ? "active" : ""} onClick={() => setTab("logins")}>Login history</button>
            <button className={tab === "emails" ? "active" : ""} onClick={() => setTab("emails")}>Emails</button>
            <button className={tab === "messages" ? "active" : ""} onClick={() => setTab("messages")}>Messages</button>
            <button className={tab === "places" ? "active" : ""} onClick={() => setTab("places")}>Saved places ({data.addresses.length})</button>
          </div>

          {tab === "trips" && (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Order</th><th>Date</th><th>Route</th><th>Source</th><th>Fare</th><th>Paid</th><th></th></tr></thead>
                <tbody>
                  {data.bookings.map((b) => (
                    <tr key={b.id}>
                      <td className="num"><Link to={`/bookings/${b.id}`}>{b.order_id}</Link>{b.linked ? null : <span className="pill muted" title="Matched by phone/email: booked before the account existed" style={{ marginLeft: 6 }}>matched</span>}</td>
                      <td>{dt(b.booked_date)}</td>
                      <td>{[b.pickup_city, b.drop_city].filter(Boolean).join(" → ") || b.trip_type}</td>
                      <td>{b.source || "-"}</td>
                      <td className="num">{b.grand_total ? <Money v={b.grand_total} /> : "-"}</td>
                      <td className="num"><Money v={b.paid} /></td>
                      <td>
                        {b.grand_total > 0 && (
                          <button className="btn ghost small" disabled={busy === `inv${b.id}`}
                            onClick={act(`inv${b.id}`, `/riders/${id}/resend-invoice/${b.id}`)}>
                            ✉️ Invoice
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {tab === "logins" && (
            <div className="table-wrap">
              <table>
                <thead><tr><th>When</th><th>Method</th><th>IP</th><th>Device</th></tr></thead>
                <tbody>
                  {data.logins.length === 0 ? <tr><td colSpan={4} className="empty">Never signed in</td></tr> :
                    data.logins.map((l) => (
                      <tr key={l.id}>
                        <td>{dt(l.at, true)}</td>
                        <td><span className="pill accent">{l.method}</span></td>
                        <td className="num">{l.ip || "-"}</td>
                        <td className="sub" style={{ maxWidth: 320, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.agent || "-"}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}

          {tab === "emails" && (
            <div className="table-wrap">
              <table>
                <thead><tr><th>When</th><th>Email</th><th>Subject</th><th>Status</th></tr></thead>
                <tbody>
                  {data.emails.length === 0 ? <tr><td colSpan={4} className="empty">No emails yet</td></tr> :
                    data.emails.map((m) => (
                      <tr key={m.id}>
                        <td>{dt(m.created_at, true)}</td>
                        <td className="num">{m.event_key.replace("rider.", "")}</td>
                        <td>{m.subject || "-"}</td>
                        <td>
                          <span className={`pill ${OUTBOX_TONE[m.status] || "muted"}`}>{m.status}</span>
                          {m.error && m.status === "failed" ? <div className="sub">{m.error}</div> : null}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}

          {tab === "messages" && (
            <Communications
              contact={[r.phone, r.email].filter(Boolean).join(",")}
              title="All communications (WhatsApp + email)"
            />
          )}

          {tab === "places" && (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Label</th><th>Address</th><th>City</th></tr></thead>
                <tbody>
                  {data.addresses.length === 0 ? <tr><td colSpan={3} className="empty">No saved places</td></tr> :
                    data.addresses.map((a) => (
                      <tr key={a.id}><td><b>{a.label}</b></td><td>{a.address}</td><td>{a.city || "-"}</td></tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
