import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openHome } from "../src/home.ts";
import { start } from "../src/start.ts";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
/** A machine of its own, with nothing on it. */
let dir: string;
const at = (...path: string[]) => join(dir, ...path);
const read = (...path: string[]) => readFileSync(at(...path), "utf8");

/** Types a command in a terminal of that machine. */
const run = (...args: string[]) =>
  new Promise<{ code: unknown; text: string }>((resolve) => {
    const env = { HOME: dir, USERPROFILE: dir, PATH: at("bin") };
    execFile(process.execPath, [CLI, ...args], { env }, (error, out, err) =>
      resolve({ code: error?.code ?? 0, text: out + err }),
    );
  });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "setup-"));
  mkdirSync(at("bin"));
});
afterEach(() => rmSync(dir, { recursive: true }));

// Every command starts a process, and this machine may be busy.
vi.setConfig({ testTimeout: 20_000 });

test("one command connects everything there is, and another undoes it", async () => {
  // Installed and never opened, so it has no folder yet.
  writeFileSync(at("bin", "claude"), "#!/bin/sh\necho '2.1.400 (Claude Code)'\n", { mode: 0o755 });
  // The other way around: inside an editor, where it is not a command.
  mkdirSync(at(".codex"));
  const mine = `${JSON.stringify({ hooks: { Stop: [{ hooks: [{ command: "say done" }] }] } }, null, 2)}\n`;
  writeFileSync(at(".codex", "hooks.json"), mine);
  mkdirSync(at(".t3", "userdata"), { recursive: true });
  writeFileSync(at(".t3", "userdata", "statev2.sqlite"), "");

  const connected = await run("connect");
  expect(connected.code).toBe(0);
  expect(connected.text).toMatch(/T3 Code +Connected/);
  expect(connected.text).toMatch(/Claude Code +Connected/);
  expect(connected.text).toMatch(/Codex +One step left: open a new Codex/);
  expect(connected.text).toContain(at(".codex", "hooks.json.before-agent-factory"));
  expect(connected.text).toContain("This goes for all your projects");
  expect(connected.text).toContain("Now open the office: npm start");
  expect(read(".claude", "settings.json")).toContain("asyncRewake");
  expect(read(".codex", "hooks.json")).toContain(at(".agent-factory", "hook.mjs"));

  const disconnected = await run("disconnect");
  expect(disconnected.code).toBe(0);
  expect(disconnected.text.match(/Disconnected/g)).toHaveLength(2);
  expect(existsSync(at(".claude", "settings.json"))).toBe(false);
  expect(read(".codex", "hooks.json")).toBe(mine);
  expect((await run("disconnect")).text.match(/was not connected/g)).toHaveLength(2);
});

test("what is not there is left alone", async () => {
  const { code, text } = await run("connect");
  expect(code).toBe(0);
  expect(text.match(/Not on this machine/g)).toHaveLength(3);
  expect(text).toContain("over HTTP");
  expect(text).not.toContain("all your projects");
  expect(existsSync(at(".claude"))).toBe(false);
  expect(existsSync(at(".codex"))).toBe(false);

  const asked = await run("connect", "codex");
  expect(asked.code).toBe(1);
  expect(asked.text).toContain("not installed");
});

test("trouble with one does not leave the others out", async () => {
  mkdirSync(at(".claude"));
  writeFileSync(at(".claude", "settings.json"), "{ oops");
  mkdirSync(at(".codex"));
  const { code, text } = await run("connect");
  expect(code).toBe(1);
  expect(text).toMatch(/Claude Code +Not connected\. .*not valid JSON/);
  expect(read(".claude", "settings.json")).toBe("{ oops");
  expect(existsSync(at(".codex", "hooks.json"))).toBe(true);
});

test("you can choose one, and get the link if the office is open", async () => {
  mkdirSync(at(".claude"));
  mkdirSync(at(".codex"));
  const factory = await start({ port: 0, home: openHome(at(".agent-factory")), webRoot: dir });
  const { text } = await run("connect", "claude");
  await factory.close();
  expect(text).toContain(`The office is open: ${factory.link}`);
  expect(text).toContain("npm start -- disconnect claude");
  expect(text).not.toContain("Codex");
  expect(existsSync(at(".codex", "hooks.json"))).toBe(false);

  const unknown = await run("connect", "cursor");
  expect(unknown.code).toBe(1);
  expect(unknown.text).toContain("Say claude or codex");
});
