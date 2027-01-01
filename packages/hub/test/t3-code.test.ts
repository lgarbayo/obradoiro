import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { latestReport } from "@obradoiro/protocol";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { notesForAgent, notesForCeo } from "../src/connectors/notes.ts";
import { followT3, T3Reader } from "../src/connectors/t3-code.ts";
import { Hub } from "../src/hub.ts";

const T = "orchestration_v2_projection_";
const THREAD = "thread-1";
const OFFICE = "t3:thread-1";
const at = (minute: number, second = 0) => new Date(Date.UTC(2026, 0, 1, 12, minute, second));

/** The few columns of T3 Code that matter, with made-up content. */
class FakeT3 {
  readonly db: DatabaseSync;

  constructor(file = ":memory:") {
    this.db = new DatabaseSync(file);
    this.db.exec(`
      create table projection_projects (project_id text primary key, title text, workspace_root text,
        archived_at text, deleted_at text);
      create table ${T}threads (thread_id text primary key, project_id text, title text,
        default_provider text, created_at text, updated_at text, archived_at text, deleted_at text,
        payload_json text);
      create table ${T}runs (run_id text primary key, thread_id text, ordinal integer, status text,
        completed_at text, payload_json text);
      create table ${T}messages (message_id text primary key, thread_id text, run_id text, role text,
        created_at text, updated_at text, payload_json text);
      create table ${T}subagents (subagent_id text primary key, thread_id text,
        child_thread_id text, provider text, status text, started_at text, completed_at text,
        payload_json text);
      create table ${T}turn_items (turn_item_id text primary key, thread_id text, ordinal integer,
        type text, status text, payload_json text);
      insert into projection_projects values ('p', 'corner-shop', '/work/corner-shop', null, null);
    `);
  }

  #put(table: string, row: Record<string, unknown>): void {
    const names = Object.keys(row);
    const values = Object.values(row).map((value) =>
      value === null || typeof value === "string" || typeof value === "number"
        ? value
        : JSON.stringify(value),
    );
    this.db
      .prepare(`insert or replace into ${table} (${names}) values (${names.map(() => "?")})`)
      .run(...values);
  }

  thread(
    id: string,
    extra: {
      title?: string;
      settledAt?: string;
      archivedAt?: string;
      parent?: string;
      createdAt?: Date;
      updatedAt?: Date;
      createdBy?: string;
      model?: string;
      worktreePath?: string;
    } = {},
  ): void {
    this.#put(`${T}threads`, {
      thread_id: id,
      project_id: "p",
      title: extra.title ?? "New checkout",
      default_provider: "claudeAgent",
      created_at: (extra.createdAt ?? at(0)).toISOString(),
      updated_at: (extra.updatedAt ?? at(0)).toISOString(),
      archived_at: extra.archivedAt ?? null,
      deleted_at: null,
      payload_json: {
        projectId: "p",
        modelSelection: { instanceId: "claudeAgent", model: extra.model ?? "claude-opus-5-6" },
        runtimeMode: "full-access",
        interactionMode: "default",
        worktreePath: extra.worktreePath ?? null,
        settledAt: extra.settledAt ?? null,
        createdBy: extra.createdBy ?? "user",
        lineage: {
          relationshipToParent: extra.parent ? "subagent" : null,
          rootThreadId: extra.parent ?? id,
        },
      },
    });
  }

  /** A thread that another one has launched, with its first message. */
  launch(id: string, sender: string, extra: Parameters<FakeT3["thread"]>[1] = {}): void {
    this.thread(id, { title: "Fix the menu", createdBy: "agent", createdAt: at(5), ...extra });
    this.prompt(id, "Fix the menu, please", extra.createdAt ?? at(5), "agent", sender);
    this.run(id, 1, "running");
  }

  run(
    threadId: string,
    ordinal: number,
    status: string,
    { completed, answer, prompt }: { completed?: Date; answer?: string; prompt?: Date } = {},
  ): void {
    const id = `${threadId}/${ordinal}`;
    this.#put(`${T}runs`, {
      run_id: id,
      thread_id: threadId,
      ordinal,
      status,
      completed_at: completed?.toISOString() ?? null,
      payload_json: {
        startedAt: at(1).toISOString(),
        userMessageId: prompt ? `${threadId}/${prompt.getTime()}` : null,
      },
    });
    if (answer === undefined || !completed) return;
    this.#put(`${T}messages`, {
      message_id: `${id}/answer`,
      thread_id: threadId,
      run_id: id,
      role: "assistant",
      created_at: completed.toISOString(),
      updated_at: completed.toISOString(),
      payload_json: { text: answer },
    });
  }

  prompt(threadId: string, text: string, when: Date, createdBy = "user", sender?: string): void {
    this.#put(`${T}messages`, {
      message_id: `${threadId}/${when.getTime()}`,
      thread_id: threadId,
      role: "user",
      created_at: when.toISOString(),
      updated_at: when.toISOString(),
      payload_json: { text, createdBy, senderThreadId: sender },
    });
  }

  helper(
    nativeId: string,
    status: string,
    {
      title = "Fix the bug",
      result = null as string | null,
      thread = THREAD,
      completed = null as Date | null,
      origin = "provider_native",
    } = {},
  ): void {
    this.#put(`${T}subagents`, {
      subagent_id: `node:${nativeId}`,
      thread_id: thread,
      child_thread_id: `child:${nativeId}`,
      provider: "claudeAgent",
      status,
      started_at: at(1).toISOString(),
      completed_at: completed?.toISOString() ?? null,
      payload_json: {
        nativeTaskRef: { nativeId },
        runId: `${thread}/1`,
        origin,
        title,
        prompt: "Find it and fix it",
        model: "claude-haiku-5-5",
        result,
      },
    });
  }

  item(threadId: string, ordinal: number, type: string, payload: object, status = "running"): void {
    this.#put(`${T}turn_items`, {
      turn_item_id: `${threadId}/${ordinal}`,
      thread_id: threadId,
      ordinal,
      type,
      status,
      payload_json: payload,
    });
  }
}

let t3: FakeT3;
let hub: Hub;
let reader: T3Reader;
let now: number;
/** Looks again, as if something had been written in the meantime. */
const look = () => {
  now += 61_000;
  reader.look();
};
beforeEach(() => {
  now = at(30).getTime();
  t3 = new FakeT3();
  hub = new Hub({ now: () => now });
  reader = new T3Reader(hub, t3.db, () => now);
});

describe("a thread that gives out work", () => {
  beforeEach(() => {
    t3.thread(THREAD);
    t3.run(THREAD, 1, "running");
    t3.prompt(THREAD, "Get it ready", at(0));
    t3.helper("a1", "running");
  });

  test("is an office with a CEO and its employees", () => {
    look();
    expect(hub.state.offices[OFFICE]).toMatchObject({
      title: "New checkout",
      project: "corner-shop",
      source: "t3-code",
    });
    expect(hub.state.agents[`${OFFICE}:ceo`]).toMatchObject({
      status: "working",
      provider: "Claude",
      model: "claude-opus-5-6",
      lastPrompt: { text: "Get it ready", at: at(0).getTime() },
    });
    expect(hub.state.agents["claude:a1"]).toMatchObject({
      name: "Fix the bug",
      brief: "Find it and fix it",
      status: "working",
      hiredAt: at(1).getTime(),
    });
  });

  test("says what everybody is doing", () => {
    look();
    t3.item("child:a1", 1, "dynamic_tool", {
      toolName: "Read",
      input: { file_path: "/shop/src/cart.ts" },
    });
    look();
    expect(hub.state.agents["claude:a1"]?.activity).toMatchObject({
      kind: "read",
      label: "Reading cart.ts",
      detail: "/shop/src/cart.ts",
    });
    t3.item("child:a1", 2, "command_execution", {
      input: "npm test",
      description: "Run the tests",
    });
    look();
    look();
    expect(hub.state.agents["claude:a1"]).toMatchObject({
      activity: { kind: "run", label: "Run the tests" },
      steps: 2,
    });
  });

  test("tells every step, even those that came between two looks", () => {
    t3.item("child:a1", 1, "reasoning", { text: "Where is the total added up?" });
    t3.item("child:a1", 2, "dynamic_tool", { toolName: "Read", input: { file_path: "cart.ts" } });
    look();
    t3.item("child:a1", 3, "assistant_message", { text: "It is **counted twice**" });
    t3.item("child:a1", 4, "command_execution", { input: "npm test" }, "failed");
    t3.item("child:a1", 5, "checkpoint", {});
    t3.item("child:a1", 6, "web_search", { patterns: ["https://www.example.com/totals"] });
    look();
    const { log, steps } = hub.state.agents["claude:a1"] ?? {};
    expect(log?.map(({ kind, label, failed }) => [kind, label, failed])).toEqual([
      ["think", "Where is the total added up?", undefined],
      ["read", "Reading cart.ts", undefined],
      ["say", "It is counted twice", undefined],
      ["run", "Running npm test", true],
      ["web", "Reading example.com", undefined],
    ]);
    expect(steps).toBe(3);
  });

  test("follows what was halfway the last time", () => {
    t3.item("child:a1", 1, "assistant_message", { text: "It is" });
    t3.item("child:a1", 2, "command_execution", { input: "npm test" });
    look();
    t3.item("child:a1", 1, "assistant_message", { text: "It is a typo." }, "completed");
    t3.item("child:a1", 2, "command_execution", { input: "npm test" }, "failed");
    look();
    expect(hub.state.agents["claude:a1"]?.log).toMatchObject([
      { label: "It is a typo." },
      { label: "Running npm test", failed: true },
    ]);
  });

  test("knows the plan", () => {
    const steps = [
      { id: "1", text: "Find it", status: "completed" },
      { id: "2", text: "Fix it", status: "running" },
    ];
    t3.item("child:a1", 1, "todo_list", { steps });
    look();
    expect(hub.state.agents["claude:a1"]?.plan).toEqual([
      { text: "Find it", status: "done" },
      { text: "Fix it", status: "active" },
    ]);
  });

  test("remembers how those who had already finished got there", () => {
    t3.helper("a1", "completed", { result: "It was a typo.", completed: at(3) });
    t3.item("child:a1", 1, "command_execution", {
      input: "npm test",
      startedAt: at(2).toISOString(),
    });
    look();
    expect(hub.state.agents["claude:a1"]).toMatchObject({
      status: "done",
      steps: 1,
      log: [{ label: "Running npm test", at: at(2).getTime() }],
    });
  });

  test("brings the result for you to review", () => {
    look();
    t3.helper("a1", "completed", { result: "It was a typo.", completed: at(35) });
    look();
    look();
    expect(latestReport(hub.state, "claude:a1")).toMatchObject({
      status: "pending",
      summary: "It was a typo.",
      submittedAt: at(35).getTime(),
      round: 1,
    });
    expect(Object.keys(hub.state.reports)).toHaveLength(1);
  });

  test("tells a failure from a cancellation", () => {
    t3.helper("a2", "running");
    look();
    t3.helper("a1", "failed", { completed: at(35) });
    t3.helper("a2", "interrupted", { completed: at(35) });
    look();
    expect(latestReport(hub.state, "claude:a1")?.outcome).toBe("failure");
    expect(hub.state.agents["claude:a2"]?.status).toBe("stopped");
  });

  test("notices when somebody is called back", () => {
    look();
    t3.helper("a1", "completed", { result: "Done", completed: at(35) });
    look();
    t3.helper("a1", "running");
    look();
    expect(hub.state.agents["claude:a1"]?.status).toBe("working");
    t3.helper("a1", "completed", { result: "Done again", completed: at(39) });
    look();
    expect(latestReport(hub.state, "claude:a1")).toMatchObject({ round: 2, summary: "Done again" });
  });

  test("does not hand in what another connector already has", () => {
    look();
    hub.publish({
      type: "report.submitted",
      officeId: OFFICE,
      report: { id: "hook", agentId: "claude:a1", outcome: "success", summary: "From the hook" },
    });
    look();
    expect(hub.state.agents["claude:a1"]?.status).toBe("reporting");
    t3.helper("a1", "completed", { result: "Done", completed: at(35) });
    look();
    expect(Object.keys(hub.state.reports)).toEqual(["hook"]);
  });

  test("knows who works for whom", () => {
    t3.helper("b1", "running", { thread: "child:a1", title: "Look for typos" });
    look();
    expect(hub.state.agents["claude:b1"]?.managerId).toBe("claude:a1");
    expect(hub.state.agents["claude:a1"]?.managerId).toBe(`${OFFICE}:ceo`);
  });

  test("only takes your messages as instructions", () => {
    t3.prompt(THREAD, "A result from another agent", at(3), "agent");
    look();
    expect(hub.state.agents[`${OFFICE}:ceo`]?.lastPrompt?.text).toBe("Get it ready");
  });
});

describe("a thread that launches others", () => {
  const MENU = "t3-thread:menu";
  const menu = () => hub.state.agents[MENU];
  const menuReport = () => latestReport(hub.state, MENU);
  beforeEach(() => {
    t3.thread(THREAD);
    t3.run(THREAD, 1, "running");
    t3.prompt(THREAD, "Get it ready", at(0));
    t3.launch("menu", THREAD);
  });

  test("has them as employees, and they have no office of their own", () => {
    look();
    expect(Object.keys(hub.state.offices)).toEqual([OFFICE]);
    expect(menu()).toMatchObject({
      officeId: OFFICE,
      managerId: `${OFFICE}:ceo`,
      name: "Fix the menu",
      role: "Thread",
      brief: "Fix the menu, please",
      status: "working",
      isReachable: true,
      hiredAt: at(5).getTime(),
    });
    t3.item("menu", 1, "command_execution", { description: "Run the tests" });
    look();
    expect(menu()?.activity?.label).toBe("Run the tests");
  });

  test("gets a report from them, even when it has stopped itself", () => {
    look();
    t3.run(THREAD, 1, "completed", { completed: at(33) });
    look();
    expect(menu()?.status).toBe("working");
    t3.run("menu", 1, "completed", { completed: at(35), answer: "The menu opens again." });
    look();
    look();
    expect(menuReport()).toMatchObject({
      status: "pending",
      summary: "The menu opens again.",
      submittedAt: at(35).getTime(),
    });
    expect(Object.keys(hub.state.reports)).toHaveLength(1);
    expect(Object.keys(hub.state.offices)).toEqual([OFFICE]);
  });

  test("sees them come back with another round", async () => {
    look();
    t3.run("menu", 1, "completed", { completed: at(35), answer: "Done" });
    look();
    hub.addControls("t3-code", { notes: async () => "agent" });
    await hub.review(`${MENU}@menu/1`, { verdict: "changes_requested", feedback: "Bigger" });
    look();
    expect(menu()?.status).toBe("working");

    t3.prompt("menu", "Your report has been reviewed", at(36));
    t3.run("menu", 2, "completed", { completed: at(37), answer: "Bigger now", prompt: at(36) });
    look();
    expect(menuReport()).toMatchObject({ round: 2, summary: "Bigger now", status: "pending" });
  });

  test("does not ask for a review of what you are talking about with them", async () => {
    look();
    t3.run("menu", 1, "completed", { completed: at(35), answer: "Done" });
    look();
    t3.prompt("menu", "And why was it broken?", at(36));
    t3.run("menu", 2, "completed", { completed: at(37), answer: "A typo.", prompt: at(36) });
    look();
    // You had not said anything about the first one yet, so the new one takes its place.
    expect(menuReport()).toMatchObject({ round: 2, status: "pending" });

    await hub.review(`${MENU}@menu/2`, { verdict: "approved" });
    t3.prompt("menu", "Thank you", at(38));
    t3.run("menu", 3, "running", { prompt: at(38) });
    look();
    expect(menu()?.status).toBe("working");
    t3.run("menu", 3, "completed", { completed: at(39), answer: "Any time.", prompt: at(38) });
    look();
    look();
    expect(menu()?.status).toBe("done");
    expect(menuReport()).toMatchObject({ round: 2, status: "approved" });
  });

  test("tells a question, a failure and a cancellation apart", () => {
    t3.launch("cart", THREAD);
    look();
    t3.run("menu", 1, "waiting");
    look();
    expect(menu()?.status).toBe("waiting");
    t3.run("menu", 1, "running");
    look();
    expect(menu()?.status).toBe("working");
    t3.run("menu", 1, "failed", { completed: at(35) });
    t3.run("cart", 1, "interrupted", { completed: at(35) });
    look();
    expect(menuReport()?.outcome).toBe("failure");
    expect(hub.state.agents["t3-thread:cart"]?.status).toBe("stopped");
  });

  test("has everybody they bring in, however many levels down", () => {
    t3.helper("m1", "running", { thread: "menu", title: "Look for typos" });
    // A sub-agent can launch threads too, and those can launch others.
    t3.thread("child:m1", { parent: "menu" });
    t3.launch("icons", "child:m1", { createdAt: at(6) });
    t3.launch("fonts", "icons", { createdAt: at(7) });
    look();
    expect(Object.keys(hub.state.offices)).toEqual([OFFICE]);
    const managerOf = (id: string) => hub.state.agents[id]?.managerId;
    expect(managerOf("claude:m1")).toBe(MENU);
    expect(managerOf("t3-thread:icons")).toBe("claude:m1");
    expect(managerOf("t3-thread:fonts")).toBe("t3-thread:icons");
  });

  test("opens for them when it has been quiet for days", () => {
    t3.thread(THREAD, { createdAt: new Date(0), updatedAt: new Date(0) });
    t3.run(THREAD, 1, "completed");
    look();
    expect(Object.keys(hub.state.offices)).toEqual([OFFICE]);
    expect(menu()?.status).toBe("working");
  });

  test("keeps the office open until they finish, even if it is settled", () => {
    t3.thread(THREAD, { settledAt: at(20).toISOString() });
    t3.run(THREAD, 1, "completed");
    look();
    expect(menu()?.status).toBe("working");
    t3.run("menu", 1, "completed", { completed: at(35) });
    look();
    expect(hub.state.offices).toEqual({});
  });

  test("lets them have an office of their own once it is gone", () => {
    look();
    t3.thread(THREAD, { archivedAt: at(31).toISOString() });
    look();
    expect(Object.keys(hub.state.offices)).toEqual(["t3:menu"]);
  });

  test("misses the ones that are archived halfway", () => {
    look();
    t3.launch("menu", THREAD, { archivedAt: at(31).toISOString() });
    look();
    expect(menu()?.status).toBe("stopped");
  });

  test("does not own a thread of yours because it wrote to it", () => {
    t3.thread("yours", { createdAt: at(5) });
    t3.prompt("yours", "A hint from the other thread", at(6), "agent", THREAD);
    t3.run("yours", 1, "running");
    t3.launch("older", THREAD, { createdAt: new Date(0) });
    look();
    expect(Object.keys(hub.state.offices).sort()).toEqual([OFFICE, "t3:older", "t3:yours"].sort());
  });

  test("does not ask for a review of what they finished before", () => {
    t3.run("menu", 1, "completed", { completed: at(6), answer: "Long done" });
    look();
    expect(menuReport()).toMatchObject({ status: "approved", reviewedBy: "history" });
  });
});

describe("what was there before", () => {
  test("does not make the office look abandoned", () => {
    t3.thread(THREAD);
    t3.run(THREAD, 1, "completed");
    t3.helper("old", "completed", { completed: at(2) });
    look();
    hub.closeQuiet(60_000);
    expect(Object.keys(hub.state.offices)).toEqual([OFFICE]);
  });

  test("does not ask for a review of old work", () => {
    t3.thread(THREAD);
    t3.run(THREAD, 1, "completed");
    t3.helper("old", "completed", { result: "Long done", completed: at(2) });
    look();
    expect(hub.state.agents["claude:old"]?.status).toBe("done");
    expect(latestReport(hub.state, "claude:old")).toMatchObject({
      status: "approved",
      reviewedBy: "history",
    });
    expect(hub.state.agents[`${OFFICE}:ceo`]?.status).toBe("idle");
  });

  test("asks for a review of new work in an old thread", () => {
    t3.thread(THREAD);
    t3.run(THREAD, 1, "running");
    t3.helper("old", "completed", { result: "Long done", completed: at(2) });
    look();
    t3.helper("new", "completed", { result: "Just done", completed: new Date(now + 1000) });
    look();
    expect(latestReport(hub.state, "claude:old")?.reviewedBy).toBe("history");
    expect(latestReport(hub.state, "claude:new")?.status).toBe("pending");
  });

  test("asks for a review of what finished while the hub was closed", () => {
    t3.thread(THREAD);
    t3.run(THREAD, 1, "running");
    t3.helper("a1", "running");
    look();
    hub = new Hub({ saved: hub.save(), now: () => now });
    reader = new T3Reader(hub, t3.db, () => now);
    t3.helper("a1", "completed", { result: "Done", completed: at(40) });
    look();
    expect(latestReport(hub.state, "claude:a1")?.status).toBe("pending");
  });
});

test("leaves out threads that are settled, are quiet or belong to a sub-agent", () => {
  t3.thread("settled", { settledAt: at(1).toISOString() });
  t3.helper("s", "completed", { thread: "settled", completed: at(1) });
  t3.thread("alone");
  t3.run("alone", 1, "completed");
  t3.thread("child", { parent: "alone" });
  t3.run("child", 1, "running");
  look();
  expect(hub.state.offices).toEqual({});
});

test("closes an office when its thread is settled", () => {
  t3.thread(THREAD);
  t3.run(THREAD, 1, "completed");
  t3.helper("a1", "completed", { completed: at(2) });
  look();
  expect(Object.keys(hub.state.offices)).toEqual([OFFICE]);
  t3.thread(THREAD, { settledAt: at(20).toISOString() });
  look();
  expect(hub.state.offices).toEqual({});
});

describe("from here", () => {
  let real: FakeT3;
  let orders: Record<string, unknown>[];
  let clean: () => void;

  beforeEach(async () => {
    orders = [];
    const dir = mkdtempSync(join(tmpdir(), "t3-"));
    real = new FakeT3(join(dir, "statev2.sqlite"));
    real.thread(THREAD);
    real.run(THREAD, 1, "running");
    real.helper("a1", "running");
    real.launch("menu", THREAD);
    const order = async (command: Record<string, unknown>) => void orders.push(command);
    const stop = await followT3(hub, { dir, now: () => now, order });
    clean = () => {
      stop?.();
      real.db.close();
      rmSync(dir, { recursive: true });
    };
  });
  afterEach(() => clean());
  const statusOf = (agentId: string) => hub.state.agents[agentId]?.status;

  test("a sub-agent is let go once T3 Code has stopped it", async () => {
    const leaving = hub.dismiss("claude:a1");
    await vi.waitFor(() => expect(orders).toHaveLength(1));
    expect(orders).toEqual([
      { type: "subagent.stop", threadId: THREAD, runId: `${THREAD}/1`, subagentId: "node:a1" },
    ]);
    expect(statusOf("claude:a1")).toBe("working");
    real.helper("a1", "cancelled", { completed: at(31) });
    await leaving;
    expect(statusOf("claude:a1")).toBe("dismissed");
  });

  test("threads are interrupted, whoever runs them", async () => {
    const stopAll = [hub.dismiss("t3-thread:menu"), hub.dismiss(`${OFFICE}:ceo`)];
    await vi.waitFor(() => expect(orders).toHaveLength(2));
    expect(orders).toEqual([
      { type: "run.interrupt", threadId: "menu", runId: "menu/1" },
      { type: "run.interrupt", threadId: THREAD, runId: `${THREAD}/1` },
    ]);
    real.run("menu", 1, "interrupted", { completed: at(31) });
    real.run(THREAD, 1, "interrupted", { completed: at(31) });
    await Promise.all(stopAll);
    expect(statusOf("t3-thread:menu")).toBe("dismissed");
  });

  test("a sub-agent of T3 Code itself is a thread as well", async () => {
    real.helper("a1", "running", { origin: "app_owned" });
    real.thread("child:a1", { parent: THREAD });
    real.run("child:a1", 1, "running");
    const leaving = hub.dismiss("claude:a1");
    await vi.waitFor(() => expect(orders).toHaveLength(1));
    expect(orders[0]).toEqual({
      type: "run.interrupt",
      threadId: "child:a1",
      runId: "child:a1/1",
    });
    real.run("child:a1", 1, "interrupted", { completed: at(31) });
    await leaving;
  });
});

describe("hiring", () => {
  let real: FakeT3;
  let launched: Record<string, unknown>[];
  let clean: () => void;
  const send = vi.fn(async () => {});

  beforeEach(async () => {
    launched = [];
    send.mockClear();
    const dir = mkdtempSync(join(tmpdir(), "t3-"));
    real = new FakeT3(join(dir, "statev2.sqlite"));
    real.thread(THREAD, { worktreePath: "/work/trees/one", updatedAt: at(2) });
    real.run(THREAD, 1, "running");
    real.helper("a1", "running");
    real.thread("old", { model: "claude-haiku-5-5", updatedAt: at(1) });
    const stop = await followT3(hub, {
      dir,
      now: () => now,
      send,
      launch: async (thread) => {
        launched.push(thread);
        const id = String(thread.threadId);
        real.thread(id, { title: "Draw a logo", createdAt: at(30), updatedAt: at(30) });
        real.prompt(id, "Draw a logo for the shop", at(30));
        real.run(id, 1, "running", { prompt: at(30) });
      },
    });
    clean = () => {
      stop?.();
      real.db.close();
      rmSync(dir, { recursive: true });
    };
  });
  afterEach(() => clean());

  test("somebody for this office puts a thread next to the one of the CEO", async () => {
    const agentId = (await hub.hire(OFFICE, { text: "Draw a logo for the shop" })) ?? "";
    expect(launched).toMatchObject([
      {
        projectId: "p",
        modelSelection: { model: "claude-opus-5-6" },
        runtimeMode: "full-access",
        workspaceStrategy: { type: "existing_worktree", worktreePath: "/work/trees/one" },
        initialMessage: { text: "Draw a logo for the shop" },
      },
    ]);
    expect(agentId).toBe(`t3-thread:${launched[0]?.threadId}`);
    expect(hub.state.agents[agentId]).toMatchObject({
      officeId: OFFICE,
      name: "Draw a logo",
      status: "working",
      isReachable: true,
    });
    expect(Object.keys(hub.state.offices)).toEqual([OFFICE]);

    await hub.tell(agentId, "Make it round");
    expect(send).toHaveBeenCalledWith(launched[0]?.threadId, "Make it round");

    // After a restart, all there is to go by is the state.
    const again = new T3Reader(hub, real.db, () => now);
    again.look();
    expect(Object.keys(hub.state.offices)).toEqual([OFFICE]);
  });

  test("a CEO opens an office that stays, and shows what it answers", async () => {
    const [tool] = hub.tools;
    expect(tool).toMatchObject({
      source: "t3-code",
      isPicky: true,
      folders: [{ path: "/work/corner-shop", name: "corner-shop" }],
      models: [
        { id: "claudeAgent/claude-opus-5-6", name: "Claude · claude-opus-5-6" },
        { id: "claudeAgent/claude-haiku-5-5", name: "Claude · claude-haiku-5-5" },
      ],
    });
    const officeId = await hub.open("t3-code", {
      folder: "/work/corner-shop",
      text: "Draw a logo for the shop",
      model: "claudeAgent/claude-haiku-5-5",
    });
    expect(launched[0]).toMatchObject({
      modelSelection: { model: "claude-haiku-5-5" },
      workspaceStrategy: { type: "root" },
    });
    expect(hub.state.offices[officeId]).toMatchObject({
      isKept: true,
      folder: "/work/corner-shop",
    });

    real.run(String(launched[0]?.threadId), 1, "completed", {
      completed: at(31),
      answer: "Here it is.",
    });
    const again = new T3Reader(hub, real.db, () => now);
    again.look();
    expect(hub.state.agents[`${officeId}:ceo`]).toMatchObject({
      status: "idle",
      lastPrompt: { text: "Draw a logo for the shop" },
      lastAnswer: { text: "Here it is." },
    });
  });

  test("says what is missing", async () => {
    const open = (job: object) =>
      hub.open("t3-code", { folder: "/work/corner-shop", text: "Hi", ...job });
    await expect(open({ folder: "/elsewhere" })).rejects.toThrow("no project in that folder");
    await expect(open({ model: "codex/gpt-9" })).rejects.toThrow("not used that model");
    expect(launched).toEqual([]);
  });
});

test("whoever was let go only comes back when they are called back", () => {
  t3.thread(THREAD);
  t3.run(THREAD, 1, "running");
  t3.helper("a1", "running");
  t3.launch("menu", THREAD);
  look();
  for (const agentId of ["claude:a1", "t3-thread:menu"]) {
    hub.publish({ type: "agent.dismissed", officeId: OFFICE, agentId });
  }
  const both = () =>
    ["claude:a1", "t3-thread:menu"].map((agentId) => hub.state.agents[agentId]?.status);
  t3.helper("a1", "cancelled", { completed: at(31) });
  t3.run("menu", 1, "completed", { completed: at(31), answer: "Done anyway" });
  look();
  look();
  expect(both()).toEqual(["dismissed", "dismissed"]);
  expect(hub.state.reports).toEqual({});

  t3.helper("a1", "running");
  t3.run("menu", 2, "running");
  look();
  expect(both()).toEqual(["working", "working"]);
});

describe("your notes", () => {
  const changes = { verdict: "changes_requested", feedback: "Add a test" } as const;
  const send = vi.fn(async () => {});
  let clean: () => void;
  const handIn = (id: string, agentId: string) =>
    hub.publish({
      type: "report.submitted",
      officeId: OFFICE,
      report: { id, agentId, outcome: "success", summary: "Done" },
    });
  const setStatus = (agentId: string, status: "waiting" | "working") =>
    hub.publish({ type: "agent.status", officeId: OFFICE, agentId, status });

  beforeEach(async () => {
    send.mockClear();
    const dir = mkdtempSync(join(tmpdir(), "t3-"));
    const real = new FakeT3(join(dir, "statev2.sqlite"));
    real.thread(THREAD);
    real.run(THREAD, 1, "running");
    real.helper("a1", "running");
    real.launch("menu", THREAD);
    real.helper("m1", "running", { thread: "menu", title: "Look for typos" });
    const stop = await followT3(hub, { dir, now: () => now, send });
    clean = () => {
      stop?.();
      real.db.close();
      rmSync(dir, { recursive: true });
    };
  });
  afterEach(() => clean());

  test("go to the thread of the CEO for a sub-agent", async () => {
    handIn("r", "claude:a1");
    setStatus(`${OFFICE}:ceo`, "waiting");
    await expect(hub.review("r", changes)).rejects.toThrow("Answer that one first");
    expect(send).not.toHaveBeenCalled();

    setStatus(`${OFFICE}:ceo`, "working");
    expect((await hub.review("r", changes)).delivery).toBe("ceo");
    const notes = notesForCeo({ id: "claude:a1", name: "Fix the bug" }, "Add a test");
    expect(send).toHaveBeenCalledWith(THREAD, notes);
  });

  test("go straight to a thread that was launched", async () => {
    handIn("r", "t3-thread:menu");
    // Whatever the CEO is busy with does not matter.
    setStatus(`${OFFICE}:ceo`, "waiting");
    expect((await hub.review("r", changes)).delivery).toBe("agent");
    expect(send).toHaveBeenCalledWith("menu", notesForAgent("Add a test"));
    expect(hub.state.agents["t3-thread:menu"]?.status).toBe("working");
  });

  test("go to the launched thread for its own sub-agents", async () => {
    handIn("r", "claude:m1");
    expect((await hub.review("r", changes)).delivery).toBe("ceo");
    const notes = notesForCeo({ id: "claude:m1", name: "Look for typos" }, "Add a test");
    expect(send).toHaveBeenCalledWith("menu", notes);
  });
});

test("does nothing where there is no T3 Code", async () => {
  expect(await followT3(hub, { dir: "/nowhere" })).toBeUndefined();
});
