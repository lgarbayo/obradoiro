import { join } from "node:path";
import { defineConfig, mergeConfig } from "vite";
import office from "./vite.config.ts";

/** The demo: the same office with its hub inside the page. It works in any folder of any server. */
export default mergeConfig(
  office,
  defineConfig({
    root: join(import.meta.dirname, "demo"),
    base: "./",
    publicDir: join(import.meta.dirname, "public"),
    build: {
      outDir: join(import.meta.dirname, "..", "..", "dist", "demo"),
      emptyOutDir: true,
      license: { fileName: "licenses.md" },
    },
  }),
);
