"use strict";
// QA-2026-11 P1-1: Express 4 ignores the promise an async handler returns, so a
// rejected await (bad date, NOT NULL violation, deadlock) never reached the error
// middleware and the request hung until the client gave up. Patch the router
// Layer once, at boot, so every handler's rejection is forwarded to next(err).
// Same technique as the express-async-errors package, kept in-repo (no new deps).
const Layer = require("express/lib/router/layer");

if (!Layer.prototype.__asyncPatched) {
  const original = Layer.prototype.handle_request;
  Layer.prototype.handle_request = function handle(req, res, next) {
    const fn = this.handle;
    if (fn.length > 3) return next();
    try {
      const out = fn(req, res, next);
      if (out && typeof out.then === "function") {
        out.then(null, (err) => next(err || new Error("Request failed")));
      }
    } catch (err) {
      next(err);
    }
  };
  Layer.prototype.__asyncPatched = true;
  Layer.prototype.__originalHandle = original;
}

/** Map a thrown error to an HTTP status + user-facing message. */
function toHttp(err) {
  if (!err) return { status: 500, message: "Server error" };
  if (err.type === "entity.parse.failed") return { status: 400, message: "The request body is not valid JSON." };
  if (err.type === "entity.too.large") return { status: 413, message: "The request is too large." };
  if (err.status && err.status >= 400 && err.status < 500) {
    return { status: err.status, message: err.expose === false ? "Bad request" : err.message || "Bad request", code: err.code };
  }
  const name = err.name || "";
  if (name === "SequelizeUniqueConstraintError") {
    const f = (err.errors || []).map((e) => e.path).filter(Boolean).join(", ");
    return { status: 409, message: f ? `A record with this ${f} already exists.` : "A record like this already exists." };
  }
  if (name === "SequelizeValidationError") {
    const first = (err.errors || [])[0];
    const field = first && first.path;
    if (first && first.type === "notNull Violation") return { status: 400, message: `${field || "A required field"} is required.` };
    return { status: 400, message: first ? `${field ? field + ": " : ""}${first.message}` : "Some fields are not valid." };
  }
  if (name === "SequelizeForeignKeyConstraintError") return { status: 400, message: "This refers to a record that does not exist." };
  if (name === "SequelizeDatabaseError") {
    const m = String((err.parent && err.parent.sqlMessage) || err.message || "");
    if (/Incorrect (date|datetime|time) value|Invalid date/i.test(m)) return { status: 400, message: "One of the dates or times is not valid. Use YYYY-MM-DD and HH:MM." };
    if (/Incorrect (decimal|integer|double) value|Out of range|Data truncated|Truncated incorrect/i.test(m)) return { status: 400, message: "One of the numbers is not valid." };
    if (/Data too long/i.test(m)) return { status: 400, message: "One of the text fields is too long." };
    if (/Unknown column 'NaN'/i.test(m)) return { status: 400, message: "The record id is not valid." };
    if (/Deadlock found|Lock wait timeout/i.test(m)) return { status: 409, message: "Another update to this record was in progress. Please try again." };
  }
  if (/Invalid date/i.test(String(err.message))) return { status: 400, message: "One of the dates is not valid. Use YYYY-MM-DD." };
  return { status: 500, message: "Server error. The team has been notified." };
}

/** Throwable 4xx for route code: throw httpError(400, "Enter the amount") */
function httpError(status, message, code) {
  const e = new Error(message);
  e.status = status;
  if (code) e.code = code;
  return e;
}

module.exports = { toHttp, httpError };
