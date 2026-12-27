import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  build: {
    target: "es2023",
    chunkSizeWarningLimit: 1600,
    // The content policy of the hub does not allow fonts inside the stylesheet.
    assetsInlineLimit: 0,
  },
});
