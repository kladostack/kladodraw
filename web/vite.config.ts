import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { alias } from "./aliases";
import { notices } from "./notices";

// The running app that answers /api while working on the page.
const APP = process.env.KLADODRAW_APP ?? "http://127.0.0.1:8099";

export default defineConfig(({ mode }) => ({
  plugins: [react(), notices(mode === "notices")],
  resolve: { alias },
  build: {
    target: "es2022",
    // Data addresses are blocked for scripts, and separate files cache better.
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 3000,
  },
  worker: { format: "es" },
  css: {
    preprocessorOptions: {
      // The engine's styles are written for an older Sass.
      scss: { quietDeps: true, silenceDeprecations: ["import", "global-builtin", "color-functions", "slash-div", "legacy-js-api"] },
    },
  },
  server: {
    proxy: {
      "/api": {
        target: APP,
        changeOrigin: true,
        // The app accepts requests from its own address only.
        headers: { origin: APP },
      },
    },
  },
}));
