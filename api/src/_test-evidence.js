"use strict";

// [QA harness patch] the OTP table no longer stores plaintext: mint a known code instead of reading one
const __OPS = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/services/etms-ops");
async function __otpRow(q) { const M = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db").models; const w = (q && q.where) || {}; const real = await M.etms_app_otps.findOne(q); const tid = real ? real.tenant_id : (w.tenant_id != null ? w.tenant_id : (typeof TID !== "undefined" ? TID : 1)); const phone = real ? real.phone : (w.phone || "9999999999"); if (!real) return null; const code = await __OPS.issueAppOtp({ tenantId: tid, role: real.role, phone, identityId: real.identity_id }); return { code, phone, tenant_id: tid, identity_id: real.identity_id, role: real.role, used: 0 }; }
/**
 * Shared helpers for rental tests after the R7 port (Yug e528393 / 9d94119):
 * the office can no longer type a renter's signature, and a car can't be
 * handed over or taken back without photos. Tests go through the real routes.
 *
 * Callers must set process.env.DOC_STORAGE = "local" before requiring ./env,
 * so photos land in api/uploads and never in the live S3 bucket.
 */
const { models } = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/db");

// smallest valid PNG (1x1), so the byte sniffer accepts it as an image
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

/** Send the code to the renter's phone, read it back from the OTP table, sign. */
async function signViaOtp(base, tenantId, bookingId) {
  const sent = await fetch(`${base}/agreements/${bookingId}/otp`, { method: "POST" }).then((r) => r.json());
  if (!sent.ok) throw new Error(`agreement otp -> ${sent.message}`);
  const row = await __otpRow({ where: { tenant_id: tenantId, role: "agr", identity_id: bookingId } });
  const r = await fetch(`${base}/agreements/${bookingId}/sign`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ otp: row.code }) });
  const j = await r.json();
  if (!j.ok) throw new Error(`agreement sign -> ${r.status} ${j.message}`);
  return j;
}

/** Upload one photo through the real route. Returns { status, json }. */
async function uploadPhoto(base, bookingId, slot, bytes = PNG, name = "shot.png", type = "image/png") {
  const fd = new FormData();
  fd.append("slot", slot);
  fd.append("file", new Blob([bytes], { type }), name);
  const r = await fetch(`${base}/trip-photos/${bookingId}`, { method: "POST", body: fd });
  return { status: r.status, json: await r.json() };
}

/** The minimum set for a stage: front, back, left, right. */
async function addTripPhotos(base, bookingId, stage, angles = ["front", "back", "left", "right"]) {
  for (const a of angles) {
    const r = await uploadPhoto(base, bookingId, `${stage}:${a}`);
    if (!r.json.ok) throw new Error(`trip photo ${stage}:${a} -> ${r.status} ${r.json.message}`);
  }
}

/** Remove a tenant's trip photos (rows and local bytes) and agreement OTPs. */
async function cleanupEvidence(tenantId) {
  const store = require("/Volumes/Drive E - PULPIT MOBILIY/Cluade_Work/Projects/pulpit-fleet-ops/api/src/services/docstore");
  const docs = await models.documents.findAll({ where: { tenant_id: tenantId, owner_type: "rental_trip_photo" } }).catch(() => []);
  for (const d of docs) { await store.remove(d).catch(() => {}); await d.destroy().catch(() => {}); }
  await models.etms_app_otps.destroy({ where: { tenant_id: tenantId, role: "agr" } }).catch(() => {});
}

module.exports = { PNG, signViaOtp, uploadPhoto, addTripPhotos, cleanupEvidence };
