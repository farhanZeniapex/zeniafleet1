import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The client portal — a separate bundle from the fleet console on purpose:
// nothing of the admin's code (or its route table) ships to a customer.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 3021,
    proxy: { "/client/v1": "http://localhost:5055" },
  },
});
