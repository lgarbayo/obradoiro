#!/usr/bin/env node
import { parseArgs } from "node:util";
import { AlreadyOpenError, DEFAULT_PORT, start } from "./start.ts";

const HELP = `
Agent Factory: your coding agents as a company you can watch.

Usage
  agent-factory [options]     Open the factory and leave it running

Options
  --port <number>    Port to listen on (default ${DEFAULT_PORT})
  --host <address>   Address to listen on (default 127.0.0.1, only this machine)
  --help             Show this help
`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      port: { type: "string" },
      host: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return console.log(HELP);

  const factory = await start({
    port: values.port === undefined ? undefined : Number(values.port),
    host: values.host,
  });
  console.log(`\n  Agent Factory is open\n\n  ${factory.link}\n\n  Press Ctrl+C to close it.\n`);

  const close = async () => {
    await factory.close();
    process.exit(0);
  };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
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
