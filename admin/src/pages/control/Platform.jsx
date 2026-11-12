import React, { useEffect, useMemo, useState } from "react";
import { NavLink, Navigate, useParams } from "react-router-dom";
import Icon from "../../icons.jsx";
import { api } from "../../api.js";
import { Alert, Dialog, Empty, ErrorState, Field, Loading, Segmented, Status, useLoad, useToast } from "./ui.jsx";
import { Confirm } from "./CustomerTabs.jsx";
import { count, dateTime, explain } from "./model.js";
import "./platform.css";

/**
 * PLATFORM: what runs where, and does it work. One picture of the public
 * addresses, the servers they point at and the databases behind them, then
 * a tab each for addresses (check, repoint, undo), servers, the apps and the
 * API addresses they call, and database connections.
 *
 * API: /platform/infra/* (docs/control-center/PLATFORM-INFRA.md).
 */
const TABS = [
  ["map", "Map", "/zenia/platform"],
  ["addresses", "Addresses", "/zenia/platform/addresses"],
  ["servers", "Servers", "/zenia/platform/servers"],
  ["apps", "Apps & APIs", "/zenia/platform/apps"],
  ["databases", "Databases", "/zenia/platform/databases"],
];
const BASE = "/platform/infra";
const ms = (n) => (n == null ? "" : `${count(n)} ms`);

/** One rule for every dot and line: what colour, and the words that go with it. */
export function toneOfCheck(check, rec = {}) {
  if (rec.dangling) return { tone: "bad", label: "Points at no server in this account" };
  if (!check) return { tone: "neutral", label: "Not checked yet" };
  if (check.status === 0 || check.error) return { tone: "bad", label: check.error || "No answer" };
  if (check.tls_ok === false) return { tone: "bad", label: `Answers ${check.status}, but ${check.tls_error || "the certificate is not trusted"}` };
  if (check.status >= 500) return { tone: "bad", label: `Server error ${check.status}` };
  if (check.up === false && check.planned) return { tone: "neutral", label: "Planned, not live yet" };
  if (check.up === false) return { tone: "warn", label: `Answers ${check.status}${check.service ? `, ${check.service}` : ""}` };
  if (check.status >= 400 && check.up === undefined) return { tone: "warn", label: `Answers ${check.status}` };
  const days = check.cert?.days_left ?? check.cert_days_left;
  if (days != null && days < 30) return { tone: "warn", label: `${check.status}, certificate ends in ${days} day${days === 1 ? "" : "s"}` };
  if (check.latency_ms != null && check.latency_ms > 1500) return { tone: "warn", label: `${check.status}, slow (${ms(check.latency_ms)})` };
  return { tone: "ok", label: `${check.status}${check.service ? `, ${check.service}` : ""}${check.latency_ms != null ? `, ${ms(check.latency_ms)}` : ""}` };
}
function toneOfServer(s) {
  if (!s) return { tone: "neutral", label: "" };
  if (s.state !== "running") return { tone: "bad", label: s.state };
  if (!s.public_ip) return { tone: "neutral", label: "no public IP" };
  if (!s.elastic) return { tone: "warn", label: "IP not fixed" };
  return { tone: "ok", label: "fixed IP" };
}

export default function Platform() {
  const { tab = "map" } = useParams();
  const say = useToast();
  const [version, setVersion] = useState(0);
  const [checking, setChecking] = useState(null);
  const [lastRun, setLastRun] = useState(null);
  const overview = useLoad(() => api(`${BASE}/overview`), [version]);
  useEffect(() => {
    const at = overview.data?.checks?.at || overview.data?.checks?.apps_at;
    if (at) setLastRun((v) => (!v || new Date(at) > new Date(v) ? at : v));
  }, [overview.data]);
  if (!TABS.some(([k]) => k === tab)) return <Navigate to="/zenia/platform" replace />;

  const bump = () => setVersion((v) => v + 1);
  const checkEverything = async () => {
    setChecking("Checking every web address");
    try {
      const a = await api(`${BASE}/addresses/check`, { method: "POST", body: {} });
      if (a.aws && a.aws.ok === false) say("AWS access is missing, so the address list could not be read. Checking the apps instead.", "bad");
      setChecking(`${count(a.count || 0)} addresses checked. Checking the apps and APIs`);
      const b = await api(`${BASE}/apps/check`, { method: "POST", body: {} });
      setLastRun(b.at || new Date().toISOString());
      say(`Checked ${count(a.count || 0)} addresses and ${count(b.count)} endpoints: ${count(b.up)} up`);
      bump();
    } catch (e) {
      say(explain(e.message), "bad");
    } finally {
      setChecking(null);
    }
  };

  const aws = overview.data?.aws;
  return (
    <div>
      <div className="zc-pagehead">
        <div>
          <h2>Platform</h2>
          <p>Where ZeniaFleets, the apps and their APIs run, whether they answer, and what points where. Pulpit is tenant 1 with its own addresses.</p>
        </div>
        <div className="zc-pagehead__actions">
          <span className="zc-pf-run" aria-live="polite">
            {checking ? <><span className="zc-spinner" aria-hidden="true" />{checking}</> : lastRun ? `Last run ${dateTime(lastRun)}` : "Not run yet"}
          </span>
          <button type="button" className="zc-btn zc-btn--primary" onClick={checkEverything} disabled={!!checking}>
            <Icon name="refresh" size={15} />{checking ? "Checking" : "Check everything"}
          </button>
        </div>
      </div>
      <nav className="zc-tabs" aria-label="Platform sections">
        {TABS.map(([k, label, to]) => (
          <NavLink key={k} to={to} end className={({ isActive }) => `zc-tab${isActive ? " on" : ""}`}>{label}</NavLink>
        ))}
      </nav>
      <div className="zc-stack">
        {aws && aws.ok === false && <AwsPanel aws={aws} />}
        {tab === "map" && <MapTab q={overview} />}
        {tab === "addresses" && <AddressesTab version={version} onChanged={bump} />}
        {tab === "servers" && <ServersTab version={version} />}
        {tab === "apps" && <AppsTab version={version} onChanged={bump} />}
        {tab === "databases" && <DatabasesTab version={version} onChanged={bump} />}
      </div>
    </div>
  );
}

// ── AWS access ──────────────────────────────────────────────────────────────
function AwsPanel({ aws }) {
  return (
    <section className="zc-card zc-pf-aws" aria-labelledby="zc-pf-aws-h">
      <div className="zc-card__body">
        <h3 id="zc-pf-aws-h">AWS access is not set up on this server</h3>
        <p style={{ marginTop: 6 }}>{aws.reason}</p>
        <ol>
          <li>In IAM, create a policy from <code>deploy/control-center/iam-infra-policy.json</code>. It allows reading the two hosted zones and the EC2 instance list, and changing records in those two zones only.</li>
          <li>Attach the policy to the IAM role of the API server (EC2 console, the instance, Actions, Security, Modify IAM role).</li>
          <li>Reload this page. No restart is needed.</li>
        </ol>
        <p className="zc-small zc-mut" style={{ marginTop: 10 }}>
          Credential source seen by the API: {aws.source || "unknown"}. Region: {aws.region || "ap-south-1"}. Probes, apps and databases keep working without AWS; only the address list, the servers and repoint need it.
        </p>
      </div>
    </section>
  );
}

// ── MAP ─────────────────────────────────────────────────────────────────────
const MAP = { w: 940, colL: 24, pillW: 250, colM: 360, boxW: 230, colR: 690, dbW: 226, rowA: 40, rowS: 68, rowD: 68, top: 34 };
const trunc = (s, n) => (String(s || "").length > n ? `${String(s).slice(0, n - 1)}…` : String(s || ""));

function MapTab({ q }) {
  const d = q.data;
  const model = useMemo(() => (d ? buildMap(d) : null), [d]);
  if (q.error && !d) return <ErrorState what="the platform map" error={q.error} onRetry={q.reload} />;
  if (!d || !model) return <Loading label="Reading addresses, servers and databases" />;
  return (
    <section className="zc-card" aria-labelledby="zc-pf-map-h">
      <div className="zc-card__head">
        <div>
          <h2 id="zc-pf-map-h">Addresses, servers, databases</h2>
          <p>Each line is a public address pointing at a server. Colour is the last check: green up, amber slow or a certificate under 30 days or a server without a fixed IP, red down, dangling or outside this account.</p>
        </div>
      </div>
      {!d.aws?.ok && !model.addresses.length ? (
        <Empty compact title="No addresses to draw">The map needs AWS access to read the DNS records and the server list. The databases are below.</Empty>
      ) : null}
      <div className="zc-pf-mapwrap">
        <MapSvg m={model} />
      </div>
      <div className="zc-pf-mapnote">
        <span>{count(model.addresses.length)} web addresses in {model.zones.join(", ") || "no zone"}</span>
        <span>{count(model.servers.filter((s) => s.kind === "ec2").length)} servers with an address, {count(model.otherServers)} more in the account</span>
        <span>{count(model.dbs.length)} database{model.dbs.length === 1 ? "" : "s"}</span>
        {d.checks?.at ? <span>Checked {dateTime(d.checks.at)}</span> : <span>Not checked yet: press Check everything</span>}
      </div>
    </section>
  );
}

/** Turns the overview into rows and lines. Pure, so it can be reasoned about on its own. */
function buildMap(d) {
  const addresses = (d.addresses || []).filter((r) => r.web_host).sort((a, b) => a.zone.localeCompare(b.zone) || a.name.localeCompare(b.name));
  const servers = [];
  const byId = {};
  for (const s of d.servers || []) {
    if (!(s.hostnames || []).length) continue;
    const t = toneOfServer(s);
    const node = { kind: "ec2", id: s.id, name: s.name, sub: `${s.type || "?"}, ${s.public_ip || "no public IP"}${s.public_ip ? (s.elastic ? ", fixed IP" : ", IP not fixed") : ""}`, tone: t.tone, raw: s, title: `${s.name} (${s.id}) ${s.state}` };
    servers.push(node);
    byId[s.id] = node;
  }
  let cf = null;
  for (const r of addresses) if (r.alias && !cf) { cf = { kind: "alias", id: "alias", name: /cloudfront/.test(r.server_label || "") ? "CloudFront" : r.server_label || "Alias target", sub: r.alias.dns, tone: "neutral", title: r.alias.dns }; servers.push(cf); }
  servers.sort((a, b) => (b.kind === "ec2" ? (b.raw.hostnames || []).length : 0) - (a.kind === "ec2" ? (a.raw.hostnames || []).length : 0));
  const otherServers = (d.servers || []).filter((s) => !(s.hostnames || []).length).length;

  const dbs = [];
  const p = d.databases?.platform;
  if (p) dbs.push({ kind: "platform", id: "platform", name: `Platform database: ${p.database || "?"}`, sub: p.error ? p.error : `MySQL ${p.version || "?"}, ${count(p.tables)} tables, ${p.size_mb} MB, on ${p.host}`, tone: p.error ? "bad" : "ok", title: "The database this API is reading" });
  for (const c of d.databases?.connections || []) dbs.push({ kind: "conn", id: `c${c.id}`, name: c.name, sub: `${c.purpose}: ${c.host}:${c.port}/${c.database_name}`, tone: c.last_test_ok === true ? "ok" : c.last_test_ok === false ? "bad" : "neutral", raw: c, title: c.last_test_note || "Not tested yet" });

  // lines: address -> server; server -> database
  const lines = [];
  addresses.forEach((r, i) => {
    const t = toneOfCheck(r.check, r);
    const target = r.server ? byId[r.server.id] : r.alias && cf ? cf : null;
    lines.push({ from: i, to: target ? servers.indexOf(target) : -1, tone: t.tone, label: t.label });
  });
  const apiServers = servers.filter((s) => s.kind === "ec2" && (s.raw.health || []).some((h) => /fleet|zenia/.test(h.service || "")));
  dbs.forEach((db, j) => {
    if (db.kind === "platform") {
      for (const s of apiServers) lines.push({ fromServer: servers.indexOf(s), toDb: j, tone: "neutral", dashed: true });
    } else {
      const s = servers.find((x) => x.kind === "ec2" && (x.raw.public_ip === db.raw.host || x.raw.private_ip === db.raw.host));
      if (s) lines.push({ fromServer: servers.indexOf(s), toDb: j, tone: db.tone === "bad" ? "bad" : "neutral", dashed: true });
    }
  });
  return { addresses, servers, dbs, lines, otherServers, zones: (d.zones || []).map((z) => z.name) };
}

function MapSvg({ m }) {
  const { w, colL, pillW, colM, boxW, colR, dbW, rowA, rowS, rowD, top } = MAP;
  const h = Math.max(top + m.addresses.length * rowA, top + m.servers.length * rowS, top + m.dbs.length * rowD, 140) + 16;
  const aY = (i) => top + i * rowA + rowA / 2;
  const sY = (i) => top + i * rowS + (rowS - 10) / 2;
  const dY = (i) => top + i * rowD + (rowD - 10) / 2;
  const curve = (x1, y1, x2, y2) => `M${x1} ${y1} C ${x1 + (x2 - x1) / 2} ${y1}, ${x1 + (x2 - x1) / 2} ${y2}, ${x2} ${y2}`;
  return (
    <svg className="zc-pf-map" viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Map of addresses, servers and databases">
      <text className="zc-pf-col" x={colL} y={16}>Public addresses</text>
      <text className="zc-pf-col" x={colM} y={16}>Servers</text>
      <text className="zc-pf-col" x={colR} y={16}>Databases</text>
      {m.lines.map((l, i) => {
        if (l.from != null) {
          const y1 = aY(l.from);
          if (l.to < 0) return <path key={i} className={`zc-pf-line zc-pf-line--${l.tone} zc-pf-line--dashed`} d={`M${colL + pillW} ${y1} L ${colL + pillW + 40} ${y1}`} />;
          return <path key={i} className={`zc-pf-line zc-pf-line--${l.tone}`} d={curve(colL + pillW, y1, colM, sY(l.to))}><title>{l.label}</title></path>;
        }
        return <path key={i} className={`zc-pf-line zc-pf-line--${l.tone} ${l.dashed ? "zc-pf-line--dashed" : ""}`} d={curve(colM + boxW, sY(l.fromServer), colR, dY(l.toDb))} />;
      })}
      {m.addresses.map((r, i) => {
        const t = toneOfCheck(r.check, r);
        const y = aY(i);
        return (
          <g key={`${r.zone}/${r.name}`}>
            <title>{`${r.name}: ${t.label}${r.server_label ? `. Points at ${r.server_label}` : ""}`}</title>
            <rect className="zc-pf-pill" x={colL} y={y - 16} width={pillW} height={32} rx={16} />
            <circle className={`zc-pf-dot zc-pf-dot--${t.tone}`} cx={colL + 16} cy={y} r={4.5} />
            <text className="zc-pf-name" x={colL + 28} y={y - 2}>{trunc(r.name, 30)}</text>
            <text className={`zc-pf-sub${t.tone === "bad" ? " zc-pf-text--bad" : t.tone === "warn" ? " zc-pf-text--warn" : ""}`} x={colL + 28} y={y + 11}>{trunc(t.label, 40)}</text>
            {r.protected && (
              <g transform={`translate(${colL + pillW - 24} ${y - 6})`} aria-label="Locked" opacity=".6">
                <rect x="0" y="4" width="10" height="8" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <path d="M2 4V2.5a3 3 0 0 1 6 0V4" fill="none" stroke="currentColor" strokeWidth="1.4" />
              </g>
            )}
          </g>
        );
      })}
      {m.servers.map((s, i) => {
        const y = sY(i);
        return (
          <g key={s.id}>
            <title>{s.title}</title>
            <rect className="zc-pf-box" x={colM} y={y - 24} width={boxW} height={48} rx={10} />
            <circle className={`zc-pf-dot zc-pf-dot--${s.tone}`} cx={colM + 16} cy={y - 6} r={4.5} />
            <text className="zc-pf-name" x={colM + 28} y={y - 2}>{trunc(s.name, 26)}</text>
            <text className={`zc-pf-sub${s.tone === "warn" ? " zc-pf-text--warn" : s.tone === "bad" ? " zc-pf-text--bad" : ""}`} x={colM + 28} y={y + 13}>{trunc(s.sub, 36)}</text>
          </g>
        );
      })}
      {m.dbs.map((db, i) => {
        const y = dY(i);
        return (
          <g key={db.id}>
            <title>{db.title}</title>
            <rect className="zc-pf-box" x={colR} y={y - 24} width={dbW} height={48} rx={10} />
            <circle className={`zc-pf-dot zc-pf-dot--${db.tone}`} cx={colR + 16} cy={y - 6} r={4.5} />
            <text className="zc-pf-name" x={colR + 28} y={y - 2}>{trunc(db.name, 26)}</text>
            <text className={`zc-pf-sub${db.tone === "bad" ? " zc-pf-text--bad" : ""}`} x={colR + 28} y={y + 13}>{trunc(db.sub, 36)}</text>
          </g>
        );
      })}
    </svg>
  );
}

// ── ADDRESSES ───────────────────────────────────────────────────────────────
function AddressesTab({ version, onChanged }) {
  const say = useToast();
  const q = useLoad(() => api(`${BASE}/addresses`), [version]);
  const [view, setView] = useState("web");
  const [zone, setZone] = useState("all");
  const [busy, setBusy] = useState("");
  const [repoint, setRepoint] = useState(null);
  const [undo, setUndo] = useState(null);
  if (q.error && !q.data) return <ErrorState what="the address list" error={q.error} onRetry={q.reload} />;
  if (!q.data) return <Loading label="Reading the DNS records" />;
  const d = q.data;
  if (d.aws && d.aws.ok === false) return null; // the AWS panel above says what to do
  const rows = (d.addresses || []).filter((r) => (view === "web" ? r.web_host : true)).filter((r) => zone === "all" || r.zone === zone)
    .sort((a, b) => a.zone.localeCompare(b.zone) || a.name.localeCompare(b.name) || a.type.localeCompare(b.type));

  const checkOne = async (name) => {
    setBusy(name);
    try {
      const r = await api(`${BASE}/addresses/check`, { method: "POST", body: { names: [name] } });
      q.setData((p) => ({ ...p, checks: { at: r.at }, addresses: p.addresses.map((x) => (x.name === name ? { ...x, check: r.results[name] || x.check } : x)) }));
    } catch (e) { say(explain(e.message), "bad"); }
    finally { setBusy(""); }
  };

  return (
    <section className="zc-card" aria-labelledby="zc-pf-addr-h">
      <div className="zc-card__head">
        <div>
          <h2 id="zc-pf-addr-h">Addresses</h2>
          <p>{d.lock_text}</p>
        </div>
        <div className="zc-card__right">
          {d.checks?.at && <span className="zc-small zc-mut">Checked {dateTime(d.checks.at)}</span>}
        </div>
      </div>
      <div className="zc-toolbar">
        <Segmented label="Which records" value={view} onChange={setView} options={[{ value: "web", label: "Web addresses" }, { value: "all", label: "All records" }]} />
        <select className="zc-select" value={zone} onChange={(e) => setZone(e.target.value)} aria-label="Zone">
          <option value="all">Every zone</option>
          {(d.zones || []).map((z) => <option key={z} value={z}>{z}</option>)}
        </select>
      </div>
      {rows.length === 0 ? <Empty compact>No records match.</Empty> : (
        <div className="zc-tablewrap">
          <table className="zc-table">
            <thead>
              <tr><th>Address</th><th>Type</th><th>Points to</th><th>Status</th><th>Certificate</th><th className="zc-r">Actions</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const t = toneOfCheck(r.check, r);
                const days = r.check?.cert_days_left ?? null;
                return (
                  <tr key={`${r.zone}/${r.name}/${r.type}/${r.set_id || ""}`}>
                    <td><div className="zc-pf-addr">{r.name}<small>{r.zone}{r.ttl != null ? `, TTL ${r.ttl}s` : ", alias"}</small></div></td>
                    <td><span className="zc-tag">{r.type}</span></td>
                    <td>
                      <div className="zc-pf-addr">
                        <span className="zc-pf-mono">{trunc(r.value, 48)}</span>
                        <small>{r.server_label || (r.type === "A" ? "" : "")}</small>
                      </div>
                    </td>
                    <td>
                      <div className="zc-pf-cell-status">
                        <Status tone={t.tone}>{t.tone === "ok" ? `${r.check.status}${r.check.service ? `, ${r.check.service}` : ""}` : t.tone === "neutral" ? "Not checked" : t.tone === "bad" ? "Down" : "Attention"}</Status>
                        <small>{t.tone === "ok" ? ms(r.check.latency_ms) : t.label}</small>
                      </div>
                    </td>
                    <td>{days == null
                      ? <span className="zc-mut">{!r.web_host ? "n/a" : r.check ? "none seen" : ""}</span>
                      : <Status tone={days < 14 ? "bad" : days < 30 ? "warn" : "ok"}>{days} day{days === 1 ? "" : "s"}</Status>}</td>
                    <td className="zc-r">
                      <div className="zc-pf-actions">
                        {r.web_host && <button type="button" className="zc-btn zc-btn--sm" disabled={busy === r.name} onClick={() => checkOne(r.name)}><Icon name="refresh" size={13} />{busy === r.name ? "Checking" : "Check"}</button>}
                        {r.protected && r.type === "A" ? (
                          <span className="zc-pf-lock" title={r.protected_reason}><Icon name="lock" size={14} />Locked</span>
                        ) : r.type === "A" && !r.alias ? (
                          <button type="button" className="zc-btn zc-btn--sm" onClick={() => setRepoint(r)}>Repoint</button>
                        ) : null}
                        {r.can_undo && <button type="button" className="zc-btn zc-btn--sm zc-btn--ghost" onClick={() => setUndo(r)}>Undo</button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {repoint && <RepointDialog rec={repoint} servers={d.servers || []} onClose={() => setRepoint(null)} onDone={() => { setRepoint(null); onChanged(); }} />}
      {undo && <UndoDialog rec={undo} onClose={() => setUndo(null)} onDone={() => { setUndo(null); onChanged(); }} />}
    </section>
  );
}

function RepointDialog({ rec, servers, onClose, onDone }) {
  const say = useToast();
  const [ip, setIp] = useState("");
  const [confirm, setConfirm] = useState("");
  const [reason, setReason] = useState("");
  const [pre, setPre] = useState(null);
  const [preBusy, setPreBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const current = rec.values || [];
  const options = servers.filter((s) => s.public_ip && !current.includes(s.public_ip));

  useEffect(() => {
    if (!ip) { setPre(null); return undefined; }
    let live = true;
    setPreBusy(true);
    setPre(null);
    api(`${BASE}/addresses/preflight`, { method: "POST", body: { name: rec.name, ip } })
      .then((r) => { if (live) setPre(r); })
      .catch((e) => { if (live) setPre({ ready: false, reason: explain(e.message) }); })
      .finally(() => { if (live) setPreBusy(false); });
    return () => { live = false; };
  }, [ip, rec.name]);

  const ready = !!pre?.ready && confirm.trim().toLowerCase() === rec.name && !busy;
  const go = async () => {
    setBusy(true); setErr("");
    try {
      const r = await api(`${BASE}/addresses/repoint`, { method: "POST", body: { name: rec.name, ip, confirm: confirm.trim(), reason: reason.trim() || undefined } });
      if (r.aws && r.aws.ok === false) { setErr(r.aws.reason); return; }
      say(`${rec.name} now points at ${r.ip} (was ${r.previous.join(", ")}). Change ${r.change_id}.`);
      onDone();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };
  const chosen = options.find((s) => s.public_ip === ip);
  return (
    <Dialog title={`Repoint ${rec.name}`} sub={`Now ${current.join(", ") || "unset"}${rec.server_label ? ` (${rec.server_label})` : ""}, TTL ${rec.ttl ?? "?"}s`} onClose={busy ? undefined : onClose}
      footer={<>
        <button type="button" className="zc-btn zc-btn--ghost" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="zc-btn zc-btn--primary" onClick={go} disabled={!ready}>{busy ? "Changing DNS" : "Repoint"}</button>
      </>}>
      <div className="zc-stack">
        <Field label="Point it at" hint={options.length ? "Only servers with a public IP in this AWS account are offered." : "No other server with a public IP is available."}>
          <select className="zc-select" value={ip} onChange={(e) => setIp(e.target.value)} data-autofocus>
            <option value="">Choose a server</option>
            {options.map((s) => <option key={s.id} value={s.public_ip}>{s.name} ({s.type}), {s.public_ip}{s.elastic ? ", fixed IP" : ", IP not fixed"}</option>)}
          </select>
        </Field>
        {chosen && !chosen.elastic && <Alert tone="warn">{chosen.name} has no Elastic IP. If it is stopped and started, its address changes and {rec.name} goes dark again.</Alert>}
        {ip && (
          <div className="zc-pf-pre" role="status" aria-live="polite">
            <b>Preflight</b>
            {preBusy && <p><span className="zc-spinner" aria-hidden="true" /> Asking {ip} for https://{rec.name}/health</p>}
            {!preBusy && pre && (
              <>
                <Status tone={pre.ready ? "ok" : "bad"}>{pre.ready ? "Ready" : "Not ready"}</Status>
                <p>{pre.reason}</p>
                {pre.result && <p className="zc-pf-mono">status {pre.result.status}{pre.result.service ? `, service ${pre.result.service}` : ""}{pre.result.cert_subject ? `, certificate ${pre.result.cert_subject}` : ""}{pre.result.cert_days_left != null ? ` (${pre.result.cert_days_left} days left)` : ""}</p>}
              </>
            )}
          </div>
        )}
        <Field label="Reason (kept in the audit)">
          <input className="zc-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why this address is moving" />
        </Field>
        <Field label={`Type ${rec.name} to confirm`} error={confirm && confirm.trim().toLowerCase() !== rec.name ? "That is not the host name" : ""}>
          <input className="zc-input zc-pf-mono" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" spellCheck={false} />
        </Field>
        <Alert tone="info">The record is written with a 60 second TTL and the old value is kept for Undo. Resolvers that cached the old address keep it until the old TTL runs out.</Alert>
        {err && <p className="zc-field__err" role="alert">{err}</p>}
      </div>
    </Dialog>
  );
}

function UndoDialog({ rec, onClose, onDone }) {
  const say = useToast();
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const lc = rec.last_change || {};
  const go = async () => {
    setBusy(true); setErr("");
    try {
      const r = await api(`${BASE}/addresses/undo`, { method: "POST", body: { name: rec.name, confirm: confirm.trim() } });
      if (r.aws && r.aws.ok === false) { setErr(r.aws.reason); return; }
      say(`${rec.name} restored to ${r.restored.join(", ")}. Change ${r.change_id}.`);
      onDone();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };
  return (
    <Dialog title={`Undo the last change to ${rec.name}`} sub={`Back to ${rec.undo_to}`} onClose={busy ? undefined : onClose}
      footer={<>
        <button type="button" className="zc-btn zc-btn--ghost" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="zc-btn zc-btn--dark" onClick={go} disabled={busy || confirm.trim().toLowerCase() !== rec.name}>{busy ? "Changing DNS" : "Undo"}</button>
      </>}>
      <div className="zc-stack">
        <p>{lc.changed_by || "Someone"} moved {rec.name} from <span className="zc-pf-mono">{lc.old_value}</span> to <span className="zc-pf-mono">{lc.new_value}</span>{lc.created_at ? ` on ${dateTime(lc.created_at)}` : ""}.{lc.reason ? ` Reason: ${lc.reason}` : ""}</p>
        <p>Undo writes <span className="zc-pf-mono">{rec.undo_to}</span> back with the TTL it had before ({rec.undo_ttl ?? 60} seconds). No preflight runs: the previous server is assumed to still serve this name.</p>
        <Field label={`Type ${rec.name} to confirm`}>
          <input className="zc-input zc-pf-mono" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" spellCheck={false} data-autofocus />
        </Field>
        {err && <p className="zc-field__err" role="alert">{err}</p>}
      </div>
    </Dialog>
  );
}

// ── SERVERS ─────────────────────────────────────────────────────────────────
function ServersTab({ version }) {
  const q = useLoad(() => api(`${BASE}/servers`), [version]);
  const [showOthers, setShowOthers] = useState(false);
  if (q.error && !q.data) return <ErrorState what="the server list" error={q.error} onRetry={q.reload} />;
  if (!q.data) return <Loading label="Reading the EC2 instances" />;
  const d = q.data;
  if (d.aws && d.aws.ok === false) return null;
  const withHosts = d.servers.filter((s) => s.hostnames.length);
  const others = d.servers.filter((s) => !s.hostnames.length);
  return (
    <div className="zc-stack">
      <Alert tone="info">{d.note || "Resize and restart are done in AWS."} A server without a fixed (Elastic) IP gets a new address when it is stopped and started, and every record pointing at it goes dark.{d.unattached_eips?.length ? ` ${count(d.unattached_eips.length)} Elastic IP${d.unattached_eips.length === 1 ? " is" : "s are"} allocated but attached to nothing (${d.unattached_eips.join(", ")}) and billed anyway.` : ""}</Alert>
      {withHosts.length === 0 && <Empty compact title="No server has an address pointing at it">Press Check everything, or look at the Addresses tab.</Empty>}
      <div className="zc-pf-servers">{withHosts.map((s) => <ServerCard key={s.id} s={s} />)}</div>
      {others.length > 0 && (
        <div>
          <button type="button" className="zc-btn zc-btn--sm zc-btn--ghost" onClick={() => setShowOthers((v) => !v)} aria-expanded={showOthers}>
            <Icon name={showOthers ? "chevronUp" : "chevronDown"} size={14} />{showOthers ? "Hide" : "Show"} {count(others.length)} server{others.length === 1 ? "" : "s"} without an address in these zones
          </button>
          {showOthers && <div className="zc-pf-servers" style={{ marginTop: 12 }}>{others.map((s) => <ServerCard key={s.id} s={s} />)}</div>}
        </div>
      )}
    </div>
  );
}

function ServerCard({ s }) {
  const t = toneOfServer(s);
  return (
    <section className="zc-card zc-pf-server" aria-label={s.name}>
      <div className="zc-card__head">
        <div>
          <h3><Status tone={s.state === "running" ? "ok" : "bad"}>{s.state}</Status>{s.name}</h3>
          <p className="zc-pf-mono">{s.id}</p>
        </div>
      </div>
      <div className="zc-card__body">
        <dl className="zc-dl">
          <dt>Type</dt><dd>{s.type || "?"}</dd>
          <dt>Public IP</dt>
          <dd>{s.public_ip ? <><span className="zc-pf-mono">{s.public_ip}</span> <Status tone={t.tone}>{s.elastic ? "fixed" : "not fixed, changes on restart"}</Status></> : <span className="zc-mut">none</span>}</dd>
          <dt>Private IP</dt><dd className="zc-pf-mono">{s.private_ip || "?"}</dd>
          <dt>Zone</dt><dd>{s.az || "?"}</dd>
          <dt>Root disk</dt><dd>{s.root_gb != null ? `${s.root_gb} GB` : "?"}</dd>
          <dt>Addresses</dt>
          <dd>{s.hostnames.length ? <div className="zc-pf-tags">{s.hostnames.map((h) => <span key={h} className="zc-tag">{h}</span>)}</div> : <span className="zc-mut">none in these zones</span>}</dd>
          <dt>API health</dt>
          <dd>
            {s.health?.length ? (
              <ul className="zc-pf-health">
                {s.health.map((h) => { const tt = toneOfCheck(h); return <li key={h.host}><Status tone={tt.tone}>{tt.tone === "ok" ? (h.service || h.status) : tt.tone === "bad" ? "Down" : "Attention"}</Status><span>{h.host}</span><span className="zc-mut">{tt.tone === "ok" ? ms(h.latency_ms) : tt.label}</span></li>; })}
              </ul>
            ) : <span className="zc-mut">{s.hostnames.length ? "Not checked yet" : "No address to check"}</span>}
          </dd>
        </dl>
      </div>
    </section>
  );
}

// ── APPS & APIS ─────────────────────────────────────────────────────────────
function AppsTab({ version, onChanged }) {
  const say = useToast();
  const q = useLoad(() => api(`${BASE}/apps`), [version]);
  const [busy, setBusy] = useState("");
  if (q.error && !q.data) return <ErrorState what="the app registry" error={q.error} onRetry={q.reload} />;
  if (!q.data) return <Loading label="Reading the app registry" />;
  const d = q.data;
  const apply = (results) => q.setData((p) => ({
    ...p, checks: { at: new Date().toISOString() },
    apps: p.apps.map((a) => ({ ...a, endpoints: a.endpoints.map((e) => { const r = results.find((x) => x.url === e.url && x.app === a.key); return r ? { ...e, check: r } : e; }) })),
  }));
  const check = async (key, body, label) => {
    setBusy(key);
    try { const r = await api(`${BASE}/apps/check`, { method: "POST", body }); apply(r.results); if (label) say(`${label}: ${count(r.up)} of ${count(r.count)} up`); }
    catch (e) { say(explain(e.message), "bad"); }
    finally { setBusy(""); }
  };
  return (
    <div className="zc-stack">
      <div className="zc-row">
        <button type="button" className="zc-btn" disabled={!!busy} onClick={() => check("all", {}, "Apps and APIs")}><Icon name="refresh" size={14} />{busy === "all" ? "Checking" : "Check all"}</button>
        {d.checks?.at && <span className="zc-small zc-mut">Checked {dateTime(d.checks.at)}</span>}
        <span className="zc-small zc-mut">Every ping is a GET that needs no sign-in. A 401 on a protected door means the API is up.</span>
      </div>
      {d.apps.map((a) => (
        <section key={a.key} className="zc-card" aria-label={a.name}>
          <div className="zc-card__head">
            <div><h3>{a.name}</h3><p>{a.note}</p></div>
            <div className="zc-card__right">
              <button type="button" className="zc-btn zc-btn--sm" disabled={!!busy} onClick={() => check(a.key, { keys: [a.key] })}>{busy === a.key ? "Checking" : "Check"}</button>
            </div>
          </div>
          <div className="zc-tablewrap">
            <table className="zc-table">
              <thead><tr><th>Endpoint</th><th>Method</th><th>Path</th><th>Status</th><th className="zc-r">Latency</th><th>Resolved IP</th><th>Server</th><th className="zc-r">Actions</th></tr></thead>
              <tbody>
                {a.endpoints.map((e) => {
                  const c = e.check;
                  const t = c ? toneOfCheck(c) : { tone: e.planned ? "neutral" : "neutral", label: e.planned ? "Planned, not live yet" : "Not checked yet" };
                  let u; try { u = new URL(e.url); } catch { u = null; }
                  const rowKey = `${a.key}:${e.url}`;
                  return (
                    <tr key={rowKey}>
                      <td><div className="zc-pf-addr">{e.label}{e.note && <small>{e.note}</small>}</div></td>
                      <td><span className="zc-tag">{e.method}</span></td>
                      <td><div className="zc-pf-addr"><span className="zc-pf-mono">{u ? trunc(u.pathname + u.search, 42) : e.url}</span><small>{u ? u.hostname : ""}</small></div></td>
                      <td>
                        <div className="zc-pf-cell-status">
                          <Status tone={t.tone}>{c ? (c.up ? `${c.status} up` : c.status ? `${c.status}` : "Down") : e.planned ? "Planned" : "Not checked"}</Status>
                          {c && <small>{c.service || (c.up ? "" : t.label)}</small>}
                        </div>
                      </td>
                      <td className="zc-r">{c ? ms(c.latency_ms) : ""}</td>
                      <td className="zc-pf-mono">{c?.ip || ""}</td>
                      <td>{c ? (c.server_label || <span className="zc-mut">unknown</span>) : ""}</td>
                      <td className="zc-r"><button type="button" className="zc-btn zc-btn--sm" disabled={!!busy} onClick={() => check(rowKey, { keys: [a.key], urls: [e.url] })}>{busy === rowKey ? "Checking" : "Check"}</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}

// ── DATABASES ───────────────────────────────────────────────────────────────
const PURPOSE_LABEL = { platform: "Platform", tenant: "Tenant", archive: "Archive", other: "Other" };
function DatabasesTab({ version, onChanged }) {
  const say = useToast();
  const q = useLoad(() => api(`${BASE}/databases`), [version]);
  const [dialog, setDialog] = useState(null); // { conn } or { conn: null } for a new one
  const [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  if (q.error && !q.data) return <ErrorState what="the databases" error={q.error} onRetry={q.reload} />;
  if (!q.data) return <Loading label="Reading the database status" />;
  const d = q.data;
  const p = d.platform || {};
  const uptime = p.uptime_s != null ? (p.uptime_s >= 86400 ? `${Math.floor(p.uptime_s / 86400)} days` : p.uptime_s >= 3600 ? `${Math.floor(p.uptime_s / 3600)} hours` : `${Math.floor(p.uptime_s / 60)} minutes`) : "?";

  const test = async (c) => {
    setBusy(`t${c.id}`);
    try {
      const r = await api(`${BASE}/databases/test`, { method: "POST", body: { id: c.id } });
      say(`${c.name}: MySQL ${r.result.version}, ${count(r.result.tables)} tables, ${ms(r.result.latency_ms)}`);
      q.setData((prev) => ({ ...prev, connections: prev.connections.map((x) => (x.id === c.id ? r.connection : x)) }));
    } catch (e) {
      say(`${c.name}: ${e.message}`, "bad");
      q.reload();
    } finally { setBusy(""); }
  };
  const remove = async (c) => {
    setBusy(`r${c.id}`); setErr("");
    try { await api(`${BASE}/databases/${c.id}`, { method: "DELETE" }); say(`Removed ${c.name}`); setRemoving(null); onChanged(); }
    catch (e) { setErr(e.message); }
    finally { setBusy(""); }
  };

  return (
    <div className="zc-stack">
      <Alert tone="info">{d.note}</Alert>
      <div className="zc-pf-dbgrid">
        <section className="zc-card" aria-labelledby="zc-pf-pdb-h">
          <div className="zc-card__head"><div><h3 id="zc-pf-pdb-h">Platform database</h3><p>What this API is reading right now</p></div><div className="zc-card__right"><Status tone={p.error ? "bad" : "ok"}>{p.error ? "Down" : "Connected"}</Status></div></div>
          <div className="zc-card__body">
            {p.error && <Alert tone="bad">{p.error}</Alert>}
            <dl className="zc-dl">
              <dt>Host</dt><dd className="zc-pf-mono">{p.host}:{p.port}{p.host_is_local ? " (same server as the API)" : ""}</dd>
              <dt>Database</dt><dd className="zc-pf-mono">{p.database}</dd>
              <dt>MySQL</dt><dd>{p.version || "?"}{p.latency_ms != null ? `, answers in ${ms(p.latency_ms)}` : ""}</dd>
              <dt>Size</dt><dd>{p.size_mb != null ? `${p.size_mb} MB in ${count(p.tables)} tables` : "?"}</dd>
              <dt>Connections</dt><dd>{p.connections != null ? `${count(p.connections)} open${p.max_connections ? ` of ${count(p.max_connections)}` : ""}` : "?"}</dd>
              <dt>Uptime</dt><dd>{uptime}</dd>
            </dl>
            <div className="zc-pf-counts">
              {Object.entries(p.counts || {}).map(([k, v]) => <div key={k} className="zc-pf-count"><b>{v == null ? "n/a" : count(v)}</b><small>{k.replace(/_/g, " ")}</small></div>)}
            </div>
          </div>
        </section>

        <section className="zc-card" aria-labelledby="zc-pf-conns-h">
          <div className="zc-card__head">
            <div><h3 id="zc-pf-conns-h">Saved connections</h3><p>Other databases the platform may read: Pulpit's own, a future tenant database, an archive</p></div>
            <div className="zc-card__right"><button type="button" className="zc-btn zc-btn--sm zc-btn--dark" onClick={() => setDialog({ conn: null })}><Icon name="plus" size={14} />Add connection</button></div>
          </div>
          {d.connections.length === 0 ? <Empty compact title="No saved connections">Add one to test it from here. The password is sealed and never shown again.</Empty> : (
            <div className="zc-tablewrap">
              <table className="zc-table">
                <thead><tr><th>Name</th><th>Purpose</th><th>Address</th><th>Last test</th><th className="zc-r">Actions</th></tr></thead>
                <tbody>
                  {d.connections.map((c) => (
                    <React.Fragment key={c.id}>
                      <tr>
                        <td><div className="zc-pf-addr">{c.name}<small>{c.username}{c.has_password ? ", password saved" : ", no password"}{c.tenant_ids?.length ? `, tenant ${c.tenant_ids.join(", ")}` : ""}</small></div></td>
                        <td><span className="zc-tag">{PURPOSE_LABEL[c.purpose] || c.purpose}</span></td>
                        <td><span className="zc-pf-mono">{c.host}:{c.port}/{c.database_name}</span></td>
                        <td>
                          <div className="zc-pf-cell-status">
                            {c.last_test_ok == null ? <Status tone="neutral">Not tested</Status> : <Status tone={c.last_test_ok ? "ok" : "bad"}>{c.last_test_ok ? "Works" : "Failed"}</Status>}
                            {c.last_test_at && <small>{dateTime(c.last_test_at)}{c.last_test_note ? `: ${c.last_test_note}` : ""}</small>}
                          </div>
                        </td>
                        <td className="zc-r">
                          <div className="zc-pf-actions">
                            <button type="button" className="zc-btn zc-btn--sm" disabled={!!busy} onClick={() => test(c)}>{busy === `t${c.id}` ? "Testing" : "Test"}</button>
                            <button type="button" className="zc-btn zc-btn--sm" onClick={() => setDialog({ conn: c })}>Edit</button>
                            <button type="button" className="zc-btn zc-btn--sm zc-btn--danger" onClick={() => { setErr(""); setRemoving(c.id); }}>Remove</button>
                          </div>
                        </td>
                      </tr>
                      {removing === c.id && (
                        <tr><td colSpan={5}>
                          <Confirm open confirmLabel="Remove connection" danger busy={busy === `r${c.id}`} error={err} onConfirm={() => remove(c)} onCancel={() => setRemoving(null)}>
                            Remove {c.name}? Only the saved details go; the database itself is not touched.
                          </Confirm>
                        </td></tr>
                      )}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
      {dialog && <ConnectionDialog conn={dialog.conn} purposes={d.purposes || Object.keys(PURPOSE_LABEL)} onClose={() => setDialog(null)} onDone={() => { setDialog(null); onChanged(); }} />}
    </div>
  );
}

function ConnectionDialog({ conn, purposes, onClose, onDone }) {
  const say = useToast();
  const editing = !!conn;
  const [f, setF] = useState({
    name: conn?.name || "", purpose: conn?.purpose || "other", host: conn?.host || "", port: conn?.port || 3306,
    username: conn?.username || "", password: "", database: conn?.database_name || "", tenant_ids: (conn?.tenant_ids || []).join(", "),
  });
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const [test, setTest] = useState(null);
  const [testing, setTesting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const tenantIds = () => f.tenant_ids.split(",").map((s) => s.trim()).filter(Boolean).map(Number);
  const changedAddress = editing && (f.host !== conn.host || Number(f.port) !== Number(conn.port) || f.username !== conn.username || f.database !== conn.database_name);
  const canTestSaved = editing && !f.password && !changedAddress && conn.has_password;

  const runTest = async () => {
    setTesting(true); setTest(null); setErr("");
    try {
      const body = canTestSaved ? { id: conn.id } : { host: f.host, port: Number(f.port), user: f.username, password: f.password, database: f.database };
      const r = await api(`${BASE}/databases/test`, { method: "POST", body });
      setTest({ ok: true, text: `MySQL ${r.result.version}, ${count(r.result.tables)} tables, ${ms(r.result.latency_ms)}${canTestSaved ? " (saved password)" : ""}` });
    } catch (e) { setTest({ ok: false, text: e.message }); }
    finally { setTesting(false); }
  };
  const save = async () => {
    setBusy(true); setErr("");
    try {
      const body = { name: f.name, purpose: f.purpose, host: f.host, port: Number(f.port), username: f.username, database: f.database, tenant_ids: tenantIds() };
      if (f.password || !editing) body.password = f.password;
      if (editing) await api(`${BASE}/databases/${conn.id}`, { method: "PATCH", body });
      else await api(`${BASE}/databases`, { method: "POST", body });
      say(editing ? `Saved ${f.name}` : `Added ${f.name}`);
      onDone();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };
  return (
    <Dialog title={editing ? `Edit ${conn.name}` : "Add a database connection"} sub="Stored sealed; tested from this server. Nothing switches the running API." onClose={busy ? undefined : onClose}
      footer={<>
        <button type="button" className="zc-btn zc-btn--ghost" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="zc-btn" onClick={runTest} disabled={testing || busy || !f.host || !f.username || !f.database}>{testing ? "Testing" : "Test"}</button>
        <button type="button" className="zc-btn zc-btn--primary" onClick={save} disabled={busy || !f.name || !f.host || !f.username || !f.database}>{busy ? "Saving" : "Save"}</button>
      </>}>
      <div className="zc-form">
        <Field label="Name"><input className="zc-input" value={f.name} onChange={set("name")} placeholder="Pulpit mobility DB" data-autofocus /></Field>
        <Field label="Purpose">
          <select className="zc-select" value={f.purpose} onChange={set("purpose")}>{purposes.map((p) => <option key={p} value={p}>{PURPOSE_LABEL[p] || p}</option>)}</select>
        </Field>
        <Field label="Host"><input className="zc-input zc-pf-mono" value={f.host} onChange={set("host")} placeholder="172.31.8.151" autoComplete="off" /></Field>
        <Field label="Port"><input className="zc-input zc-input--num" type="number" min={1} max={65535} value={f.port} onChange={set("port")} /></Field>
        <Field label="User"><input className="zc-input" value={f.username} onChange={set("username")} autoComplete="off" /></Field>
        <Field label="Password" hint={editing ? (conn.has_password ? "Leave empty to keep the saved password" : "No password saved yet") : "Sealed on save; never shown again"}>
          <input className="zc-input" type="password" value={f.password} onChange={set("password")} autoComplete="new-password" />
        </Field>
        <Field label="Database"><input className="zc-input zc-pf-mono" value={f.database} onChange={set("database")} placeholder="pulpit_mobility" autoComplete="off" /></Field>
        <Field label="Tenant ids (optional)" hint="For a per-tenant database, comma separated"><input className="zc-input" value={f.tenant_ids} onChange={set("tenant_ids")} placeholder="1" /></Field>
      </div>
      {test && <div style={{ marginTop: 14 }}><Alert tone={test.ok ? "ok" : "bad"}>{test.ok ? "Connection works: " : "Could not connect: "}{test.text}</Alert></div>}
      {err && <p className="zc-field__err" role="alert" style={{ marginTop: 10 }}>{err}</p>}
    </Dialog>
  );
}
