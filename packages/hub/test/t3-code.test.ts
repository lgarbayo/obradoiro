import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { latestReport } from "@agent-factory/protocol";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { notesForCeo } from "../src/connectors/notes.ts";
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
      create table projection_projects (project_id text primary key, title text);
      create table ${T}threads (thread_id text primary key, project_id text, title text,
        default_provider text, updated_at text, archived_at text, deleted_at text, payload_json text);
      create table ${T}runs (run_id text primary key, thread_id text, ordinal integer, status text);
      create table ${T}messages (message_id text primary key, thread_id text, role text,
        created_at text, updated_at text, payload_json text);
      create table ${T}subagents (subagent_id text primary key, thread_id text,
        child_thread_id text, provider text, status text, started_at text, completed_at text,
        payload_json text);
      create table ${T}turn_items (turn_item_id text primary key, thread_id text, ordinal integer,
        type text, status text, payload_json text);
      insert into projection_projects values ('p', 'corner-shop');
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

  thread(id: string, extra: { title?: string; settledAt?: string; parent?: string } = {}): void {
    this.#put(`${T}threads`, {
      thread_id: id,
      project_id: "p",
      title: extra.title ?? "New checkout",
      default_provider: "claudeAgent",
      updated_at: at(0).toISOString(),
      archived_at: null,
      deleted_at: null,
      payload_json: {
        modelSelection: { model: "claude-opus-5-6" },
        settledAt: extra.settledAt ?? null,
        lineage: { relationshipToParent: extra.parent ? "subagent" : null },
      },
    });
  }

  run(threadId: string, ordinal: number, status: string): void {
    this.#put(`${T}runs`, {
      run_id: `${threadId}/${ordinal}`,
      thread_id: threadId,
      ordinal,
      status,
    });
  }

  prompt(threadId: string, text: string, when: Date, createdBy = "user"): void {
    this.#put(`${T}messages`, {
      message_id: `${threadId}/${when.getTime()}`,
      thread_id: threadId,
      role: "user",
      created_at: when.toISOString(),
      updated_at: when.toISOString(),
      payload_json: { text, createdBy },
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
        title,
        prompt: "Find it and fix it",
        model: "claude-haiku-5-5",
        result,
      },
    });
  }

  item(threadId: string, ordinal: number, type: string, payload: object): void {
    this.#put(`${T}turn_items`, {
      turn_item_id: `${threadId}/${ordinal}`,
      thread_id: threadId,
      ordinal,
      type,
      status: "running",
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
    expect(hub.state.agents["claude:a1"]?.activity).toEqual({
      kind: "read",
      label: "Reading cart.ts",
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

test("sends your notes to the thread of the CEO", async () => {
  const dir = mkdtempSync(join(tmpdir(), "t3-"));
  const real = new FakeT3(join(dir, "statev2.sqlite"));
  real.thread(THREAD);
  real.run(THREAD, 1, "running");
  real.helper("a1", "running");
  const send = vi.fn(async () => {});
  const stop = await followT3(hub, { dir, now: () => now, send });
  hub.publish({
    type: "report.submitted",
    officeId: OFFICE,
    report: { id: "r", agentId: "claude:a1", outcome: "success", summary: "Done" },
  });
  const ceoIs = (status: "waiting" | "working") =>
    hub.publish({ type: "agent.status", officeId: OFFICE, agentId: `${OFFICE}:ceo`, status });
  const changes = { verdict: "changes_requested", feedback: "Add a test" } as const;
  ceoIs("waiting");
  await expect(hub.review("r", changes)).rejects.toThrow("Answer that one first");
  expect(send).not.toHaveBeenCalled();

  ceoIs("working");
  const report = await hub.review("r", changes);
  stop?.();
  real.db.close();
  rmSync(dir, { recursive: true });
  expect(send).toHaveBeenCalledWith(
    THREAD,
    notesForCeo({ id: "claude:a1", name: "Fix the bug" }, "Add a test"),
  );
  expect(report.delivery).toBe("ceo");
});

test("does nothing where there is no T3 Code", async () => {
  expect(await followT3(hub, { dir: "/nowhere" })).toBeUndefined();
});
