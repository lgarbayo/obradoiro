#!/usr/bin/env node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { followT3 } from "./connectors/t3-code.ts";
import { playDemo } from "./demo.ts";
import { openHome } from "./home.ts";
import { setUp } from "./setup.ts";
import { AlreadyOpenError, DEFAULT_PORT, start } from "./start.ts";

const HELP = `
Obradoiro: the workshop where your coding agents work.

Usage
  obradoiro [options]          Open the office and leave it running
  obradoiro connect [tool]     Connect every tool on this machine, or only one:
                               claude or codex
  obradoiro disconnect [tool]  Undo it

Options
  --demo             Watch a made-up company at work. Your own office is left alone
  --port <number>    Port to listen on (default ${DEFAULT_PORT})
  --host <address>   Address to listen on (default 127.0.0.1, only this machine).
                     To open it from other devices, the one it has on your private network
  --help             Show this help
`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      demo: { type: "boolean" },
      port: { type: "string" },
      host: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return console.log(HELP);
  const [command, tool] = positionals;
  if (command) {
    const { text, failed } = await setUp(command, tool);
    if (failed) process.exitCode = 1;
    return console.log(`\n${text}\n`);
  }

  // The demo gets a home of its own, which is gone when it closes.
  const demoHome = values.demo ? mkdtempSync(join(tmpdir(), "obradoiro-demo-")) : undefined;
  if (demoHome) process.once("exit", () => rmSync(demoHome, { recursive: true, force: true }));

  const workshop = await start({
    port: values.port === undefined ? undefined : Number(values.port),
    host: values.host,
    home: openHome(demoHome),
  });
  const leave = values.demo ? playDemo(workshop.hub) : await followT3(workshop.hub);
  console.log(`\n  Obradoiro is open\n\n  ${workshop.link}\n`);
  if (workshop.links.length) {
    console.log(
      ["From your other devices:", ...workshop.links, ""].map((x) => `  ${x}`).join("\n"),
    );
  }
  if (workshop.isExposed) {
    console.log(
      "  Careful: this machine is on the internet, and now the office is too. To open it",
    );
    console.log(
      "  only for your own devices, use --host with an address of your private network.\n",
    );
  }
  if (!values.demo) {
    console.log(
      "  Leave this running and work in your own projects as always. Your agents show up",
    );
    console.log("  on that page by themselves.\n");
  }
  console.log("  Whoever has a link can come in. Press Ctrl+C to close.\n");

  const close = async () => {
    leave?.();
    await workshop.close();
    process.exit(0);
  };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
}

main().catch((error: Error & { code?: string }) => {
  if (error instanceof AlreadyOpenError) {
    console.log(`\n  Obradoiro is already open\n\n  ${error.link}\n`);
    return;
  }
  const busy = error.code === "EADDRINUSE";
  console.error(busy ? "That port is taken. Choose another one with --port." : error.message);
  process.exitCode = 1;
});
