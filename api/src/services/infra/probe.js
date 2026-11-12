"use strict";
/**
 * Network probes for the Platform module. Read only: HTTPS GET, DNS lookup,
 * TCP connect. Never a POST, never a token.
 *
 * httpsCheck(host, { ip }) connects to `ip` (or to the host's own address)
 * with SNI and the Host header set to `host`, so a server can be tested for a
 * hostname BEFORE DNS points there. That is the repoint preflight.
 *
 * Every probe goes to a PUBLIC address only. A caller-supplied `ip` is refused
 * when it is loopback, private, link-local, multicast or an IPv4-mapped form of
 * those; a bare hostname is resolved first and refused when any of its
 * addresses is non-public, then the request is made to the resolved address
 * so what was checked is what is connected to. The API box therefore cannot
 * be used to map the VPC.
 *
 * Each probe has an idle socket timeout (TIMEOUT_MS) and an overall deadline
 * (DEADLINE_MS) that destroys the socket, so a server dripping one byte at a
 * time cannot hold a worker. The body is capped at MAX_BODY and the socket is
 * closed as soon as the cap is reached.
 *
 * Certificates are inspected rather than enforced: the connection is made with
 * rejectUnauthorized off, then `tls_ok` and `tls_error` say what a browser
 * would have decided. A probe therefore reports "200 but the certificate is
 * for another name" instead of a bare failure. Only the certificate subject
 * and its days left are reported; no alt names, issuer, headers or body text.
 *
 * Tests replace httpsCheck, httpGet and the DNS lookup through set*().
 */
const https = require("https");
const http = require("http");
const net = require("net");
const dns = require("dns");

const TIMEOUT_MS = 6000;
const DEADLINE_MS = 8000;
const MAX_BODY = 64 * 1024;
const DAY = 864e5;
const HOSTNAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const NOT_PUBLIC = "Only public internet addresses are checked from here";
const RESOLVES_PRIVATE = "The host name resolves to a private or local address, which is not checked from here";

// ── address classification ──────────────────────────────────────────────────
/** [a, b, c, d] of a canonical dotted quad, or null. */
function v4Parts(s) {
  if (net.isIP(s) !== 4) return null;
  return s.split(".").map(Number);
}
/** Eight 16-bit groups of an IPv6 address (dotted IPv4 tail folded in), or null. */
function v6Groups(s) {
  if (net.isIP(s) !== 6) return null;
  let text = s;
  const tail = text.match(/:(\d+\.\d+\.\d+\.\d+)$/);
  if (tail) {
    const p = v4Parts(tail[1]);
    if (!p) return null;
    text = text.slice(0, -tail[1].length) + ((p[0] << 8) | p[1]).toString(16) + ":" + ((p[2] << 8) | p[3]).toString(16);
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = 8 - head.length - rest.length;
  if (fill < 0 || (halves.length === 1 && fill !== 0)) return null;
  const groups = [...head, ...Array(fill).fill("0"), ...rest].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}
/** IPv4 embedded in an IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d) or NAT64 (64:ff9b::a.b.c.d) address, as parts; else null. */
function embeddedV4(groups) {
  const zeroTo = (n) => groups.slice(0, n).every((g) => g === 0);
  const tailParts = () => [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff];
  if (zeroTo(5) && groups[5] === 0xffff) return tailParts();
  if (zeroTo(6) && (groups[6] || groups[7] > 1)) return tailParts();
  if (groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((g) => g === 0)) return tailParts();
  return null;
}
function publicV4(p) {
  const [a, b] = p;
  if (a === 0 || a === 10 || a === 127) return false; // 0/8 "this" network, 10/8 private, 127/8 loopback
  if (a === 100 && b >= 64 && b <= 127) return false; // 100.64/10 carrier NAT
  if (a === 169 && b === 254) return false; // 169.254/16 link local (and the cloud metadata service)
  if (a === 172 && b >= 16 && b <= 31) return false; // 172.16/12 private
  if (a === 192 && b === 168) return false; // 192.168/16 private
  if (a >= 224) return false; // 224/4 multicast, 240/4 reserved, broadcast
  return true;
}
function localV4(p) {
  const [a, b] = p;
  return a === 0 || a === 127 || (a === 169 && b === 254);
}
const strip = (ip) => { const s = String(ip || "").trim().toLowerCase().replace(/^\[|\]$/g, ""); const z = s.indexOf("%"); return z >= 0 ? s.slice(0, z) : s; };

/** True only for a routable public unicast address (IPv4 or IPv6). Anything unparseable is not public. */
function isPublicIp(ip) {
  const s = strip(ip);
  const p4 = v4Parts(s);
  if (p4) return publicV4(p4);
  const g = v6Groups(s);
  if (!g) return false;
  const emb = embeddedV4(g);
  if (emb) return publicV4(emb);
  if (g.every((x) => x === 0)) return false; // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return false; // ::1
  if ((g[0] & 0xfe00) === 0xfc00) return false; // fc00::/7 unique local
  if ((g[0] & 0xffc0) === 0xfe80) return false; // fe80::/10 link local
  if ((g[0] & 0xff00) === 0xff00) return false; // ff00::/8 multicast
  return true;
}

/** Loopback, unspecified or link-local (this machine or its metadata service), in any form. Private ranges are NOT local. */
function isLoopbackOrLinkLocal(ip) {
  const s = strip(ip);
  const p4 = v4Parts(s);
  if (p4) return localV4(p4);
  const g = v6Groups(s);
  if (!g) return false;
  const emb = embeddedV4(g);
  if (emb) return localV4(emb);
  if (g.every((x) => x === 0)) return true;
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true;
  return (g[0] & 0xffc0) === 0xfe80;
}

// ── errors in plain words ───────────────────────────────────────────────────
function plainError(e, timeoutMs, deadlineMs = DEADLINE_MS) {
  const code = e?.code || "";
  const msg = String(e?.message || e || "");
  if (code === "EDEADLINE") return `No complete answer within ${Math.round(deadlineMs / 1000)} seconds`;
  if (code === "ECONNREFUSED") return "Connection refused on port 443 (nothing is listening there)";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "The host name does not resolve in DNS";
  if (code === "ETIMEDOUT" || /timed out/i.test(msg)) return `No answer within ${Math.round(timeoutMs / 1000)} seconds`;
  if (code === "ECONNRESET") return "The connection was dropped by the server";
  if (code === "EHOSTUNREACH" || code === "ENETUNREACH") return "The address cannot be reached from this server";
  if (code === "EPROTO" || /SSL|TLS|handshake|alert/i.test(msg)) return `TLS handshake failed: ${msg.replace(/^.*?:(?=[^:]*$)/, "").trim() || code}`;
  if (code === "ERR_TLS_CERT_ALTNAME_INVALID") return "The certificate is for another host name";
  return msg.slice(0, 200) || "Unknown error";
}

function tlsErrorText(code) {
  const map = {
    CERT_HAS_EXPIRED: "the certificate has expired",
    ERR_TLS_CERT_ALTNAME_INVALID: "the certificate is for another host name",
    DEPTH_ZERO_SELF_SIGNED_CERT: "the certificate is self signed",
    SELF_SIGNED_CERT_IN_CHAIN: "the certificate chain is self signed",
    UNABLE_TO_VERIFY_LEAF_SIGNATURE: "the certificate chain is incomplete",
    UNABLE_TO_GET_ISSUER_CERT_LOCALLY: "the certificate issuer is not trusted",
    CERT_NOT_YET_VALID: "the certificate is not valid yet",
  };
  return map[code] || `the certificate is not trusted (${code})`;
}

// ── DNS (swappable for tests) ───────────────────────────────────────────────
/** IPv4 (then IPv6) addresses a hostname resolves to. [] when it does not resolve. */
async function realDnsLookup(host) {
  const h = String(host || "").trim().toLowerCase().replace(/\.$/, "");
  if (!h) return [];
  try { return await dns.promises.resolve4(h); } catch { /* fall through */ }
  try { return (await dns.promises.lookup(h, { all: true })).map((a) => a.address); } catch { return []; }
}
let dnsImpl = realDnsLookup;
const dnsLookup = (host) => dnsImpl(host);
/** Test hook: replace the resolver (pass null to restore the real one). */
function setDnsLookup(fn) { dnsImpl = typeof fn === "function" ? fn : realDnsLookup; }

// ── one GET ─────────────────────────────────────────────────────────────────
const blank = (url, hostname, ip, secure, path) => ({ url, host: hostname, ip: ip || null, path, status: 0, latency_ms: null, service: null, cert: null, tls_ok: secure ? false : null, tls_error: null, error: null });

/**
 * One GET to a public address. Resolves to a result object, never rejects.
 * With `ip` the connection goes there (refused unless public); without it the
 * URL's host is resolved and every address must be public.
 */
async function get(url, { ip, timeoutMs = TIMEOUT_MS, deadlineMs = DEADLINE_MS, host } = {}) {
  let u;
  try { u = new URL(url); } catch { return { url, status: 0, error: "Not a valid web address", tls_ok: false, service: null, cert: null, latency_ms: null }; }
  const secure = u.protocol === "https:";
  const hostname = host || strip(u.hostname);
  const path = u.pathname + u.search;
  const started = Date.now();
  let target = ip ? strip(ip) : null;
  if (target) {
    if (!isPublicIp(target)) return { ...blank(url, hostname, target, secure, path), latency_ms: 0, error: NOT_PUBLIC };
  } else if (net.isIP(strip(u.hostname))) {
    target = strip(u.hostname);
    if (!isPublicIp(target)) return { ...blank(url, hostname, target, secure, path), latency_ms: 0, error: NOT_PUBLIC };
  } else {
    const addrs = (await dnsLookup(u.hostname)).map(strip);
    if (!addrs.length) return { ...blank(url, hostname, null, secure, path), latency_ms: Date.now() - started, error: "The host name does not resolve in DNS" };
    if (addrs.some((a) => !isPublicIp(a))) return { ...blank(url, hostname, null, secure, path), latency_ms: Date.now() - started, error: RESOLVES_PRIVATE };
    target = addrs.find((a) => net.isIP(a) === 4) || addrs[0];
  }
  return rawGet(u, { ip: target, timeoutMs, deadlineMs, hostname, started });
}

function rawGet(u, { ip, timeoutMs, deadlineMs, hostname, started }) {
  return new Promise((resolve) => {
    const secure = u.protocol === "https:";
    const result = blank(u.href, hostname, ip, secure, u.pathname + u.search);
    const lib = secure ? https : http;
    const opts = {
      host: ip,
      port: u.port || (secure ? 443 : 80),
      path: u.pathname + u.search,
      method: "GET",
      agent: false,
      timeout: timeoutMs,
      headers: { Host: u.host, "User-Agent": "ZeniaFleets-Control/1 (platform check)", Accept: "application/json, text/html;q=0.9, */*;q=0.5", Connection: "close" },
      ...(secure ? { servername: hostname, rejectUnauthorized: false } : {}),
    };
    let done = false, timer = null;
    const finish = (patch) => { if (done) return; done = true; clearTimeout(timer); resolve({ ...result, latency_ms: Date.now() - started, ...patch }); };
    let body = "", headersSeen = false;
    const conclude = (patch = {}) => {
      const trimmed = body.trim();
      if (trimmed.startsWith("{")) {
        try {
          const j = JSON.parse(trimmed);
          if (j && typeof j.service === "string") result.service = j.service.slice(0, 80);
        } catch { /* not JSON, or not all of it arrived */ }
      }
      finish(patch);
    };
    const req = lib.request(opts, (res) => {
      headersSeen = true;
      const sock = res.socket;
      result.ip = result.ip || sock?.remoteAddress || null;
      result.status = res.statusCode || 0;
      if (secure && sock && typeof sock.getPeerCertificate === "function") {
        const c = sock.getPeerCertificate();
        if (c && c.subject) {
          const validTo = c.valid_to ? new Date(c.valid_to) : null;
          const okDate = validTo && !Number.isNaN(validTo.getTime());
          result.cert = {
            subject: c.subject.CN || Object.values(c.subject)[0] || null,
            days_left: okDate ? Math.floor((validTo.getTime() - Date.now()) / DAY) : null,
          };
        }
        result.tls_ok = !!sock.authorized;
        result.tls_error = sock.authorized ? null : tlsErrorText(sock.authorizationError || "UNKNOWN");
      }
      res.setEncoding("utf8");
      res.on("data", (d) => {
        if (done) return;
        body += d;
        if (body.length >= MAX_BODY) { body = body.slice(0, MAX_BODY); conclude(); req.destroy(); }
      });
      res.on("end", () => conclude());
      res.on("error", (e) => finish({ error: plainError(e, timeoutMs, deadlineMs) }));
    });
    // overall deadline: connect + headers + body. The idle timeout alone lets a slow drip run forever.
    timer = setTimeout(() => {
      const e = Object.assign(new Error("deadline"), { code: "EDEADLINE" });
      if (headersSeen) conclude({ error: plainError(e, timeoutMs, deadlineMs) }); else finish({ error: plainError(e, timeoutMs, deadlineMs) });
      req.destroy(e);
    }, deadlineMs);
    req.on("timeout", () => req.destroy(Object.assign(new Error("timed out"), { code: "ETIMEDOUT" })));
    req.on("error", (e) => finish({ error: plainError(e, timeoutMs, deadlineMs) }));
    req.end();
  });
}

/**
 * HTTPS GET of /health at the host (then / when /health does not answer with
 * a JSON service), optionally at a specific IP with SNI for the host.
 * → { host, ip, status, latency_ms, path, service, cert, tls_ok, tls_error, error, health_status }
 */
async function realHttpsCheck(host, { ip, timeoutMs = TIMEOUT_MS, deadlineMs = DEADLINE_MS } = {}) {
  const h = String(host || "").trim().toLowerCase().replace(/\.$/, "");
  if (!HOSTNAME.test(h)) {
    return { host: h, ip: ip || null, status: 0, error: "Not a valid host name", tls_ok: false, service: null, cert: null, latency_ms: null };
  }
  const health = await get(`https://${h}/health`, { ip, timeoutMs, deadlineMs, host: h });
  if (health.status >= 200 && health.status < 300 && health.service) return { ...health, health_status: health.status };
  // the connection itself failed (or the address was refused): / would fail the same way, say so once
  if (health.status === 0) return { ...health, health_status: 0 };
  // same address as the first request, so a changed DNS answer cannot redirect the second one
  const root = await get(`https://${h}/`, { ip: health.ip || ip, timeoutMs, deadlineMs, host: h });
  return { ...root, health_status: health.status, service: root.service || null };
}

let httpsImpl = realHttpsCheck;
const httpsCheck = (host, opts) => httpsImpl(host, opts || {});
/** Test hook: replace the probe (pass null to restore the real one). */
function setHttpsCheck(fn) { httpsImpl = typeof fn === "function" ? fn : realHttpsCheck; }

/** GET any URL (used for app endpoints). Same result shape as httpsCheck. */
let getImpl = get;
const httpGet = (url, opts) => getImpl(url, opts || {});
function setHttpGet(fn) { getImpl = typeof fn === "function" ? fn : get; }

/** TCP connect to a public address. → { ok, latency_ms, error } */
function tcpCheck(host, port, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const started = Date.now();
    if (net.isIP(strip(host)) && !isPublicIp(host)) return resolve({ ok: false, latency_ms: 0, error: NOT_PUBLIC });
    const s = net.connect({ host, port: Number(port) });
    let done = false;
    const end = (ok, error) => { if (done) return; done = true; s.destroy(); resolve({ ok, latency_ms: Date.now() - started, error: error || null }); };
    s.setTimeout(timeoutMs, () => end(false, `No answer on port ${port} within ${Math.round(timeoutMs / 1000)} seconds`));
    s.on("connect", () => end(true));
    s.on("error", (e) => end(false, plainError(e, timeoutMs).replace("port 443", `port ${port}`)));
  });
}

/** Run fn over items with at most n in flight. Keeps order. */
async function pmap(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(n, items.length)) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  });
  await Promise.all(workers);
  return out;
}

module.exports = {
  httpsCheck, setHttpsCheck, httpGet, setHttpGet, dnsLookup, setDnsLookup, tcpCheck, pmap,
  isPublicIp, isLoopbackOrLinkLocal, TIMEOUT_MS, DEADLINE_MS, MAX_BODY, NOT_PUBLIC,
};
/**
 * TEST ONLY: the connection layer without the public-address gate, so the
 * deadline and body cap can be exercised against a server on this machine.
 * Nothing in the routes may call this; they go through httpGet and httpsCheck.
 */
module.exports._unguardedGetForTests = (url, { ip, timeoutMs = TIMEOUT_MS, deadlineMs = DEADLINE_MS } = {}) => {
  const u = new URL(url);
  return rawGet(u, { ip: ip || strip(u.hostname), timeoutMs, deadlineMs, hostname: strip(u.hostname), started: Date.now() });
};
