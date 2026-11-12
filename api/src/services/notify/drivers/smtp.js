"use strict";
/**
 * SMTP driver: a small, real SMTP client on node:net / node:tls.
 *
 * No new dependency, for the same reason the S3 signer in this repo is
 * hand-rolled: one more package in the tree is one more thing to audit, and SMTP
 * for "connect, authenticate, send one message" is a short protocol.
 *
 * Supports implicit TLS (465), STARTTLS (587) and AUTH LOGIN / PLAIN: which is
 * every provider a fleet operator is realistically going to use: Google
 * Workspace, Zoho Mail, Amazon SES, or their own mail server.
 *
 * It sends multipart/alternative (a plain-text part plus, when the caller
 * supplies `html`, a text/html part) so customer-facing emails carry the
 * premium design while non-HTML clients still get readable text.
 *
 * What it deliberately does NOT do: attachments, connection pooling. When an
 * invoice PDF genuinely needs attaching, that is a link to the document store,
 * not a MIME part: the link keeps working after the mailbox is full.
 */
const net = require("net");
const tls = require("tls");

const TIMEOUT_MS = 20_000;

/** One SMTP conversation. Resolves when the server has accepted the message. */
function converse({ host, port, secure, user, pass, from, to, subject, text, html }) {
  return new Promise((resolve, reject) => {
    let socket = secure
      ? tls.connect({ host, port, servername: host })
      : net.connect({ host, port });

    let buf = "";
    let done = false;
    let waiter = null;              // { expect:[codes], resolve, reject }

    const finish = (err, val) => {
      if (done) return;
      done = true;
      try { socket.destroy(); } catch { /* already gone */ }
      err ? reject(err) : resolve(val);
    };

    const timer = setTimeout(() => finish(new Error(`SMTP timeout talking to ${host}:${port}`)), TIMEOUT_MS);
    const clear = () => clearTimeout(timer);

    function onData(chunk) {
      buf += chunk.toString("utf8");
      // A multi-line reply is "250-…" per line and "250 …" on the last one, so
      // the space is the only reliable end marker.
      const lines = buf.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/^\d{3} /.test(line)) {
          const reply = lines.slice(0, i + 1).join("\n");
          buf = lines.slice(i + 1).join("\n");
          const code = parseInt(line.slice(0, 3), 10);
          const w = waiter; waiter = null;
          if (!w) continue;
          if (w.expect.includes(code)) w.resolve({ code, reply });
          else w.reject(new Error(`SMTP ${code}: ${line.slice(4) || reply}`));
          return;
        }
      }
    }

    const wait = (expect) => new Promise((res, rej) => { waiter = { expect, resolve: res, reject: rej }; });
    const send = (line) => new Promise((res) => socket.write(line + "\r\n", res));
    const cmd = async (line, expect) => { await send(line); return wait(expect); };

    socket.on("data", onData);
    socket.on("error", (e) => { clear(); finish(new Error(`SMTP connection failed: ${e.message}`)); });

    (async () => {
      await wait([220]);
      let ehlo = await cmd(`EHLO zenia-fleets`, [250]);

      if (!secure && /STARTTLS/i.test(ehlo.reply)) {
        await cmd("STARTTLS", [220]);
        socket.removeListener("data", onData);
        const plain = socket;
        socket = tls.connect({ socket: plain, host, servername: host });
        socket.on("data", onData);
        socket.on("error", (e) => { clear(); finish(new Error(`SMTP TLS failed: ${e.message}`)); });
        await new Promise((res, rej) => { socket.once("secureConnect", res); socket.once("error", rej); });
        ehlo = await cmd(`EHLO zenia-fleets`, [250]);
      }

      if (user && pass) {
        if (/AUTH[ -].*PLAIN/i.test(ehlo.reply)) {
          const token = Buffer.from(`\0${user}\0${pass}`, "utf8").toString("base64");
          await cmd(`AUTH PLAIN ${token}`, [235]);
        } else {
          await cmd("AUTH LOGIN", [334]);
          await cmd(Buffer.from(user, "utf8").toString("base64"), [334]);
          await cmd(Buffer.from(pass, "utf8").toString("base64"), [235]);
        }
      }

      const fromAddr = /<(.+)>/.test(from) ? from.match(/<(.+)>/)[1] : from;
      await cmd(`MAIL FROM:<${fromAddr}>`, [250]);
      await cmd(`RCPT TO:<${to}>`, [250, 251]);
      await cmd("DATA", [354]);

      // A bare "." on its own line ends DATA, so any line in the body that is
      // just "." (or a CSS rule like ".px{…}") has to be escaped or the message
      // truncates there. This dot-stuffing is undone by the receiving server.
      const stuff = (s) => String(s || "").replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
      const messageId = `<${Date.now()}.${Math.random().toString(36).slice(2)}@zenia-fleets>`;
      const baseHeaders = [
        `From: ${from}`,
        `To: ${to}`,
        `Subject: ${encodeHeader(subject || "")}`,
        `Message-ID: ${messageId}`,
        `Date: ${new Date().toUTCString()}`,
        "MIME-Version: 1.0",
      ];
      let mime;
      if (html) {
        // multipart/alternative: the plain text is the fallback for clients
        // that will not render HTML; every real inbox shows the HTML part.
        const boundary = `=_zf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
        const textPart = ["", `--${boundary}`, 'Content-Type: text/plain; charset="utf-8"', "Content-Transfer-Encoding: 8bit", "", stuff(text)].join("\r\n");
        const htmlPart = ["", `--${boundary}`, 'Content-Type: text/html; charset="utf-8"', "Content-Transfer-Encoding: 8bit", "", stuff(html)].join("\r\n");
        const headers = baseHeaders.concat([`Content-Type: multipart/alternative; boundary="${boundary}"`]).join("\r\n");
        mime = `${headers}\r\n${textPart}\r\n${htmlPart}\r\n--${boundary}--`;
      } else {
        const headers = baseHeaders.concat(['Content-Type: text/plain; charset="utf-8"', "Content-Transfer-Encoding: 8bit"]).join("\r\n");
        mime = `${headers}\r\n\r\n${stuff(text)}`;
      }
      const accepted = await cmd(`${mime}\r\n.`, [250]);

      await send("QUIT");
      clear();
      finish(null, { messageId, reply: accepted.reply });
    })().catch((err) => { clear(); finish(err); });
  });
}

/** RFC 2047: a subject with ₹ or a Gujarati name must not arrive as mojibake. */
function encodeHeader(s) {
  return /^[\x20-\x7E]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
}

module.exports = {
  key: "smtp",
  label: "SMTP (email)",
  channels: ["email"],
  configFields: [
    { key: "host", label: "SMTP host", placeholder: "smtp.zoho.in", required: true },
    { key: "port", label: "Port", placeholder: "587", required: true },
    { key: "secure", label: "Implicit TLS (port 465)", type: "boolean" },
    { key: "user", label: "Username", required: false },
  ],
  secretLabel: "SMTP password",

  async send({ to, subject, body, html, config = {}, credential, from }) {
    const host = config.host;
    if (!host) { const e = new Error("SMTP host is not configured"); e.retryable = false; throw e; }
    if (!to) { const e = new Error("No email address for this recipient"); e.retryable = false; throw e; }
    const port = Number(config.port || (config.secure ? 465 : 587));
    try {
      const res = await converse({
        host, port, secure: !!config.secure || port === 465,
        user: config.user, pass: credential,
        from: from || config.user || `no-reply@${host.replace(/^smtp\./, "")}`,
        to, subject, text: body, html,
      });
      return { message_id: res.messageId, status: "sent", raw: { reply: res.reply } };
    } catch (err) {
      // 5xx is a permanent refusal (bad address, blocked sender); 4xx is a
      // greylist or a rate limit and deserves another attempt.
      const m = /SMTP (\d{3})/.exec(err.message);
      err.retryable = m ? Number(m[1]) < 500 : true;
      throw err;
    }
  },

  // SMTP has no receipt: acceptance by the server is all we ever learn. Saying
  // "delivered" here would be a claim we cannot support, so `sent` is terminal.
  async status() { return null; },

  async check({ config = {}, credential }) {
    if (!config.host) return { ok: false, detail: "No SMTP host set" };
    const port = Number(config.port || (config.secure ? 465 : 587));
    return new Promise((resolve) => {
      const secure = !!config.secure || port === 465;
      const sock = secure
        ? tls.connect({ host: config.host, port, servername: config.host })
        : net.connect({ host: config.host, port });
      const t = setTimeout(() => { sock.destroy(); resolve({ ok: false, detail: `No answer from ${config.host}:${port}` }); }, 8000);
      sock.once(secure ? "secureConnect" : "connect", () => {
        clearTimeout(t); sock.destroy();
        resolve({
          ok: true,
          detail: credential
            ? `Reachable at ${config.host}:${port}: credentials are only proven by the first send`
            : `Reachable at ${config.host}:${port}, but no password is set`,
        });
      });
      sock.once("error", (e) => { clearTimeout(t); resolve({ ok: false, detail: e.message }); });
    });
  },
};
