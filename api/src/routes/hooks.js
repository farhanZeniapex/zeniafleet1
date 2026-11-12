"use strict";
/**
 * /hooks: inbound provider callbacks. PUBLIC (no JWT), so the signature IS the
 * authentication and it is checked before anything is read.
 *
 * ZeniaChat signs with the endpoint secret generated when the webhook is
 * registered:  X-Zenia-Signature: sha256=<hmac hex over the raw body>
 * The raw bytes matter: re-serialising the parsed object would change key
 * order and break the hash, which is why index.js captures req.rawBody here.
 *
 * Two events are handled:
 *   message.status   → delivery receipts (sent → delivered → read → failed)
 *   message.received → an inbound reply; STOP / UNSUBSCRIBE opts the number out
 *
 * ZeniaChat currently emits only `message.received`. This endpoint accepts
 * `message.status` today so that receipts start flowing the moment it does;
 * until then the poller in services/notify does the same job on a timer. Both
 * write the same columns, so whichever arrives first wins and the other is a
 * no-op.
 */
const router = require("express").Router();
const crypto = require("crypto");
const { models } = require("../db");
const notify = require("../services/notify");

const jparse = (s, fb) => { try { const v = JSON.parse(s); return v ?? fb; } catch { return fb; } };

/** Words that mean "stop". Matched on the whole message, not a substring: a
 *  customer writing "please stop at the petrol pump" has not unsubscribed. */
const STOP_WORDS = /^\s*(stop|unsubscribe|opt\s*out|optout|band karo|band karo msg)\s*[.!]?\s*$/i;

function verify(req) {
  const secret = process.env.ZENIACHAT_WEBHOOK_SECRET;
  if (!secret) return { ok: false, code: 503, message: "ZENIACHAT_WEBHOOK_SECRET is not set on this server" };
  const header = String(req.headers["x-zenia-signature"] || "");
  const got = header.replace(/^sha256=/, "");
  if (!got) return { ok: false, code: 401, message: "Missing X-Zenia-Signature" };
  const raw = req.rawBody ? req.rawBody.toString("utf8") : JSON.stringify(req.body || {});
  const want = crypto.createHmac("sha256", secret).update(raw).digest("hex");
  const a = Buffer.from(got, "utf8"), b = Buffer.from(want, "utf8");
  // Constant-time, and length-checked first because timingSafeEqual throws on
  // a length mismatch rather than returning false.
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, code: 401, message: "Bad signature" };
  }
  return { ok: true };
}

/** Which tenant a ZeniaChat workspace belongs to. */
async function tenantForWorkspace(workspaceId) {
  const rows = await models.notif_providers.findAll({ where: { channel: "whatsapp", driver: "zeniachat", status: 1 } });
  if (workspaceId) {
    const hit = rows.find((r) => jparse(r.config, {}).workspace_id === workspaceId);
    if (hit) return hit.tenant_id;
  }
  // One workspace on one box is the normal case; guessing between several would
  // be worse than declining to guess.
  return rows.length === 1 ? rows[0].tenant_id : null;
}

router.post("/zeniachat", async (req, res) => {
  const v = verify(req);
  if (!v.ok) return res.status(v.code).json({ ok: false, message: v.message });

  const event = String(req.headers["x-zenia-event"] || req.body?.event || "");
  const p = req.body?.payload || req.body || {};

  try {
    if (event === "message.status" || p.status) {
      const wamid = p.wamid || p.waMessageId || p.message?.waMessageId || p.messageId;
      const raw = String(p.status || p.message?.status || "").toLowerCase();
      const map = { sent: "sent", delivered: "delivered", read: "read", failed: "failed" };
      const row = await notify.applyReceipt({
        messageId: wamid, status: map[raw] || null, providerStatus: raw,
        error: p.error?.message || p.errors?.[0]?.title || null,
      });
      return res.json({ ok: true, matched: !!row });
    }

    if (event === "message.received") {
      const text = String(p.message?.body || p.text || "").trim();
      const from = p.contact?.waId || p.message?.from || p.from;
      if (STOP_WORDS.test(text) && from) {
        const tenantId = await tenantForWorkspace(p.workspaceId || req.body?.workspaceId);
        if (tenantId) {
          await notify.optOut({
            tenantId, channel: "whatsapp", contact: from, category: "all",
            source: "inbound_stop", note: `Replied "${text.slice(0, 60)}"`,
          });
          return res.json({ ok: true, opted_out: true });
        }
        // Recording the miss beats silently ignoring a legally binding refusal.
        console.warn(`[hooks] STOP from ${from} but no tenant matched workspace ${p.workspaceId || "?"}`);
        return res.json({ ok: true, opted_out: false, note: "No matching workspace" });
      }
      return res.json({ ok: true, ignored: true });
    }

    return res.json({ ok: true, ignored: true, event });
  } catch (err) {
    console.error("[hooks] zeniachat:", err.message);
    // 200 on purpose: a 500 makes ZeniaChat retry six times with exponential
    // backoff for a bug on our side that a retry cannot fix.
    return res.json({ ok: false, message: err.message });
  }
});

module.exports = router;
