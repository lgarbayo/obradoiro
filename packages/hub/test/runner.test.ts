import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Guard } from "../src/connectors/guard.ts";
import { Runner } from "../src/connectors/runner.ts";
import { openHome } from "../src/home.ts";
import { Hub } from "../src/hub.ts";

/** Repeats what you tell it. Some words are special. */
const CLAUDE = `
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
const args = process.argv.slice(2);
appendFileSync("runs.jsonl", JSON.stringify({ args, mark: process.env.OBRADOIRO_RUN, t3: process.env.T3CODE_THREAD_ID }) + "\\n");
if (args.includes("broken")) { console.error("There is no such model."); process.exit(1); }
const session_id = args[args.findIndex((arg) => arg === "--session-id" || arg === "--resume") + 1];
const say = (line) => console.log(JSON.stringify({ session_id, ...line }));
for await (const line of createInterface({ input: process.stdin })) {
  const text = JSON.parse(line).message.content;
  say({ type: "system", subtype: "init" });
  if (text === "Take your time") continue;
  say({ type: "result", result: "You said: " + text });
}
`;

/** The same, in the way of Codex: one thing at a time, and then it leaves. */
const CODEX = `
import { appendFileSync, existsSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
const args = process.argv.slice(2);
appendFileSync("runs.jsonl", JSON.stringify({ args }) + "\\n");
let text = "";
for await (const chunk of process.stdin) text += chunk;
const say = (line) => console.log(JSON.stringify(line));
say({ type: "thread.started", thread_id: "c1" });
if (text === "Wait for me") while (!existsSync("go")) await wait(20);
let items = 0;
const item = (rest) => say({ type: "item.completed", item: { id: "item_" + items++, ...rest } });
if (text === "Get help") item({ type: "collab_tool_call", tool: "spawn_agent", prompt: "Look it up", receiver_thread_ids: ["h1"] });
item({ type: "command_execution", command: "/bin/bash -lc 'npm test'", status: "completed" });
item({ type: "agent_message", text: "You said: " + text });
say({ type: "turn.completed" });
`;

let dir: string;
let folder: string;
let hub: Hub;
let runner: Runner;

const command = (name: string, code: string) => {
  const file = join(dir, `${name}.mjs`);
  writeFileSync(file, `#!${process.execPath}\n${code}`, { mode: 0o755 });
  return file;
};
const ceoOf = (officeId: string) => hub.state.agents[`${officeId}:ceo`];
const answerOf = (officeId: string) => ceoOf(officeId)?.lastAnswer?.text;
const runs = () =>
  readFileSync(join(folder, "runs.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "obradoiro-"));
  folder = join(dir, "corner-shop");
  mkdirSync(folder);
  vi.stubEnv("CLAUDE_CONFIG_DIR", dir);
  vi.stubEnv("T3CODE_THREAD_ID", "somebody-else");
  hub = new Hub();
  const home = openHome(join(dir, "home"));
  const commands = { "claude-code": command("claude", CLAUDE), codex: command("codex", CODEX) };
  runner = new Runner(hub, home, { guard: new Guard(home), commands });
  runner.offer();
});

afterEach(async () => {
  await runner.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("Claude Code", () => {
  const open = (text: string, model?: string) => hub.open("claude-code", { folder, text, model });

  test("opens an office in the folder you choose, with your words for its CEO", async () => {
    const officeId = await open("Hello", "haiku");
    expect(hub.state.offices[officeId]).toMatchObject({
      source: "claude-code",
      project: "corner-shop",
      folder,
      via: "runner",
    });
    expect(ceoOf(officeId)).toMatchObject({ model: "haiku", lastPrompt: { text: "Hello" } });
    await vi.waitFor(() => expect(answerOf(officeId)).toBe("You said: Hello"));
    expect(ceoOf(officeId)?.status).toBe("idle");
  });

  test("what you say never goes in the command", async () => {
    await open("--dangerously-skip-permissions");
    const [{ args, mark, t3 }] = runs();
    expect(args).not.toContain("--dangerously-skip-permissions");
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("acceptEdits");
    expect(mark).toBe("1");
    expect(t3).toBeUndefined();
  });

  test("leaves the permissions as you have them, if you have chosen", async () => {
    const settings = { permissions: { defaultMode: "plan" } };
    writeFileSync(join(dir, "settings.json"), JSON.stringify(settings));
    await open("Hello");
    expect(runs()[0].args).not.toContain("--permission-mode");
  });

  test("hears you while it works", async () => {
    const officeId = await open("Take your time");
    expect(ceoOf(officeId)?.status).toBe("working");
    await hub.tell(`${officeId}:ceo`, "How is it going?");
    await vi.waitFor(() => expect(answerOf(officeId)).toBe("You said: How is it going?"));
    expect(runs()).toHaveLength(1);
  });

  test("stays while its people work, and then leaves until you say something", async () => {
    const officeId = await open("Hello");
    const agent = { id: "claude:a1", name: "Somebody" };
    hub.publish({ type: "agent.hired", officeId, agent });
    await vi.waitFor(() => expect(ceoOf(officeId)?.status).toBe("idle"));
    await hub.tell(`${officeId}:ceo`, "Still there?");
    await vi.waitFor(() => expect(answerOf(officeId)).toBe("You said: Still there?"));
    expect(runs()).toHaveLength(1);

    hub.publish({ type: "agent.status", officeId, agentId: "claude:a1", status: "done" });
    await new Promise((resolve) => setTimeout(resolve, 2500));
    await hub.tell(`${officeId}:ceo`, "And now?");
    await vi.waitFor(() => expect(answerOf(officeId)).toBe("You said: And now?"));
    expect(runs()).toHaveLength(2);
    const { args } = runs()[1];
    expect(`claude:${args[args.indexOf("--resume") + 1]}`).toBe(officeId);
  });

  test("stops with everybody it has launched, and hears you again afterwards", async () => {
    const officeId = await open("Take your time");
    hub.publish({ type: "agent.hired", officeId, agent: { id: "claude:a1", name: "Somebody" } });
    await hub.dismiss(`${officeId}:ceo`);
    expect(ceoOf(officeId)?.status).toBe("idle");
    expect(hub.state.agents["claude:a1"]?.status).toBe("stopped");
    await hub.tell(`${officeId}:ceo`, "Try again");
    await vi.waitFor(() => expect(answerOf(officeId)).toBe("You said: Try again"));
  });

  test("nobody is still at work after a closing without a goodbye", () => {
    const office = { id: "claude:s1", title: "Shop", source: "claude-code", via: "runner", folder };
    hub.publish({ type: "office.opened", office, ceo: { id: "claude:s1:ceo" } });
    hub.publish({ type: "ceo.prompted", officeId: office.id, text: "Hello" });
    const { seq, state, settings } = hub;
    const later = new Hub({ saved: { seq, state, settings } });
    const home = openHome(join(dir, "home"));
    new Runner(later, home, { guard: new Guard(home) });
    expect(later.state.agents["claude:s1:ceo"]?.status).toBe("idle");
  });

  test("closes the office, whatever it was doing", async () => {
    const officeId = await open("Take your time");
    await hub.close(officeId);
    expect(hub.state.offices).toEqual({});
  });

  test("says why an office does not open, and leaves nothing behind", async () => {
    await expect(open("Hello", "broken")).rejects.toThrow("There is no such model.");
    await expect(hub.open("claude-code", { folder: "shop", text: "Hello" })).rejects.toThrow(
      "Write the whole path of the folder.",
    );
    const nowhere = join(dir, "nowhere");
    await expect(hub.open("claude-code", { folder: nowhere, text: "Hello" })).rejects.toThrow(
      `There is no folder ${nowhere}.`,
    );
    expect(hub.state.offices).toEqual({});
  });
});

describe("Codex", () => {
  const open = (text: string) => hub.open("codex", { folder, text });

  test("opens an office, and shows what it prints", async () => {
    const officeId = await open("Get help");
    expect(officeId).toBe("codex:c1");
    await vi.waitFor(() => expect(answerOf(officeId)).toBe("You said: Get help"));
    expect(ceoOf(officeId)?.log).toMatchObject([
      { kind: "run", label: "Running npm test" },
      { kind: "say", label: "You said: Get help" },
    ]);
    expect(hub.state.agents["codex:h1"]).toMatchObject({ name: "Look it up", status: "done" });
    expect(runs()[0].args).toEqual(["exec", "--sandbox", "workspace-write", "--json", "-"]);
  });

  test("hears you when it has finished what it was doing", async () => {
    const officeId = await open("Wait for me");
    await hub.tell(`${officeId}:ceo`, "First");
    await hub.tell(`${officeId}:ceo`, "Second");
    expect(runs()).toHaveLength(1);
    writeFileSync(join(folder, "go"), "");
    await vi.waitFor(() => expect(answerOf(officeId)).toBe("You said: First\n\nSecond"));
    expect(runs()[1].args).toEqual(["exec", "resume", "--json", "c1", "-"]);
  });

  test("cannot stop only one of its people", async () => {
    const officeId = await open("Wait for me");
    hub.publish({ type: "agent.hired", officeId, agent: { id: "codex:h1", name: "Helper" } });
    await expect(hub.dismiss("codex:h1")).rejects.toThrow("Stop the CEO, and everybody stops.");
    await hub.dismiss(`${officeId}:ceo`);
    expect(hub.state.agents["codex:h1"]?.status).toBe("stopped");
  });
});
