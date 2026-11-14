import React from "react";
import { api } from "../../api.js";
import { useAsync } from "../../components/bits.jsx";
import { GovHead, GovCard, GovTable, inrShort , MasterLink } from "./govui.jsx";

export default function GovDepartments() {
  const { loading, data, error } = useAsync(() => api("/gov/departments"), []);
  if (loading) return <div className="empty">Loading departments…</div>;
  if (error) return <div className="error-note">{error}</div>;

  return (
    <div className="gov">
      <GovHead
        crumb="Government Contracts › Departments"
        title="Departments"
        hint="the government offices you bill, one row per office. Add or correct a department in the Customer Master; Outstanding here is the same figure as Reports."
        sub="Invoice name, GSTIN and the officer who signs the digital logbook"
        actions={<MasterLink to="/core/customers">Customer Master</MasterLink>}
      />
      <div className="gconsumer">
        Departments are <b>customers with segment “government”</b>: the same master that holds
        corporate and retail accounts. Signing officers are customer contacts.
      </div>
      <GovCard title="Government departments" sub="Contract counts and outstanding are computed from the contract register">
        <GovTable
          cols={["Department", "Sub-dept · City", "GSTIN", "Signing officer", { label: "Contracts", num: true }, { label: "Value / yr", num: true }, { label: "Outstanding", num: true }]}
          rows={data.departments.map((d) => ({
            cells: [
              <b>{d.name}</b>,
              `${d.sub_dept || "-"} · ${d.city || "-"}`,
              <span className="mono">{d.gstin || "-"}</span>,
              <>{d.officer_name || "-"}<div className="gmuted">{d.officer_desig || ""}</div></>,
              <>{d.contracts}<div className="gmuted">{d.runningContracts} running</div></>,
              inrShort(d.yearlyValue),
              <span className={d.outstanding > 0 ? "gwarn" : "gok"}>{inrShort(d.outstanding)}</span>,
            ],
          }))}
          empty="No departments yet."
        />
      </GovCard>
    </div>
  );
}
