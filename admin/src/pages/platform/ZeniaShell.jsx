import React from "react";
import { Navigate } from "react-router-dom";
import { currentUser, clearSession } from "../../api.js";
import ControlShell from "../control/ControlShell.jsx";

/**
 * The staff console's door: guard plus sign-out, then the Control Center.
 *
 * No tenant sidebar, no workspace switcher, no "viewing as" selector. None of
 * those mean anything here, and showing them would blur the line between
 * administering a tenant and being one.
 *
 * The guard is a convenience only. The API refuses every /platform route for a
 * non-platform session regardless of what this component renders, so a forged
 * localStorage entry buys nothing but an empty screen.
 */
export default function ZeniaShell() {
  const user = currentUser("platform");
  if (!user) return <Navigate to="/zenia/login" replace />;

  const signOut = () => {
    // Only the platform realm: a tenant session in another tab survives.
    clearSession("platform");
    window.location.href = "/zenia/login";
  };

  return <ControlShell user={user} onSignOut={signOut} />;
}
