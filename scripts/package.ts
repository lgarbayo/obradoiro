import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "vite";

/**
 * Makes the package that people install, in `dist/package`, and packs it like npm would. It holds
 * the hub in a single file and the built office, so it needs nothing else.
 */
const ROOT = join(import.meta.dirname, "..");
const DIST = join(ROOT, "dist");
const OUT = join(DIST, "package");
const HUB = join(ROOT, "packages", "hub", "src");

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// The page says how to open the office, and that is different here.
process.env.VITE_COMMAND = "npx obradoiro";
const licenses = { fileName: "licenses.md" };
await build({
  root: join(ROOT, "apps", "office"),
  logLevel: "warn",
  build: { outDir: join(OUT, "office"), emptyOutDir: true, license: licenses },
});
await build({
  root: ROOT,
  configFile: false,
  logLevel: "warn",
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: join(HUB, "cli.ts"),
    outDir: OUT,
    emptyOutDir: false,
    target: "node22",
    minify: false,
    license: licenses,
    rolldownOptions: { output: { entryFileNames: "cli.js" } },
  },
});
copyFileSync(join(HUB, "bin.mjs"), join(OUT, "bin.mjs"));
copyFileSync(join(HUB, "connectors", "hook.mjs"), join(OUT, "hook.mjs"));
for (const file of ["README.md", "LICENSE"]) copyFileSync(join(ROOT, file), join(OUT, file));

const { name, version, description, license } = JSON.parse(
  readFileSync(join(ROOT, "package.json"), "utf8"),
);
const manifest = {
  name,
  version,
  // Nobody can publish it by accident. This goes away on the day of v1.0.
  private: true,
  license,
  description,
  keywords: ["agents", "claude-code", "codex", "t3-code", "orchestrator", "3d", "office"],
  homepage: "https://obradoiro.lgarbayo.com",
  repository: { type: "git", url: "git+https://github.com/lgarbayo/obradoiro.git" },
  type: "module",
  bin: { obradoiro: "bin.mjs" },
  engines: { node: ">=22.13" },
};
writeFileSync(join(OUT, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);

execFileSync("npm", ["pack", "--silent", "--pack-destination", DIST], {
  cwd: OUT,
  shell: process.platform === "win32",
});
const file = `${name}-${version}.tgz`;
console.log(`dist/${file}, ${Math.round(statSync(join(DIST, file)).size / 1024)} KB`);
