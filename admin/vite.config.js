import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// dev only: ZF_API points the console at another local API (default :5055)
const API = process.env.ZF_API || "http://localhost:5055";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3016,
    proxy: { "/admin/v1": API, "/duty": API, "/intake/v1": API, "/gps/v1": API, "/branding": API },
  },
});
