import React, { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, openDoc } from "../../api.js";
import { useAsync, SearchSelect } from "../../components/bits.jsx";
import { GovKpis, GovHead, GovCard, GovTable, Pill, Tabs, InfoGrid, inr, inrShort, dmy } from "./govui.jsx";
import DocPack from "../../components/DocPack.jsx";
import "./lineform.css";
import ContractReports from "./ContractReports.jsx";

// The pickers list the vendors, cabs and drivers already on government work;
// typing searches the full masters on the server (thousands of imported rows
// stay there instead of being sent to the browser).
const lookup = (kind) => async (q) => (await api(`/gov/lookup?kind=${kind}&q=${encodeURIComponent(q)}`)).results || [];
const vendorSearch = async (q) => (await lookup("vendor")(q))
  .map((v) => ({ label: v.name, sub: v.default_vehicle || v.sub || (v.is_driver ? "vendor cum driver" : ""), id: v.id, default_vehicle: v.default_vehicle || null }));
const vehicleSearch = async (q) => (await lookup("vehicle")(q)).map((x) => ({ label: x.reg, sub: x.cls || "", id: x.id }));
const driverSearch = async (q) => (await lookup("driver")(q)).map((d) => ({ label: d.name, sub: d.sub || "", id: d.id }));

export default function GovContracts() {
  const { id } = useParams();
  return id ? <ContractDetail id={id} /> : <ContractList />;
}

function ContractList() {
  const nav = useNavigate();
  const [tab, setTab] = useState("Running");
  const [adding, setAdding] = useState(false);
  const { loading, data, error, reload } = useAsync(() => api(`/gov/contracts?tab=${encodeURIComponent(tab)}`), [tab]);

  return (
    <div className="gov">
      <GovHead
        crumb="Government Contracts › Contract Management"
        title="Contract Management"
        hint="the register of every government contract. Open one to see and record everything about it: its money (Cycles & money), terms, fleet, vendors, documents and security."
        sub="GeM contract register: keyed by GEMC number · the billing cycle drives the billing engine"
        actions={<button className="btn" onClick={() => setAdding(true)}>+ New contract</button>}
      />
      {adding && (
        <NewContract
          departments={data?.departmentOptions || []}
          vendors={data?.vendorOptions || []}
          onDone={(id) => { setAdding(false); reload(); if (id) nav(`/gov/contracts/${id}`); }}
          onClose={() => setAdding(false)}
        />
      )}
      {data && <Tabs items={data.tabs} value={tab} onPick={setTab} />}
      {error && <div className="error-note">{error}</div>}
      {loading ? <div className="empty">Loading contracts…</div> : (
        <GovCard title="GeM contract register" sub="Click a row to open the contract, its fleet, bills and security">
          <GovTable
            cols={["GEMC No.", "Department", "Vehicles · KM", { label: "Monthly rate", num: true }, "Cycle", "Start to End", "Vendor", { label: "Billed / Received", num: true }, "Status"]}
            rows={data.contracts.map((c) => ({
              __row: c.id,
              cells: [
                <span className="mono">{c.gemc_no}</span>,
                <b>{c.department}</b>,
                `${c.vehicle_spec || "-"} · ${(c.km_included || 0).toLocaleString("en-IN")} km`,
                inr(c.monthly_rate),
                <span className="mono">{c.billing_cycle}</span>,
                <>
                  {dmy(c.start_date)} to {dmy(c.end_date)}
                  {c.endsInDays != null && c.endsInDays >= 0 && c.endsInDays <= 60 && <div className="gwarn">ends in {c.endsInDays}d</div>}
                </>,
                c.vendor,
                <>
                  {inrShort(c.billed_amount)} / {inrShort(c.received_amount)}
                  <div className="gmuted">{c.collectedPct}% collected</div>
                </>,
                <Pill>{c.status}</Pill>,
              ],
            }))}
            onRow={(rid) => nav(`/gov/contracts/${rid}`)}
            empty="No contracts in this tab."
          />
        </GovCard>
      )}
    </div>
  );
}

/**
 * The full particulars in one form: number, department, city, vehicles, rate,
 * cycle, tenure, vendor. Creating lands on the new contract's detail page,
 * where the document pack, fleet, bills and the money trail all live.
 */
function NewContract({ departments, vendors, onDone, onClose }) {
  const [v, setV] = useState({
    gemc_no: "", department_search: "", department_name: "", city: "",
    vehicle_spec: "", km_included: "", monthly_rate: "", billing_cycle: "",
    cycle_day: "", start_date: "", end_date: "", vendor_id: "", vendor_name: "", status: "Running",
    allow_similar_department: false, // QA-2026-11b: only after the API has named a near-identical department
  });
  const [newDept, setNewDept] = useState(false); // the small +Add flips search ↔ new-name
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });

  const save = async () => {
    setBusy(true); setErr("");
    try {
      const picked = !newDept
        ? departments.find((d) => d.label === v.department_search.trim())
        : null;
      const body = {
        ...v,
        customer_id: picked ? picked.id : null,
        // typed-but-not-matched in search mode also creates it: what you typed is what you meant
        department_name: newDept
          ? v.department_name
          : (!picked && v.department_search.trim() ? v.department_search.trim() : null),
        vendor_id: v.vendor_id ? Number(v.vendor_id) : null,
      };
      delete body.vendor_name;
      const r = await api("/gov/contracts", { method: "POST", body });
      onDone(r.contract?.id);
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <div className="gmodal-wrap" onClick={onClose}>
      <div className="gmodal" style={{ width: "min(860px, 96vw)" }} onClick={(e) => e.stopPropagation()}>
        <h2>New contract</h2>
        <div className="gmodal__sub">
          The register entry with its full particulars: the GeM PDF and the rest of the document pack attach on the contract page after it exists
        </div>
        <div className="gmodal__label">Contract</div>
        <div className="gform">
          <label>GEMC / work-order no.<input className="input mono" placeholder="GEMC-511687…" value={v.gemc_no} onChange={set("gemc_no")} /></label>
          <label>Status
            <select className="input" value={v.status} onChange={set("status")}>
              <option>Running</option><option>Pending Approval</option><option>Completed</option>
            </select>
          </label>
          <label>Department
            <span style={{ display: "flex", gap: 6 }}>
              {!newDept ? (
                <SearchSelect value={v.department_search} onChange={(val) => setV({ ...v, department_search: val })}
                  placeholder="Search department…" options={departments.map((d) => ({ label: d.label }))} />
              ) : (
                <input className="input" placeholder="New department name" style={{ flex: 1 }}
                  value={v.department_name} onChange={set("department_name")} autoFocus />
              )}
              <button type="button" className="btn ghost small" style={{ whiteSpace: "nowrap" }}
                title={newDept ? "Back to searching existing departments" : "Add a department that is not in the list"}
                onClick={() => setNewDept(!newDept)}>
                {newDept ? "Search" : "+ Add"}
              </button>
            </span>
          </label>
          <label>City<input className="input" value={v.city} onChange={set("city")} /></label>
          <label>Vendor (can change over time)
            <SearchSelect value={v.vendor_name} placeholder="Search vendors… (leave empty for none yet)"
              options={vendors.map((x) => ({ label: x.name, id: x.id }))}
              search={vendorSearch}
              onChange={(val) => setV((st) => ({ ...st, vendor_name: val, vendor_id: "" }))}
              onPick={(o) => setV((st) => ({ ...st, vendor_name: o.label, vendor_id: o.id || "" }))} />
          </label>
        </div>
        <div className="gmodal__label" style={{ marginTop: 12 }}>Vehicles & money</div>
        <div className="gform">
          <label>Vehicle spec<input className="input" placeholder="SUV ×2" value={v.vehicle_spec} onChange={set("vehicle_spec")} /></label>
          <label>KM included / month<input className="input" type="number" value={v.km_included} onChange={set("km_included")} /></label>
          <label>Monthly rate (₹)<input className="input" type="number" value={v.monthly_rate} onChange={set("monthly_rate")} /></label>
          <label>Billing cycle<input className="input" placeholder='e.g. "20th to 20th" or "24 MONTHS"' value={v.billing_cycle} onChange={set("billing_cycle")} /></label>
          <label>Cycle day<input className="input" type="number" placeholder="e.g. 20" value={v.cycle_day} onChange={set("cycle_day")} /></label>
        </div>
        <div className="gmodal__label" style={{ marginTop: 12 }}>Tenure</div>
        <div className="gform">
          <label>Start<input className="input" type="date" value={v.start_date} onChange={set("start_date")} /></label>
          <label>End<input className="input" type="date" value={v.end_date} onChange={set("end_date")} /></label>
        </div>
        {err && <div className="error-note" style={{ marginTop: 8 }}>{err}</div>}
        {/* QA-2026-11b: shown once the API has named a department with nearly the same name */}
        {(/nearly the same name/i.test(err) || v.allow_similar_department) && (
          <label className="gmuted" style={{ fontSize: 12, display: "block", marginTop: 6 }}>
            <input type="checkbox" checked={v.allow_similar_department} onChange={(e) => setV({ ...v, allow_similar_department: e.target.checked })} /> add as a separate department (it is a different office)
          </label>
        )}
        <div className="gmodal__foot">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy || !v.gemc_no.trim()} onClick={save}>
            {busy ? "Creating…" : "Create & open the contract"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ContractDetail({ id }) {
  const nav = useNavigate();
  const { loading, data, error, reload } = useAsync(() => api(`/gov/contracts/${id}`), [id]);
  const [lineModal, setLineModal] = useState(null);
  const [bgModal, setBgModal] = useState(null); // {line} | {split_of} | {} for new
  if (loading) return <div className="empty">Loading contract…</div>;
  if (error) return <div className="error-note">{error}</div>;
  // docSlots is no longer read from here: DocPack pulls the contract checklist
  // (and its expiry rules) from /docs/catalog, so there is one list, not two.
  const { contract: c, vehicles, bills, bgs, zoho = [], raised = [], payments = [], money,
    vendorLedger = [], vendorStints = [], vendorOptions = [], exposure = null, securityDocs = [],
    vehicleOptions = [], driverOptions = [] } = data;

  return (
    <div className="gov">
      <GovHead
        crumb="Government Contracts › Contract Management › Detail"
        title={c.name || c.gemc_no}
        hint="everything about this one contract. Record invoices, receipts and payouts in Cycles & money just below: that is the only place its money is kept. The two sections at the bottom are reference copies and start closed."
        sub={`${c.department} · ${c.city || "-"}`}
        onBack={() => nav("/gov/contracts")}
        actions={<Pill>{c.status}</Pill>}
      />

      <ContractNameEdit c={c} onSaved={reload} />

      <GovKpis items={[
        { label: "Monthly rate", val: c.monthly_rate, money: true, sub: `${c.vehicle_spec} · ${(c.km_included || 0).toLocaleString("en-IN")} km` },
        { label: "Billed to date", val: c.billed_amount, money: true, sub: c.billing_cycle ? `cycle ${c.billing_cycle}` : "billing cycle not set" },
        { label: "Received", val: c.received_amount, money: true, sub: `${c.collectedPct}% collected` },
        { label: "Outstanding", val: c.outstanding, money: true, sub: `vendor: ${c.vendor}` },
      ]} />

      <ContractMoney contractId={c.id} />

      <ContractTerms contractId={c.id} />

      <ContractReports contractId={c.id} contract={c} />

      <div className="ggrid-2">
        <GovCard title="Contract particulars">
          <InfoGrid items={[
            { k: "GEMC No.", v: c.gemc_no, mono: true },
            { k: "Department", v: c.department },
            { k: "GSTIN", v: c.gstin || "-", mono: true },
            { k: "Signing officer", v: c.officer },
            { k: "Vehicles", v: `${c.vehicle_spec} · ${(c.km_included || 0).toLocaleString("en-IN")} km` },
            { k: "Billing cycle", v: c.billing_cycle, mono: true },
            { k: "Tenure", v: `${dmy(c.start_date)} to ${dmy(c.end_date)}` },
            { k: "Vendor", v: c.vendor },
          ]} />
        </GovCard>

        <GovCard title="Contract document pack" sub="PDF / DOC / XLS / JPG ≤ 10 MB each · drop a file on a slot or click Upload">
          <div style={{ padding: "0 18px 16px" }}>
            <DocPack ownerType="gov_contract" ownerId={c.id} freeform />
          </div>
          <div style={{ padding: "0 18px 6px", display: "flex", alignItems: "center", gap: 10 }}>
            <span className="gmuted">Performance security · BG / FDR lodged against this contract</span>
            <button className="btn ghost small" style={{ marginLeft: "auto" }} onClick={() => setBgModal({})}>+ Lodge BG / FDR</button>
          </div>
          <GovTable
            cols={["BG / FD no.", "Bank · branch", "For", { label: "Amount", num: true }, { label: "Interest", num: true }, "Expiry", "Copy", "Status", ""]}
            rows={bgs.map((b) => ({
              cells: [
                <>
                  <span className="mono">{b.bg_no || b.fdr_no || "-"}</span>
                  <div className="gmuted">{b.bg_type}{b.fdr_no && b.bg_no ? ` · FDR ${b.fdr_no}` : ""}</div>
                </>,
                <>{b.bank || "-"}<div className="gmuted">{b.branch || ""}</div></>,
                b.bg_for || <span className="gmuted">-</span>,
                <>{inr(b.amount)}{Number(b.pct_of_contract) > 0
                  ? <div className="gmuted">{b.pct_of_contract}% of contract</div>
                  : <div className="gmuted">contract value not set</div>}</>,
                b.interest_rate ? <>{b.interest_rate}%<div className="gmuted">{inr((Number(b.amount) || 0) * Number(b.interest_rate) / 100)}/yr</div></> : <span className="gmuted">-</span>,
                b.released_on
                  ? <span className="gmuted">released {dmy(b.released_on)}</span>
                  : b.expiry_date
                    ? <>{dmy(b.expiry_date)}{b.expiryDays != null && b.expiryDays <= 90 && <div className={b.expiryDays < 0 ? "gbad" : "gwarn"}>{b.expiryDays < 0 ? "expired" : `${b.expiryDays}d left`}</div>}
                        {b.claim_last_date && <div className="gmuted">claim to {dmy(b.claim_last_date)}</div>}</>
                    : "-",
                b.copy
                  ? <button className="glink" onClick={() => openDoc(b.copy.id)}>open ↗</button>
                  : <span className="gmuted">not attached</span>,
                <Pill>{b.computedStatus}</Pill>,
                <span style={{ whiteSpace: "nowrap" }}>
                  <button className="btn ghost small" onClick={() => setBgModal({ bg: b })}>Edit</button>
                  {!b.released_on && (
                    <button className="btn ghost small" style={{ marginLeft: 6 }}
                      onClick={async () => {
                        if (!window.confirm(`Mark ${b.bg_no || b.fdr_no} released? The money comes back to us and it stops being tracked for expiry.`)) return;
                        await api(`/gov/contracts/${c.id}/bg/${b.id}`, { method: "PATCH", body: { released_on: new Date().toISOString().slice(0, 10) } });
                        reload();
                      }}>Released</button>
                  )}
                </span>,
              ],
            }))}
            empty={securityDocs.length
              ? `No security recorded: ${securityDocs.length} BG/FDR copy on file. Lodge it so expiry is tracked.`
              : "No security lodged."}
          />
        </GovCard>
      </div>

      <GovCard title="Fleet on this contract" sub="Compliance computed from each vehicle's statutory dates">
        <GovTable
          cols={["Vehicle", "Class · Model", "Ownership", { label: "KM limit", num: true }, "Compliance"]}
          rows={vehicles.map((v) => ({
            cells: [
              <span className="mono">{v.registration_number}</span>,
              `${v.vehicle_class} · ${v.brand_model}`,
              v.ownership === "own" ? "Own" : "Vendor",
              (v.km_limit || 0).toLocaleString("en-IN"),
              <span className={`g${v.compliance.state}`}>{v.compliance.note}</span>,
            ],
          }))}
          empty="No vehicles mapped to this contract."
        />
      </GovCard>

      <GovCard
        title="Vendors on this contract"
        sub="Cabs change hands over a contract's life · these totals are from the old payment sheet (archive); payouts recorded since then are in Cycles & money"
      >
        <GovTable
          cols={["Vendor / driver", "Vehicle(s)", "Seen (first to last)", { label: "Lines", num: true }, { label: "Agreed Σ", num: true }, { label: "Paid Σ", num: true }, { label: "TDS", num: true }, "Bank ✓"]}
          rows={vendorLedger.map((v) => ({
            cells: [
              <b>{v.name}</b>,
              <span className="mono">{v.vehicles.join(", ") || "-"}</span>,
              v.first ? `${dmy(v.first)} to ${dmy(v.last)}` : "-",
              v.lines,
              inr(v.agreed),
              inr(v.paid),
              inr(v.tds),
              v.verified ? <span className="gok">{v.verified} payouts</span> : <span className="gmuted">-</span>,
            ],
          }))}
          empty="No vendor has been paid on this contract yet."
        />
        <VendorStints contractId={c.id} stints={vendorStints} options={vendorOptions} vehicles={vehicleOptions} onChange={reload} />
      </GovCard>

      {/* QA-2026-11b: these are other records of the SAME invoices already listed in Cycles &
          money (the document raised in Invoices, its Zoho mirror, its bill pack). They are kept
          for cross-checking, labelled as reference and closed until asked for, so the page no
          longer shows each invoice three times. */}
      <GovCard title="Reference: other records of the same invoices" sub="The invoice documents, the Zoho mirror and the bill packs for this contract · not a second set of money: every invoice here is already counted once in Cycles & money above">
        <details>
          <summary style={{ cursor: "pointer", padding: "8px 18px", fontSize: 13 }}>Show {raised.length} invoice document(s), {zoho.length} Zoho mirror row(s), {bills.length} bill pack(s)</summary>
          {!!raised.length && (
            <>
              <div style={{ padding: "10px 18px 6px" }} className="gmuted">Raised in Invoices</div>
              <GovTable
                cols={["Invoice", "Date", "Period", { label: "Total", num: true }, "Status"]}
                rows={raised.map((r) => ({
                  cells: [
                    <a className="mono" href={`/invoices/${r.id}`} onClick={(e) => { e.preventDefault(); nav(`/invoices/${r.id}`); }}>{r.invoice_no || "Draft"}</a>,
                    dmy(r.invoice_date),
                    r.period_label || "-",
                    <>
                      {inr(r.total)}
                      {r.balance > 0 && !["draft", "proforma", "cancelled", "credit_note", "debit_note"].includes(r.status) && <div className="gwarn">{inr(r.balance)} unpaid</div>}
                    </>,
                    <Pill>{r.status.replace(/_/g, " ")}</Pill>,
                  ],
                }))}
                empty=""
              />
              <div style={{ padding: "10px 18px 6px" }} className="gmuted">Accounting book (Zoho)</div>
            </>
          )}
          <GovTable
            cols={["Invoice", "Date", "Period", { label: "Total", num: true }, "Status"]}
            rows={zoho.map((z) => ({
              cells: [
                <span className="mono">{z.invoice_number}</span>,
                dmy(z.date),
                z.period_start ? `${dmy(z.period_start)} to ${dmy(z.period_end)}` : "-",
                <>
                  {inr(z.total)}
                  {z.balance > 0 && <div className="gwarn">{inr(z.balance)} unpaid</div>}
                </>,
                <Pill>{z.status}</Pill>,
              ],
            }))}
            empty="No invoice in the book carries this contract number."
          />
          {!!bills.length && (
            <>
              <div style={{ padding: "10px 18px 6px" }} className="gmuted">Zenia billing runs</div>
              <GovTable
                cols={["Bill no.", "Period", { label: "Amount", num: true }, "Status"]}
                rows={bills.map((b) => ({
                  cells: [
                    <span className="mono">{b.bill_no}</span>,
                    `${dmy(b.period_from)} to ${dmy(b.period_to)}`,
                    inr(b.amount),
                    <Pill>{b.status}</Pill>,
                  ],
                }))}
                empty=""
              />
            </>
          )}
        </details>
        </GovCard>

      {exposure && (exposure.invested > 0 || exposure.held > 0 || exposure.cycles.length > 0) && (
        <GovCard
          title="Investment & exposure: whose money is on the road"
          sub="Paid to the vendor before the department paid us is OUR money at risk; received before the vendor was paid is the client's money we still owe onward"
        >
          <div className="gexp">
            <div className="gexp__tile gexp__tile--out">
              <span>Our money invested</span>
              <b>{inr(exposure.invested)}</b>
              <small>{exposure.unbacked.length} payout line(s) with nothing received against them</small>
            </div>
            <div className="gexp__tile gexp__tile--in">
              <span>Client money held</span>
              <b>{inr(exposure.held)}</b>
              <small>received but not yet passed to the vendor</small>
            </div>
          </div>
          <GovTable
            cols={["Cycle", { label: "Paid out", num: true }, { label: "Received", num: true }, { label: "Invested", num: true }, { label: "Held", num: true }, "Payout dates", { label: "Lines", num: true }]}
            rows={exposure.cycles.map((e) => ({
              cells: [
                <b>{e.cycle}</b>,
                inr(e.paid_out),
                inr(e.received),
                e.invested > 0 ? <span className="gwarn">{inr(e.invested)}</span> : <span className="gmuted">-</span>,
                e.held > 0 ? <span className="gok">{inr(e.held)}</span> : <span className="gmuted">-</span>,
                e.first_paid_on
                  ? <span className="mono">{dmy(e.first_paid_on)}{e.last_paid_on && e.last_paid_on !== e.first_paid_on ? ` to ${dmy(e.last_paid_on)}` : ""}</span>
                  : <span className="gmuted">not dated</span>,
                e.lines,
              ],
            }))}
            empty="No dated money movement yet."
          />
          {exposure.unbacked.length > 0 && (
            <>
              <div className="gmodal__label" style={{ padding: "4px 18px 0" }}>
                Paid out with nothing received: {exposure.unbacked.length} line(s)
              </div>
              <GovTable
                cols={["Driver · Vehicle", { label: "Paid", num: true }, "Paid on", "Cycle", "Invoice"]}
                rows={exposure.unbacked.map((u) => ({
                  cells: [
                    <>{u.driver_name || "-"}<div className="gmuted mono">{u.vehicle_no || ""}</div></>,
                    inr(u.driver_payment),
                    u.driver_paid_on ? dmy(u.driver_paid_on) : <span className="gmuted">not dated</span>,
                    u.pay_month || <span className="gmuted">-</span>,
                    u.invoice_no ? <span className="mono">{u.invoice_no}</span> : <span className="gwarn">not invoiced</span>,
                  ],
                }))}
              />
            </>
          )}
        </GovCard>
      )}

      {/* QA-2026-11b: the archive, labelled and closed. Its lines were copied once into Cycles &
          money; a line added here does not reach any live total, so the button says what it is for. */}
      <GovCard
        title="Archive: old payment sheet for this contract (read only reference)"
        sub="The accountant's sheet as imported · it is not used in any total · new invoices, receipts and payouts go in Cycles & money at the top of this page"
      >
        <details>
          <summary style={{ cursor: "pointer", padding: "8px 18px", fontSize: 13 }}>Show the {payments.length} sheet line(s)</summary>
        <div style={{ padding: "0 18px 10px", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <button className="btn ghost small" onClick={() => setLineModal({})}>+ Add a line to the archive sheet</button>
          <span className="gmuted" style={{ fontSize: 12 }}>Only to complete the old sheet. It will not change Billed, Received or Paid out.</span>
        </div>
        <GovTable
          cols={["Invoice", { label: "Invoiced", num: true }, { label: "TDS by buyer", num: true }, { label: "Received", num: true }, "Received on", "Driver · Vehicle", { label: "Agreed", num: true }, { label: "Paid out", num: true }, { label: "TDS from vendor", num: true }, "Paid on", "Cycle", { label: "Margin", num: true }, "Verified", ""]}
          rows={payments.map((l) => ({
            cells: [
              l.is_continuation
                ? <span className="gmuted">↳ {l.pay_kind === "advance" ? "advance" : l.pay_kind === "part" ? "part payment" : "split"}</span>
                : <>
                    <span className="mono">{l.invoice_no || "-"}</span>
                    <div className="gmuted">{dmy(l.invoice_date)}{l.pay_kind === "advance" ? " · advance" : ""}</div>
                  </>,
              l.invoice_amount != null ? inr(l.invoice_amount) : "-",
              l.tds_deduction != null ? inr(l.tds_deduction) : "-",
              l.payment_received != null ? inr(l.payment_received) : "-",
              dmy(l.payment_received_on) || "-",
              <>
                {l.driver_name || "-"}
                <div className="gmuted mono">{l.vehicle_no || ""}</div>
              </>,
              <>
                {l.agreement_amount != null ? inr(l.agreement_amount) : "-"}
                {/* the agreed figure belongs to the signed agreement: shown
                    with a link to it, and flagged when the line disagrees */}
                {l.agreement_doc && (
                  <div className="gmuted">
                    <button className="glink" onClick={(e) => { e.stopPropagation(); openDoc(l.agreement_doc.id); }}>per agreement ↗</button>
                  </div>
                )}
                {l.agreed_matches === false && (
                  <div className="gbad">agreement says {inr(l.agreed_per_agreement)}</div>
                )}
              </>,
              <>
                {l.driver_payment != null ? inr(l.driver_payment) : "-"}
                {l.penalty > 0 && <div className="gwarn">penalty {inr(l.penalty)}</div>}
              </>,
              <>
                {l.tds_pay > 0 ? inr(l.tds_pay) : "-"}
                {(l.tds_gst > 0 || l.tds_it > 0) && (
                  <div className="gmuted">GST {inr(l.tds_gst || 0)} · IT {inr(l.tds_it || 0)}</div>
                )}
              </>,
              l.driver_paid_on ? dmy(l.driver_paid_on) : <span className="gmuted">-</span>,
              l.pay_month || <span className="gmuted">-</span>,
              l.margin == null
                ? <span className="gmuted">-</span>
                : <>
                    <span className={l.margin < 0 ? "gbad" : "gok"}>{inr(l.margin)}</span>
                    {l.margin_covers > 1 && <div className="gmuted">over {l.margin_covers} payouts</div>}
                  </>,
              <>
                {l.receipt_txn_id ? <div className="gok">✓ receipt</div> : null}
                {l.payout_id ? <div className="gok">✓ payout</div> : null}
                {!l.receipt_txn_id && !l.payout_id ? <span className="gmuted">-</span> : null}
              </>,
              <span style={{ whiteSpace: "nowrap" }}>
                <button className="btn ghost small" onClick={() => setLineModal({ line: l })}>Edit</button>
                {!l.is_continuation && (
                  <button className="btn ghost small" style={{ marginLeft: 8 }}
                    onClick={() => setLineModal({ split_of: l.id, driver_name: l.driver_name, vehicle_no: l.vehicle_no, agreement_amount: l.agreement_amount })}>
                    + split
                  </button>
                )}
                {l.source_file === "manual" && (
                  <button className="btn ghost small" style={{ marginLeft: 8, color: "var(--bad, #b91c1c)" }}
                    onClick={async () => {
                      if (!window.confirm("Remove this manually added line? Sheet-imported lines can never be removed: only lines added in Zenia.")) return;
                      await api(`/gov/contracts/${c.id}/payments/${l.id}`, { method: "DELETE" });
                      reload();
                    }}>
                    remove
                  </button>
                )}
              </span>,
            ],
          }))}
          empty="No payment lines imported for this contract."
        />
        </details>
      </GovCard>

      {bgModal && (
        <BgForm
          contractId={c.id}
          bg={bgModal.bg}
          docs={securityDocs}
          contractValue={c.contract_value}
          onDone={() => { setBgModal(null); reload(); }}
          onClose={() => setBgModal(null)}
        />
      )}

      {lineModal && (
        <LineForm
          contractId={c.id}
          seed={lineModal}
          zoho={zoho}
          bills={bills}
          drivers={[...new Set([
            ...driverOptions.map((d) => d.name),
            ...vendorOptions.map((v) => v.name),
            ...payments.map((p) => p.driver_name),
          ].filter(Boolean))]}
          vehicles={vehicleOptions}
          stints={vendorStints}
          defaultCabs={Object.fromEntries(vendorOptions.filter((v) => v.default_vehicle).map((v) => [v.name, v.default_vehicle]))}
          agreedByCab={Object.fromEntries(vendorStints.filter((s) => s.vehicle_no && s.agreed_amount != null)
            .map((s) => [String(s.vehicle_no).toUpperCase().replace(/[^A-Z0-9]/g, ""), s.agreed_amount]))}
          onDone={() => { setLineModal(null); reload(); }}
          onClose={() => setLineModal(null)}
        />
      )}
    </div>
  );
}

/** Declared vendor timeline: "from this date to this date, he is with us". */
function VendorStints({ contractId, stints, options, vehicles = [], onChange }) {
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const f = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const save = async () => {
    setBusy(true); setErr("");
    try {
      const picked = options.find((o) => o.name === form.name)
        || (form.picked && form.picked.label === form.name ? { id: form.picked.id } : null);
      const { picked: _p, ...body } = form;
      await api(`/gov/contracts/${contractId}/vendors`, {
        method: "POST",
        body: { ...body, vendor_id: picked ? picked.id : null },
      });
      setForm(null); onChange();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const remove = async (sid) => {
    try { await api(`/gov/contracts/${contractId}/vendors/${sid}`, { method: "DELETE" }); onChange(); }
    catch (e) { setErr(e.message); }
  };

  return (
    <div style={{ padding: "4px 18px 16px" }}>
      <div className="gmodal__label" style={{ margin: "10px 0 6px" }}>
        Declared timeline: paid totals computed from the ledger lines inside each window
      </div>
      {stints.map((s) => (
        <div key={s.id} style={{ display: "flex", gap: 14, alignItems: "baseline", padding: "8px 0", borderTop: "1px solid var(--line, #e5e7eb)", fontSize: 13 }}>
          <b style={{ minWidth: 180 }}>{s.name}</b>
          <span className="mono">{s.vehicle_no || "-"}</span>
          <span>{dmy(s.from_date)} to {s.to_date ? dmy(s.to_date) : <span className="gok">with us</span>}</span>
          <span>paid <b>{inr(s.paid)}</b>{s.tds > 0 ? ` · TDS ${inr(s.tds)}` : ""} <span className="gmuted">({s.lines} lines)</span></span>
          {s.agreed_amount != null && <span>agreed <b>{inr(s.agreed_amount)}</b>/cycle</span>}
          {s.agreement_doc && <button className="glink" onClick={() => openDoc(s.agreement_doc.id)}>agreement ↗</button>}
          {s.note && <span className="gmuted">{s.note}</span>}
          <button className="btn ghost small" style={{ marginLeft: "auto" }} onClick={() => remove(s.id)}>remove</button>
        </div>
      ))}
      {!stints.length && <div className="gmuted" style={{ padding: "6px 0 2px" }}>No stints declared yet: the table above shows what the payment sheet implies.</div>}
      {!form ? (
        <button className="btn ghost small" style={{ marginTop: 10 }} onClick={() => setForm({ name: "", vehicle_no: "", from_date: "", to_date: "", note: "", agreed_amount: "" })}>
          + Add vendor stint
        </button>
      ) : (
        <div style={{ marginTop: 12, padding: 14, background: "var(--wash, #f8fafc)", borderRadius: 12, border: "1px solid var(--line, #e5e7eb)" }}>
          <div className="gform" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
            <label>Vendor (from the master or type)
              {/* his usual cab comes with him: still typeable, because a
                  replacement vehicle is exactly the case worth recording */}
              <SearchSelect value={form.name} onChange={(val) => {
                const picked = options.find((o) => o.name === val);
                setForm({ ...form, name: val, vehicle_no: form.vehicle_no || picked?.default_vehicle || "" });
              }}
                search={vendorSearch}
                onPick={(o) => setForm((st) => ({ ...st, picked: o, name: o.label, vehicle_no: st.vehicle_no || o.default_vehicle || "" }))}
                placeholder="Search vendors…" options={options.map((o) => ({ label: o.name, sub: o.default_vehicle || (o.is_driver ? "vendor cum driver" : "") }))} />
            </label>
            <label>Vehicle no.
              <SearchSelect value={form.vehicle_no} onChange={(val) => setForm({ ...form, vehicle_no: val })}
                search={vehicleSearch}
                placeholder="Search fleet…" options={vehicles.map((x) => ({ label: x.reg, sub: x.cls }))} />
            </label>
            <label>With us from
              <input className="input" type="date" value={form.from_date} onChange={f("from_date")} />
            </label>
            <label>Until (blank = still with us)
              <input className="input" type="date" value={form.to_date} onChange={f("to_date")} />
            </label>
            <label>Agreed amount / cycle (₹)
              {/* the figure the signed agreement fixes: recorded once here so
                  the ledger can flag a line that pays something else */}
              <input className="input" type="number" placeholder="from the signed agreement" value={form.agreed_amount || ""} onChange={f("agreed_amount")} />
            </label>
            <label>Note
              <input className="input" placeholder="e.g. replaced Aniket's cab" value={form.note} onChange={f("note")} />
            </label>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
            <button className="btn ghost small" onClick={() => setForm(null)}>Cancel</button>
            <button className="btn small" disabled={busy || !form.name || !form.from_date} onClick={save}>
              {busy ? "Saving…" : "Save stint"}
            </button>
          </div>
        </div>
      )}
      {err && <div className="error-note" style={{ marginTop: 6 }}>{err}</div>}
    </div>
  );
}

/**
 * One form for every amount on the ledger.
 *
 * The house rules, encoded as prefills (every figure stays editable):
 *  - RECEIVING: the buyer deducts 2% GST TDS + 2% income-tax TDS of the
 *    payment: typing the invoice amount prefills the 4% deduction and the
 *    expected receipt (invoice − deduction).
 *  - PAYING: the vendor's TDS is 1% of the AGREED amount, not of the payment.
 *  - Advance and part payments are first-class: the kind is stored on the
 *    line, and a split payout books under the invoice above it.
 */
const plateKey = (x) => String(x || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const num = (x) => (x === "" || x == null || isNaN(x) ? null : Number(x));

/** A rupee amount field of the ledger form: label, the box with a rupee mark, an optional hint. */
function Money({ label, hint, value, onChange, id }) {
  return (
    <label className="lf-field" htmlFor={id}>
      <span className="lf-label">{label}</span>
      <span className="lf-money"><input id={id} className="input" type="number" inputMode="decimal" value={value} onChange={onChange} /></span>
      {hint && <span className="lf-hint">{hint}</span>}
    </label>
  );
}

function LineForm({ contractId, seed, zoho = [], bills = [], drivers, vehicles, stints = [], defaultCabs = {}, agreedByCab = {}, onDone, onClose }) {
  const editing = seed.line || null;
  const isSplit = !!seed.split_of;

  // The drivers already set on this contract (the vendor timeline), active ones
  // first. Paying one of them is a click, never a search through every driver.
  const today = new Date().toISOString().slice(0, 10);
  const roster = (() => {
    const seen = new Set();
    return stints
      .filter((st) => st.name)
      .map((st) => ({ ...st, active: !st.to_date || st.to_date >= today }))
      .sort((a, b) => (b.active - a.active) || String(b.from_date || "").localeCompare(String(a.from_date || "")))
      .filter((st) => { const k = `${st.name}|${plateKey(st.vehicle_no)}`; if (seen.has(k)) return false; seen.add(k); return true; });
  })();
  // Who drove this vehicle on a date: the stint that covers the date. With a
  // date that no stint covers (a changeover month, an old cab) nothing is
  // guessed: the office picks. Without a date, only a cab exactly one driver
  // has ever had names its driver.
  const stintForVehicle = (veh, date) => {
    const mine = roster.filter((st) => st.vehicle_no && plateKey(st.vehicle_no) === plateKey(veh));
    if (!mine.length) return null;
    if (date) return mine.find((st) => (!st.from_date || st.from_date <= date) && (!st.to_date || st.to_date >= date)) || null;
    return mine.length === 1 ? mine[0] : null;
  };
  const firstActive = roster.filter((st) => st.active);
  const startStint = !editing && !seed.driver_name && firstActive.length === 1 ? firstActive[0] : null;
  const r2 = (n) => Math.round(n * 100) / 100;

  const [v, setV] = useState(() => editing ? {
    invoice_no: editing.invoice_no || "", invoice_date: editing.invoice_date || "",
    invoice_amount: editing.invoice_amount ?? "", tds_deduction: editing.tds_deduction ?? "",
    payment_received: editing.payment_received ?? "", payment_received_on: editing.payment_received_on || "",
    driver_name: editing.driver_name || "", vehicle_no: editing.vehicle_no || "",
    agreement_amount: editing.agreement_amount ?? "", driver_payment: editing.driver_payment ?? "",
    tds_pay: editing.tds_pay ?? "", penalty: editing.penalty ?? "",
    pay_kind: editing.pay_kind || "",
    driver_paid_on: editing.driver_paid_on || "", pay_month: editing.pay_month || "",
  } : {
    invoice_no: "", invoice_date: "", invoice_amount: "", tds_deduction: "",
    payment_received: "", payment_received_on: "",
    driver_name: seed.driver_name || startStint?.name || "",
    vehicle_no: seed.vehicle_no || startStint?.vehicle_no || "",
    driver_paid_on: "", pay_month: "",
    agreement_amount: seed.agreement_amount ?? (startStint?.agreed_amount != null ? Number(startStint.agreed_amount) : ""),
    driver_payment: "",
    tds_pay: startStint?.agreed_amount != null && seed.agreement_amount == null ? r2(startStint.agreed_amount * 0.01) : "",
    penalty: "",
    pay_kind: isSplit ? "part" : "full",
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const onRoster = (name, veh) => roster.some((st) => st.name === name && plateKey(st.vehicle_no) === plateKey(veh));
  const [other, setOther] = useState(() => roster.length === 0 || (!!(editing?.driver_name || seed.driver_name) && !onRoster(editing?.driver_name || seed.driver_name, editing?.vehicle_no || seed.vehicle_no)));

  // Paying a driver from the contract fills who, which cab and the agreed
  // figure; the vendor's TDS is 1% of the agreed amount. Typed figures stay:
  // a TDS the office set by hand (a lower-deduction certificate, say) is kept
  // while the driver is the same one, exactly as pickInvoice and setAgreed do.
  const chooseStint = (st) => setV((old) => {
    const agreed = old.agreement_amount !== "" && old.driver_name === st.name ? old.agreement_amount : (st.agreed_amount != null ? Number(st.agreed_amount) : "");
    const fillTds = old.tds_pay === "" || old.driver_name !== st.name;
    return {
      ...old, driver_name: st.name, vehicle_no: st.vehicle_no || "",
      agreement_amount: agreed,
      tds_pay: fillTds && agreed !== "" && !isNaN(agreed) ? r2(Number(agreed) * 0.01) : old.tds_pay,
    };
  });

  // The buyer's arithmetic, as the money actually moves:
  //   basic (Zoho sub-total, before GST)
  //   - 2% GST TDS on the basic - 2% income-tax TDS on the basic
  //   + 5% GST on the basic
  //   = the credited amount
  // With Zoho we take the REAL basic; on a typed amount we derive it (/1.05).
  const [estimate, setEstimate] = useState(null);
  const applyBasic = (old, gross, basic, derived) => {
    const ded = r2(basic * 0.04);
    setEstimate({ basic: r2(basic), gstTds: r2(basic * 0.02), itTds: r2(basic * 0.02),
      gst: r2(gross - basic), credit: r2(gross - ded), derived });
    return {
      tds_deduction: old.tds_deduction === "" ? ded : old.tds_deduction,
      payment_received: old.payment_received === "" ? r2(gross - ded) : old.payment_received,
    };
  };
  const setInvoiceAmount = (e) => {
    const amt = e.target.value;
    setV((old) => {
      const next = { ...old, invoice_amount: amt };
      if (amt && !isNaN(amt)) Object.assign(next, applyBasic(old, Number(amt), Number(amt) / 1.05, true));
      return next;
    });
  };
  // The connector: pick a Zoho invoice or a local Zenia bill and every client-
  // side field fills itself (real basic, real date, the vehicle Zoho names, the
  // 2%+2%-on-basic deduction and the expected credit). When the vehicle is one
  // of this contract's cabs, its driver and agreed amount fill the payout side.
  const [pick, setPick] = useState("");
  const pickInvoice = (e) => {
    const val = e.target.value;
    setPick(val);
    if (!val) return;
    const [kind, id] = val.split(":");
    setV((old) => {
      let next = old;
      // The date the duty was done, for finding its driver: a GeM invoice is
      // raised after the cycle ends, so its own date can fall in the next
      // driver's time. The Zoho row's billing period (or the Zenia bill's)
      // names the cycle; the invoice date is the fallback.
      let dutyDate = "";
      if (kind === "z") {
        const z = zoho.find((x) => String(x.id) === id);
        if (!z) return old;
        const gross = z.total || 0;
        const basic = z.sub_total || (gross ? gross / 1.05 : 0);
        next = {
          ...old,
          invoice_no: z.invoice_number,
          invoice_date: z.date || "",
          invoice_amount: gross || "",
          vehicle_no: old.vehicle_no || z.vehicle_no || "",
        };
        if (gross) Object.assign(next, applyBasic({ ...old, tds_deduction: "", payment_received: "" }, gross, basic, !z.sub_total));
        dutyDate = String(z.period_end || z.period_start || z.date || "").slice(0, 10);
      } else {
        const b = bills.find((x) => String(x.id) === id);
        if (!b) return old;
        const gross = Number(b.amount) || 0;
        next = { ...old, invoice_no: b.bill_no, invoice_date: b.period_to || "", invoice_amount: gross || "" };
        if (gross) Object.assign(next, applyBasic({ ...old, tds_deduction: "", payment_received: "" }, gross, gross / 1.05, true));
        dutyDate = String(b.period_to || b.period_from || "").slice(0, 10);
      }
      const st = next.vehicle_no ? stintForVehicle(next.vehicle_no, dutyDate) : null;
      // The driver fills only when the office has not chosen one: nobody yet, or
      // a roster driver of this same cab. A name typed off the roster ("someone
      // not on this contract"), or any name while that typing panel is open,
      // is never replaced by the invoiced cab's driver.
      const typedOffRoster = other || (!!old.driver_name && !onRoster(old.driver_name, old.vehicle_no));
      if (st && !typedOffRoster && (!old.driver_name || plateKey(old.vehicle_no) === plateKey(st.vehicle_no))) {
        const agreed = old.agreement_amount !== "" && old.driver_name === st.name ? old.agreement_amount : (st.agreed_amount != null ? Number(st.agreed_amount) : old.agreement_amount);
        next = {
          ...next, driver_name: st.name, vehicle_no: st.vehicle_no || next.vehicle_no,
          agreement_amount: agreed,
          tds_pay: old.tds_pay === "" && agreed !== "" && !isNaN(agreed) ? r2(Number(agreed) * 0.01) : old.tds_pay,
        };
      }
      return next;
    });
  };
  // agreed amount typed: the vendor's TDS is 1% of it
  const setAgreed = (e) => {
    const amt = e.target.value;
    setV((old) => ({
      ...old, agreement_amount: amt,
      tds_pay: old.tds_pay === "" && amt && !isNaN(amt) ? r2(amt * 0.01) : old.tds_pay,
    }));
  };

  const save = async () => {
    setBusy(true); setErr("");
    try {
      if (editing) {
        await api(`/gov/contracts/${contractId}/payments/${editing.id}`, { method: "PATCH", body: v });
      } else {
        await api(`/gov/contracts/${contractId}/payments`, {
          method: "POST", body: { ...v, split_of: seed.split_of || null },
        });
      }
      onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  // The vendor receipt: what is due for the cycle and what this payment leaves.
  const agreedN = num(v.agreement_amount);
  const tdsN = num(v.tds_pay) ?? 0;
  const penaltyN = num(v.penalty) ?? 0;
  const paidN = num(v.driver_payment);
  const netDue = agreedN != null ? r2(agreedN - tdsN - penaltyN) : null;
  const receivedN = num(v.payment_received);
  const selected = roster.find((st) => st.name === v.driver_name && plateKey(st.vehicle_no) === plateKey(v.vehicle_no));

  return (
    <div className="gmodal-wrap" onClick={onClose}>
      <div className={`gmodal lf${isSplit ? " lf--single" : ""}`} onClick={(e) => e.stopPropagation()}>
        <h2>{editing ? "Edit ledger line" : isSplit ? "Add a part payment" : "Add invoice and payment"}</h2>
        <div className="gmodal__sub">
          {isSplit
            ? "Books under the invoice above it. Part and advance payments add up to the vendor's total."
            : "Money in from the department on the left. Money out to the driver or vendor on the right."}
        </div>

        <div className="lf-sides">
          {!isSplit && (
            <section className="lf-side" aria-labelledby="lf-in-h">
              <header className="lf-side__head">
                <span className="lf-side__eyebrow">Money in</span>
                <h3 id="lf-in-h" className="lf-side__title">Invoice to the department</h3>
              </header>
              <div className="lf-side__body">
                <label className="lf-field" htmlFor="lf-pick">
                  <span className="lf-label">Fill from an invoice</span>
                  <select id="lf-pick" className="input" value={pick} onChange={pickInvoice}>
                    <option value="">Choose an invoice, or type the details below</option>
                    {zoho.length > 0 && (
                      <optgroup label="Accounting book · this contract">
                        {zoho.map((z) => (
                          <option key={`z${z.id}`} value={`z:${z.id}`}>
                            {z.invoice_number} · {dmy(z.date)} · ₹{Number(z.total).toLocaleString("en-IN")} · {z.status}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {bills.length > 0 && (
                      <optgroup label="Zenia bills · this contract">
                        {bills.map((b) => (
                          <option key={`b${b.id}`} value={`b:${b.id}`}>
                            {b.bill_no} · {dmy(b.period_from)} to {dmy(b.period_to)} · ₹{Number(b.amount).toLocaleString("en-IN")}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                  <span className="lf-hint">Fills the number, date and amount, and the driver of the invoiced vehicle.</span>
                </label>
                <div className="lf-grid">
                  <label className="lf-field" htmlFor="lf-ino">
                    <span className="lf-label">Invoice no.</span>
                    <input id="lf-ino" className="input" value={v.invoice_no} onChange={set("invoice_no")} />
                  </label>
                  <label className="lf-field" htmlFor="lf-idate">
                    <span className="lf-label">Invoice date</span>
                    <input id="lf-idate" className="input" type="date" value={v.invoice_date} onChange={set("invoice_date")} />
                  </label>
                  <Money id="lf-iamt" label="Invoice amount" hint="Including GST" value={v.invoice_amount} onChange={setInvoiceAmount} />
                  <Money id="lf-itds" label="TDS by department" hint="2% GST + 2% income tax, on the basic" value={v.tds_deduction} onChange={set("tds_deduction")} />
                  <Money id="lf-recv" label="Amount received" value={v.payment_received} onChange={set("payment_received")} />
                  <label className="lf-field" htmlFor="lf-recvon">
                    <span className="lf-label">Received on</span>
                    <input id="lf-recvon" className="input" type="date" value={v.payment_received_on} onChange={set("payment_received_on")} />
                  </label>
                </div>
              </div>
              <div className="lf-receipt" aria-live="polite">
                {estimate ? (
                  <>
                    <div className="lf-row"><span>Basic, before GST{estimate.derived ? " (worked out at 5%)" : ""}</span><span>{inr(estimate.basic)}</span></div>
                    <div className="lf-row"><span>GST 5%</span><span>+ {inr(estimate.gst)}</span></div>
                    <div className="lf-row"><span>GST TDS 2%</span><span>- {inr(estimate.gstTds)}</span></div>
                    <div className="lf-row"><span>Income-tax TDS 2%</span><span>- {inr(estimate.itTds)}</span></div>
                    <div className="lf-row lf-row--total"><span>Expected credit</span><span>{inr(estimate.credit)}</span></div>
                    {receivedN != null && Math.abs(receivedN - estimate.credit) >= 1 && (
                      <div className="lf-row lf-row--note"><span>Received is {receivedN > estimate.credit ? "more" : "less"} by</span><span>{inr(Math.abs(r2(receivedN - estimate.credit)))}</span></div>
                    )}
                  </>
                ) : <p className="lf-empty">Pick an invoice or enter the amount to see the expected credit.</p>}
              </div>
            </section>
          )}

          <section className="lf-side" aria-labelledby="lf-out-h">
            <header className="lf-side__head">
              <span className="lf-side__eyebrow">Money out</span>
              <h3 id="lf-out-h" className="lf-side__title">Payment to the driver or vendor</h3>
            </header>
            <div className="lf-side__body">
              {roster.length > 0 && !other && (
                <div className="lf-field">
                  <span className="lf-label">Paid to</span>
                  <div className="lf-roster" role="radiogroup" aria-label="Drivers on this contract">
                    {roster.map((st) => {
                      const on = st.name === v.driver_name && plateKey(st.vehicle_no) === plateKey(v.vehicle_no);
                      return (
                        <button key={st.id ?? `${st.name}${st.vehicle_no}`} type="button" role="radio" aria-checked={on}
                          className={`lf-pick${on ? " is-on" : ""}${st.active ? "" : " is-past"}`} onClick={() => chooseStint(st)}>
                          <span className="lf-pick__name">{st.name}</span>
                          <span className="lf-pick__meta">
                            {st.vehicle_no || "No vehicle"}
                            {st.agreed_amount != null && <> · {inr(st.agreed_amount)} a cycle</>}
                            {!st.active && st.to_date && <> · until {dmy(st.to_date)}</>}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <button type="button" className="lf-link" onClick={() => setOther(true)}>Someone not on this contract</button>
                </div>
              )}
              {(roster.length === 0 || other) && (
                <>
                  {roster.length === 0 && <p className="lf-hint">No drivers are set on this contract yet. Add them under Vendors on this contract to pick them here in one click.</p>}
                  <div className="lf-grid">
                    <label className="lf-field">
                      <span className="lf-label">Driver or vendor</span>
                      {/* the vehicle he normally runs comes with him: the sheet used
                          to be retyped line by line, and a typo made it unmatchable */}
                      <SearchSelect value={v.driver_name} onChange={(val) => setV({ ...v, driver_name: val, vehicle_no: v.vehicle_no || defaultCabs[val] || "" })}
                        search={async (q) => [...(await driverSearch(q)), ...(await vendorSearch(q))]}
                        onPick={(o) => setV((st) => ({ ...st, driver_name: o.label, vehicle_no: st.vehicle_no || defaultCabs[o.label] || o.default_vehicle || "" }))}
                        placeholder="Search name" options={drivers.map((d) => ({ label: d, sub: defaultCabs[d] || "" }))} />
                    </label>
                    <label className="lf-field">
                      <span className="lf-label">Vehicle no.</span>
                      {/* the agreed figure follows the cab, because that is what the
                          signed agreement is about; typed over only deliberately */}
                      <SearchSelect value={v.vehicle_no} onChange={(val) => {
                        const agreed = agreedByCab[plateKey(val)];
                        setV((st) => ({ ...st, vehicle_no: val, agreement_amount: st.agreement_amount || (agreed ?? "") }));
                      }}
                        search={vehicleSearch}
                        placeholder="Search number" options={vehicles.map((x) => ({ label: x.reg, sub: agreedByCab[plateKey(x.reg)] ? `agreed ${agreedByCab[plateKey(x.reg)]}` : x.cls }))} />
                    </label>
                  </div>
                  {roster.length > 0 && <button type="button" className="lf-link" onClick={() => setOther(false)}>Back to the drivers on this contract</button>}
                </>
              )}

              <div className="lf-grid">
                <Money id="lf-agreed" label="Agreed for the cycle" hint={selected ? "From the contract, change if needed" : undefined} value={v.agreement_amount} onChange={setAgreed} />
                <Money id="lf-tdspay" label="TDS" hint="1% of the agreed amount" value={v.tds_pay} onChange={set("tds_pay")} />
                <Money id="lf-penalty" label="Penalty" value={v.penalty} onChange={set("penalty")} />
                <Money id="lf-paid" label="Amount paid" value={v.driver_payment} onChange={set("driver_payment")} />
                <label className="lf-field" htmlFor="lf-paidon">
                  <span className="lf-label">Paid on</span>
                  <input id="lf-paidon" className="input" type="date" value={v.driver_paid_on} onChange={set("driver_paid_on")} />
                </label>
                <label className="lf-field" htmlFor="lf-cycle">
                  <span className="lf-label">For cycle</span>
                  {/* a payment made in July can be for June: the cycle is a fact
                      about the duty, not about the transfer date */}
                  <input id="lf-cycle" className="input" placeholder="Jun 2026" value={v.pay_month} onChange={set("pay_month")} />
                  <span className="lf-hint">The month the duty was for</span>
                </label>
              </div>
              <div className="lf-field">
                <span className="lf-label" id="lf-kind-l">Payment type</span>
                <div className="lf-seg" role="radiogroup" aria-labelledby="lf-kind-l">
                  {[["full", "Full"], ["part", "Part payment"], ["advance", "Advance"]].map(([k, t]) => (
                    <button key={k} type="button" role="radio" aria-checked={(v.pay_kind || "full") === k} onClick={() => setV({ ...v, pay_kind: k })}>{t}</button>
                  ))}
                </div>
              </div>
            </div>
            <div className="lf-receipt" aria-live="polite">
              {netDue != null ? (
                <>
                  <div className="lf-row"><span>Agreed for the cycle</span><span>{inr(agreedN)}</span></div>
                  <div className="lf-row"><span>TDS</span><span>- {inr(tdsN)}</span></div>
                  {penaltyN > 0 && <div className="lf-row"><span>Penalty</span><span>- {inr(penaltyN)}</span></div>}
                  <div className="lf-row lf-row--total"><span>Net due to {v.driver_name || "the driver"}</span><span>{inr(netDue)}</span></div>
                  {paidN != null && (
                    <>
                      <div className="lf-row"><span>Paid now</span><span>{inr(paidN)}</span></div>
                      <div className="lf-row lf-row--note"><span>{paidN >= netDue ? "Nothing left to pay" : "Still to pay"}</span><span>{paidN >= netDue ? "" : inr(r2(netDue - paidN))}</span></div>
                    </>
                  )}
                </>
              ) : <p className="lf-empty">Pick the driver or enter the agreed amount to see what is due.</p>}
            </div>
          </section>
        </div>

        {err && <div className="error-note" style={{ marginTop: 10 }}>{err}</div>}
        <div className="gmodal__foot">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={save}>{busy ? "Saving…" : editing ? "Save changes" : "Save line"}</button>
        </div>
      </div>
    </div>
  );
}

/**
 * LODGE A BANK GUARANTEE / FDR: from the contract it secures.
 *
 * The percentage of contract value is DERIVED, never typed: it is the check
 * the department itself applies, and a typed percentage that disagrees with
 * the amount is worse than no percentage at all. The copy is chosen from the
 * documents already on this contract rather than uploaded again, so there is
 * one file and the register and the pack agree about it.
 */
function BgForm({ contractId, bg, docs = [], contractValue, onDone, onClose }) {
  const editing = !!bg;
  const [v, setV] = useState(() => ({
    bg_type: bg?.bg_type || "BG",
    bg_no: bg?.bg_no || "",
    fdr_no: bg?.fdr_no || "",
    bank: bg?.bank || "",
    branch: bg?.branch || "",
    amount: bg?.amount ?? "",
    interest_rate: bg?.interest_rate ?? "",
    bg_for: bg?.bg_for || "",
    issued_date: bg?.issued_date || "",
    expiry_date: bg?.expiry_date || "",
    claim_last_date: bg?.claim_last_date || "",
    bg_doc_id: bg?.bg_doc_id || "",
    notes: bg?.notes || "",
  }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });

  const pct = contractValue && Number(v.amount)
    ? Math.round((Number(v.amount) / Number(contractValue)) * 10000) / 100
    : null;
  const interestPa = Number(v.amount) && Number(v.interest_rate)
    ? (Number(v.amount) * Number(v.interest_rate)) / 100
    : null;
  const ready = (v.bg_no || v.fdr_no) && Number(v.amount) > 0;

  const save = async () => {
    setBusy(true); setErr("");
    try {
      const body = { ...v, bg_doc_id: v.bg_doc_id || null };
      if (editing) await api(`/gov/contracts/${contractId}/bg/${bg.id}`, { method: "PATCH", body });
      else await api(`/gov/contracts/${contractId}/bg`, { method: "POST", body });
      onDone();
    } catch (e) { setErr(e.message); setBusy(false); }
  };

  return (
    <div className="gmodal-wrap" onClick={onClose}>
      <div className="gmodal" onClick={(e) => e.stopPropagation()}>
        <h2>{editing ? "Edit performance security" : "Lodge BG / FDR"}</h2>
        <div className="gmodal__sub">Security lodged against this contract: the register tracks its expiry from here</div>
        <div className="gform">
          <label>Type
            <select className="input" value={v.bg_type} onChange={set("bg_type")}>
              <option value="BG">Bank Guarantee</option>
              <option value="FDR">Fixed Deposit Receipt</option>
            </select>
          </label>
          <label>BG number<input className="input mono" placeholder="0165NDDG00003523" value={v.bg_no} onChange={set("bg_no")} /></label>
          <label>FDR number<input className="input mono" placeholder="if lodged as an FDR" value={v.fdr_no} onChange={set("fdr_no")} /></label>
          <label>Bank<input className="input" placeholder="Bank of Baroda" value={v.bank} onChange={set("bank")} /></label>
          <label>Branch<input className="input" value={v.branch} onChange={set("branch")} /></label>
          <label>Amount (₹)<input className="input" type="number" value={v.amount} onChange={set("amount")} /></label>
          <label>Interest rate (% p.a.)<input className="input" type="number" step="0.01" value={v.interest_rate} onChange={set("interest_rate")} /></label>
          <label style={{ gridColumn: "1 / -1" }}>BG for
            <input className="input" placeholder="e.g. performance security · Sr.DSTE/CO/ADI cab hire" value={v.bg_for} onChange={set("bg_for")} />
          </label>
          <label>Issued on<input className="input" type="date" value={v.issued_date} onChange={set("issued_date")} /></label>
          <label>Expires on<input className="input" type="date" value={v.expiry_date} onChange={set("expiry_date")} /></label>
          <label>Claimable until<input className="input" type="date" value={v.claim_last_date} onChange={set("claim_last_date")} /></label>
          <label style={{ gridColumn: "1 / -1" }}>BG / FDR copy
            <select className="input" value={v.bg_doc_id} onChange={set("bg_doc_id")}>
              <option value="">(not attached)</option>
              {docs.map((d) => <option key={d.id} value={d.id}>{d.slot || d.name}</option>)}
            </select>
          </label>
          <label style={{ gridColumn: "1 / -1" }}>Notes<input className="input" value={v.notes} onChange={set("notes")} /></label>
        </div>
        {(pct != null || interestPa != null) && (
          <div className="gnote" style={{ marginTop: 10 }}>
            {pct != null && <>This is <b>{pct}%</b> of the contract value{pct > 5 || pct < 2 ? ": check that against the tender's requirement" : ""}. </>}
            {interestPa != null && <>Earning about <b>₹{Math.round(interestPa).toLocaleString("en-IN")}</b> a year while it is locked up.</>}
          </div>
        )}
        {!docs.length && <div className="gnote gnote--warn">No BG/FDR copy is on this contract yet: upload it in the document pack above and it becomes selectable here.</div>}
        {err && <div className="error-note" style={{ marginTop: 10 }}>{err}</div>}
        <div className="gmodal__foot">
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={!ready || busy} onClick={save}>{busy ? "Saving…" : editing ? "Save changes" : "Lodge security"}</button>
        </div>
      </div>
    </div>
  );
}

/* ================= MONEY SPINE: one cycle = one invoice reconciled to its payouts ================= */
const gnum = (v) => Number(v || 0);
// QA-2026-11: the operator's calendar day (local), not the UTC one toISOString gives
const todayLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const PAY_TYPES = ["salary_advance", "salary", "pf", "core", "penalty"];
const prettyType = (t) => String(t || "").replace(/_/g, " ");

const MKpi = ({ label, v, accent }) => (
  <div style={{ minWidth: 128 }}>
    <div className="gmuted" style={{ fontSize: 10.5, textTransform: "uppercase", letterSpacing: ".05em" }}>{label}</div>
    <div style={{ fontSize: 19, fontWeight: 700, color: accent || "inherit", fontVariantNumeric: "tabular-nums" }}>{v}</div>
  </div>
);
const Lbl = ({ label, children }) => (
  <label style={{ display: "block", fontSize: 11 }}><span className="gmuted" style={{ display: "block", marginBottom: 3 }}>{label}</span>{children}</label>
);

function ContractNameEdit({ c, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(c.name || "");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await api(`/gov/contracts/${c.id}`, { method: "PATCH", body: { name: val.trim() } }); setEditing(false); onSaved && onSaved(); }
    finally { setBusy(false); }
  };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "0 0 14px", flexWrap: "wrap" }}>
      <span className="gmuted" style={{ fontSize: 12 }}>GeM</span>
      <span className="mono" style={{ fontSize: 13 }}>{c.gemc_no}</span>
      <span className="gmuted" style={{ fontSize: 12, marginLeft: 6 }}>Name</span>
      {editing ? (
        <>
          <input className="input" style={{ minWidth: 220 }} autoFocus value={val} placeholder="Contract name"
            onChange={(e) => setVal(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") { setVal(c.name || ""); setEditing(false); } }} />
          <button className="btn small" disabled={busy} onClick={save}>{busy ? "Saving\u2026" : "Save"}</button>
          <button className="btn ghost small" onClick={() => { setVal(c.name || ""); setEditing(false); }}>Cancel</button>
        </>
      ) : (
        <>
          <span style={{ fontSize: 14, fontWeight: 600 }}>{c.name || <span className="gmuted" style={{ fontWeight: 400 }}>not set</span>}</span>
          <button className="btn ghost small" onClick={() => setEditing(true)}>{"\u270e edit name"}</button>
        </>
      )}
    </div>
  );
}

function ContractMoney({ contractId }) {
  const { loading, data, reload } = useAsync(() => api(`/gov/contracts/${contractId}/money`), [contractId]);
  const [open, setOpen] = useState(null);
  const [raising, setRaising] = useState(false);
  const navTo = useNavigate();
  if (loading) return <GovCard title="Cycles & money"><div className="empty" style={{ padding: 16 }}>Loading money…</div></GovCard>;
  const { totals = {}, cycles = [] } = data || {};
  return (
    <GovCard title="Cycles & money" sub="one cycle = its invoices reconciled to its payouts · margin = received − paid · click a row for its invoices and tranches">
      <div style={{ display: "flex", gap: 20, flexWrap: "wrap", padding: "4px 18px 16px" }}>
        <MKpi label="Billed" v={inr(totals.billed)} />
        <MKpi label="Received" v={inr(totals.received)} accent="#15803d" />
        <MKpi label="Paid to drivers" v={inr(totals.paid)} />
        <MKpi label="Margin" v={inr(totals.margin)} accent="#0e7490" />
        <MKpi label="Invested, not yet collected" v={inr(totals.invested_open)} accent="#b45309" />
        <span style={{ marginLeft: "auto", alignSelf: "center", display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn ghost small" onClick={() => setRaising(true)} title="Book an invoice already raised in Zoho or on paper">Record an invoice raised elsewhere</button>
          <button className="btn small" onClick={() => navTo(`/invoices/new?gov_contract=${contractId}`)}>+ Raise invoice</button>
        </span>
      </div>
      <ContractAdvances contractId={contractId} />
      {raising && <InvoiceForm contractId={contractId} onDone={() => { setRaising(false); reload(); }} onClose={() => setRaising(false)} />}
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead><tr style={{ textAlign: "left", color: "#6b7280", fontSize: 11, textTransform: "uppercase", letterSpacing: ".04em" }}>
            <th style={{ padding: "8px 14px" }}>Month</th><th style={{ padding: "8px 14px" }}>Invoice</th>
            <th style={{ padding: "8px 14px", textAlign: "right" }}>Gross</th><th style={{ padding: "8px 14px", textAlign: "right" }}>TDS in</th>
            <th style={{ padding: "8px 14px", textAlign: "right" }}>Received</th><th style={{ padding: "8px 14px", textAlign: "right" }}>Paid out</th>
            <th style={{ padding: "8px 14px", textAlign: "right" }}>Margin</th><th style={{ padding: "8px 14px" }}>Status</th>
          </tr></thead>
          <tbody>
            {!cycles.length && <tr><td colSpan={8} className="gmuted" style={{ padding: 16 }}>No cycles yet. Raise the first invoice to start one.</td></tr>}
            {cycles.map((cy) => {
              // QA-2026-11 P1-6: a cycle can carry several invoices; the row shows their sums
              const invs = cy.invoices || (cy.invoice ? [cy.invoice] : []);
              const isOpen = open === cy.id;
              const gross = cy.gross != null ? cy.gross : invs.reduce((s, i) => s + gnum(i.gross), 0);
              const tdsIn = cy.tds_in != null ? cy.tds_in : invs.reduce((s, i) => s + gnum(i.it_tds) + gnum(i.gst_tds), 0);
              const received = cy.received != null ? cy.received : invs.reduce((s, i) => s + gnum(i.received), 0);
              const nos = invs.map((i) => i.invoice_no || `#${i.id}`);
              return (
                <React.Fragment key={cy.id}>
                  <tr onClick={() => setOpen(isOpen ? null : cy.id)} style={{ cursor: "pointer", borderTop: "1px solid #eee", background: isOpen ? "#faf8f5" : "transparent" }}>
                    <td style={{ padding: "9px 14px" }}>
                      <b>{cy.month_label || "-"}</b>
                      {cy.period_from && <div className="gmuted" style={{ fontSize: 11 }}>{dmy(cy.period_from)} to {dmy(cy.period_to)}</div>}
                    </td>
                    <td style={{ padding: "9px 14px" }} className="mono">
                      {nos.length ? nos[0] : <span className="gmuted">not raised</span>}
                      {nos.length > 1 && <div className="gwarn" style={{ fontSize: 11 }} title={nos.join(", ")}>+{nos.length - 1} more invoice{nos.length > 2 ? "s" : ""}</div>}
                    </td>
                    <td style={{ padding: "9px 14px", textAlign: "right" }}>{invs.length ? inr(gross) : "-"}</td>
                    <td style={{ padding: "9px 14px", textAlign: "right" }} className="gmuted">{invs.length ? inr(tdsIn) : "-"}</td>
                    <td style={{ padding: "9px 14px", textAlign: "right" }}>{received ? inr(received) : <span className="gwarn">pending</span>}</td>
                    <td style={{ padding: "9px 14px", textAlign: "right" }}>{inr(cy.paid)}</td>
                    <td style={{ padding: "9px 14px", textAlign: "right", fontWeight: 600, color: cy.margin >= 0 ? "var(--ok)" : "var(--bad)" }}>{inr(cy.margin)}</td>
                    <td style={{ padding: "9px 14px" }}><Pill>{cy.invoice_status || invs[0]?.status || cy.status}</Pill></td>
                  </tr>
                  {isOpen && <tr><td colSpan={8} style={{ padding: 0, background: "#faf8f5" }}><CycleDetail cycle={cy} onChange={reload} /></td></tr>}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </GovCard>
  );
}

function CycleDetail({ cycle, onChange }) {
  // QA-2026-11 P1-6: every invoice on the cycle is listed with its own receipt,
  // and a payout is recorded against the invoice it is drawn on
  const invs = cycle.invoices || (cycle.invoice ? [cycle.invoice] : []);
  const [adding, setAdding] = useState(false);
  const [rcpt, setRcpt] = useState(null);
  const [payInv, setPayInv] = useState(invs[0]?.id || null);
  const payInvoice = invs.find((i) => i.id === Number(payInv)) || invs[0] || null;
  return (
    <div style={{ padding: "14px 18px" }}>
      {!invs.length && <div className="gmuted" style={{ marginBottom: 10 }}>No invoice raised for this cycle yet.</div>}
      {invs.length > 1 && <div className="gwarn" style={{ fontSize: 12, marginBottom: 6 }}>{invs.length} invoices on this cycle: gross {inr(cycle.gross)} · received {inr(cycle.received)}</div>}
      {invs.map((inv) => (
        <React.Fragment key={inv.id}>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
            <span><b>Invoice {inv.invoice_no || "#" + inv.id}</b> · gross {inr(inv.gross)} · IT-TDS {inr(inv.it_tds)} · GST-TDS {inr(inv.gst_tds)}{gnum(inv.other_ded) ? ` · other ${inr(inv.other_ded)}` : ""} · net {inr(inv.net)}</span>
            <span className="gmuted">received {gnum(inv.received) ? inr(inv.received) + " on " + (dmy(inv.received_on) || "-") : "pending"}</span>
            <Pill>{inv.status}</Pill>
            <button className="btn ghost small" style={{ marginLeft: "auto" }} onClick={() => setRcpt(rcpt === inv.id ? null : inv.id)}>{gnum(inv.received) ? "Edit receipt" : "Record receipt"}</button>
          </div>
          {rcpt === inv.id && <ReceiptForm invoice={inv} onDone={() => { setRcpt(null); onChange(); }} />}
        </React.Fragment>
      ))}

      <div className="gmuted" style={{ fontSize: 10.5, textTransform: "uppercase", letterSpacing: ".05em", margin: "8px 0 4px" }}>Payout tranches</div>
      {!cycle.payouts.length && <div className="gmuted" style={{ fontSize: 13 }}>No payouts yet.</div>}
      {cycle.payouts.map((p) => (
        <div key={p.id} style={{ display: "flex", gap: 12, alignItems: "center", fontSize: 13, padding: "5px 0", borderBottom: "1px solid #eee" }}>
          <span style={{ minWidth: 120 }}><Pill>{prettyType(p.pay_type)}</Pill></span>
          <span style={{ flex: 1 }}>{p.party_name || <span className="gmuted">-</span>}</span>
          {invs.length > 1 && <span className="gmuted mono" style={{ fontSize: 11 }}>{(invs.find((i) => i.id === p.invoice_id) || {}).invoice_no || ""}</span>}
          <span className="mono">{inr(p.amount)}</span>
          <span className="gmuted mono" style={{ minWidth: 110, textAlign: "right" }}>TDS {inr(p.tds_amount)}</span>
          <span className="gmuted" style={{ minWidth: 90, textAlign: "right" }}>{dmy(p.paid_on) || "-"}</span>
        </div>
      ))}
      {!!invs.length && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 10 }}>
          <button className="btn ghost small" onClick={() => setAdding(!adding)}>+ Record payout</button>
          {adding && invs.length > 1 && (
            <label className="gmuted" style={{ fontSize: 12 }}>against{" "}
              <select className="input" value={payInvoice?.id || ""} onChange={(e) => setPayInv(e.target.value)}>
                {invs.map((i) => <option key={i.id} value={i.id}>{i.invoice_no || "#" + i.id} · {inr(i.gross)}</option>)}
              </select>
            </label>
          )}
        </div>
      )}
      {adding && payInvoice && <PayoutForm key={payInvoice.id} invoice={payInvoice} onDone={() => { setAdding(false); onChange(); }} />}

      <Attendance cycleId={cycle.id} />
    </div>
  );
}

function Attendance({ cycleId }) {
  const { loading, data } = useAsync(() => api(`/gov/cycles/${cycleId}/attendance`), [cycleId]);
  if (loading) return null;
  const rows = data?.rows || [];
  return (
    <div style={{ marginTop: 10 }}>
      <div className="gmuted" style={{ fontSize: 10.5, textTransform: "uppercase", letterSpacing: ".05em", margin: "8px 0 4px" }}>Attendance (from the digital logbook)</div>
      {data?.note && <div className="gmuted" style={{ fontSize: 13 }}>{data.note}</div>}
      {!data?.note && !rows.length && <div className="gmuted" style={{ fontSize: 13 }}>No deployments on this contract.</div>}
      {rows.map((r) => (
        <div key={r.deployment_id} style={{ display: "flex", gap: 12, alignItems: "baseline", fontSize: 13, padding: "4px 0", borderBottom: "1px solid #eee" }}>
          <span style={{ flex: 1 }}>{r.driver_id ? `Driver #${r.driver_id}` : `Deployment #${r.deployment_id}`}{r.vehicle_id ? ` · vehicle #${r.vehicle_id}` : ""}</span>
          <span className="mono"><b>{r.present_days}</b> / {r.total_days} days</span>
          {r.logged_days === 0 && <span className="gmuted" style={{ fontSize: 12 }}>no logbook yet</span>}
        </div>
      ))}
    </div>
  );
}

function PayoutForm({ invoice, onDone }) {
  const [v, setV] = useState({ pay_type: "salary_advance", amount: "", tds_pct: 1, paid_on: todayLocal(), party_name: "", utr: "", allow_over_gross: false, allow_duplicate: false });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [warn, setWarn] = useState("");
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const pct = Number(v.tds_pct);
  const pctOk = v.tds_pct !== "" && Number.isFinite(pct) && pct >= 0 && pct <= 100;
  const net = v.amount && pctOk ? (Number(v.amount) - Number(v.amount) * pct / 100) : 0;
  const go = async () => {
    // QA-2026-11: the same checks the API applies, said before the round trip
    if (!(Number(v.amount) > 0)) return setErr("Enter the payout amount");
    if (!pctOk) return setErr("TDS % must be a number from 0 to 100.");
    setBusy(true); setErr("");
    try {
      const r = await api(`/gov/invoices/${invoice.id}/payouts`, { method: "POST", body: { ...v, amount: Number(v.amount), tds_pct: pct } });
      if (r.warning) { setWarn(r.warning); setBusy(false); setTimeout(onDone, 1800); return; }
      onDone();
    }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 8, marginTop: 10, alignItems: "end", background: "#fff", padding: 12, borderRadius: 8, border: "1px solid #eee" }}>
      <Lbl label="Type"><select className="input" value={v.pay_type} onChange={set("pay_type")}>{PAY_TYPES.map((t) => <option key={t} value={t}>{prettyType(t)}</option>)}</select></Lbl>
      <Lbl label="Amount"><input className="input" type="number" min="0" step="any" inputMode="decimal" value={v.amount} onChange={set("amount")} /></Lbl>
      <Lbl label="TDS % (0-100)"><input className="input" type="number" min="0" max="100" step="any" value={v.tds_pct} onChange={set("tds_pct")} /></Lbl>
      <Lbl label="Paid on"><input type="date" className="input" value={v.paid_on} onChange={set("paid_on")} /></Lbl>
      <Lbl label="Driver / vendor"><input className="input" value={v.party_name} onChange={set("party_name")} /></Lbl>
      <Lbl label="UTR / ref"><input className="input" value={v.utr} onChange={set("utr")} /></Lbl>
      {err && <div className="gbad" style={{ gridColumn: "1 / -1" }}>{err}</div>}
      {warn && <div className="gwarn" style={{ gridColumn: "1 / -1" }}>Saved. {warn}</div>}
      <div style={{ gridColumn: "1 / -1", display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <span className="gmuted" style={{ fontSize: 12 }}>net to driver {inr(net)} after {pctOk ? pct : 0}% TDS · invoice gross {inr(invoice.gross)}</span>
        <label className="gmuted" style={{ fontSize: 12 }}><input type="checkbox" checked={v.allow_over_gross} onChange={(e) => setV({ ...v, allow_over_gross: e.target.checked })} /> allow more than the invoice</label>
        {/* QA-2026-11b: the API refuses the same payout typed twice; this is the way through for a real second transfer */}
        <label className="gmuted" style={{ fontSize: 12 }}><input type="checkbox" checked={v.allow_duplicate} onChange={(e) => setV({ ...v, allow_duplicate: e.target.checked })} /> separate payment of the same amount</label>
        <button className="btn small" style={{ marginLeft: "auto" }} onClick={go} disabled={busy}>{busy ? "Saving…" : "Save payout"}</button>
      </div>
    </div>
  );
}

function ReceiptForm({ invoice, onDone }) {
  const [v, setV] = useState({ received: invoice.received || "", received_on: invoice.received_on || todayLocal(), allow_over_receipt: false });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const go = async () => {
    const amt = Number(v.received);
    if (v.received === "" || !Number.isFinite(amt) || amt < 0) return setErr("Enter the amount received (zero or more).");
    setBusy(true); setErr("");
    try { await api(`/gov/invoices/${invoice.id}`, { method: "PATCH", body: { received: amt, received_on: v.received_on, allow_over_receipt: v.allow_over_receipt } }); onDone(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 8, marginBottom: 12, alignItems: "end", background: "#fff", padding: 12, borderRadius: 8, border: "1px solid #eee" }}>
      <Lbl label={`Received amount (net expected ${inr(invoice.net)})`}><input className="input" type="number" min="0" step="any" inputMode="decimal" value={v.received} onChange={(e) => setV({ ...v, received: e.target.value })} /></Lbl>
      <Lbl label="Received on"><input type="date" className="input" value={v.received_on} onChange={(e) => setV({ ...v, received_on: e.target.value })} /></Lbl>
      <button className="btn small" onClick={go} disabled={busy}>{busy ? "Saving…" : "Record receipt"}</button>
      <label className="gmuted" style={{ gridColumn: "1 / -1", fontSize: 12 }}><input type="checkbox" checked={v.allow_over_receipt} onChange={(e) => setV({ ...v, allow_over_receipt: e.target.checked })} /> over-receipt: the department paid more than the invoice gross</label>
      {err && <div className="gbad" style={{ gridColumn: "1 / -1" }}>{err}</div>}
    </div>
  );
}

/**
 * QA-2026-11 T2.7 / T10.3: the month is DERIVED from the invoice date and the
 * contract's billing day (GET cycle-preview), shown read-only. "Override" opens
 * the field for a different month, which the API normalises ("Nov 2026" reads
 * as November 2026) and refuses when it is not a month at all.
 */
function InvoiceForm({ contractId, onDone, onClose }) {
  const [v, setV] = useState({ month_label: "", invoice_no: "", gross: "", invoice_date: todayLocal(), allow_second: false });
  const [override, setOverride] = useState(false);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const { data: prev } = useAsync(() => (v.invoice_date ? api(`/gov/contracts/${contractId}/cycle-preview?date=${encodeURIComponent(v.invoice_date)}`).catch(() => null) : Promise.resolve(null)), [contractId, v.invoice_date]);
  const derived = prev && prev.month_label ? prev.month_label : null;
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const go = async () => {
    if (!(Number(v.gross) > 0)) return setErr("Enter the gross invoice amount (more than zero)");
    if (override && !v.month_label.trim()) return setErr("Type the month, e.g. November 2026, or untick Override");
    setBusy(true); setErr("");
    const body = { invoice_no: v.invoice_no, gross: Number(v.gross), invoice_date: v.invoice_date, allow_second: v.allow_second };
    if (override) body.month_label = v.month_label;
    try { await api(`/gov/contracts/${contractId}/invoice`, { method: "POST", body }); onDone(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr) auto", gap: 8, margin: "0 18px 14px", alignItems: "end", background: "#fff", padding: 12, borderRadius: 8, border: "1px solid #eee" }}>
      <Lbl label={override ? "Month (e.g. November 2026)" : "Month (from the billing day)"}>
        {override
          ? <input className="input" value={v.month_label} onChange={set("month_label")} placeholder={derived || "November 2026"} />
          : <input className="input" value={derived ? `${derived}${prev.period_from ? ` (${dmy(prev.period_from)} to ${dmy(prev.period_to)})` : ""}` : (prev && prev.needs_cycle_day ? "calendar month of the invoice date" : "")} readOnly disabled />}
      </Lbl>
      <Lbl label="Invoice no."><input className="input mono" value={v.invoice_no} onChange={set("invoice_no")} /></Lbl>
      <Lbl label="Gross amount"><input className="input" type="number" min="0" step="any" inputMode="decimal" value={v.gross} onChange={set("gross")} /></Lbl>
      <Lbl label="Invoice date"><input type="date" className="input" value={v.invoice_date} onChange={set("invoice_date")} /></Lbl>
      <button className="btn small" onClick={go} disabled={busy}>{busy ? "Saving…" : "Raise"}</button>
      <div style={{ gridColumn: "1 / -1", display: "flex", gap: 16, flexWrap: "wrap", fontSize: 12 }} className="gmuted">
        <label><input type="checkbox" checked={override} onChange={(e) => { setOverride(e.target.checked); setV({ ...v, month_label: e.target.checked ? (derived || "") : "" }); }} /> override the month</label>
        <label><input type="checkbox" checked={v.allow_second} onChange={(e) => setV({ ...v, allow_second: e.target.checked })} /> second invoice for this month (supplementary bill)</label>
      </div>
      {err && <div className="gbad" style={{ gridColumn: "1 / -1" }}>{err}</div>}
      <div className="gmuted" style={{ gridColumn: "1 / -1", fontSize: 12 }}>Buyer TDS defaults to 2% IT + 2% GST-TDS on the gross; edit on the invoice after.{onClose && <button className="glink" style={{ marginLeft: 8 }} onClick={onClose}>Cancel</button>}</div>
    </div>
  );
}

/* ================= CONTRACT TERMS, EMD & PENALTIES ================= */
const TERM_KINDS = [["penalty", "Penalties"], ["sla", "SLAs"], ["deliverable", "Deliverables"], ["term", "Terms"], ["checklist", "Onboarding checklist"]];
const BASES = ["per_day", "per_trip", "percent", "fixed", "none"];
const basisText = (t) => {
  if (t.value == null || t.value === "") return "";
  if (t.basis === "per_day") return inr(t.value) + "/day";
  if (t.basis === "per_trip") return inr(t.value) + "/trip";
  if (t.basis === "percent") return t.value + "%";
  if (t.basis === "fixed") return inr(t.value);
  return String(t.value);
};

function ContractTerms({ contractId }) {
  const { loading, data, reload } = useAsync(() => api(`/gov/contracts/${contractId}/terms`), [contractId]);
  const [addK, setAddK] = useState(null);
  if (loading) return <GovCard title="Terms, EMD & penalties"><div className="empty" style={{ padding: 16 }}>Loading…</div></GovCard>;
  const { tenure = {}, terms = [] } = data || {};
  const byKind = (k) => terms.filter((t) => t.kind === k);
  return (
    <GovCard title="Terms, EMD & penalties" sub="the contract file: tenure, earnest money, and the clauses that can actually be applied">
      <EmdTenure contractId={contractId} tenure={tenure} onChange={reload} />
      {TERM_KINDS.map(([k, label]) => {
        const rows = byKind(k);
        return (
          <div key={k} style={{ padding: "4px 18px 6px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "8px 0 4px" }}>
              <span className="gmuted" style={{ fontSize: 10.5, textTransform: "uppercase", letterSpacing: ".05em" }}>{label}</span>
              <button className="btn ghost small" style={{ marginLeft: "auto" }} onClick={() => setAddK(addK === k ? null : k)}>+ Add</button>
            </div>
            {addK === k && <TermForm contractId={contractId} kind={k} onDone={() => { setAddK(null); reload(); }} />}
            {!rows.length && addK !== k && <div className="gmuted" style={{ fontSize: 13 }}>None yet.</div>}
            {rows.map((t) => <TermRow key={t.id} t={t} onChange={reload} />)}
          </div>
        );
      })}
    </GovCard>
  );
}

function EmdTenure({ contractId, tenure, onChange }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState({
    term_years: tenure.term_years || "", emd_amount: tenure.emd_amount || "", emd_mode: tenure.emd_mode || "",
    emd_status: tenure.emd_status || "", emd_paid_on: tenure.emd_paid_on || "", emd_refunded_on: tenure.emd_refunded_on || "",
    cycle_day: tenure.cycle_day || "",
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  // QA-2026-11: the API refuses a billing day outside 1 to 28 and bad amounts; say so here
  const save = async () => {
    const d = v.cycle_day === "" ? null : Number(v.cycle_day);
    if (d != null && !(Number.isInteger(d) && d >= 1 && d <= 28)) return setErr("Billing day must be a whole number from 1 to 28.");
    setBusy(true); setErr("");
    try { await api(`/gov/contracts/${contractId}`, { method: "PATCH", body: v }); setEdit(false); onChange(); }
    catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };
  if (!edit) return (
    <div style={{ display: "flex", gap: 24, flexWrap: "wrap", alignItems: "center", padding: "6px 18px 10px" }}>
      <span><span className="gmuted">Tenure</span> <b>{tenure.term_years ? `${tenure.term_years} yr` : "-"}</b> <span className="gmuted">{dmy(tenure.start_date) || "?"} to {dmy(tenure.end_date) || "?"}</span></span>
      <span>
        <span className="gmuted">Billing cycle</span> <b>{tenure.cycle_day ? `${tenure.cycle_day}th → ${tenure.cycle_day}th` : "not set"}</b>
        {tenure.cycle_preview ? <span className="gmuted"> · this month reads as <b style={{ color: "#b45309" }}>{tenure.cycle_preview.month_label}</b> ({dmy(tenure.cycle_preview.period_from)} to {dmy(tenure.cycle_preview.period_to)})</span> : null}
      </span>
      <span><span className="gmuted">EMD</span> <b>{tenure.emd_amount ? inr(tenure.emd_amount) : "-"}</b> {tenure.emd_mode ? <span className="gmuted">· {tenure.emd_mode}</span> : null} {tenure.emd_status ? <Pill>{tenure.emd_status}</Pill> : null}</span>
      {tenure.emd_paid_on && <span className="gmuted">paid {dmy(tenure.emd_paid_on)}</span>}
      {tenure.emd_refunded_on && <span className="gmuted">refunded {dmy(tenure.emd_refunded_on)}</span>}
      <button className="btn ghost small" style={{ marginLeft: "auto" }} onClick={() => setEdit(true)}>Edit tenure / EMD / billing day</button>
    </div>
  );
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 8, padding: "6px 18px 12px", alignItems: "end" }}>
      <Lbl label="Tenure (yrs)"><input className="input" type="number" min="0" step="0.5" value={v.term_years} onChange={set("term_years")} /></Lbl>
      <Lbl label="Billing day (1-28)"><input className="input" type="number" min="1" max="28" step="1" value={v.cycle_day} onChange={set("cycle_day")} placeholder="e.g. 16" /></Lbl>
      <Lbl label="EMD amount"><input className="input" type="number" min="0" step="any" value={v.emd_amount} onChange={set("emd_amount")} /></Lbl>
      <Lbl label="EMD mode"><select className="input" value={v.emd_mode} onChange={set("emd_mode")}><option value="">-</option>{["DD", "BG", "FDR", "online"].map((m) => <option key={m} value={m}>{m}</option>)}</select></Lbl>
      <Lbl label="EMD status"><select className="input" value={v.emd_status} onChange={set("emd_status")}><option value="">-</option>{["paid", "refunded", "forfeited"].map((m) => <option key={m} value={m}>{m}</option>)}</select></Lbl>
      <Lbl label="Paid on"><input type="date" className="input" value={v.emd_paid_on || ""} onChange={set("emd_paid_on")} /></Lbl>
      <Lbl label="Refunded on"><input type="date" className="input" value={v.emd_refunded_on || ""} onChange={set("emd_refunded_on")} /></Lbl>
      {err && <div className="gbad" style={{ gridColumn: "1 / -1" }}>{err}</div>}
      <div style={{ gridColumn: "1 / -1", display: "flex", gap: 8 }}>
        <button className="btn small" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        <button className="btn ghost small" onClick={() => { setErr(""); setEdit(false); }}>Cancel</button>
      </div>
    </div>
  );
}

function TermRow({ t, onChange }) {
  const [busy, setBusy] = useState(false);
  const del = async () => { if (!window.confirm("Remove this clause?")) return; setBusy(true); try { await api(`/gov/terms/${t.id}`, { method: "DELETE" }); onChange(); } finally { setBusy(false); } };
  const waive = async () => { setBusy(true); try { await api(`/gov/terms/${t.id}`, { method: "PATCH", body: { status: t.status === "waived" ? "active" : "waived" } }); onChange(); } finally { setBusy(false); } };
  return (
    <div style={{ display: "flex", gap: 12, alignItems: "baseline", padding: "6px 0", borderBottom: "1px solid #eee", opacity: t.status === "waived" ? 0.55 : 1 }}>
      <div style={{ flex: 1 }}>
        <b style={{ textDecoration: t.status === "waived" ? "line-through" : "none" }}>{t.title}</b>
        {t.detail && <div className="gmuted" style={{ fontSize: 12.5 }}>{t.detail}</div>}
      </div>
      {basisText(t) && <span className="mono" style={{ fontWeight: 600 }}>{basisText(t)}</span>}
      <button className="btn ghost small" onClick={waive} disabled={busy}>{t.status === "waived" ? "Restore" : "Waive"}</button>
      <button className="btn ghost small" onClick={del} disabled={busy}>Delete</button>
    </div>
  );
}

function TermForm({ contractId, kind, onDone }) {
  const [v, setV] = useState({ title: "", detail: "", basis: kind === "penalty" ? "per_day" : "none", value: "" });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const go = async () => {
    if (!v.title.trim()) return setErr("Give the clause a title");
    // QA-2026-11: the value is read by its basis (percent 0 to 100, amounts zero or more, none = no value)
    const val = v.basis === "none" || v.value === "" ? null : Number(v.value);
    if (val != null && !Number.isFinite(val)) return setErr("The value must be a number");
    if (val != null && v.basis === "percent" && (val < 0 || val > 100)) return setErr("A percent clause takes a value from 0 to 100");
    if (val != null && val < 0) return setErr("The amount cannot be negative");
    setBusy(true); setErr("");
    try { await api(`/gov/contracts/${contractId}/terms`, { method: "POST", body: { ...v, kind, value: val } }); onDone(); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  const showValue = v.basis && v.basis !== "none";
  return (
    <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr auto", gap: 8, margin: "4px 0 8px", alignItems: "end", background: "#fff", padding: 10, borderRadius: 8, border: "1px solid #eee" }}>
      <Lbl label="Clause"><input className="input" value={v.title} onChange={set("title")} placeholder={kind === "penalty" ? "e.g. Vehicle breakdown not replaced in 2 hrs" : "Title"} /></Lbl>
      <Lbl label="Basis"><select className="input" value={v.basis} onChange={set("basis")}>{BASES.map((b) => <option key={b} value={b}>{b.replace(/_/g, " ")}</option>)}</select></Lbl>
      <Lbl label={v.basis === "percent" ? "Percent" : "Amount"}><input className="input" value={v.value} onChange={set("value")} disabled={!showValue} /></Lbl>
      <button className="btn small" onClick={go} disabled={busy}>{busy ? "…" : "Add"}</button>
      <div style={{ gridColumn: "1 / -1" }}><input className="input" value={v.detail} onChange={set("detail")} placeholder="Detail (optional)" /></div>
      {err && <div className="gbad" style={{ gridColumn: "1 / -1" }}>{err}</div>}
    </div>
  );
}

/**
 * Advances on this contract: money the department paid before (or without) an
 * invoice, how much has been adjusted on invoices, and what is still parked.
 * The live totals come from the invoice workspace (GET /invoices/summary/gov/:id).
 */
function ContractAdvances({ contractId }) {
  const { data, reload } = useAsync(() => api(`/invoices/summary/gov/${contractId}`), [contractId]);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const m = data?.summary;
  if (!m) return null;
  const save = async () => {
    setBusy(true); setErr("");
    try {
      await api("/invoices/advances", { method: "POST", body: { ...form, gov_contract_id: contractId, amount: Number(form.amount) || 0 } });
      setForm(null); reload();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <div style={{ padding: "0 18px 14px" }}>
      <div style={{ display: "flex", gap: 18, flexWrap: "wrap", alignItems: "center", fontSize: 13, padding: "10px 12px", border: "1px solid var(--line, #e5e7eb)", borderRadius: 10, background: "var(--surface-2, #fafafa)" }}>
        <span><span className="gmuted">Invoiced</span> <b>{inr(m.invoiced)}</b></span>
        <span><span className="gmuted">TDS withheld</span> <b>{inr(m.tds_withheld)}</b></span>
        <span><span className="gmuted">Received</span> <b>{inr(m.received)}</b></span>
        <span><span className="gmuted">Outstanding</span> <b style={{ color: m.outstanding > 0 ? "#b45309" : undefined }}>{inr(m.outstanding)}</b> <span className="gmuted">({m.pending_invoices} open)</span></span>
        <span><span className="gmuted">Advance received</span> <b>{inr(m.advances_received)}</b></span>
        <span><span className="gmuted">Adjusted</span> <b>{inr(m.advances_adjusted)}</b></span>
        <span><span className="gmuted">Advance parked</span> <b>{inr(m.advance_balance)}</b></span>
        <button className="btn ghost small" style={{ marginLeft: "auto" }} onClick={() => setForm({ amount: "", received_at: new Date().toISOString().slice(0, 10), mode: "neft", reference: "", note: "" })}>+ Record advance</button>
      </div>
      {form && (
        <div style={{ marginTop: 10, padding: 12, border: "1px solid var(--line, #e5e7eb)", borderRadius: 10 }}>
          <div className="gform" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
            <label>Amount (₹)<input className="input" type="number" min="0" step="any" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></label>
            <label>Received on<input className="input" type="date" value={form.received_at} onChange={(e) => setForm({ ...form, received_at: e.target.value })} /></label>
            <label>Paid by
              <select className="input" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>
                {[["neft", "NEFT / RTGS"], ["imps", "IMPS"], ["upi", "UPI"], ["cheque", "Cheque"], ["bank", "Bank transfer"]].map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            <label>UTR / reference<input className="input" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></label>
            <label>Note<input className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
          </div>
          {err && <div className="error-note" style={{ marginTop: 8 }}>{err}</div>}
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button className="btn ghost small" onClick={() => setForm(null)}>Cancel</button>
            <button className="btn small" disabled={busy || !(Number(form.amount) > 0) || !form.reference.trim()} onClick={save}>{busy ? "Saving…" : "Save advance"}</button>
          </div>
        </div>
      )}
    </div>
  );
}
