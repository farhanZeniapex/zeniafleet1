import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The unified USER app (app one of two). One sign-in resolves the profile behind
// a mobile number and opens the matching home: rider, employee shuttle, self-drive
// rental, or corporate desk. Its own bundle, same as rider/ and portal/.
//
// In dev, proxy every backend door the app touches to the local API. Point at a
// different local port with VITE_API_PROXY (the resolver door needs /auth/v1;
// each role's home calls its own tier).
const API = process.env.VITE_API_PROXY || "http://localhost:5055";
const proxied = ["/auth/v1", "/rider/v1", "/emp/v1", "/cust/v1", "/client/v1", "/branding"];

export default defineConfig({
  // Served under /app/ on the fleets host (a path, not a subdomain). API calls
  // stay absolute-from-root ("/auth/v1", "/emp/v1", ...) so they hit the nginx
  // proxies regardless of this base.
  base: "/app/",
  plugins: [react()],
  server: {
    port: 3026,
    proxy: Object.fromEntries(proxied.map((p) => [p, API])),
  },
});
