import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { "/api": { target: "http://localhost:8000", changeOrigin: true, ws: true } },
  },
  test: { environment: "jsdom", include: ["src/**/*.test.ts"] },
  // es2022: pdf.js (Vertragsvorlagen) nutzt Top-Level-await
  build: { outDir: "dist", sourcemap: false, target: "es2022" },
  optimizeDeps: { esbuildOptions: { target: "es2022" } },
});
