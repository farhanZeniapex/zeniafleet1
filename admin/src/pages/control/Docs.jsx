import React, { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import Icon from "../../icons.jsx";
import { Alert, Empty, ErrorState, Loading, Segmented, Status, copyToClipboard, useToast } from "./ui.jsx";
import { workspaceLabel } from "./model.js";

/**
 * ONBOARDING & DOCS: customer guides staff send to accounts, and internal
 * playbooks staff follow. The content lives in docs-content.js, written by
 * the docs lane. import.meta.glob keeps the build green while that file does
 * not exist yet: an empty match simply renders the placeholder below.
 */
const SOURCE = import.meta.glob("./docs-content.js");

function useDocs() {
  const [s, setS] = useState({ loading: true, docs: null, error: "", missing: false });
  useEffect(() => {
    const loader = SOURCE["./docs-content.js"];
    if (!loader) { setS({ loading: false, docs: [], error: "", missing: true }); return; }
    loader()
      .then((m) => setS({ loading: false, docs: Array.isArray(m.DOCS) ? m.DOCS : [], error: "", missing: false }))
      .catch((e) => setS({ loading: false, docs: null, error: e.message, missing: false }));
  }, []);
  return s;
}

const AUDIENCES = [
  { key: "customer", label: "Customer guides", sub: "Send these to accounts during onboarding." },
  { key: "internal", label: "Internal playbooks", sub: "How ZeniaFleets staff run sales, onboarding and billing." },
];

const wsName = (k) => (!k || k === "all" || k === "general" ? "All workspaces" : workspaceLabel(k));

function docText(d) {
  return [d.title, d.summary, d.workspace, ...(d.sections || []).flatMap((s) => [s.h, ...(s.body || []), ...(s.steps || []), s.note])]
    .filter(Boolean).join(" ").toLowerCase();
}

export default function Docs() {
  const { slug } = useParams();
  const s = useDocs();
  if (s.error) return <ErrorState what="the guides" error={s.error} onRetry={() => window.location.reload()} />;
  if (s.loading) return <Loading label="Loading guides" />;
  if (s.missing) {
    return (
      <div className="zc-card">
        <Empty title="Guides are on their way">
          The onboarding guides and internal playbooks have not been added to this build yet. They appear here as soon as they ship.
        </Empty>
      </div>
    );
  }
  if (slug) return <Reader docs={s.docs} slug={slug} />;
  return <Library docs={s.docs} />;
}

function Library({ docs }) {
  const [q, setQ] = useState("");
  const [aud, setAud] = useState("all");
  const term = q.trim().toLowerCase();
  const index = useMemo(() => docs.map((d) => ({ d, text: docText(d) })), [docs]);
  const hits = index.filter((x) => (!term || x.text.includes(term)) && (aud === "all" || x.d.audience === aud)).map((x) => x.d);

  return (
    <div>
      <div className="zc-pagehead">
        <div>
          <h2>Onboarding & docs</h2>
          <p>Step-by-step guides for customers and playbooks for our own team.</p>
        </div>
        <div className="zc-pagehead__actions">
          <Segmented label="Audience" value={aud} onChange={setAud}
            options={[{ value: "all", label: "All", count: docs.length }, ...AUDIENCES.map((a) => ({ value: a.key, label: a.label, count: docs.filter((d) => d.audience === a.key).length }))]} />
          <div className="zc-filter-search">
            <Icon name="search" size={14} />
            <label className="zc-sr" htmlFor="zc-doc-q">Search guides</label>
            <input id="zc-doc-q" className="zc-input" type="search" style={{ paddingLeft: 32, borderRadius: 999, minWidth: 240 }}
              placeholder="Search guides" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
      </div>

      {docs.length === 0 ? <div className="zc-card"><Empty title="No guides yet">The guide library is empty.</Empty></div>
        : hits.length === 0 ? <div className="zc-card"><Empty title="No guide matches">Try a shorter search or another audience.</Empty></div>
        : AUDIENCES.map((a) => {
          const list = hits.filter((d) => d.audience === a.key);
          if (!list.length) return null;
          const byWs = new Map();
          list.forEach((d) => { const k = !d.workspace || d.workspace === "all" ? "general" : d.workspace; if (!byWs.has(k)) byWs.set(k, []); byWs.get(k).push(d); });
          return (
            <section key={a.key} className="zc-docsec" aria-labelledby={`zc-aud-${a.key}`}>
              <h3 id={`zc-aud-${a.key}`} className="zc-docsec__title">{a.label}</h3>
              <p className="zc-small zc-mut" style={{ marginTop: -6, marginBottom: 6 }}>{a.sub}</p>
              {[...byWs.entries()].map(([ws, items]) => (
                <div key={ws}>
                  <h4 className="zc-docsec__ws">{wsName(ws)}</h4>
                  <div className="zc-docs-grid">
                    {items.map((d) => (
                      <Link key={d.slug} to={`/zenia/docs/${d.slug}`} className="zc-card zc-doccard">
                        <b>{d.title}</b>
                        {d.summary && <p>{d.summary}</p>}
                        <small>{d.minutes ? `${d.minutes} min read` : "Guide"}{d.sections?.length ? `, ${d.sections.length} sections` : ""}</small>
                      </Link>
                    ))}
                  </div>
                </div>
              ))}
            </section>
          );
        })}
    </div>
  );
}

function guideAsText(d) {
  const out = [d.title, d.summary || "", ""];
  (d.sections || []).forEach((s) => {
    out.push(s.h);
    (s.body || []).forEach((p) => out.push(p));
    (s.steps || []).forEach((st, i) => out.push(`${i + 1}. ${st}`));
    if (s.note) out.push(`Note: ${s.note}`);
    out.push("");
  });
  return out.join("\n").trim();
}

function Reader({ docs, slug }) {
  const say = useToast();
  const d = docs.find((x) => x.slug === slug);
  useEffect(() => { document.getElementById("zc-main")?.scrollTo?.(0, 0); window.scrollTo(0, 0); }, [slug]);
  if (!d) {
    return (
      <div>
        <div className="zc-crumbs"><Link to="/zenia/docs">Onboarding & docs</Link><span>/</span><span>{slug}</span></div>
        <div className="zc-card"><Empty title="Guide not found">It may have been renamed. <Link to="/zenia/docs">Back to all guides</Link></Empty></div>
      </div>
    );
  }
  const customer = d.audience === "customer";
  const copy = async (text, what) => {
    const ok = await copyToClipboard(text);
    say(ok ? `${what} copied` : `Could not copy the ${what.toLowerCase()}. Select it and copy by hand.`, ok ? "ok" : "bad");
  };

  return (
    <div>
      <div className="zc-crumbs"><Link to="/zenia/docs">Onboarding & docs</Link><span>/</span><span>{d.title}</span></div>
      <div className="zc-rechead">
        <div>
          <h2>{d.title}</h2>
          <div className="zc-rechead__meta">
            {customer ? <Status tone="info">Customer guide</Status> : <Status tone="neutral">Internal playbook</Status>}
            <span>{wsName(d.workspace)}</span>
            {d.minutes ? <span>{d.minutes} min read</span> : null}
          </div>
        </div>
        <div className="zc-rechead__actions">
          {customer && <button type="button" className="zc-btn" onClick={() => copy(`${window.location.origin}/zenia/docs/${d.slug}`, "Link")}><Icon name="copy" size={14} />Copy link</button>}
          {customer && <button type="button" className="zc-btn" onClick={() => copy(guideAsText(d), "Guide text")}><Icon name="copy" size={14} />Copy as text</button>}
        </div>
      </div>

      <article className="zc-card">
        <div className="zc-card__body zc-reader" style={{ padding: "22px 26px" }}>
          {customer && (
            <Alert tone="info">This link opens inside ZeniaFleets Control, which customers cannot sign in to. To send the guide itself, use Copy as text and paste it into WhatsApp or email.</Alert>
          )}
          {d.summary && <p style={{ fontSize: 15, color: "var(--zc-text)", marginTop: customer ? 14 : 0 }}>{d.summary}</p>}
          {(d.sections || []).map((s, i) => (
            <section key={i} aria-labelledby={`zc-sec-${i}`}>
              <h3 id={`zc-sec-${i}`}>{s.h}</h3>
              {(s.body || []).map((p, j) => <p key={j}>{p}</p>)}
              {s.steps?.length > 0 && <ol>{s.steps.map((st, j) => <li key={j}>{st}</li>)}</ol>}
              {s.note && <Alert tone="warn">{s.note}</Alert>}
            </section>
          ))}
        </div>
      </article>
    </div>
  );
}
