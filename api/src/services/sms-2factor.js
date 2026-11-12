"use strict";
/**
 * 2Factor.in: OTP ONLY (per Yogesh, 2026-08-02). This is the same provider
 * and the same template the Pulpit driver app has used in production for
 * years, so DLT approval is already done.
 *
 * Contract (verbatim from the live driver backend's sendSms.js):
 *   send    GET /API/V1/{key}/SMS/{10-digit}/AUTOGEN3/{template}
 *           → { Status: "Success", Details: "<sessionId>" }
 *   verify  GET /API/V1/{key}/SMS/VERIFY/{sessionId}/{otp}
 *           → { Status: "Success", Details: "OTP Matched" }
 *
 * 2Factor generates and remembers the code itself (AUTOGEN): we never see or
 * store the OTP, only the opaque sessionId. The key lives in the environment,
 * NEVER in this repo; without it every caller gets an honest "not configured".
 */
const KEY = process.env.TWOFACTOR_API_KEY || "";
const TEMPLATE = process.env.TWOFACTOR_OTP_TEMPLATE || "Pulpit Partner Final";
const BASE = "https://2factor.in/API/V1";
const TIMEOUT_MS = 12_000;

const configured = () => !!KEY;

async function call(path) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${BASE}/${KEY}/${path}`, { signal: ac.signal });
    const json = await res.json().catch(() => null);
    return { http: res.status, json };
  } catch (err) {
    const e = new Error(err.name === "AbortError" ? "2Factor did not respond in time" : `Cannot reach 2Factor: ${err.message}`);
    e.retryable = true;
    throw e;
  } finally { clearTimeout(t); }
}

/** Fire an OTP at a 10-digit Indian mobile. Returns the sessionId to verify against. */
async function sendOtp(mobile10) {
  if (!configured()) { const e = new Error("SMS OTP is not configured on this server"); e.code = "NOT_CONFIGURED"; throw e; }
  const { json } = await call(`SMS/${mobile10}/AUTOGEN3/${encodeURIComponent(TEMPLATE)}`);
  if (json?.Status !== "Success" || !json?.Details) {
    throw new Error(`2Factor refused the send: ${json?.Details || "no detail"}`);
  }
  return { sessionId: String(json.Details) };
}

/** True only when 2Factor says the OTP matches this session. */
async function verifyOtp(sessionId, otp) {
  if (!configured()) return false;
  const { json } = await call(`SMS/VERIFY/${encodeURIComponent(sessionId)}/${encodeURIComponent(String(otp || "").trim())}`);
  return json?.Status === "Success" && /matched/i.test(String(json?.Details || ""));
}

/** Key health without messaging anyone: the account's SMS balance. */
async function balance() {
  if (!configured()) return { ok: false, detail: "No API key set" };
  const { json } = await call("BAL/SMS");
  return json?.Status === "Success"
    ? { ok: true, balance: Number(json.Details) }
    : { ok: false, detail: json?.Details || "balance check failed" };
}

module.exports = { configured, sendOtp, verifyOtp, balance };
