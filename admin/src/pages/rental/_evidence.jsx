import React, { useState } from "react";
import { api, apiUpload } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import AuthImg from "../../components/AuthImg.jsx";

/* ============================================================================
   Rental evidence, shared by the Handover, Returns and Agreements screens.
   Ported from Yug P0 (e528393, 9d94119): the office can no longer type a
   renter's signature or hand a car over / take it back without photos. The
   server enforces both; these components are how the desk satisfies them.
   ========================================================================== */

const ANGLE_LABEL = {
  front: "Front", back: "Back", left: "Left side", right: "Right side", interior: "Interior",
  odometer: "Odometer", fuel: "Fuel gauge", damage1: "Damage 1", damage2: "Damage 2", damage3: "Damage 3",
};
const REQUIRED_ORDER = ["front", "back", "left", "right", "odometer", "fuel", "interior", "damage1", "damage2", "damage3"];

/**
 * Photo grid for one stage of a booking ("handover" or "return"). Shows how
 * many are on file against the minimum the server requires, one tile per
 * angle, and lets the desk upload or replace each.
 */
export function TripPhotos({ bookingId, stage, disabled, onCount }) {
  const q = useAsync(() => api(`/rental/trip-photos/${bookingId}`), [bookingId]);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const photos = (q.data?.photos || []).filter((p) => String(p.slot).startsWith(`${stage}:`));
  const bySlot = Object.fromEntries(photos.map((p) => [p.slot.split(":")[1], p]));
  const min = q.data?.min?.[stage] ?? 4;
  const have = photos.length;
  React.useEffect(() => { if (onCount && q.data) onCount(have, min); }, [have, min, q.data]); // eslint-disable-line react-hooks/exhaustive-deps

  async function upload(angle, file) {
    if (!file) return;
    setErr(""); setBusy(angle);
    try {
      const fd = new FormData(); fd.append("file", file); fd.append("slot", `${stage}:${angle}`);
      await apiUpload(`/rental/trip-photos/${bookingId}`, fd);
      q.reload();
    } catch (e) { setErr(e.message); } finally { setBusy(""); }
  }

  return (
    <div className="evph">
      <div className="evph__head">
        <span className={`pill ${have >= min ? "ok" : "warn"}`}>{have} of {min} required</span>
        <span className="muted-sub">Front, back, both sides, odometer and fuel. Add damage close-ups if any. JPG or PNG, up to 10 MB.</span>
      </div>
      <div className="evph__grid">
        {REQUIRED_ORDER.map((angle) => {
          const p = bySlot[angle];
          return (
            <label key={angle} className={`evph__tile${p ? " on" : ""}${disabled ? " off" : ""}`}>
              {p ? <AuthImg src={p.url} alt={ANGLE_LABEL[angle]} className="evph__img" /> : <span className="evph__ph">+</span>}
              <span className="evph__lbl">{busy === angle ? "Uploading…" : ANGLE_LABEL[angle]}</span>
              <input type="file" accept="image/*" capture="environment" hidden disabled={disabled || !!busy} onChange={(e) => upload(angle, e.target.files[0])} />
            </label>
          );
        })}
      </div>
      {err && <div className="error-note" style={{ marginTop: 8 }}>{err}</div>}
    </div>
  );
}

/**
 * The renter signs, never the office. A one-time code goes to the renter's own
 * phone through the company's SMS / WhatsApp provider; the renter reads it back
 * and the desk enters it. Shows who signed once done.
 */
// why a signing code did not reach the renter, in words the desk can act on
const NOT_SENT = {
  no_template: "The code was not sent: there is no message template for \"Agreement signing code\". Add one in the Notification Center, then send again.",
  test_mode: "The code was not sent: the SMS / WhatsApp provider is in test mode. Switch it to live in the Notification Center, then send again.",
  no_contact: "The code was not sent: this renter has no mobile number the provider can reach. Update their number, then send again.",
  failed: "The code could not be delivered by the provider. Check the Notification Center log, then send again.",
  no_rule: "The code was not sent: \"Agreement signing code\" is switched off in the Notification Center. Turn it on, then send again.",
  error: "The code could not be sent right now. Try again in a minute.",
  not_sent: "The code was not delivered. Check the Notification Center, then send again.",
};

export function AgreementSigner({ bookingId, renterName, disabled, onSigned, onStatus }) {
  const desk = useAsync(() => api(`/rental/bookings/${bookingId}/desk`), [bookingId]);
  const [sent, setSent] = useState(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const ag = desk.data?.agreement;
  React.useEffect(() => { if (onStatus && desk.data) onStatus(!!(ag && ag.signed)); }, [ag && ag.signed, desk.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async () => {
    setErr(""); setBusy("send");
    try { setSent(await api(`/rental/agreements/${bookingId}/otp`, { method: "POST" })); }
    catch (e) { setErr(e.message); } finally { setBusy(""); }
  };
  const sign = async () => {
    setErr(""); setBusy("sign");
    try { await api(`/rental/agreements/${bookingId}/sign`, { method: "POST", body: { otp: code.trim() } }); setCode(""); setSent(null); desk.reload(); onSigned && onSigned(); }
    catch (e) { setErr(e.message); } finally { setBusy(""); }
  };

  if (desk.loading && !desk.data) return <div className="muted-sub">Checking the agreement…</div>;
  if (ag && ag.signed) {
    return (
      <div className="chiprow" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <span className="pill ok">Signed</span>
        <span className="muted-sub">by {ag.signed_by || "the renter"}{ag.signed_at ? ` on ${new Date(ag.signed_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}` : ""}</span>
      </div>
    );
  }
  const noDelivery = sent && sent.delivery && sent.delivery.queued === 0;
  const CH = { whatsapp: "WhatsApp", sms: "SMS", email: "email", push: "app notification", in_app: "app notification" };
  const via = [...new Set(((sent && sent.delivery && sent.delivery.channels) || []).filter(Boolean).map((c) => CH[c] || c))];
  return (
    <div className="evsign">
      <div className="muted-sub">{renterName || "The renter"} signs with a one-time code sent to their own phone. The office cannot sign for them.</div>
      {!sent ? (
        <button className="btn small" disabled={disabled || busy === "send"} onClick={send}>{busy === "send" ? "Sending…" : "Send code to the renter's phone"}</button>
      ) : (
        <>
          <div className="muted-sub">
            {noDelivery
              ? (NOT_SENT[sent.delivery.reason] || NOT_SENT.not_sent)
              : `Code sent to the number ending ${sent.phone_last4}${via.length ? ` by ${via.join(" and ")}` : ""}. It works for 5 minutes.`}
            {sent.dev_otp ? <b> Test code: {sent.dev_otp}</b> : null}
          </div>
          <div className="chiprow" style={{ gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
            <div className="field-block" style={{ marginBottom: 0, maxWidth: 160 }}>
              <label className="field">6-digit code the renter reads out</label>
              <input className="input" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
            </div>
            <button className="btn small primary" disabled={disabled || code.length < 6 || busy === "sign"} onClick={sign}>{busy === "sign" ? "Signing…" : "Sign agreement"}</button>
            <button className="btn small ghost" disabled={busy === "send"} onClick={send}>Send a new code</button>
          </div>
        </>
      )}
      {err && <div className="error-note" style={{ marginTop: 6 }}>{err}</div>}
    </div>
  );
}
