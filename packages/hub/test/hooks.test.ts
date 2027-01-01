import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { latestReport } from "@obradoiro/protocol";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Guard } from "../src/connectors/guard.ts";
import { FrontDesk, type HookCall, yourWords } from "../src/connectors/hooks.ts";
import { openHome } from "../src/home.ts";
import { Hub } from "../src/hub.ts";

const CLAUDE = "claude:s1";
const CODEX = "codex:s2";

let dir: string;
let hub: Hub;
let desk: FrontDesk;

const call = (
  source: HookCall["source"],
  event: string,
  input: Partial<HookCall["input"]> = {},
  {
    signal = new AbortController().signal,
    ...rest
  }: Partial<HookCall> & { signal?: AbortSignal } = {},
) =>
  desk.answer(
    {
      source,
      at: Date.now(),
      ...rest,
      input: {
        hook_event_name: event,
        session_id: source === "codex" ? "s2" : "s1",
        transcript_path: join(dir, "s1.jsonl"),
        cwd: "/home/me/corner-shop",
        ...input,
      },
    },
    signal,
  );
const claude = (
  event: string,
  input?: Partial<HookCall["input"]>,
  more?: Parameters<typeof call>[3],
) => call("claude-code", event, input, more);
const codex = (
  event: string,
  input?: Partial<HookCall["input"]>,
  more?: Parameters<typeof call>[3],
) => call("codex", event, input, more);

/** Claude Code writes one of these for every agent it launches. */
const writeCard = (id: string, card: object) => {
  const folder = join(dir, "s1", "subagents");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `agent-${id}.meta.json`), JSON.stringify(card));
};
const hire = async (id: string, name = "Fix the bug", type = "general-purpose") => {
  await claude("PreToolUse", {
    tool_name: "Agent",
    tool_use_id: `call-${id}`,
    tool_input: { description: name, prompt: `Please: ${name}`, subagent_type: type },
  });
  writeCard(id, { agentType: type, description: name, toolUseId: `call-${id}`, model: "haiku" });
  await claude("SubagentStart", { agent_id: id, agent_type: type });
};
const finish = (id: string, message: string, more?: Parameters<typeof call>[3]) =>
  claude(
    "SubagentStop",
    { agent_id: id, agent_type: "general-purpose", last_assistant_message: message },
    more,
  );
const reportOf = (id: string) => latestReport(hub.state, id);
const pause = () => new Promise((resolve) => setTimeout(resolve, 30));
const isSettled = (promise: Promise<unknown>) =>
  Promise.race([promise.then(() => true), new Promise((r) => setTimeout(r, 30, false))]);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hooks-"));
  hub = new Hub();
  desk = new FrontDesk(hub, { farewellMs: 0 });
});
afterEach(() => rmSync(dir, { recursive: true }));

describe("a session of Claude Code", () => {
  test("is an office named after your first message", async () => {
    await claude("UserPromptSubmit", { prompt: "Get the checkout ready" });
    await claude("UserPromptSubmit", { prompt: "And the emails" });
    expect(hub.state.offices[CLAUDE]).toMatchObject({
      title: "Get the checkout ready",
      project: "corner-shop",
      source: "claude-code",
    });
    expect(hub.state.agents[`${CLAUDE}:ceo`]).toMatchObject({
      status: "working",
      provider: "Claude",
      lastPrompt: { text: "And the emails" },
    });
  });

  test("hires an employee for each agent, with its assignment", async () => {
    await claude("UserPromptSubmit", { prompt: "Go" });
    await hire("a1", "Fix the bug", "my-plugin:debugger");
    expect(hub.state.agents["claude:a1"]).toMatchObject({
      name: "Fix the bug",
      role: "debugger",
      model: "haiku",
      brief: "Please: Fix the bug",
      managerId: `${CLAUDE}:ceo`,
      status: "working",
    });
  });

  test("tells apart agents hired at the same time", async () => {
    for (const id of ["a1", "a2"]) {
      await claude("PreToolUse", {
        tool_name: "Agent",
        tool_use_id: `call-${id}`,
        tool_input: { description: `Job ${id}`, prompt: `Do ${id}` },
      });
      writeCard(id, { description: `Job ${id}`, toolUseId: `call-${id}` });
    }
    await claude("SubagentStart", { agent_id: "a2", agent_type: "general-purpose" });
    await claude("SubagentStart", { agent_id: "a1", agent_type: "general-purpose" });
    expect(hub.state.agents["claude:a1"]).toMatchObject({ name: "Job a1", brief: "Do a1" });
    expect(hub.state.agents["claude:a2"]).toMatchObject({ name: "Job a2", brief: "Do a2" });
  });

  test("waits for a card that is not written yet", async () => {
    const start = claude("SubagentStart", { agent_id: "a1", agent_type: "Explore" });
    writeCard("a1", { description: "Look around", toolUseId: "x" });
    await start;
    expect(hub.state.agents["claude:a1"]).toMatchObject({ name: "Look around", role: "Explore" });
  });

  test("manages without the card", async () => {
    await claude("PreToolUse", {
      tool_name: "Agent",
      tool_use_id: "x",
      tool_input: { description: "Look around", prompt: "Go", subagent_type: "Explore" },
    });
    await claude("SubagentStart", { agent_id: "a1", agent_type: "Explore" });
    expect(hub.state.agents["claude:a1"]).toMatchObject({ name: "Look around", brief: "Go" });
  });

  test("says what each one is doing", async () => {
    await hire("a1");
    await claude("PreToolUse", {
      agent_id: "a1",
      agent_type: "general-purpose",
      model: "claude-haiku-5-5",
      tool_name: "Read",
      tool_input: { file_path: "/x/cart.ts" },
    });
    expect(hub.state.agents["claude:a1"]).toMatchObject({
      model: "claude-haiku-5-5",
      activity: { kind: "read", label: "Reading cart.ts" },
      steps: 1,
    });
  });

  test("says what did not work out", async () => {
    await hire("a1");
    const step = {
      agent_id: "a1",
      tool_name: "Bash",
      tool_use_id: "t1",
      tool_input: { command: "npm test" },
    };
    await claude("PreToolUse", step);
    await claude("PostToolUseFailure", { ...step, error: "Exit code 1" });
    await claude("PreToolUse", { ...step, tool_use_id: "t2" });
    await claude("PostToolUseFailure", { ...step, tool_use_id: "t2", is_interrupt: true });
    expect(hub.state.agents["claude:a1"]).toMatchObject({
      steps: 2,
      log: [{ label: "Running npm test", failed: true }, { label: "Running npm test" }],
    });
    expect(hub.state.agents["claude:a1"]?.log?.[1]?.failed).toBeUndefined();
  });

  test("repeats what they say while they work", async () => {
    await claude("UserPromptSubmit", { prompt: "Go" });
    await hire("a1");
    const say = (file: string, uuid: string, text: string, extra: object = {}) =>
      appendFileSync(
        join(dir, file),
        `${JSON.stringify({
          type: "assistant",
          uuid,
          timestamp: new Date().toISOString(),
          message: { content: [{ type: "text", text }] },
          ...extra,
        })}\n`,
      );
    const read = (agent_id?: string) =>
      claude("PreToolUse", { agent_id, tool_name: "Read", tool_input: {} });
    const helper = join("s1", "subagents", "agent-a1.jsonl");
    say(helper, "u1", "I will start with the cart.", { isSidechain: true });
    await read("a1");
    await read("a1");
    say("s1.jsonl", "u0", "From another day.", { timestamp: "2026-01-01T00:00:00Z" });
    await read();
    say("s1.jsonl", "u2", "Somebody is on it.");
    say("s1.jsonl", "u3", "", { message: { content: [{ type: "tool_use" }] } });
    await read();
    const said = (id: string) =>
      hub.state.agents[id]?.log?.filter(({ kind }) => kind === "say").map(({ label }) => label);
    expect(said("claude:a1")).toEqual(["I will start with the cart."]);
    expect(said(`${CLAUDE}:ceo`)).toEqual(["Somebody is on it."]);
  });

  test("knows the plan of each one", async () => {
    await hire("a1");
    await claude("PreToolUse", {
      agent_id: "a1",
      tool_name: "TodoWrite",
      tool_input: { todos: [{ content: "Find it", status: "in_progress" }] },
    });
    expect(hub.state.agents["claude:a1"]?.plan).toEqual([{ text: "Find it", status: "active" }]);
  });

  test("shows who is waiting for you", async () => {
    await hire("a1");
    await claude("PermissionRequest", { agent_id: "a1", agent_type: "x", tool_name: "Bash" });
    expect(hub.state.agents["claude:a1"]?.status).toBe("waiting");
    await claude("PreToolUse", { tool_name: "AskUserQuestion", tool_input: {} });
    expect(hub.state.agents[`${CLAUDE}:ceo`]?.status).toBe("waiting");
    await claude("PostToolUse", { tool_name: "AskUserQuestion", tool_input: {} });
    expect(hub.state.agents[`${CLAUDE}:ceo`]?.status).toBe("working");
  });

  test("does not take the messages of its agents for yours", async () => {
    await claude("UserPromptSubmit", { prompt: "Get the checkout ready" });
    await claude("Stop", { background_tasks: [] });
    await claude("UserPromptSubmit", {
      prompt: "<task-notification>\n<task-id>a1</task-id>\n</task-notification>",
    });
    expect(hub.state.agents[`${CLAUDE}:ceo`]).toMatchObject({
      status: "working",
      lastPrompt: { text: "Get the checkout ready" },
    });
  });

  test("does not go back to work because of a call that was late", async () => {
    await claude("UserPromptSubmit", { prompt: "Go" });
    const before = Date.now() - 1000;
    await claude("Stop", { background_tasks: [] });
    await claude("PreToolUse", { tool_name: "Read", tool_input: {} }, { at: before });
    expect(hub.state.agents[`${CLAUDE}:ceo`]?.status).toBe("idle");
  });

  test("ignores the helpers that Claude Code uses for itself", async () => {
    await claude("UserPromptSubmit", { prompt: "Go" });
    await finish("suggestion", "Maybe run the tests?");
    expect(hub.state.agents["claude:suggestion"]).toBeUndefined();
    expect(hub.state.reports).toEqual({});
  });

  test("closes when it ends", async () => {
    await claude("UserPromptSubmit", { prompt: "Go" });
    await claude("SessionEnd");
    await vi.waitFor(() => expect(hub.state.offices).toEqual({}));
  });

  test("stays open after it ends while there is something to read", async () => {
    await hire("a1");
    await hire("a2");
    await finish("a1", "Done");
    await claude("SessionEnd");
    await pause();
    expect(hub.state.agents["claude:a2"]?.status).toBe("stopped");
    expect(reportOf("claude:a1")?.status).toBe("pending");
    await hub.review(reportOf("claude:a1")?.id ?? "", { verdict: "approved" });
    await vi.waitFor(() => expect(hub.state.offices).toEqual({}));
  });

  test("stays open if the session is resumed", async () => {
    await claude("UserPromptSubmit", { prompt: "Go" });
    await claude("SessionEnd");
    await claude("PreToolUse", { tool_name: "Read" }, { at: Date.now() - 5000 });
    await claude("UserPromptSubmit", { prompt: "Wait" });
    await pause();
    expect(Object.keys(hub.state.offices)).toEqual([CLAUDE]);
  });

  test("notices who was cut off", async () => {
    await hire("a1");
    await hire("a2");
    await claude("Stop", { background_tasks: [{ id: "a2", type: "subagent" }] });
    expect(hub.state.agents["claude:a1"]?.status).toBe("stopped");
    expect(hub.state.agents["claude:a2"]?.status).toBe("working");
  });
});

describe("handing in a report", () => {
  test("does not hold anybody up when you are not looking", async () => {
    await hire("a1");
    expect(await finish("a1", "It was a typo.")).toEqual({});
    expect(reportOf("claude:a1")).toMatchObject({ status: "pending", summary: "It was a typo." });
  });

  test("your notes go back to the agent, who tries again", async () => {
    hub.enter();
    await hire("a1");
    const first = finish("a1", "It was a typo.");
    expect(await isSettled(first)).toBe(false);
    await hub.review(reportOf("claude:a1")?.id ?? "", {
      verdict: "changes_requested",
      feedback: "Add a test",
    });
    const { output = "" } = await first;
    expect(JSON.parse(output)).toMatchObject({ decision: "block" });
    expect(JSON.parse(output).reason).toContain("Add a test");
    expect(hub.state.agents["claude:a1"]?.status).toBe("working");

    const second = finish("a1", "Added a test.");
    expect(await isSettled(second)).toBe(false);
    await hub.review(reportOf("claude:a1")?.id ?? "", { verdict: "approved" });
    expect(await second).toEqual({});
    expect(reportOf("claude:a1")).toMatchObject({ round: 2, status: "approved" });
  });

  test("lets go when the agent is cancelled", async () => {
    hub.enter();
    await hire("a1");
    const gone = new AbortController();
    const waiting = finish("a1", "Done", { signal: gone.signal });
    expect(await isSettled(waiting)).toBe(false);
    gone.abort();
    expect(await waiting).toEqual({});
    expect(reportOf("claude:a1")).toMatchObject({ status: "pending", holdUntil: null });
  });

  test("prefers the report that was handed over with a tool", async () => {
    await hire("a1");
    await claude("PreToolUse", {
      agent_id: "a1",
      agent_type: "general-purpose",
      tool_name: "SubagentHandback",
      tool_input: { message: "The whole story" },
    });
    await finish("a1", "All done!");
    expect(reportOf("claude:a1")?.summary).toBe("The whole story");
  });

  test("takes the result of an agent that leaves without a word", async () => {
    await claude("PreToolUse", {
      tool_name: "Agent",
      tool_use_id: "x",
      tool_input: { description: "Read the docs", prompt: "Go", subagent_type: "web-fetch" },
    });
    writeCard("w1", { description: "Read the docs", toolUseId: "x" });
    await claude("PreToolUse", { agent_id: "w1", agent_type: "web-fetch", tool_name: "WebFetch" });
    await claude("PostToolUse", {
      tool_name: "Agent",
      tool_response: {
        status: "completed",
        agentId: "w1",
        content: [{ type: "text", text: "It says no." }],
      },
    });
    expect(reportOf("claude:w1")).toMatchObject({ status: "pending", summary: "It says no." });
  });
});

describe("stopping somebody", () => {
  const stopList = () => {
    try {
      return Object.keys(JSON.parse(readFileSync(join(dir, "home", "stop.json"), "utf8")));
    } catch {
      return [];
    }
  };
  const openDesk = (isOn: boolean) => {
    hub = new Hub();
    const guard = new Guard(openHome(join(dir, "home")), () => isOn);
    desk = new FrontDesk(hub, { farewellMs: 0, guard });
  };

  test("leaves word for them until they have stopped", async () => {
    openDesk(true);
    await claude("UserPromptSubmit", { prompt: "Get the checkout ready" });
    await hire("a1");
    await hub.dismiss("claude:a1");
    expect(hub.state.agents["claude:a1"]?.status).toBe("dismissed");
    expect(stopList()).toEqual(["a1"]);

    await hub.dismiss(`${CLAUDE}:ceo`);
    expect(stopList()).toEqual(["a1", "s1"]);
    await claude("Stopped", { agent_id: "a1" });
    await claude("Stopped");
    expect(stopList()).toEqual([]);
    expect(hub.state.agents[`${CLAUDE}:ceo`]?.status).toBe("idle");
    expect(hub.state.agents["claude:a1"]?.status).toBe("dismissed");
  });

  test("needs the hook of this version", async () => {
    openDesk(false);
    await claude("UserPromptSubmit", { prompt: "Get the checkout ready" });
    await hire("a1");
    await expect(hub.dismiss("claude:a1")).rejects.toThrow("connect");
    expect(hub.state.agents["claude:a1"]?.status).toBe("working");
  });
});

describe("notes for an agent that has left", () => {
  const review = () =>
    hub.review(reportOf("claude:a1")?.id ?? "", {
      verdict: "changes_requested",
      feedback: "Add a test",
    });
  beforeEach(async () => {
    await hire("a1");
    await finish("a1", "Done");
  });

  test("wake up a CEO who is resting", async () => {
    const line = claude("Stop", { background_tasks: [] }, { canWait: true });
    expect(await isSettled(line)).toBe(false);
    expect((await review()).delivery).toBe("ceo");
    const { error, exitCode } = await line;
    expect(exitCode).toBe(2);
    expect(error).toContain('"Fix the bug" (a1)');
    expect(error).toContain("Add a test");
    expect(hub.state.agents[`${CLAUDE}:ceo`]?.status).toBe("working");
  });

  test("wait for a CEO who is busy", async () => {
    await claude("UserPromptSubmit", { prompt: "Carry on" });
    expect((await review()).delivery).toBe("queued");
    const { output = "" } = await claude("Stop", { background_tasks: [] });
    expect(JSON.parse(output).reason).toContain("Add a test");
    expect(reportOf("claude:a1")?.delivery).toBe("ceo");
    // And they are only said once.
    expect(await claude("Stop", { background_tasks: [] })).toEqual({});
  });

  test("are kept while the hub is closed", async () => {
    await claude("UserPromptSubmit", { prompt: "Carry on" });
    await review();
    hub = new Hub({ saved: structuredClone(hub.save()) });
    desk = new FrontDesk(hub);
    const { error } = await claude("Stop", { background_tasks: [] }, { canWait: true });
    expect(error).toContain("Add a test");
  });

  test("nobody waits forever when there is nothing to wait for", async () => {
    desk = new FrontDesk(hub, { farewellMs: 0, listenMs: 50 });
    const line = claude("Stop", { background_tasks: [] }, { canWait: true });
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(await isSettled(line)).toBe(false);
    await hub.review(reportOf("claude:a1")?.id ?? "", { verdict: "approved" });
    expect(await line).toEqual({});
  });

  test("anything else you say gets to a CEO at rest, and waits for one at work", async () => {
    const ceoId = `${CLAUDE}:ceo`;
    await claude("UserPromptSubmit", { prompt: "Get the checkout ready" });
    await hub.tell(ceoId, "And the emails");
    const { error } = await claude(
      "Stop",
      { background_tasks: [], last_assistant_message: "The checkout is ready." },
      { canWait: true },
    );
    expect(error).toBe("And the emails");

    const line = claude("Stop", { background_tasks: [] }, { canWait: true });
    expect(await isSettled(line)).toBe(false);
    await hub.tell(ceoId, "And the menu");
    expect(await line).toMatchObject({ error: "And the menu", exitCode: 2 });
    expect(hub.state.agents[ceoId]).toMatchObject({
      status: "working",
      lastPrompt: { text: "And the menu" },
    });

    await claude("Stop", { background_tasks: [], last_assistant_message: "All ready." });
    expect(hub.state.agents[ceoId]?.lastAnswer?.text).toBe("All ready.");
    await expect(hub.tell(ceoId, "Thank you")).rejects.toThrow("at rest");
  });

  test("a CEO is asked to hire when nobody else can", async () => {
    await claude("UserPromptSubmit", { prompt: "Get the checkout ready" });
    expect(await hub.hire(CLAUDE, { text: "Count the files", model: "haiku" })).toBeUndefined();
    const { error = "" } = await claude("Stop", { background_tasks: [] }, { canWait: true });
    expect(error).toContain("Launch a sub-agent with the model haiku");
    expect(error).toContain("Count the files");
  });

  test("the line is cut when you write to the CEO", async () => {
    const line = claude("Stop", { background_tasks: [] }, { canWait: true });
    expect(await isSettled(line)).toBe(false);
    await claude("UserPromptSubmit", { prompt: "One more thing" });
    expect(await line).toEqual({});
  });
});

describe("a session of Codex", () => {
  const start = async () => {
    await codex("UserPromptSubmit", { prompt: "Get it ready", model: "gpt-6" });
    await codex("PreToolUse", {
      tool_name: "spawn_agent",
      tool_use_id: "x",
      tool_input: { message: "Count the files. Be quick.", fork_context: false },
    });
    await codex("PostToolUse", {
      tool_name: "spawn_agent",
      tool_response: '{"agent_id":"c1","nickname":"Ptolemy"}',
    });
    await codex("UserPromptSubmit", {
      agent_id: "c1",
      agent_type: "default",
      model: "gpt-6-luna",
      prompt: "Count the files. Be quick.",
    });
    await codex("SubagentStart", { agent_id: "c1", agent_type: "default", model: "gpt-6-luna" });
  };

  test("is an office too", async () => {
    await start();
    expect(hub.state.offices[CODEX]).toMatchObject({ title: "Get it ready", source: "codex" });
    expect(hub.state.agents["codex:c1"]).toMatchObject({
      name: "Count the files. Be quick.",
      brief: "Count the files. Be quick.",
      role: "Ptolemy",
      provider: "Codex",
      model: "gpt-6-luna",
      managerId: `${CODEX}:ceo`,
    });
  });

  test("gets your notes when the CEO stops", async () => {
    await start();
    await codex("SubagentStop", {
      agent_id: "c1",
      agent_type: "default",
      last_assistant_message: "Two files.",
    });
    const report = await hub.review(reportOf("codex:c1")?.id ?? "", {
      verdict: "changes_requested",
      feedback: "And their size",
    });
    expect(report.delivery).toBe("queued");
    const { output = "" } = await codex("Stop");
    expect(JSON.parse(output)).toMatchObject({ decision: "block" });
    expect(JSON.parse(output).reason).toContain("And their size");
  });
});

describe("inside T3 Code", () => {
  test("only hands in reports: the rest comes from T3 Code itself", async () => {
    hub.addControls("t3-code", { notes: async () => "ceo" });
    hub.publish({
      type: "office.opened",
      office: { id: "t3:thread", title: "New checkout", source: "t3-code" },
      ceo: { id: "t3:thread:ceo" },
    });
    hub.publish({
      type: "agent.hired",
      officeId: "t3:thread",
      agent: { id: "claude:a1", name: "Fix the bug" },
    });
    await claude("UserPromptSubmit", { prompt: "Go" }, { thread: "thread" });
    await finish("a1", "Done", { thread: "thread" });
    expect(Object.keys(hub.state.offices)).toEqual(["t3:thread"]);
    expect(reportOf("claude:a1")).toMatchObject({ officeId: "t3:thread", summary: "Done" });
  });

  test("works in the office of the thread that launched this one", async () => {
    hub.addControls("t3-code", { notes: async () => "ceo" });
    const officeId = "t3:boss";
    hub.publish({
      type: "office.opened",
      office: { id: officeId, title: "New checkout", source: "t3-code" },
      ceo: { id: "t3:boss:ceo" },
    });
    hub.publish({
      type: "agent.hired",
      officeId,
      agent: { id: "t3-thread:menu", name: "Fix the menu" },
    });
    writeCard("a1", { description: "Look for typos", toolUseId: "x" });
    await finish("a1", "Done", { thread: "menu" });
    expect(Object.keys(hub.state.offices)).toEqual([officeId]);
    expect(reportOf("claude:a1")?.officeId).toBe(officeId);
  });

  test("is like anywhere else when T3 Code cannot be read", async () => {
    await claude("UserPromptSubmit", { prompt: "Go" }, { thread: "thread" });
    expect(Object.keys(hub.state.offices)).toEqual([CLAUDE]);
  });
});

test.each([
  ["Fix it", "Fix it"],
  ["<system-reminder>\nToday is Monday\n</system-reminder>\nFix it", "Fix it"],
  ['Look:\n<pasted_content id="1">\nError\n</pasted_content id="1">', "Look:\n\nError"],
  ["<task-notification>\n<status>completed</status>\n</task-notification>", ""],
])("your words in %j", (prompt, text) => {
  expect(yourWords(prompt)).toBe(text);
});
