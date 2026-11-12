import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App.jsx";
// Design system: tokens -> base -> components -> shell, then legacy screen styles,
// then the "Ledger Light" lock rules LAST so they win (docs/design/ledger-light.md).
import "./theme/tokens.css";
import "./theme/base.css";
import "./theme/components.css";
import "./theme/shell.css";
import "./app.css";
import "./theme/ledger.css";
import { applyTheme } from "./theme/brand.js";

// Repaint with the tenant palette remembered from the last session before the
// first render, so a custom theme never flashes the default colours.
try { const t = JSON.parse(localStorage.getItem("zf_theme") || "null"); if (t) applyTheme(t); } catch {}

ReactDOM.createRoot(document.getElementById("root")).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>
);

// Local preview only: the "What's new" tour. Vite drops this from production builds.
if (import.meta.env.DEV) import("./dev/WhatsNew.jsx").then((m) => m.mountWhatsNew());
