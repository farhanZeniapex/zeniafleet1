import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// dev only: ZF_API points the console at another local API (default :5055)
const API = process.env.ZF_API || "http://localhost:5055";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3016,
    proxy: {
      "/admin/v1": API,
      "/duty": API,
      "/intake/v1": API,
      "/gps/v1": API,
      "/branding": API,
      "/ws/etms": { target: API, ws: true },
    },
  },
  build: {
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/react") || id.includes("node_modules/react-dom") || id.includes("node_modules/react-router-dom")) {
            return "vendor-react";
          }
          if (id.includes("node_modules/leaflet")) {
            return "vendor-leaflet";
          }
          if (id.includes("node_modules/xlsx")) {
            return "vendor-xlsx";
          }
        },
      },
    },
  },
});
