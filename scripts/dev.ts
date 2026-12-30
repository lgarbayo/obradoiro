import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { followT3, openHome, playDemo, start } from "@obradoiro/hub";
import { createServer } from "vite";

/** The hub and the office with live reload, in one process. Takes `--demo` too. */
const isDemo = process.argv.includes("--demo");
const demoHome = isDemo ? mkdtempSync(join(tmpdir(), "obradoiro-demo-")) : undefined;
if (demoHome) process.once("exit", () => rmSync(demoHome, { recursive: true, force: true }));
const home = openHome(demoHome);
const workshop = await start({ home, port: 4518 });
if (isDemo) playDemo(workshop.hub);
else await followT3(workshop.hub);
const office = await createServer({
  root: fileURLToPath(new URL("../apps/office", import.meta.url)),
  server: {
    port: 5173,
    proxy: {
      "/api": { target: workshop.url, headers: { authorization: `Bearer ${home.token}` } },
    },
  },
});
await office.listen();
office.printUrls();

process.once("SIGINT", async () => {
  await Promise.all([office.close(), workshop.close()]);
  process.exit(0);
});
