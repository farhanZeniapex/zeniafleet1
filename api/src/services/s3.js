"use strict";
/**
 * Minimal S3 client: SigV4 signed, zero dependencies.
 *
 * Why not @aws-sdk/client-s3: this needs exactly four verbs (PUT, GET, DELETE,
 * presign) against one bucket. The SDK is ~15 MB of node_modules and a fair
 * amount of resident memory on a 1 GB box that is already running MySQL and
 * the API. The signing algorithm is small, fully specified, and: the deciding
 * factor: testable against the real bucket, which is how it was verified.
 *
 * Credentials come from the standard chain, so the same code runs against an
 * EC2 instance role in production and a developer's ~/.aws keys locally:
 *   1. AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY (+ optional session token)
 *   2. the EC2 instance metadata service (IMDSv2), cached until expiry
 * Nothing here ever reads or writes a credentials file.
 */
const crypto = require("crypto");
const http = require("http");
const https = require("https");

const ALGO = "AWS4-HMAC-SHA256";
const SERVICE = "s3";

const sha256hex = (b) => crypto.createHash("sha256").update(b).digest("hex");
const hmac = (key, str) => crypto.createHmac("sha256", key).update(str, "utf8").digest();

/**
 * RFC 3986 encoding. encodeURIComponent leaves ! ' ( ) * alone; S3 expects them
 * percent-encoded, and a mismatch shows up as SignatureDoesNotMatch on exactly
 * the filenames that contain them: i.e. rarely, and long after deploy.
 */
function uriEncode(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}
/** Same, but slashes stay slashes: object keys are paths, not single segments. */
const encodeKey = (key) => String(key).split("/").map(uriEncode).join("/");

// ---------------------------------------------------------------- credentials
let cached = null; // { accessKeyId, secretAccessKey, sessionToken, expiresAt }

function envCreds() {
  const id = process.env.AWS_ACCESS_KEY_ID;
  const secret = process.env.AWS_SECRET_ACCESS_KEY;
  if (!id || !secret) return null;
  return {
    accessKeyId: id,
    secretAccessKey: secret,
    sessionToken: process.env.AWS_SESSION_TOKEN || null,
    expiresAt: Infinity, // static keys do not rotate under us
  };
}

/** One small HTTP round-trip against the link-local metadata address. */
function imds(path, { method = "GET", headers = {}, timeout = 1500 } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "169.254.169.254", port: 80, path, method, headers, timeout },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (d) => { body += d; });
        res.on("end", () => (res.statusCode >= 200 && res.statusCode < 300
          ? resolve(body)
          : reject(new Error(`IMDS ${res.statusCode} for ${path}`))));
      }
    );
    req.on("timeout", () => req.destroy(new Error("IMDS timeout")));
    req.on("error", reject);
    req.end();
  });
}

async function instanceRoleCreds() {
  // IMDSv2 only. v1 still works on most instances but is the SSRF-readable one;
  // requiring the token means a forged request from inside the app cannot mint
  // credentials without also being able to set request headers.
  const token = await imds("/latest/api/token", {
    method: "PUT",
    headers: { "x-aws-ec2-metadata-token-ttl-seconds": "21600" },
  });
  const h = { "x-aws-ec2-metadata-token": token };
  const role = (await imds("/latest/meta-data/iam/security-credentials/", { headers: h })).trim().split("\n")[0];
  if (!role) throw new Error("No IAM role attached to this instance");
  const doc = JSON.parse(await imds(`/latest/meta-data/iam/security-credentials/${role}`, { headers: h }));
  if (!doc.AccessKeyId) throw new Error("Instance role returned no credentials");
  return {
    accessKeyId: doc.AccessKeyId,
    secretAccessKey: doc.SecretAccessKey,
    sessionToken: doc.Token,
    // refresh 5 min early; IMDS rotates these and an expired key is a 403 that
    // looks exactly like a permissions bug
    expiresAt: doc.Expiration ? Date.parse(doc.Expiration) - 300000 : Date.now() + 900000,
  };
}

async function credentials() {
  if (cached && Date.now() < cached.expiresAt) return cached;
  const fromEnv = envCreds();
  if (fromEnv) { cached = fromEnv; return cached; }
  cached = await instanceRoleCreds();
  return cached;
}

/** Drop cached credentials: used by the health check so a fixed role is picked up. */
function resetCredentials() { cached = null; }

// ---------------------------------------------------------------- signing
const stamps = (d) => {
  const amzDate = d.toISOString().replace(/[:-]|\.\d{3}/g, ""); // 20260723T101530Z
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
};

function signingKey(secret, dateStamp, region) {
  return hmac(hmac(hmac(hmac("AWS4" + secret, dateStamp), region), SERVICE), "aws4_request");
}

/**
 * Sign a request with the Authorization header (used for PUT/GET/DELETE from
 * the server itself, where the payload hash is known).
 */
function signHeaders({ method, host, key, query = "", payloadHash, creds, region, extraHeaders = {} }) {
  const { amzDate, dateStamp } = stamps(new Date());
  const headers = {
    host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    ...(creds.sessionToken ? { "x-amz-security-token": creds.sessionToken } : {}),
    ...extraHeaders,
  };
  // canonical headers: lowercase names, sorted, values trimmed
  const names = Object.keys(headers).map((n) => n.toLowerCase()).sort();
  const canonicalHeaders = names.map((n) => {
    const realKey = Object.keys(headers).find((k) => k.toLowerCase() === n);
    return `${n}:${String(headers[realKey]).trim().replace(/\s+/g, " ")}\n`;
  }).join("");
  const signedHeaders = names.join(";");

  const canonicalRequest = [
    method, "/" + encodeKey(key), query, canonicalHeaders, signedHeaders, payloadHash,
  ].join("\n");
  const scope = `${dateStamp}/${region}/${SERVICE}/aws4_request`;
  const stringToSign = [ALGO, amzDate, scope, sha256hex(canonicalRequest)].join("\n");
  const signature = crypto.createHmac("sha256", signingKey(creds.secretAccessKey, dateStamp, region))
    .update(stringToSign, "utf8").digest("hex");

  headers.Authorization =
    `${ALGO} Credential=${creds.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return headers;
}

// ---------------------------------------------------------------- transport
function request({ method, host, key, query = "", headers, body }) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      { host, method, path: "/" + encodeKey(key) + (query ? "?" + query : ""), headers, timeout: 30000 },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const buf = Buffer.concat(chunks);
          if (res.statusCode >= 200 && res.statusCode < 300) return resolve({ status: res.statusCode, headers: res.headers, body: buf });
          // S3 errors are XML; pull the <Message> so callers log something useful
          const text = buf.toString("utf8");
          const msg = (/<Message>([\s\S]*?)<\/Message>/.exec(text) || [])[1] || text.slice(0, 300) || `HTTP ${res.statusCode}`;
          const err = new Error(`S3 ${method} ${key} -> ${res.statusCode}: ${msg}`);
          err.status = res.statusCode;
          reject(err);
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error(`S3 ${method} ${key} timed out`)));
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

// ---------------------------------------------------------------- public API
function cfg() {
  const bucket = process.env.DOC_S3_BUCKET;
  const region = process.env.AWS_REGION || process.env.DOC_S3_REGION || "ap-south-1";
  if (!bucket) throw new Error("DOC_S3_BUCKET is not set");
  // virtual-hosted-style; path-style is deprecated for new buckets
  return { bucket, region, host: `${bucket}.s3.${region}.amazonaws.com` };
}

async function putObject(key, buffer, { contentType, metadata = {} } = {}) {
  const { host, region } = cfg();
  const creds = await credentials();
  const payloadHash = sha256hex(buffer);
  const extra = {
    "content-type": contentType || "application/octet-stream",
    "content-length": String(buffer.length),
  };
  // x-amz-meta-* must be signed too: they are part of the canonical headers
  for (const [k, v] of Object.entries(metadata)) {
    if (v == null) continue;
    // header values must be ASCII; an original filename in Devanagari would
    // otherwise produce a signature over bytes the wire cannot carry
    extra[`x-amz-meta-${k}`] = String(v).replace(/[^\x20-\x7E]/g, "_").slice(0, 200);
  }
  const headers = signHeaders({ method: "PUT", host, key, payloadHash, creds, region, extraHeaders: extra });
  await request({ method: "PUT", host, key, headers, body: buffer });
  return { key, bucket: cfg().bucket, size: buffer.length };
}

async function getObject(key) {
  const { host, region } = cfg();
  const creds = await credentials();
  const payloadHash = sha256hex("");
  const headers = signHeaders({ method: "GET", host, key, payloadHash, creds, region });
  const res = await request({ method: "GET", host, key, headers });
  return res.body;
}

async function deleteObject(key) {
  const { host, region } = cfg();
  const creds = await credentials();
  const headers = signHeaders({ method: "DELETE", host, key, payloadHash: sha256hex(""), creds, region });
  await request({ method: "DELETE", host, key, headers });
  return true;
}

async function headObject(key) {
  const { host, region } = cfg();
  const creds = await credentials();
  const headers = signHeaders({ method: "HEAD", host, key, payloadHash: sha256hex(""), creds, region });
  try {
    const res = await request({ method: "HEAD", host, key, headers });
    return { exists: true, size: Number(res.headers["content-length"] || 0) };
  } catch (e) {
    if (e.status === 404) return { exists: false };
    throw e;
  }
}

/**
 * A time-limited GET URL. Used so the browser fetches document bytes straight
 * from S3 instead of streaming them through the API: a 1 GB box should not be
 * a file proxy: while the object itself stays private.
 */
async function presignGet(key, { expiresIn = 300, filename, inline = true, contentType } = {}) {
  const { host, region } = cfg();
  const creds = await credentials();
  const { amzDate, dateStamp } = stamps(new Date());
  const scope = `${creds.accessKeyId}/${dateStamp}/${region}/${SERVICE}/aws4_request`;

  const q = {
    "X-Amz-Algorithm": ALGO,
    "X-Amz-Credential": scope,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(Math.min(Math.max(expiresIn, 1), 604800)),
    "X-Amz-SignedHeaders": "host",
  };
  if (creds.sessionToken) q["X-Amz-Security-Token"] = creds.sessionToken;
  if (filename) {
    // response-content-disposition makes S3 serve the ORIGINAL filename, so a
    // download is "RC_Book.pdf" and not the uuid the object is stored under
    q["response-content-disposition"] =
      `${inline ? "inline" : "attachment"}; filename="${String(filename).replace(/["\\\r\n]/g, "_")}"`;
  }
  if (contentType) q["response-content-type"] = contentType;

  const canonicalQuery = Object.keys(q).sort().map((k) => `${uriEncode(k)}=${uriEncode(q[k])}`).join("&");
  const canonicalRequest = [
    "GET", "/" + encodeKey(key), canonicalQuery, `host:${host}\n`, "host", "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [ALGO, amzDate, `${dateStamp}/${region}/${SERVICE}/aws4_request`, sha256hex(canonicalRequest)].join("\n");
  const signature = crypto.createHmac("sha256", signingKey(creds.secretAccessKey, dateStamp, region))
    .update(stringToSign, "utf8").digest("hex");

  return `https://${host}/${encodeKey(key)}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/**
 * A time-limited PUT URL so the browser uploads a document straight to S3:
 * the file never passes through the API and no credentials ever reach the
 * browser. SignedHeaders=host only, so the client may send any Content-Type;
 * pair it with a key you chose server-side and a short expiry.
 */
async function presignPut(key, { expiresIn = 300 } = {}) {
  const { host, region } = cfg();
  const creds = await credentials();
  const { amzDate, dateStamp } = stamps(new Date());
  const scope = `${creds.accessKeyId}/${dateStamp}/${region}/${SERVICE}/aws4_request`;

  const q = {
    "X-Amz-Algorithm": ALGO,
    "X-Amz-Credential": scope,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(Math.min(Math.max(expiresIn, 1), 604800)),
    "X-Amz-SignedHeaders": "host",
  };
  if (creds.sessionToken) q["X-Amz-Security-Token"] = creds.sessionToken;

  const canonicalQuery = Object.keys(q).sort().map((k) => `${uriEncode(k)}=${uriEncode(q[k])}`).join("&");
  const canonicalRequest = [
    "PUT", "/" + encodeKey(key), canonicalQuery, `host:${host}\n`, "host", "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [ALGO, amzDate, `${dateStamp}/${region}/${SERVICE}/aws4_request`, sha256hex(canonicalRequest)].join("\n");
  const signature = crypto.createHmac("sha256", signingKey(creds.secretAccessKey, dateStamp, region))
    .update(stringToSign, "utf8").digest("hex");

  return `https://${host}/${encodeKey(key)}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/** Round-trip a tiny object to prove credentials, region and permissions. */
async function selfTest() {
  const key = `_healthcheck/${Date.now()}-${crypto.randomBytes(4).toString("hex")}.txt`;
  const body = Buffer.from("zenia-fleets docstore ok\n");
  await putObject(key, body, { contentType: "text/plain" });
  const back = await getObject(key);
  await deleteObject(key);
  if (!back.equals(body)) throw new Error("S3 round-trip returned different bytes");
  return true;
}

module.exports = {
  putObject, getObject, deleteObject, headObject, presignGet, presignPut, selfTest,
  credentials, resetCredentials, cfg, encodeKey,
};
