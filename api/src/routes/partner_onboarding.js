"use strict";
/**
 * Vendor / partner onboarding endpoints, mounted at /website/partner.
 *
 * Implements the contract in pulpit-website/PARTNER_ONBOARDING_API.md:
 *   POST /otp/send            { mobile_number }
 *   POST /otp/verify          { mobile_number, otp, request_id }
 *   POST /upload-url          { partner_id, doc_key, filename, content_type }
 *   POST /:partnerId/onboarding   { ...full application }
 *   GET  /:resumeToken        -> the saved draft
 *
 * Same public, no-auth, {status,...} response shape as the rest of /website.
 *
 * OTP goes through services/sms-2factor: the 2Factor key (TWOFACTOR_API_KEY)
 * and DLT-approved template the Pulpit driver app has used for years. 2Factor
 * generates and checks the code (AUTOGEN3); we keep only its session id. With
 * no key the send answers 501 and the website lets the vendor continue.
 *
 * Documents go to the S3 bucket when DOC_S3_BUCKET is set (pre-signed PUT).
 * Without a bucket the upload URL points back at this API
 * (PUT /website/partner/upload/:token): a signed, 10-minute, one-file ticket.
 * The bytes are checked for what they really are (PDF / image) and stored in
 * the document store's uploads folder, where the console opens them.
 */
const router = require("express").Router();
const crypto = require("crypto");
const { nanoid } = require("nanoid");
const { Op } = require("sequelize");
const { models } = require("../db");
const s3 = require("../services/s3");
const sms = require("../services/sms-2factor");
const docstore = require("../services/docstore");
const { WEBSITE_TENANT_ID } = require("../services/website-tenant");
const express = require("express");
const fs = require("fs");
const path = require("path");

const ok = (res, extra) => res.status(200).json({ status: 200, ...extra });
const bad = (res, code, message) => res.status(code).json({ status: code, message });

// Reuse the same per-IP sliding window guard the rest of /website uses.
const HITS = new Map();
const ipOf = (req) =>
  String(req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "")
    .split(",")[0].trim() || "unknown";
function underLimit(key, max, windowMs) {
  const now = Date.now();
  const arr = (HITS.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) { HITS.set(key, arr); return false; }
  arr.push(now); HITS.set(key, arr); return true;
}
const limited = (name, max, windowMs) => (req, res, next) =>
  underLimit(`${name}:${ipOf(req)}`, max, windowMs)
    ? next()
    : bad(res, 429, "Too many requests: please try again in a few minutes.");

const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const validMobile = (m) => /^[6-9]\d{9}$/.test(String(m || ""));
const OTP_TTL_SEC = 300;

// 2Factor makes and checks the code itself; the row keeps its session id,
// marked "2f:" so it is never mistaken for a hash of a code we generated.
const SESSION_MARK = "2f:";

/* ------------------------------------------------------------------ */
/*  OTP send                                                           */
/* ------------------------------------------------------------------ */

router.post("/otp/send", limited("partner_otp_send", 6, 15 * 60 * 1000), async (req, res) => {
  try {
    const mobile = String(req.body?.mobile_number || "").replace(/\D/g, "").slice(-10);
    if (!validMobile(mobile)) return bad(res, 400, "Enter a valid 10-digit mobile number");
    if (!sms.configured()) return bad(res, 501, "OTP delivery is not configured");

    // per-mobile throttle on top of per-IP
    const recent = await models.partner_otps.count({
      where: { mobile_number: mobile, created_at: { [Op.gt]: new Date(Date.now() - 15 * 60 * 1000) } },
    });
    if (recent >= 3) return bad(res, 429, "Too many OTP requests for this number. Try again later.");

    let session;
    try { session = await sms.sendOtp(mobile); }
    catch (e) { console.error("[partner otp send]", e.message); return bad(res, 502, "Could not send the OTP right now. Please try again."); }
    const request_id = nanoid(24);
    await models.partner_otps.create({
      mobile_number: mobile, request_id, code_hash: SESSION_MARK + session.sessionId,
      expires_at: new Date(Date.now() + OTP_TTL_SEC * 1000),
    });
    return ok(res, { request_id, ttl_seconds: OTP_TTL_SEC });
  } catch (e) { return bad(res, 500, "Could not send OTP"); }
});

/* ------------------------------------------------------------------ */
/*  OTP verify                                                         */
/* ------------------------------------------------------------------ */

router.post("/otp/verify", limited("partner_otp_verify", 12, 15 * 60 * 1000), async (req, res) => {
  try {
    const mobile = String(req.body?.mobile_number || "").replace(/\D/g, "").slice(-10);
    const otp = String(req.body?.otp || "").trim();
    const request_id = String(req.body?.request_id || "");
    if (!validMobile(mobile) || !otp) return bad(res, 400, "Missing mobile or OTP");

    const rec = await models.partner_otps.findOne({
      where: { request_id, mobile_number: mobile, used: 0 },
      order: [["id", "DESC"]],
    });
    if (!rec) return bad(res, 400, "OTP not found. Please request a new one.");
    if (new Date(rec.expires_at).getTime() < Date.now()) return bad(res, 400, "OTP expired. Please request a new one.");
    if (rec.attempts >= 5) return bad(res, 429, "Too many attempts. Please request a new OTP.");

    const matched = String(rec.code_hash).startsWith(SESSION_MARK)
      ? await sms.verifyOtp(String(rec.code_hash).slice(SESSION_MARK.length), otp).catch(() => false)
      : rec.code_hash === sha(otp);
    if (!matched) {
      await rec.update({ attempts: rec.attempts + 1 });
      return bad(res, 400, "Incorrect OTP");
    }
    await rec.update({ used: 1 });

    // Link to the most recent lead for this mobile, and stamp verified on the
    // onboarding row (create a shell now so resume works before the full submit).
    const lead = await models.partner_leads.findOne({
      where: { phone_number: mobile }, order: [["id", "DESC"]],
    });
    let ob = await models.partner_onboarding.findOne({ where: { mobile_number: mobile }, order: [["id", "DESC"]] });
    if (!ob) {
      ob = await models.partner_onboarding.create({
        tenant_id: WEBSITE_TENANT_ID,
        partner_ref: nanoid(12), resume_token: nanoid(32), mobile_number: mobile,
        partner_lead_id: lead?.id || null, mobile_verified: 1, status: "draft",
      });
    } else if (!ob.mobile_verified) {
      await ob.update({ mobile_verified: 1, resume_token: ob.resume_token || nanoid(32) });
    }
    return ok(res, { partner_id: lead?.id || ob.partner_ref, resume_token: ob.resume_token, partner_ref: ob.partner_ref });
  } catch (e) { return bad(res, 500, "Could not verify OTP"); }
});

/* ------------------------------------------------------------------ */
/*  Pre-signed document upload URL                                     */
/* ------------------------------------------------------------------ */

router.post("/upload-url", limited("partner_upload", 60, 15 * 60 * 1000), async (req, res) => {
  try {
    const b = req.body || {};
    const docKey = String(b.doc_key || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40);
    const filename = String(b.filename || "file");
    if (!docKey) return bad(res, 400, "doc_key is required");

    const ext = (filename.match(/\.([a-zA-Z0-9]{1,6})$/) || [, "bin"])[1].toLowerCase();
    const ref = String(b.partner_id || "new").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24) || "new";
    const file_key = `PARTNER_DOCS/${ref}/${docKey}-${nanoid(10)}.${ext}`;
    if (process.env.DOC_S3_BUCKET) {
      const upload_url = await s3.presignPut(file_key, { expiresIn: 300 });
      return ok(res, { upload_url, file_key });
    }
    const base = String(process.env.PUBLIC_API_URL || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");
    return ok(res, { upload_url: `${base}/website/partner/upload/${ticketFor(file_key, filename)}`, file_key });
  } catch (e) { return bad(res, 500, "Could not create upload URL"); }
});

// ── upload without a bucket: a signed one-file ticket ───────────────────────
const TICKET_TTL_MS = 10 * 60 * 1000;
const ticketKey = () => crypto.createHash("sha256").update(`partner-upload|${process.env.JWT_SECRET || ""}`).digest();
function ticketFor(fileKey, filename) {
  const body = Buffer.from(JSON.stringify({ k: fileKey, n: String(filename).slice(0, 120), e: Date.now() + TICKET_TTL_MS })).toString("base64url");
  const sig = crypto.createHmac("sha256", ticketKey()).update(body).digest("base64url");
  return `${body}.${sig}`;
}
function readTicket(token) {
  const [body, sig] = String(token || "").split(".");
  if (!body || !sig) return null;
  const want = crypto.createHmac("sha256", ticketKey()).update(body).digest("base64url");
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
  try {
    const t = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!t.k || !/^PARTNER_DOCS\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\.[a-z0-9]{1,6}$/.test(t.k) || Date.now() > t.e) return null;
    return t;
  } catch { return null; }
}

/** Where a partner document sits on disk (inside the uploads root, never outside). */
function partnerFilePath(fileKey) {
  const abs = path.resolve(docstore.UPLOAD_ROOT, fileKey);
  return abs.startsWith(path.resolve(docstore.UPLOAD_ROOT) + path.sep) ? abs : null;
}

router.put("/upload/:token", limited("partner_upload_put", 60, 15 * 60 * 1000),
  express.raw({ type: () => true, limit: docstore.MAX_BYTES }), async (req, res) => {
    try {
      const t = readTicket(req.params.token);
      if (!t) return bad(res, 403, "This upload link has expired. Please choose the file again.");
      const buf = Buffer.isBuffer(req.body) ? req.body : null;
      if (!buf || !buf.length) return bad(res, 400, "The file was empty");
      // what the bytes are, not what the browser says they are
      if (!docstore.sniff(buf, t.n)) return bad(res, 415, "Please upload a PDF or a photo (JPG, PNG, HEIC)");
      const abs = partnerFilePath(t.k);
      if (!abs) return bad(res, 400, "Bad file reference");
      if (fs.existsSync(abs)) return bad(res, 409, "This upload link was already used. Please choose the file again.");
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, buf);
      return ok(res, { file_key: t.k, size: buf.length });
    } catch (e) {
      if (e.type === "entity.too.large") return bad(res, 413, "The file is larger than 10 MB");
      console.error("[partner upload]", e.message);
      return bad(res, 500, "Could not save the file");
    }
  });
router.partnerFilePath = partnerFilePath;

/* ------------------------------------------------------------------ */
/*  Final submit (upsert by mobile)                                    */
/* ------------------------------------------------------------------ */

const toDraft = (ob) => ({
  businessType: ob.business_type, legalName: ob.legal_name, contactName: ob.contact_name,
  email: ob.email, mobile: ob.mobile_number, pan: ob.pan, gstin: ob.gstin, cin: ob.cin,
  incorporationDate: ob.incorporation_date, addressLine: ob.address_line, city: ob.city,
  state: ob.state, pincode: ob.pincode, cabTypesOffered: ob.cab_types || [],
  numberOfCabs: ob.number_of_cabs != null ? String(ob.number_of_cabs) : "",
  vehicles: ob.vehicles || [], rates: ob.rates || {}, topRoutes: ob.top_routes || [],
  documents: ob.documents || {}, bank: ob.bank || {}, status: ob.status,
  partner_ref: ob.partner_ref, resume_token: ob.resume_token,
});

router.post("/:partnerId/onboarding", limited("partner_submit", 20, 60 * 60 * 1000), async (req, res) => {
  try {
    const b = req.body || {};
    const mobile = String(b.mobile || b.mobile_number || "").replace(/\D/g, "").slice(-10);
    if (!validMobile(mobile)) return bad(res, 400, "A verified mobile number is required");

    const leadId = /^\d+$/.test(String(req.params.partnerId)) ? Number(req.params.partnerId) : null;
    const fields = {
      business_type: b.businessType || null,
      legal_name: b.legalName || null,
      contact_name: b.contactName || null,
      email: b.email || null,
      pan: (b.pan || "").toUpperCase() || null,
      gstin: (b.gstin || "").toUpperCase() || null,
      cin: (b.cin || "").toUpperCase() || null,
      incorporation_date: b.incorporationDate || null,
      address_line: b.addressLine || null,
      city: b.city || null,
      state: b.state || null,
      pincode: b.pincode || null,
      cab_types: b.cabTypesOffered || [],
      number_of_cabs: parseInt(b.numberOfCabs, 10) || null,
      vehicles: b.vehicles || [],
      rates: b.rates || {},
      top_routes: b.topRoutes || [],
      documents: b.documents || {},
      bank: b.bank || {},
      payload_json: b,
      status: "under_review",
      submitted_at: new Date(),
      updated_at: new Date(),
    };

    let ob = await models.partner_onboarding.findOne({ where: { mobile_number: mobile }, order: [["id", "DESC"]] });
    if (ob) {
      await ob.update({ ...fields, partner_lead_id: leadId || ob.partner_lead_id, resume_token: ob.resume_token || nanoid(32) });
    } else {
      ob = await models.partner_onboarding.create({
        tenant_id: WEBSITE_TENANT_ID,
        partner_ref: nanoid(12), resume_token: nanoid(32), mobile_number: mobile,
        partner_lead_id: leadId, ...fields,
      });
    }
    return ok(res, { application_status: "under_review", partner_ref: ob.partner_ref, resume_token: ob.resume_token });
  } catch (e) { return bad(res, 500, "Could not submit application"); }
});

/* ------------------------------------------------------------------ */
/*  Resume a saved draft by token                                      */
/* ------------------------------------------------------------------ */

router.get("/:resumeToken", async (req, res) => {
  try {
    const ob = await models.partner_onboarding.findOne({ where: { resume_token: req.params.resumeToken } });
    if (!ob) return bad(res, 404, "Not found");
    return ok(res, { partner: toDraft(ob) });
  } catch (e) { return bad(res, 500, "Could not load draft"); }
});

module.exports = router;
