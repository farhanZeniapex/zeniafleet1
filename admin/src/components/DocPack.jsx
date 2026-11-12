import React, { useCallback, useEffect, useRef, useState } from "react";
import { api, apiUpload, openDoc } from "../api.js";

/**
 * The one document-upload surface used across every module.
 *
 * Give it an owner (`ownerType` + `ownerId`) and it fetches that type's
 * checklist from the server, so the slots on screen are the same ones the API
 * enforces: a screen that invents its own list drifts the first time the
 * catalogue changes. Pass `slots` explicitly only to narrow it further.
 *
 * Everything here is real: filenames, sizes and upload times come from the
 * stored row, and expiry state is computed server-side each time it is read.
 *
 * Uploading into a named slot also ticks that owner's flag server-side (bill
 * pack, driver pack, tender pack, logbook photos), so `onChange` lets the
 * parent refetch.
 */
const ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.webp,.heic";
const EXT_TONE = {
  PDF: ["#fee2e2", "#b91c1c"], DOC: ["#dbeafe", "#1d4ed8"], DOCX: ["#dbeafe", "#1d4ed8"],
  XLS: ["#dcfce7", "#15803d"], XLSX: ["#dcfce7", "#15803d"],
  JPG: ["#ede9fe", "#6d28d9"], JPEG: ["#ede9fe", "#6d28d9"], PNG: ["#ede9fe", "#6d28d9"],
  WEBP: ["#ede9fe", "#6d28d9"], HEIC: ["#ede9fe", "#6d28d9"],
};

const slotName = (s) => (typeof s === "string" ? s : s.name);
const today = () => new Date().toISOString().slice(0, 10);

export default function DocPack({
  ownerType, ownerId, slots: slotsProp, freeform = false,
  title, note, compact = false, onChange,
}) {
  const [docs, setDocs] = useState([]);
  const [slots, setSlots] = useState(slotsProp || []);
  const [busySlot, setBusySlot] = useState(null);
  const [err, setErr] = useState("");
  const [dragSlot, setDragSlot] = useState(null);
  // a file chosen but not yet sent, because its slot still needs dates
  const [staged, setStaged] = useState(null); // { slot, file, doc_no, issued_on, expires_on }
  const inputs = useRef({});

  const load = useCallback(async () => {
    if (!ownerId) return;
    try {
      const res = await api(`/docs?owner_type=${encodeURIComponent(ownerType)}&owner_id=${ownerId}`);
      setDocs(res.documents || []);
      // the server's checklist wins unless the caller pinned one
      if (!slotsProp) setSlots(res.slots || []);
    } catch (e) { setErr(e.message); }
  }, [ownerType, ownerId, slotsProp]);

  useEffect(() => { load(); }, [load]);

  const specFor = (name) => slots.find((s) => slotName(s) === name) || null;

  const send = async (file, slot, meta = {}) => {
    if (!file) return;
    setErr(""); setBusySlot(slot || "__free");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("owner_type", ownerType);
      fd.append("owner_id", String(ownerId));
      if (slot) fd.append("slot", slot);
      for (const k of ["doc_no", "issued_on", "expires_on"]) {
        if (meta[k]) fd.append(k, meta[k]);
      }
      await apiUpload("/docs", fd);
      setStaged(null);
      await load();
      onChange && onChange();
    } catch (e) {
      setErr(e.message);
    } finally { setBusySlot(null); }
  };

  /** Files for a slot that carries dates get staged so they can be filled in. */
  const pick = (file, slot) => {
    if (!file) return;
    setErr("");
    const spec = specFor(slot);
    if (spec && spec.expiry && spec.expiry !== "none") {
      setStaged({ slot, file, doc_no: "", issued_on: "", expires_on: "" });
      return;
    }
    send(file, slot);
  };

  const remove = async (doc) => {
    setErr(""); setBusySlot(doc.slot || "__free");
    try {
      await api(`/docs/${doc.id}`, { method: "DELETE" });
      await load();
      onChange && onChange();
    } catch (e) { setErr(e.message); }
    finally { setBusySlot(null); }
  };

  const decide = async (doc, verdict) => {
    setErr(""); setBusySlot(doc.slot || "__free");
    try {
      let body;
      if (verdict === "reject") {
        const reason = window.prompt(`Why is “${doc.name}” being rejected?\nThe uploader sees this, so say what to fix.`);
        if (!reason) { setBusySlot(null); return; }
        body = JSON.stringify({ reason });
      }
      await api(`/docs/${doc.id}/${verdict}`, { method: "POST", body });
      await load();
      onChange && onChange();
    } catch (e) { setErr(e.message); }
    finally { setBusySlot(null); }
  };

  const view = async (doc) => {
    try { await openDoc(doc.id); } catch (e) { setErr(e.message); }
  };

  const drop = (e, slot) => {
    e.preventDefault(); setDragSlot(null);
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) pick(f, slot);
  };

  const bySlot = (name) => docs.find((d) => d.slot === name);
  const loose = docs.filter((d) => !d.slot);
  const uploaded = slots.filter((s) => bySlot(slotName(s))).length;
  const problems = docs.filter((d) => d.expiry_state === "expired" || d.status === "rejected").length;

  return (
    <div className={`docpack${compact ? " docpack--compact" : ""}`}>
      {title && (
        <div className="docpack__head">
          <span className="docpack__title">{title}</span>
          <span className="docpack__headright">
            {!!problems && <span className="docpack__alarm">{problems} need attention</span>}
            {!!slots.length && <span className="docpack__count">{uploaded} of {slots.length} uploaded</span>}
          </span>
        </div>
      )}

      {err && <div className="docpack__err">{err}</div>}

      <div className="docpack__grid">
        {slots.map((s) => {
          const name = slotName(s);
          const spec = typeof s === "object" ? s : {};
          const doc = bySlot(name);
          const busy = busySlot === name;
          const isStaged = staged && staged.slot === name;
          return (
            <div
              key={name}
              className={`docslot${doc ? " docslot--on" : ""}${dragSlot === name ? " docslot--drag" : ""}${doc && doc.expiry_state === "expired" ? " docslot--bad" : ""}`}
              onDragOver={(e) => { e.preventDefault(); setDragSlot(name); }}
              onDragLeave={() => setDragSlot(null)}
              onDrop={(e) => drop(e, name)}
            >
              <div className="docslot__top">
                <span className="docslot__box">{doc ? "✓" : ""}</span>
                <span className="docslot__name">{name}</span>
                {doc && <ExtBadge ext={doc.ext} />}
              </div>

              {isStaged ? (
                <StageForm
                  spec={spec}
                  staged={staged}
                  busy={busy}
                  onChange={(patch) => setStaged((v) => ({ ...v, ...patch }))}
                  onCancel={() => setStaged(null)}
                  onSubmit={() => send(staged.file, name, staged)}
                />
              ) : doc ? (
                <>
                  <div className="docslot__file">
                    <button className="docslot__link" onClick={() => view(doc)} title="Open">{doc.name}</button>
                    <span className="docslot__meta">{doc.size} · {doc.version} · {when(doc.uploaded_at)}{doc.uploaded_by ? ` · ${doc.uploaded_by}` : ""}</span>
                    {doc.doc_no && <span className="docslot__meta">No. {doc.doc_no}</span>}
                  </div>
                  <div className="docslot__tags">
                    <StatusPill doc={doc} />
                    {doc.expiry_state !== "none" && <ExpiryPill doc={doc} />}
                  </div>
                  {doc.status === "rejected" && doc.reject_reason && (
                    <div className="docslot__reason">Rejected: {doc.reject_reason}</div>
                  )}
                  <div className="docslot__acts">
                    <button className="docbtn" onClick={() => view(doc)}>View</button>
                    <button className="docbtn" disabled={busy} onClick={() => inputs.current[name]?.click()}>Replace</button>
                    {doc.status !== "verified" && <button className="docbtn docbtn--ok" disabled={busy} onClick={() => decide(doc, "verify")}>Verify</button>}
                    {doc.status !== "rejected" && <button className="docbtn" disabled={busy} onClick={() => decide(doc, "reject")}>Reject</button>}
                    <button className="docbtn docbtn--bad" disabled={busy} onClick={() => remove(doc)}>Remove</button>
                  </div>
                </>
              ) : (
                <div className="docslot__drop">
                  <button className="docbtn docbtn--go" disabled={busy} onClick={() => inputs.current[name]?.click()}>
                    {busy ? "Uploading…" : "Upload file"}
                  </button>
                  <span className="docslot__hint">
                    {spec.hint || (spec.expiry === "required" ? "expiry date required" : "or drop a file here")}
                  </span>
                </div>
              )}

              <input
                ref={(el) => { inputs.current[name] = el; }}
                type="file" accept={ACCEPT} hidden
                onChange={(e) => { const f = e.target.files[0]; e.target.value = ""; pick(f, name); }}
              />
            </div>
          );
        })}
      </div>

      {freeform && (
        <div className="docpack__free">
          <div
            className={`docslot docslot--free${dragSlot === "__free" ? " docslot--drag" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setDragSlot("__free"); }}
            onDragLeave={() => setDragSlot(null)}
            onDrop={(e) => drop(e, null)}
          >
            <button className="docbtn docbtn--go" disabled={busySlot === "__free"} onClick={() => inputs.current.__free?.click()}>
              {busySlot === "__free" ? "Uploading…" : "+ Add document"}
            </button>
            <span className="docslot__hint">or drop files here · PDF, DOC, XLS, JPG, PNG ≤ 10 MB</span>
            <input
              ref={(el) => { inputs.current.__free = el; }}
              type="file" accept={ACCEPT} hidden
              onChange={(e) => { const f = e.target.files[0]; e.target.value = ""; send(f, null); }}
            />
          </div>
          {!!loose.length && (
            <div className="doclist">
              {loose.map((d) => (
                <div key={d.id} className="docrow2">
                  <ExtBadge ext={d.ext} />
                  <button className="docslot__link" onClick={() => view(d)}>{d.name}</button>
                  <span className="docslot__meta">{d.size} · {when(d.uploaded_at)}{d.uploaded_by ? ` · ${d.uploaded_by}` : ""}</span>
                  <span className="docrow2__acts">
                    <button className="docbtn" onClick={() => view(d)}>View</button>
                    <button className="docbtn docbtn--bad" onClick={() => remove(d)}>Remove</button>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {note && <div className="docpack__note">{note}</div>}
    </div>
  );
}

/**
 * The dates a document carries cannot be read out of a scanned PDF, so whoever
 * uploads it types them. Shown before the file is sent rather than after, so a
 * refusal costs a corrected field instead of a re-upload.
 */
function StageForm({ spec, staged, busy, onChange, onCancel, onSubmit }) {
  const needExpiry = spec.expiry === "required";
  const ready = !needExpiry || !!staged.expires_on;
  return (
    <div className="docstage">
      <div className="docstage__file">{staged.file.name} · {(staged.file.size / 1024).toFixed(0)} KB</div>
      {spec.doc_no && (
        <label className="docstage__row">
          <span>{spec.doc_no}</span>
          <input value={staged.doc_no} onChange={(e) => onChange({ doc_no: e.target.value })} placeholder="optional" />
        </label>
      )}
      <label className="docstage__row">
        <span>Issued on</span>
        <input type="date" max={today()} value={staged.issued_on} onChange={(e) => onChange({ issued_on: e.target.value })} />
      </label>
      <label className="docstage__row">
        <span>Expires on{needExpiry ? " *" : ""}</span>
        <input type="date" min={today()} value={staged.expires_on} onChange={(e) => onChange({ expires_on: e.target.value })} />
      </label>
      <div className="docstage__acts">
        <button className="docbtn docbtn--go" disabled={busy || !ready} onClick={onSubmit}>
          {busy ? "Uploading…" : "Upload"}
        </button>
        <button className="docbtn" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
      {needExpiry && !staged.expires_on && (
        <div className="docstage__why">The expiry date is what makes this document checkable later.</div>
      )}
    </div>
  );
}

function StatusPill({ doc }) {
  const tone = doc.status === "verified" ? "ok" : doc.status === "rejected" ? "bad" : "warn";
  const label = doc.status === "verified"
    ? `Verified${doc.verified_by ? ` · ${doc.verified_by}` : ""}`
    : doc.status === "rejected" ? "Rejected" : "Pending check";
  return <span className={`docpill docpill--${tone}`}>{label}</span>;
}

function ExpiryPill({ doc }) {
  const tone = doc.expiry_state === "expired" ? "bad" : doc.expiry_state === "expiring" ? "warn" : "ok";
  return <span className={`docpill docpill--${tone}`}>{doc.expiry_label}</span>;
}

/** DocPack in an overlay: used from table rows and cards. */
/**
 * `packs` renders several labelled DocPacks in one modal: needed since Phase B,
 * where a government driver's documents live on two layers: the PAN on the
 * Driver Master (true under every contract) and the agreement / police
 * verification / affidavit on the contract enrolment.
 * Passing ownerType/ownerId directly still renders a single pack.
 */
export function DocPackModal({ open, onClose, title, sub, packs, ...rest }) {
  if (!open) return null;
  return (
    <div className="gmodal-wrap" onClick={onClose}>
      <div className="gmodal" onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {sub && <div className="gmodal__sub">{sub}</div>}
        {packs
          ? packs.map((p, i) => (
              <div key={i} style={{ marginBottom: i === packs.length - 1 ? 0 : 18 }}>
                <div className="docpack__layer">
                  <b>{p.label}</b>
                  {p.note && <span>{p.note}</span>}
                </div>
                <DocPack {...p} onChange={rest.onChange} />
              </div>
            ))
          : <DocPack {...rest} />}
        <div className="gmodal__foot"><button className="btn" onClick={onClose}>Done</button></div>
      </div>
    </div>
  );
}

function ExtBadge({ ext }) {
  const [bg, color] = EXT_TONE[(ext || "").toUpperCase()] || ["#f1f5f9", "#64748b"];
  return <span className="docext" style={{ background: bg, color }}>{ext || "FILE"}</span>;
}

function when(iso) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (isNaN(d)) return "-";
  return `${String(d.getDate()).padStart(2, "0")} ${d.toLocaleString("en-GB", { month: "short" })} ${String(d.getFullYear()).slice(2)}`;
}
