import React, { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api.js";
import { useAsync, only10 } from "../components/bits.jsx";
import { toast } from "../components/toast.jsx";
import Icon from "../icons.jsx";
import { onboardingChanged } from "../lib/onboarding.js";
import "./CompanyDetails.css";

/**
 * Company details: the company's own legal identity on the tenants row.
 *
 * Legal name, PAN, GSTIN, registered address, bank account and contacts. The
 * API (GET/PATCH /settings/company) is the one writer of these fields, and
 * letterhead.js, invoice-doc.js, the logbook print and the bank-statement
 * import read them, so the screen says plainly that what is typed here prints
 * on the company's documents. Every signed-in user can read the values; only
 * the company's admin can change them (the API refuses anyone else).
 *
 * The checks below mirror the API's so a mistake is named next to its field
 * before the save, not after.
 */

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const upperCode = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]+/g, "");
const digits = (v) => String(v || "").replace(/\D+/g, "");

const SECTIONS = [
  {
    key: "legal", title: "Legal identity", icon: "building",
    sub: "The name and registrations on your tax documents.",
    fields: [
      { k: "legal_name", label: "Legal name", wide: true, placeholder: "Acme Travels Private Limited", hint: "Exactly as on your GST registration or incorporation certificate.", max: 160 },
      { k: "pan", label: "PAN", mono: true, clean: upperCode, max: 10, placeholder: "AAAAA0000A", hint: "10 characters, like AAAAA0000A." },
      { k: "gstin", label: "GSTIN", mono: true, clean: upperCode, max: 15, placeholder: "24AAAAA0000A1Z5", hint: "15 characters. Leave empty if you are not GST registered." },
    ],
  },
  {
    key: "address", title: "Registered address", icon: "pin",
    sub: "Printed under your name on invoices, duty slips and logbooks.",
    fields: [
      { k: "address_line1", label: "Address line 1", wide: true, placeholder: "305 Capitol Icon", max: 160 },
      { k: "address_line2", label: "Address line 2", wide: true, placeholder: "Near Sargasan Cross Road", max: 160 },
      { k: "city", label: "City", placeholder: "Gandhinagar", max: 80 },
      { k: "state", label: "State", placeholder: "Gujarat", max: 60 },
      { k: "pincode", label: "Pincode", mono: true, clean: digits, max: 6, placeholder: "382421", hint: "6 digits." },
    ],
  },
  {
    key: "bank", title: "Bank for payouts and receipts", icon: "landmark",
    sub: "Printed on every invoice so clients pay the right account. The bank-statement import matches this account number.",
    fields: [
      { k: "bank_name", label: "Bank name", placeholder: "ICICI Bank", max: 120 },
      { k: "bank_branch", label: "Branch", placeholder: "Gandhinagar", max: 120 },
      { k: "bank_account_name", label: "Account holder", wide: true, placeholder: "Acme Travels Private Limited", hint: "Usually the legal name.", max: 160 },
      { k: "bank_account_no", label: "Account number", mono: true, clean: digits, max: 18, hint: "9 to 18 digits." },
      { k: "bank_ifsc", label: "IFSC", mono: true, clean: upperCode, max: 11, placeholder: "ICIC0000165", hint: "11 characters, like ICIC0000165." },
    ],
  },
  {
    key: "contacts", title: "Contacts", icon: "phone",
    sub: "The billing phone prints on invoices and logbooks. Support details sign off the messages your customers receive.",
    fields: [
      { k: "billing_phone", label: "Billing phone", mono: true, clean: only10, max: 10, inputMode: "numeric", hint: "10 digits." },
      { k: "billing_email", label: "Billing email", type: "email", placeholder: "accounts@company.com", max: 120 },
      { k: "support_phone", label: "Support phone", mono: true, clean: only10, max: 10, inputMode: "numeric", hint: "10 digits." },
      { k: "support_email", label: "Support email", type: "email", placeholder: "help@company.com", max: 160 },
    ],
  },
];
const FIELDS = SECTIONS.flatMap((s) => s.fields);
const KEYS = FIELDS.map((f) => f.k);

/** The saved row as the form holds it: every key a string. */
function toForm(c) {
  const f = {};
  for (const k of KEYS) f[k] = c?.[k] == null ? "" : String(c[k]);
  return f;
}

/** Field -> message, for everything that is wrong right now. Empty fields pass. */
function validate(f) {
  const e = {};
  const v = (k) => String(f[k] || "").trim();
  if (v("gstin") && !GSTIN_RE.test(v("gstin"))) e.gstin = "GSTIN must be 15 characters, like 24AAAAA0000A1Z5.";
  if (v("pan") && !PAN_RE.test(v("pan"))) e.pan = "PAN must be 10 characters, like AAAAA0000A.";
  if (!e.gstin && !e.pan && v("gstin") && v("pan") && v("gstin").slice(2, 12) !== v("pan")) e.pan = `GSTIN and PAN do not match: characters 3 to 12 of the GSTIN (${v("gstin").slice(2, 12)}) must be the PAN.`;
  if (v("pincode") && !/^[0-9]{6}$/.test(v("pincode"))) e.pincode = "Pincode must be 6 digits.";
  if (v("bank_ifsc") && !IFSC_RE.test(v("bank_ifsc"))) e.bank_ifsc = "IFSC must be 11 characters, like ICIC0000165.";
  if (v("bank_account_no") && !/^[0-9]{9,18}$/.test(v("bank_account_no"))) e.bank_account_no = "Bank account number must be 9 to 18 digits.";
  for (const k of ["billing_phone", "support_phone"]) if (v(k) && !/^[6-9][0-9]{9}$/.test(v(k))) e[k] = "Must be 10 digits, starting 6 to 9.";
  for (const k of ["billing_email", "support_email"]) if (v(k) && !EMAIL_RE.test(v(k))) e[k] = "Must look like name@company.com.";
  for (const fld of FIELDS) if (fld.max && v(fld.k).length > fld.max) e[fld.k] = e[fld.k] || `Too long (${fld.max} characters at most).`;
  return e;
}

const isDirty = (f, saved) => !!(f && saved && KEYS.some((k) => f[k] !== saved[k]));

export default function CompanyDetails() {
  const q = useAsync(() => api("/settings/company"), []);
  const company = q.data?.company || null;
  const canEdit = !!q.data?.can_edit;

  // the saved row (baseline) and the draft being typed
  const [saved, setSaved] = useState(null);
  const [f, setF] = useState(null);
  const [touched, setTouched] = useState({});
  const [busy, setBusy] = useState(false);
  const [serverErr, setServerErr] = useState("");
  const savedRef = useRef(null);

  // A fresh answer replaces the baseline; it only replaces the draft when
  // nothing has been typed, so a slow reload never eats someone's edits.
  useEffect(() => {
    if (!company) return;
    const next = toForm(company);
    const prevSaved = savedRef.current;
    savedRef.current = next;
    setSaved(next);
    setF((cur) => (cur && isDirty(cur, prevSaved) ? cur : next));
  }, [company]);

  const errs = useMemo(() => (f ? validate(f) : {}), [f]);
  const errCount = Object.keys(errs).length;
  const dirty = isDirty(f, saved);

  const set = (fld, raw) => {
    const v = fld.clean ? fld.clean(raw) : raw;
    setF((cur) => ({ ...cur, [fld.k]: fld.max ? String(v).slice(0, fld.max) : v }));
    setServerErr("");
  };
  const touch = (k) => setTouched((t) => (t[k] ? t : { ...t, [k]: true }));
  const panFromGstin = f?.gstin && GSTIN_RE.test(f.gstin) ? f.gstin.slice(2, 12) : "";
  const stateCodeFromGstin = f?.gstin && GSTIN_RE.test(f.gstin) ? f.gstin.slice(0, 2) : "";

  const discard = () => { setF(saved); setTouched({}); setServerErr(""); };
  const save = async () => {
    if (!dirty || busy) return;
    if (errCount) { setTouched(Object.fromEntries(KEYS.map((k) => [k, true]))); return; }
    const body = {};
    for (const k of KEYS) if (f[k] !== saved[k]) body[k] = f[k].trim();
    setBusy(true);
    try {
      const j = await api("/settings/company", { method: "PATCH", body });
      const n = (j.changed || []).length;
      toast.ok("Company details saved", n ? `${n} field${n === 1 ? "" : "s"} updated` : "Nothing had changed");
      setTouched({});
      setServerErr("");
      q.reload();
      onboardingChanged(); // the Getting started steps re-read the row
    } catch (e) {
      setServerErr(e.message);
      toast.bad("Could not save", e.message);
    } finally { setBusy(false); }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Company details</h1>
          <div className="sub">Legal name, registrations, registered address, bank account and contacts{company?.name ? ` for ${company.name}` : ""}.</div>
        </div>
      </div>

      <div className="callout callout--brand cd-note" role="note">
        <Icon name="info" size={16} />
        <div>
          <b>These details print on your invoices, duty slips, logbooks and bank statements. Check them carefully.</b>
          {q.data && !canEdit && <div className="cd-note__ro">Ask an admin to change these.</div>}
        </div>
      </div>

      {q.error && !q.data && <div className="error-note">{q.error}</div>}
      {q.loading && !q.data && <div className="loading-row"><span className="spinner" />Reading your company details…</div>}

      {company && f && (
        <div className="cd-layout">
          <div className="cd-main">
            {SECTIONS.map((sec) => (
              <section key={sec.key} className="card cd-card" aria-labelledby={`cd-${sec.key}`}>
                <div className="cd-card__head">
                  <span className="cd-card__ic"><Icon name={sec.icon} size={16} /></span>
                  <div>
                    <h3 id={`cd-${sec.key}`}>{sec.title}</h3>
                    <div className="sub">{sec.sub}</div>
                  </div>
                </div>

                {sec.key === "legal" && (
                  <div className="cd-account">
                    <div className="field-ro">
                      <label>Account name</label>
                      <div className="field-ro__v">{company.name}</div>
                    </div>
                    <div className="field-hint">The name of your ZeniaFleets account, shown in the console. It is set when the account is created; ask ZeniaFleets support to rename it. The legal name below is what prints on documents.</div>
                  </div>
                )}

                {canEdit ? (
                  <div className="cd-grid">
                    {sec.fields.map((fld) => {
                      const err = touched[fld.k] ? errs[fld.k] : "";
                      const id = `cd-f-${fld.k}`;
                      return (
                        <div key={fld.k} className={`cd-field${fld.wide ? " cd-wide" : ""}${err ? " is-bad" : ""}`}>
                          <label className="field" htmlFor={id}>{fld.label}</label>
                          <input
                            id={id}
                            className={`input${fld.mono ? " mono" : ""}`}
                            type={fld.type || "text"}
                            inputMode={fld.inputMode}
                            value={f[fld.k]}
                            placeholder={fld.placeholder || ""}
                            maxLength={fld.max}
                            spellCheck={false}
                            autoComplete="off"
                            aria-invalid={!!err}
                            aria-describedby={err ? `${id}-err` : undefined}
                            onChange={(e) => set(fld, e.target.value)}
                            onBlur={() => touch(fld.k)}
                          />
                          {err
                            ? <div className="fieldwarn" id={`${id}-err`} role="alert">{err}</div>
                            : <FieldHint fld={fld} f={f} panFromGstin={panFromGstin} stateCode={stateCodeFromGstin} onUsePan={() => { setF((cur) => ({ ...cur, pan: panFromGstin })); touch("pan"); }} />}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="cd-ro">
                    {sec.fields.map((fld) => (
                      <div key={fld.k} className={`field-ro${fld.wide ? " cd-wide" : ""}`}>
                        <label>{fld.label}</label>
                        <div className={`field-ro__v${fld.mono ? " mono" : ""}${f[fld.k] ? "" : " is-empty"}`}>{f[fld.k] || "Not set"}</div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            ))}
          </div>

          <aside className="cd-side">
            <PrintPreview f={f} name={company.name} />
          </aside>
        </div>
      )}

      {canEdit && f && dirty && (
        <div className="savebar cd-savebar">
          <span className="savebar__msg">
            <Icon name="alertCircle" size={14} style={{ color: "var(--warn)", verticalAlign: -2, marginRight: 6 }} />
            Unsaved changes{errCount ? `. Fix ${errCount} field${errCount === 1 ? "" : "s"} first` : ""}
            {serverErr && <span className="cd-savebar__err"> {serverErr}</span>}
          </span>
          <div className="u-flex">
            <button type="button" className="btn" disabled={busy} onClick={discard}>Discard</button>
            <button type="button" className="btn primary" disabled={busy || errCount > 0} onClick={save}>{busy ? "Saving…" : "Save company details"}</button>
          </div>
        </div>
      )}
    </>
  );
}

/** The helper line under a field: the static hint, plus the GSTIN-derived facts. */
function FieldHint({ fld, f, panFromGstin, stateCode, onUsePan }) {
  if (fld.k === "gstin" && stateCode) {
    return <div className="field-hint">GST state code {stateCode}, read from your GSTIN. {f.pan ? "" : fld.hint}</div>;
  }
  if (fld.k === "pan" && panFromGstin && f.pan !== panFromGstin) {
    return (
      <div className="field-hint">
        Your GSTIN carries the PAN {panFromGstin}.{" "}
        <button type="button" className="cd-linkbtn" onClick={onUsePan}>Use it</button>
      </div>
    );
  }
  return fld.hint ? <div className="field-hint">{fld.hint}</div> : null;
}

/**
 * How the letterhead block prints (services/letterhead.js): legal name, the
 * address lines, city state pincode, GSTIN, phone, then the bank block from
 * invoice-doc.js. Reads the draft, so the admin sees the effect before saving.
 */
function PrintPreview({ f, name }) {
  const v = (k) => String(f[k] || "").trim();
  const lines = [
    v("address_line1"), v("address_line2"),
    [v("city"), v("state"), v("pincode")].filter(Boolean).join(" "),
    v("gstin") ? `GSTIN ${v("gstin")}` : "",
    v("pan") ? `PAN ${v("pan")}` : "",
    v("billing_phone") ? `Phone ${v("billing_phone")}` : "",
  ].filter(Boolean);
  const missing = [
    !v("legal_name") && "legal name", !v("address_line1") && "address", !v("state") && "state",
    !v("gstin") && "GSTIN", !v("bank_account_no") && "bank account",
  ].filter(Boolean);
  return (
    <div className="card cd-preview" aria-label="How it prints">
      <div className="cd-preview__title">How it prints</div>
      <div className="cd-paper">
        <div className="cd-paper__name">{v("legal_name") || name || "Your legal name"}</div>
        {lines.length ? lines.map((l, i) => <div key={i} className="cd-paper__line">{l}</div>) : <div className="cd-paper__line is-empty">Registered address</div>}
        {v("bank_account_no") && (
          <div className="cd-paper__bank">
            <div className="cd-paper__bank-h">Bank details</div>
            {v("bank_account_name") && <div>{v("bank_account_name")}</div>}
            <div>Account no {v("bank_account_no")}</div>
            <div>{[v("bank_name"), v("bank_branch")].filter(Boolean).join(", ")}</div>
            {v("bank_ifsc") && <div>IFSC {v("bank_ifsc")}</div>}
          </div>
        )}
      </div>
      {missing.length
        ? <div className="cd-preview__gap"><Icon name="alertCircle" size={13} /> Still missing: {missing.join(", ")}.</div>
        : <div className="cd-preview__ok"><Icon name="checkSmall" size={13} /> Everything a tax invoice needs is here.</div>}
    </div>
  );
}
