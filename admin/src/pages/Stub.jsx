import React from "react";
import { useParams, useNavigate } from "react-router-dom";
import { WORKSPACES, MODULE_NOTES, navItems } from "../workspaces.js";
import Icon from "../icons.jsx";

/** Informative landing for a workspace module not yet wired to the API. */
export default function Stub() {
  const { workspace, module } = useParams();
  const navigate = useNavigate();
  const ws = WORKSPACES[workspace];
  const item = navItems(workspace).find((n) => n.to.endsWith(`/${module}`));
  const label = item?.label || (module || "").replace(/-/g, " ");
  const note = MODULE_NOTES[module];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 style={{ textTransform: "capitalize" }}>{label}</h1>
          <div className="sub">{ws?.label} workspace</div>
        </div>
        <span className="pill warn dot">Design ready · data next</span>
      </div>

      <div className="card" style={{ maxWidth: 760 }}>
        <div style={{ display: "flex", gap: 16, alignItems: "flex-start" }}>
          <span className="sc__icon" style={{ width: 48, height: 48, borderRadius: 14 }}><Icon name={ws?.icon || "layout"} size={22} /></span>
          <div>
            <p style={{ fontWeight: 650, color: "var(--text-1)", marginBottom: 6 }}>{note || "This module is defined in the Zenia design and blueprint."}</p>
            <p style={{ color: "var(--text-3)", fontSize: 13.5, lineHeight: 1.6 }}>
              The screen, flow and data model exist in the blueprint. The shell, auth and tenant scoping are live; this module gets wired to the API in a later slice.
            </p>
          </div>
        </div>
      </div>

      <div className="section-title">Other modules in {ws?.label}</div>
      <div className="table-wrap" style={{ maxWidth: 760 }}>
        <table>
          <thead><tr><th>Module</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {navItems(workspace).map((n) => (
              <tr key={n.to} className="row-click" onClick={() => navigate(n.to)}>
                <td><strong>{n.label}</strong></td>
                <td>{n.real ? <span className="pill ok dot">Live</span> : <span className="pill muted">Design ready</span>}</td>
                <td className="u-right"><Icon name="chevronRight" size={14} style={{ color: "var(--text-4)" }} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
