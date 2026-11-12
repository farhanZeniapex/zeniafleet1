import React, { useState } from "react";
import { api } from "../api.js";
import { useAsync } from "./bits.jsx";

/**
 * Communications timeline: every WhatsApp / email / SMS we sent for a trip (or
 * to a customer), read from the notif_outbox ledger. Drop it on any detail
 * screen: pass an entity (type + id) for a trip, and/or a contact string
 * (phone/email, comma-separated) for a customer-wide view.
 *
 * At this initial phase customer/rider/driver messages are HELD, not auto-sent:
 * the operator sends them by hand with the Send buttons here.
 */
const CH = {
  whatsapp: { icon: "💬", label: "WhatsApp" },
  email: { icon: "✉️", label: "Email" },
  sms: { icon: "📲", label: "SMS" },
  inapp: { icon: "🔔", label: "In-app" },
};
const DONE = ["sent", "delivered", "read"];

function fmtDT(v) {
  if (!v) return "-";
  const d = new Date(v);
  if (isNaN(d)) return String(v);
  return d.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

function statusOf(it) {
  if (it.status === "held") return { label: "Hold · not sent", tone: "wait" };
  if (it.read_at) return { label: "Read", tone: "ok" };
  if (it.delivered_at || it.status === "delivered") return { label: "Delivered", tone: "ok" };
  if (DONE.includes(it.status)) return { label: "Sent", tone: "ok" };
  if (it.status === "dry_run") return { label: "Sent (dry-run)", tone: "muted" };
  if (String(it.status || "").startsWith("skipped")) return { label: "Skipped", tone: "muted" };
  if (it.status === "failed") return { label: "Failed", tone: "bad" };
  if (it.status === "queued" || it.status === "scheduled" || it.status === "sending") return { label: "Queued", tone: "wait" };
  return { label: it.status || "-", tone: "muted" };
}

export default function Communications({ entityType, entityId, contact, title = "Communications" }) {
  const qs = [];
  if (entityType && entityId) qs.push(`entity_type=${encodeURIComponent(entityType)}`, `entity_id=${entityId}`);
  if (contact) qs.push(`contact=${encodeURIComponent(contact)}`);
  const path = `/communications?${qs.join("&")}`;
  const { loading, data, error, reload } = useAsync(
    () => (qs.length ? api(path) : Promise.resolve({ items: [], counts: {} })),
    [path]
  );
  const [busy, setBusy] = useState(false);
  const items = data?.items || [];
  const c = data?.counts || {};
  const held = items.filter((i) => i.status === "held");
  const canBulk = entityType && entityId && held.length > 0;

  const sendOne = async (id) => {
    setBusy(true);
    try { await api(`/communications/${id}/send`, { method: "POST" }); reload(); }
    catch (e) { alert(e.message || "Could not send"); }
    finally { setBusy(false); }
  };
  const sendAll = async () => {
    setBusy(true);
    try { await api(`/communications/send-all`, { method: "POST", body: { entity_type: entityType, entity_id: entityId } }); reload(); }
    catch (e) { alert(e.message || "Could not send"); }
    finally { setBusy(false); }
  };

  return (
    <div className="card comm">
      <div className="comm__head">
        <h3>💬 {title}</h3>
        <div className="comm__counts">
          {canBulk && (
            <button className="comm__sendall" disabled={busy} onClick={sendAll}>
              {busy ? "Sending…" : `Send ${held.length} held →`}
            </button>
          )}
          <span className="comm__count">{c.total || 0} total</span>
          {c.whatsapp ? <span className="comm__count comm__count--wa">💬 {c.whatsapp}</span> : null}
          {c.email ? <span className="comm__count comm__count--em">✉️ {c.email}</span> : null}
          {c.delivered ? <span className="comm__count comm__count--ok">{c.delivered} delivered</span> : null}
        </div>
      </div>

      {held.length > 0 && (
        <div className="comm__hold">
          {held.length} message{held.length > 1 ? "s" : ""} waiting for you to send: nothing goes to the customer automatically.
        </div>
      )}

      {loading && <div className="comm__empty">Loading…</div>}
      {error && <div className="comm__errbox">{error.message || String(error)}</div>}
      {!loading && !error && items.length === 0 && (
        <div className="comm__empty">No messages for this {contact && !entityId ? "customer" : "trip"} yet.</div>
      )}

      {items.length > 0 && (
        <div className="comm__list">
          {items.map((it) => {
            const ch = CH[it.channel] || { icon: "•", label: it.channel };
            const s = statusOf(it);
            const isHeld = it.status === "held";
            return (
              <div key={it.id} className={`comm__row${isHeld ? " comm__row--held" : ""}`}>
                <div className="comm__ico" title={ch.label}>{ch.icon}</div>
                <div className="comm__main">
                  <div className="comm__title">
                    <b>{it.template || it.event_key}</b>
                    {it.is_test ? <span className="comm__tag">test</span> : null}
                    <span className={`comm__pill comm__pill--${s.tone}`}>{s.label}</span>
                  </div>
                  <div className="comm__sub">
                    {ch.label} · to {it.recipient_name || it.recipient_contact || it.recipient_role}
                    {it.subject ? ` · ${it.subject}` : ""}
                  </div>
                  {it.error ? <div className="comm__rowerr">{it.error}</div> : null}
                </div>
                {isHeld ? (
                  <button className="comm__send" disabled={busy} onClick={() => sendOne(it.id)}>Send now</button>
                ) : (
                  <div className="comm__when">{fmtDT(it.sent_at || it.created_at)}</div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
