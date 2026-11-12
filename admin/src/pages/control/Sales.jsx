import React, { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import Icon from "../../icons.jsx";
import { api, currentUser } from "../../api.js";
import {
  Avatar, ChipPicker, Dialog, Empty, ErrorState, Field, Loading, Menu, Segmented, Sheet, SortTh, Status,
  sortRows, useLoad, useToast,
} from "./ui.jsx";
import {
  LOST_REASONS, OPEN_STAGES, SEGMENTS, SEGMENT_LABEL, SOURCES, STAGES, STAGE_LABEL, WORKSPACE_OPTIONS,
  EMAIL_RE, count, isDueToday, isOverdue, isTypingTarget, modalOpen, rupees, shortDate,
} from "./model.js";

/**
 * SALES: the pipeline. Board view (stage columns with count and rupee total,
 * Attio / Marathon pattern) or a sortable list with saved views. Cards move by
 * drag or by the "Move to" menu; moving to Lost always asks why.
 */
export default function Sales() {
  const [params, setParams] = useSearchParams();
  const view = params.get("view") === "list" ? "list" : "board";
  const [adding, setAdding] = useState(params.get("new") === "1");
  const [version, setVersion] = useState(0);
  const [movingId, setMovingId] = useState(null);
  const [lostFor, setLostFor] = useState(null);
  const say = useToast();
  const navigate = useNavigate();

  // "n" opens Add lead, unless the user is typing or a sheet is already open.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "n" || e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e) || modalOpen()) return;
      e.preventDefault();
      setAdding(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const setView = (v) => {
    const next = new URLSearchParams(params);
    if (v === "list") next.set("view", "list"); else next.delete("view");
    next.delete("new");
    setParams(next, { replace: true });
  };

  const move = async (lead, stage, lostReason) => {
    if (!lead || lead.stage === stage) return;
    if (stage === "lost" && !lostReason) { setLostFor(lead); return; }
    setMovingId(lead.id);
    try {
      await api(`/platform/sales/leads/${lead.id}`, { method: "PATCH", body: { stage, ...(stage === "lost" ? { lost_reason: lostReason } : {}) } });
      say(`${lead.company} moved to ${STAGE_LABEL[stage]}`);
      setVersion((v) => v + 1);
    } catch (e) {
      say(`Could not move ${lead.company}: ${e.message}`, "bad");
    } finally {
      setMovingId(null);
    }
  };

  const closeAdd = () => {
    setAdding(false);
    if (params.get("new")) { const next = new URLSearchParams(params); next.delete("new"); setParams(next, { replace: true }); }
  };

  return (
    <div>
      <div className="zc-pagehead">
        <div>
          <h2>Pipeline</h2>
          <p>Every company we are selling to, from first contact to won or lost.</p>
        </div>
        <div className="zc-pagehead__actions">
          <Segmented label="View" value={view} onChange={setView}
            options={[{ value: "board", label: "Board" }, { value: "list", label: "List" }]} />
          <button type="button" className="zc-btn zc-btn--primary" onClick={() => setAdding(true)} title="Add lead (n)">
            <Icon name="plus" size={15} />Add lead
          </button>
        </div>
      </div>

      {view === "board"
        ? <Board version={version} movingId={movingId} onMove={move} />
        : <LeadList version={version} params={params} setParams={setParams} onMove={move} />}

      {adding && (
        <AddLeadSheet onClose={closeAdd} onCreated={(lead) => {
          closeAdd();
          say(`${lead.company} added`);
          navigate(`/zenia/sales/${lead.id}`);
        }} />
      )}
      {lostFor && (
        <LostDialog lead={lostFor} onClose={() => setLostFor(null)}
          onConfirm={async (reason) => { const l = lostFor; setLostFor(null); await move(l, "lost", reason); }} />
      )}
    </div>
  );
}

// ── board ───────────────────────────────────────────────────────────────────
function Board({ version, movingId, onMove }) {
  const q = useLoad(() => api("/platform/sales/board"), [version]);
  const [over, setOver] = useState(null);
  const navigate = useNavigate();

  if (q.error && !q.data) return <ErrorState what="the pipeline board" error={q.error} onRetry={q.reload} />;
  if (!q.data) return <Loading label="Loading the pipeline" />;

  const byKey = Object.fromEntries((q.data.stages || []).map((s) => [s.key, s]));
  const columns = STAGES.map((s) => {
    const col = byKey[s.key] || {};
    const leads = col.leads || [];
    return {
      key: s.key, label: col.label || s.label, leads,
      count: col.count ?? leads.length,
      value: col.value_monthly ?? leads.reduce((a, l) => a + (Number(l.value_monthly) || 0), 0),
    };
  });
  const findLead = (id) => columns.flatMap((c) => c.leads).find((l) => String(l.id) === String(id));
  const total = columns.reduce((a, c) => a + c.count, 0);

  if (total === 0) {
    return (
      <div className="zc-card">
        <Empty title="No leads yet" action={<span className="zc-mut zc-small">Press n or use Add lead to create the first one.</span>}>
          Leads from the website enquiry form and the ones you add here all land in this pipeline.
        </Empty>
      </div>
    );
  }

  return (
    <>
      {q.error && <p className="zc-small zc-mut" role="alert" style={{ marginBottom: 8 }}>Showing the last loaded board. Refresh failed: {q.error}</p>}
      <div className="zc-board" role="list" aria-label="Pipeline stages">
        {columns.map((c) => (
          <section key={c.key} role="listitem" aria-label={`${c.label}, ${c.count} leads`}
            className={`zc-col${over === c.key ? " over" : ""}`}
            onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (over !== c.key) setOver(c.key); }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(null); }}
            onDrop={(e) => {
              e.preventDefault();
              setOver(null);
              const lead = findLead(e.dataTransfer.getData("text/zc-lead"));
              if (lead) onMove(lead, c.key);
            }}>
            <header className="zc-col__head">
              <div className="zc-col__title">{c.label}<span className="zc-col__count">{count(c.count)}</span></div>
              <div className="zc-col__total">{rupees(c.value)} / month</div>
            </header>
            <div className="zc-col__body">
              {c.leads.length === 0 && <div className="zc-col__empty">Drop a lead here</div>}
              {c.leads.map((l) => (
                <LeadCard key={l.id} lead={l} moving={movingId === l.id} onMove={onMove}
                  onOpen={() => navigate(`/zenia/sales/${l.id}`)} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

function LeadCard({ lead: l, moving, onMove, onOpen }) {
  const late = isOverdue(l.next_action_at) && !["won", "lost"].includes(l.stage);
  return (
    <article className={`zc-lcard${moving ? " moving" : ""}`} draggable
      onDragStart={(e) => { e.dataTransfer.setData("text/zc-lead", String(l.id)); e.dataTransfer.effectAllowed = "move"; }}
      onClick={(e) => { if (!e.target.closest("a,button")) onOpen(); }}>
      <div className="zc-lcard__top">
        <Link className="zc-lcard__title" to={`/zenia/sales/${l.id}`}>{l.company}</Link>
        {Number(l.value_monthly) > 0 && <span className="zc-lcard__val">{rupees(l.value_monthly)}</span>}
      </div>
      <div className="zc-lcard__meta">
        {[l.city, l.fleet_size ? `${count(l.fleet_size)} cabs` : null, SEGMENT_LABEL[l.segment]].filter(Boolean).join(", ") || "No details yet"}
      </div>
      <div className="zc-lcard__foot">
        <Avatar who={l.owner} />
        {l.next_action_at
          ? <span className={`zc-due${late ? " zc-due--late" : ""}`} title={l.next_action || "Next action"}>{late ? "Overdue, " : ""}{shortDate(l.next_action_at)}</span>
          : <span className="zc-due zc-mut">No next step</span>}
        <Menu label={<>Move to<Icon name="more" size={14} /></>} buttonLabel={`Move ${l.company} to another stage`}
          items={[{ heading: "Move to" }, ...STAGES.filter((s) => s.key !== l.stage).map((s) => ({ key: s.key, label: s.label, onSelect: () => onMove(l, s.key) }))]} />
      </div>
    </article>
  );
}

// ── list ────────────────────────────────────────────────────────────────────
const VIEWS = [
  { value: "all", label: "All leads" },
  { value: "mine", label: "My leads" },
  { value: "open", label: "Open" },
  { value: "due", label: "Follow-ups due" },
  { value: "won", label: "Won" },
  { value: "lost", label: "Lost" },
];

function LeadList({ version, params, setParams, onMove }) {
  const me = currentUser("platform")?.email || "";
  const savedView = params.get("saved") || "all";
  const stage = params.get("stage") || "";
  const segment = params.get("segment") || "";
  const owner = params.get("owner") || "";
  const [text, setText] = useState(params.get("q") || "");
  const [qText, setQText] = useState(text);
  const [sort, setSort] = useState({ key: "next_action_at", dir: "asc" });
  const navigate = useNavigate();

  useEffect(() => { const t = setTimeout(() => setQText(text.trim()), 250); return () => clearTimeout(t); }, [text]);

  const setParam = (k, v) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };

  const qs = new URLSearchParams();
  if (stage) qs.set("stage", stage);
  if (segment) qs.set("segment", segment);
  if (owner) qs.set("owner", owner);
  if (qText) qs.set("q", qText);
  const query = qs.toString();
  const q = useLoad(() => api(`/platform/sales/leads${query ? `?${query}` : ""}`), [query, version]);

  const leads = q.data?.leads || [];
  const owners = useMemo(() => [...new Set(leads.map((l) => l.owner).filter(Boolean).concat(owner ? [owner] : []))].sort(), [leads, owner]);

  const filtered = leads.filter((l) => {
    if (savedView === "mine") return l.owner === me;
    if (savedView === "open") return OPEN_STAGES.includes(l.stage);
    if (savedView === "due") return OPEN_STAGES.includes(l.stage) && isDueToday(l.next_action_at);
    if (savedView === "won") return l.stage === "won";
    if (savedView === "lost") return l.stage === "lost";
    return true;
  });
  const stageOrder = Object.fromEntries(STAGES.map((s, i) => [s.key, i]));
  const rows = sortRows(filtered, sort, (l, k) => (k === "stage" ? stageOrder[l.stage] : k === "value_monthly" || k === "fleet_size" ? Number(l[k]) || 0 : l[k]));

  return (
    <div className="zc-card">
      <div className="zc-toolbar">
        <Segmented label="Saved views" value={savedView} onChange={(v) => setParam("saved", v === "all" ? "" : v)} options={VIEWS} />
        <div className="zc-toolbar__right">
          <div className="zc-filter-search">
            <Icon name="search" size={14} />
            <label className="zc-sr" htmlFor="zc-lead-q">Search leads</label>
            <input id="zc-lead-q" className="zc-input" type="search" placeholder="Company, contact, city" value={text}
              onChange={(e) => { setText(e.target.value); setParam("q", e.target.value.trim()); }} />
          </div>
          <label className="zc-sr" htmlFor="zc-f-stage">Stage</label>
          <select id="zc-f-stage" className="zc-select" value={stage} onChange={(e) => setParam("stage", e.target.value)}>
            <option value="">All stages</option>
            {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
          <label className="zc-sr" htmlFor="zc-f-seg">Segment</label>
          <select id="zc-f-seg" className="zc-select" value={segment} onChange={(e) => setParam("segment", e.target.value)}>
            <option value="">All segments</option>
            {SEGMENTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
          <label className="zc-sr" htmlFor="zc-f-owner">Owner</label>
          <select id="zc-f-owner" className="zc-select" value={owner} onChange={(e) => setParam("owner", e.target.value)}>
            <option value="">All owners</option>
            {owners.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </div>
      </div>

      {q.error && !q.data ? <ErrorState compact what="leads" error={q.error} onRetry={q.reload} />
        : !q.data ? <Loading compact label="Loading leads" />
        : rows.length === 0 ? (
          <Empty compact title="No leads match">
            {leads.length ? "Try another saved view or clear a filter." : "Add a lead or clear the filters to see more."}
          </Empty>
        ) : (
          <div className="zc-tablewrap">
            <table className="zc-table">
              <thead>
                <tr>
                  <SortTh k="company" sort={sort} setSort={setSort}>Company</SortTh>
                  <SortTh k="stage" sort={sort} setSort={setSort}>Stage</SortTh>
                  <SortTh k="segment" sort={sort} setSort={setSort}>Segment</SortTh>
                  <SortTh k="city" sort={sort} setSort={setSort}>City</SortTh>
                  <SortTh k="fleet_size" sort={sort} setSort={setSort} right>Fleet</SortTh>
                  <SortTh k="value_monthly" sort={sort} setSort={setSort} right>Value / month</SortTh>
                  <SortTh k="owner" sort={sort} setSort={setSort}>Owner</SortTh>
                  <SortTh k="next_action_at" sort={sort} setSort={setSort}>Next action</SortTh>
                  <th><span className="zc-sr">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((l) => {
                  const late = isOverdue(l.next_action_at) && OPEN_STAGES.includes(l.stage);
                  return (
                    <tr key={l.id} className="zc-click" onClick={(e) => { if (!e.target.closest("a,button")) navigate(`/zenia/sales/${l.id}`); }}>
                      <td className="zc-cellmain"><Link to={`/zenia/sales/${l.id}`}><b>{l.company}</b></Link><small>{l.contact_name || "No contact yet"}</small></td>
                      <td><StagePill stage={l.stage} /></td>
                      <td className="zc-sub">{SEGMENT_LABEL[l.segment] || <span className="zc-mut">Not set</span>}</td>
                      <td className="zc-sub">{l.city || <span className="zc-mut">Not set</span>}</td>
                      <td className="zc-r zc-num">{l.fleet_size ? count(l.fleet_size) : <span className="zc-mut">0</span>}</td>
                      <td className="zc-r zc-num">{rupees(l.value_monthly)}</td>
                      <td><Avatar who={l.owner} /></td>
                      <td>
                        {l.next_action_at
                          ? <span className={`zc-due${late ? " zc-due--late" : ""}`}>{late ? "Overdue, " : ""}{shortDate(l.next_action_at)}</span>
                          : <span className="zc-mut">None</span>}
                        {l.next_action && <div className="zc-small zc-mut">{l.next_action}</div>}
                      </td>
                      <td>
                        <Menu label="Move to" buttonLabel={`Move ${l.company} to another stage`}
                          items={STAGES.filter((s) => s.key !== l.stage).map((s) => ({ key: s.key, label: s.label, onSelect: () => onMove(l, s.key) }))} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
    </div>
  );
}

export function StagePill({ stage }) {
  if (stage === "won") return <Status tone="ok">Won</Status>;
  if (stage === "lost") return <Status tone="bad">Lost</Status>;
  if (stage === "trial") return <Status tone="info">Trial</Status>;
  return <span className="zc-tag">{STAGE_LABEL[stage] || stage}</span>;
}

// ── add lead ────────────────────────────────────────────────────────────────
function AddLeadSheet({ onClose, onCreated }) {
  const me = currentUser("platform")?.email || "";
  const [f, setF] = useState({
    company: "", contact_name: "", phone: "", email: "", city: "", state: "", fleet_size: "",
    segment: "taxi", source: "inbound_call", workspaces: ["fleet_ops"], owner: me, next_action: "", next_action_at: "", notes: "",
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [touched, setTouched] = useState(false);
  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.value }));

  const problems = {
    company: !f.company.trim() ? "Enter the company name." : "",
    email: f.email && !EMAIL_RE.test(f.email.trim()) ? "Enter a valid email, or leave it blank." : "",
    fleet_size: f.fleet_size !== "" && (!/^\d+$/.test(String(f.fleet_size))) ? "Enter a whole number of vehicles." : "",
  };
  const invalid = Object.values(problems).some(Boolean);

  const submit = async (e) => {
    e?.preventDefault();
    setTouched(true);
    if (invalid) return;
    setBusy(true);
    setErr("");
    try {
      const body = { ...f, company: f.company.trim(), email: f.email.trim(), fleet_size: f.fleet_size === "" ? null : Number(f.fleet_size), next_action_at: f.next_action_at || null };
      const res = await api("/platform/sales/leads", { method: "POST", body });
      onCreated(res.lead);
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet title="Add lead" sub="A company we are talking to. Only the company name is required." onClose={onClose}
      footer={<>
        <button type="button" className="zc-btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" form="zc-add-lead" className="zc-btn zc-btn--primary" disabled={busy}>{busy ? "Adding" : "Add lead"}</button>
      </>}>
      <form id="zc-add-lead" className="zc-form" onSubmit={submit} noValidate>
        {err && <div className="zc-field--full"><div className="zc-alert zc-alert--bad" role="alert">Could not add the lead: {err}</div></div>}
        <Field label="Company" full error={touched ? problems.company : ""}>
          <input className="zc-input" value={f.company} onChange={set("company")} placeholder="e.g. Skyline Travels" data-autofocus />
        </Field>
        <Field label="Contact name"><input className="zc-input" value={f.contact_name} onChange={set("contact_name")} /></Field>
        <Field label="Phone"><input className="zc-input" type="tel" value={f.phone} onChange={set("phone")} placeholder="10-digit mobile" /></Field>
        <Field label="Email" full error={touched ? problems.email : ""}><input className="zc-input" type="email" value={f.email} onChange={set("email")} /></Field>
        <Field label="City"><input className="zc-input" value={f.city} onChange={set("city")} /></Field>
        <Field label="State"><input className="zc-input" value={f.state} onChange={set("state")} /></Field>
        <Field label="Fleet size" hint="Vehicles they run today" error={touched ? problems.fleet_size : ""}>
          <input className="zc-input zc-input--num" inputMode="numeric" value={f.fleet_size} onChange={set("fleet_size")} />
        </Field>
        <Field label="Segment">
          <select className="zc-select" value={f.segment} onChange={set("segment")}>
            {SEGMENTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </Field>
        <Field label="Source">
          <select className="zc-select" value={f.source} onChange={set("source")}>
            {SOURCES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </Field>
        <Field label="Owner" hint="Staff email"><input className="zc-input" type="email" value={f.owner} onChange={set("owner")} /></Field>
        <div className="zc-field zc-field--full">
          <span className="zc-label" id="zc-add-ws">Workspaces they need</span>
          <ChipPicker label="Workspaces they need" options={WORKSPACE_OPTIONS} value={f.workspaces} onChange={(w) => setF((v) => ({ ...v, workspaces: w }))} />
        </div>
        <Field label="Next action"><input className="zc-input" value={f.next_action} onChange={set("next_action")} placeholder="e.g. Book a demo" /></Field>
        <Field label="Next action date"><input className="zc-input" type="date" value={f.next_action_at} onChange={set("next_action_at")} /></Field>
        <Field label="Notes" full><textarea className="zc-textarea" value={f.notes} onChange={set("notes")} /></Field>
      </form>
    </Sheet>
  );
}

// ── lost reason ─────────────────────────────────────────────────────────────
export function LostDialog({ lead, onClose, onConfirm }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!reason.trim()) return;
    setBusy(true);
    try { await onConfirm(reason.trim()); } finally { setBusy(false); }
  };
  return (
    <Dialog title={`Mark ${lead.company} as lost`} sub="The reason is kept on the lead and shows up in win and loss reviews." onClose={onClose}
      footer={<>
        <button type="button" className="zc-btn" onClick={onClose}>Cancel</button>
        <button type="submit" form="zc-lost" className="zc-btn zc-btn--primary" disabled={!reason.trim() || busy}>{busy ? "Saving" : "Mark as lost"}</button>
      </>}>
      <form id="zc-lost" className="zc-stack" onSubmit={submit}>
        <div className="zc-chips" role="group" aria-label="Common reasons">
          {LOST_REASONS.map((r) => (
            <button key={r} type="button" className={`zc-chip${reason === r ? " on" : ""}`} onClick={() => setReason(r)}>{r}</button>
          ))}
        </div>
        <Field label="Reason" hint="Pick one above or write your own.">
          <textarea className="zc-textarea" value={reason} onChange={(e) => setReason(e.target.value)} data-autofocus />
        </Field>
      </form>
    </Dialog>
  );
}
