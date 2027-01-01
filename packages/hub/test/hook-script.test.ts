import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { latestReport } from "@obradoiro/protocol";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connect } from "../src/connectors/install.ts";
import { type Home, openHome } from "../src/home.ts";
import { type Running, start } from "../src/start.ts";

let dir: string;
let home: Home;
let workshop: Running;

/** Runs a hook the way Claude Code does. */
const run = (command: string, args: string[], input: object) =>
  new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
    const child = spawn(command, args, { env: { ...process.env, T3CODE_THREAD_ID: undefined } });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("close", (code) => resolve({ code, out, err }));
    child.stdin.end(JSON.stringify(input));
  });
const step = (event: string, input: object = {}, ...args: string[]) =>
  run(process.execPath, [join(home.dir, "hook.mjs"), "claude-code", ...args], {
    hook_event_name: event,
    session_id: "s1",
    transcript_path: join(dir, "s1.jsonl"),
    cwd: dir,
    ...input,
  });
const finish = (message: string) =>
  step("SubagentStop", { agent_id: "a1", agent_type: "Explore", last_assistant_message: message });
const report = () => latestReport(workshop.hub.state, "claude:a1");
const ceo = () => workshop.hub.state.agents["claude:s1:ceo"];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "script-"));
  home = openHome(join(dir, "home"));
  connect("claude", home, { dir, version: "2.1.400" });
  workshop = await start({ port: 0, home, webRoot: dir });
  mkdirSync(join(dir, "s1", "subagents"), { recursive: true });
  writeFileSync(
    join(dir, "s1", "subagents", "agent-a1.meta.json"),
    '{"description":"Look around"}',
  );
  await step("SubagentStart", { agent_id: "a1", agent_type: "Explore" });
});
afterEach(async () => {
  await workshop.close();
  rmSync(dir, { recursive: true });
});

// Every step starts a process, and this machine may be busy.
vi.setConfig({ testTimeout: 20_000, hookTimeout: 20_000 });

test("an agent that finishes hears what you think, and so does a CEO at rest", async () => {
  const leave = workshop.hub.enter();
  const waiting = finish("Nothing here.");
  await vi.waitFor(() => expect(report()?.summary).toBe("Nothing here."), 5000);
  await workshop.hub.review(report()?.id ?? "", {
    verdict: "changes_requested",
    feedback: "Look again",
  });
  const { code, out } = await waiting;
  expect(code).toBe(0);
  expect(JSON.parse(out)).toMatchObject({ decision: "block" });
  expect(out).toContain("Look again");

  leave();
  expect(await finish("Found it.")).toEqual({ code: 0, out: "", err: "" });
  await step("UserPromptSubmit", { prompt: "How is it going?" });
  const resting = step("Stop", { background_tasks: [] }, "wait");
  await vi.waitFor(() => expect(ceo()?.status).toBe("idle"), 5000);
  const { delivery } = await workshop.hub.review(report()?.id ?? "", {
    verdict: "changes_requested",
    feedback: "Say where",
  });
  expect(delivery).toBe("ceo");
  const woken = await resting;
  expect(woken.code).toBe(2);
  expect(woken.err).toContain("Say where");
});

test("somebody who has to stop is stopped on their next step, and nobody else", async () => {
  const settings = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
  const { command } = settings.hooks.PreToolUse.at(-1).hooks[0];
  const a1 = { hook_event_name: "PreToolUse", session_id: "s1", agent_id: "a1", tool_name: "Read" };
  const check = async (input: object) => (await run("sh", ["-c", command], input)).out;
  expect(await check(a1)).toBe("");

  writeFileSync(join(home.dir, "stop.json"), JSON.stringify({ a1: Date.now() + 60_000, b2: 1 }));
  expect(JSON.parse(await check(a1))).toMatchObject({
    continue: false,
    hookSpecificOutput: { permissionDecision: "deny" },
  });
  expect(await check({ ...a1, agent_id: "b2" })).toBe("");
  expect(await check({ ...a1, agent_id: undefined })).toBe("");
});

test("the hooks you have connected keep quiet in what Obradoiro runs itself", async () => {
  vi.stubEnv("OBRADOIRO_RUN", "1");
  await step("UserPromptSubmit", { prompt: "How is it going?" });
  expect(ceo()?.lastPrompt).toBeUndefined();
  await step("UserPromptSubmit", { prompt: "How is it going?" }, "run");
  expect(ceo()?.lastPrompt?.text).toBe("How is it going?");
  vi.unstubAllEnvs();
});

test("a closed office never gets in the way", async () => {
  const leave = workshop.hub.enter();
  const waiting = finish("Done.");
  await vi.waitFor(() => expect(report()).toBeDefined(), 5000);
  await workshop.close();
  leave();
  expect(await waiting).toEqual({ code: 0, out: "", err: "" });
  expect(await finish("Done.")).toEqual({ code: 0, out: "", err: "" });
});
