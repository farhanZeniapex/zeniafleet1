import React from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api.js";
import { useAsync } from "../components/bits.jsx";

/**
 * Shown when someone reaches a module their plan or role does not include.
 *
 * Deliberately explicit about WHICH of the two it is: "your plan doesn't have
 * it" and "your role isn't granted it" need different actions from the user, and
 * a generic "access denied" leaves them guessing which door to knock on.
 *
 * For the PLAN case this also answers the obvious next question: which plan
 * does include it, and what would it cost: because a wall that names its own
 * door is the difference between a support ticket and a sale.
 */

/** Which plans unlock this workspace, and what each would cost. */
function UpgradePath({ workspaceKey }) {
  const { loading, data } = useAsync(() => api("/core/subscription").catch(() => null), []);
  if (loading || !data) return null;

  const options = (data.upgrades || []).filter(
    (p) => !workspaceKey || p.adds_workspaces.some((w) => w.key === workspaceKey)
  );
  if (!options.length) return null;

  return (
    <div className="notent__plans">
      <div className="notent__planslbl">Included in</div>
      <div className="notent__planrow">
        {options.map((p) => (
          <div key={p.key} className="notent__plan" style={{ borderTopColor: p.color }}>
            <b>{p.name}</b>
            <span>
              {p.billing_mode === "per_trip_pack"
                ? `₹${p.price_per_trip_pack} / ${p.trip_pack_size} trips`
                : p.billing_mode === "per_cab"
                ? `₹${p.price_per_cab} / cab / mo`
                : `₹${Number(p.base_price).toLocaleString("en-IN")} / mo + ₹${p.price_per_cab}/cab`}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function NotEntitled({ moduleLabel, reason = "plan", roleLabel, workspaceKey }) {
  const navigate = useNavigate();
  const byRole = reason === "role";

  return (
    <div className="notent">
      <div className="notent__badge">{byRole ? "Not granted to your role" : "Not in your plan"}</div>
      <h1>{moduleLabel || "This module"}</h1>
      <p className="notent__body">
        {byRole ? (
          <>
            Your role{roleLabel ? <>-<b>{roleLabel}</b></> : null} does not have access to this
            module. A Super Admin can grant it in <b>Enterprise Core → Roles &amp; Access</b>.
          </>
        ) : (
          <>
            This module is not part of your subscription. It can be switched on in{" "}
            <b>Enterprise Core → Subscription &amp; Billing</b>; your data is retained either way,
            so turning it on brings back exactly what was there.
          </>
        )}
      </p>

      {!byRole && <UpgradePath workspaceKey={workspaceKey} />}

      <div className="notent__actions">
        {!byRole && (
          <button className="btn" onClick={() => navigate("/core/subscription")}>
            Open Subscription &amp; Billing
          </button>
        )}
        <button className={byRole ? "btn" : "btn ghost"} onClick={() => navigate("/")}>Go to dashboard</button>
        <button className="btn ghost" onClick={() => navigate(-1)}>Back</button>
      </div>
    </div>
  );
}
