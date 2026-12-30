import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, mergeConfig, type Plugin } from "vite";
import office from "./vite.config.ts";

const ROOT = join(import.meta.dirname, "..", "..");

/** The picture that shows up next to the link when somebody shares it: the one in the README. */
const card: Plugin = {
  name: "card",
  generateBundle() {
    const source = readFileSync(join(ROOT, ".github", "media", "office.png"));
    this.emitFile({ type: "asset", fileName: "card.png", source });
  },
};

/** The demo: the same office with its hub inside the page. It works in any folder of any server. */
export default mergeConfig(
  office,
  defineConfig({
    root: join(import.meta.dirname, "demo"),
    base: "./",
    publicDir: join(import.meta.dirname, "public"),
    plugins: [card],
    build: {
      outDir: join(ROOT, "dist", "demo"),
      emptyOutDir: true,
      license: { fileName: "licenses.md" },
    },
  }),
);
