#!/usr/bin/env node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { connect, disconnect, TOOLS, type Tool } from "./connectors/install.ts";
import { followT3 } from "./connectors/t3-code.ts";
import { playDemo } from "./demo.ts";
import { openHome } from "./home.ts";
import { AlreadyOpenError, DEFAULT_PORT, start } from "./start.ts";

const HELP = `
Agent Factory: your coding agents as a company you can watch.

Usage
  agent-factory [options]          Open the factory and leave it running
  agent-factory connect <tool>     Let the agents of a tool in: claude or codex
  agent-factory disconnect <tool>  Take the hooks of a tool out again

T3 Code needs no connecting.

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
  if (command) return console.log(`\n${setUp(command, tool)}\n`);

  // The demo gets a home of its own, which is gone when it closes.
  const demoHome = values.demo ? mkdtempSync(join(tmpdir(), "agent-factory-demo-")) : undefined;
  if (demoHome) process.once("exit", () => rmSync(demoHome, { recursive: true, force: true }));

  const factory = await start({
    port: values.port === undefined ? undefined : Number(values.port),
    host: values.host,
    home: openHome(demoHome),
  });
  const leave = values.demo ? playDemo(factory.hub) : await followT3(factory.hub);
  console.log(`\n  Agent Factory is open\n\n  ${factory.link}\n`);
  if (factory.links.length) {
    console.log(["From your other devices:", ...factory.links, ""].map((x) => `  ${x}`).join("\n"));
  }
  if (factory.isExposed) {
    console.log(
      "  Careful: this machine is on the internet, and now the office is too. To open it",
    );
    console.log(
      "  only for your own devices, use --host with an address of your private network.\n",
    );
  }
  console.log("  Whoever has a link can come in. Press Ctrl+C to close.\n");

  const close = async () => {
    leave?.();
    await factory.close();
    process.exit(0);
  };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
}

function setUp(command: string, tool = ""): string {
  const isTool = (name: string): name is Tool => (TOOLS as readonly string[]).includes(name);
  if (command !== "connect" && command !== "disconnect") {
    throw new Error(`There is no "${command}" command. Try --help.`);
  }
  if (!isTool(tool)) throw new Error(`Say which tool to ${command}: ${TOOLS.join(" or ")}.`);

  const name = { claude: "Claude Code", codex: "Codex" }[tool];
  if (command === "disconnect") {
    const { file, found } = disconnect(tool, openHome());
    return found
      ? `  ${name} is disconnected. Its hooks are gone from ${file}`
      : `  ${name} was not connected.`;
  }
  const { file, backup } = connect(tool, openHome());
  const lines = [`${name} is connected, through hooks in ${file}`];
  if (backup) lines.push(`The file as it was before is in ${backup}`);
  lines.push(
    "",
    tool === "codex"
      ? "One step is left: open Codex, type /hooks and trust them. Codex skips them until then."
      : "Your next message to Claude Code opens its office.",
    "While the office is on your screen, agents that finish wait there for your verdict.",
  );
  return lines.map((line) => `  ${line}`.trimEnd()).join("\n");
}

main().catch((error: Error & { code?: string }) => {
  if (error instanceof AlreadyOpenError) {
    console.log(`\n  Agent Factory is already open\n\n  ${error.link}\n`);
    return;
  }
  const busy = error.code === "EADDRINUSE";
  console.error(busy ? "That port is taken. Choose another one with --port." : error.message);
  process.exitCode = 1;
});
