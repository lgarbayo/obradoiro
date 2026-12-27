import { fileURLToPath } from "node:url";
import { followT3, openHome, playDemo, start } from "@agent-factory/hub";
import { createServer } from "vite";

/** The hub and the office with live reload, in one process. Takes `--demo` too. */
const home = openHome();
const factory = await start({ home, port: 4518 });
if (process.argv.includes("--demo")) playDemo(factory.hub);
else await followT3(factory.hub);
const office = await createServer({
  root: fileURLToPath(new URL("../apps/office", import.meta.url)),
  server: {
    port: 5173,
    proxy: {
      "/api": { target: factory.url, headers: { authorization: `Bearer ${home.token}` } },
    },
  },
});
await office.listen();
office.printUrls();

process.once("SIGINT", async () => {
  await Promise.all([office.close(), factory.close()]);
  process.exit(0);
});
