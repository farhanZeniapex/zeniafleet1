import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The rider portal — pulpitcabs.com retail customers. Its own bundle for the
// same reason the client portal is: none of the admin's code ships to a rider.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 3022,
    proxy: { "/rider/v1": "http://localhost:5055" },
  },
});
