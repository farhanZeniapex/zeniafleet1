/**
 * control.zeniafleets.com serves the same admin bundle as the tenant console,
 * but on that host only the Control Center exists: every other path lands on
 * /zenia. Kept in one place so App.jsx needs a single line.
 */
export const isControlHost = () =>
  typeof window !== "undefined" && /^control\./i.test(window.location.hostname);
