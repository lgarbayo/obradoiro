import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Activity } from "@agent-factory/protocol";
import type { Courier, Hub } from "../hub.ts";
import { describeCommand, describeTool, hostOf, short } from "./describe.ts";
import { notesForCeo } from "./notes.ts";

/**
 * T3 Code keeps its threads in a SQLite file. This reads it, and never writes to it: every thread
 * that gives work to sub-agents is an office, and each sub-agent an employee.
 *
 * It is not a public format, so everything here has to survive a table that has changed.
 */

export const T3_CODE = "t3-code";
const EVERY_MS = 800;
/** Threads quiet for longer than this are left out. */
const RECENT_MS = 24 * 60 * 60_000;
const TABLE = "orchestration_v2_projection_";

const PREFIX = "t3:";
export const officeOfThread = (threadId: string) => `${PREFIX}${threadId}`;
/** The id that a tool gives to a sub-agent, shared with the connector for its hooks. */
export const agentIdOf = (provider: string, nativeId: string) =>
  `${provider === "claudeAgent" ? "claude" : provider}:${nativeId}`;

type State = "working" | "waiting" | "done" | "failed" | "stopped";

interface ThreadRow {
  id: string;
  title: string;
  project: string | null;
  provider: string;
  model: string | null;
  run: string | null;
}

interface HelperRow {
  id: string;
  provider: string;
  nativeId: string | null;
  childId: string | null;
  status: string;
  startedAt: string | null;
  completedAt: string | null;
}

interface HelperDetails {
  title: string | null;
  prompt: string | null;
  model: string | null;
  result: string | null;
}

interface ItemRow {
  id: string;
  type: string;
  tool: string | null;
  description: string | null;
  input: string | null;
  patterns: string | null;
}

export interface T3Options {
  /** The data folder of T3 Code. */
  dir?: string;
  now?: () => number;
  /** Sends a message to a thread. */
  send?: (threadId: string, message: string) => Promise<void>;
}

export const findT3 = (
  dir = join(process.env.T3CODE_HOME ?? join(homedir(), ".t3"), "userdata"),
): string | undefined => {
  const file = join(dir, "statev2.sqlite");
  return existsSync(file) ? file : undefined;
};

/** Follows T3 Code until the returned function is called. Undefined if it is not installed. */
export async function followT3(
  hub: Hub,
  options: T3Options = {},
): Promise<(() => void) | undefined> {
  const file = findT3(options.dir);
  if (!file) return undefined;
  const reader = new T3Reader(hub, await open(file), options.now);
  hub.addCourier(T3_CODE, courier(hub, options.send ?? sendWithCli));

  let complained = false;
  const look = () => {
    try {
      reader.look();
      complained = false;
    } catch (error) {
      // Busy, or a version of T3 Code this one does not know.
      if (!complained) console.warn(`Could not read T3 Code: ${(error as Error).message}`);
      complained = true;
    }
  };
  look();
  const timer = setInterval(look, EVERY_MS);
  return () => {
    clearInterval(timer);
    reader.close();
  };
}

/** Compares what T3 Code says now with the last time, and tells the hub what is new. */
export class T3Reader {
  readonly #hub: Hub;
  readonly #db: DatabaseSync;
  readonly #now: () => number;
  /** What was seen the last time, by agent id. */
  readonly #seen = new Map<string, { state: State; itemId?: string }>();
  #version: unknown;
  #lookedAt = 0;

  constructor(hub: Hub, db: DatabaseSync, now: () => number = Date.now) {
    this.#hub = hub;
    this.#db = db;
    this.#now = now;
  }

  close(): void {
    this.#db.close();
  }

  look(): void {
    // Changes whenever somebody else writes. Now and then it looks anyway, to close old offices.
    const version = this.#db.prepare("pragma data_version").get()?.data_version;
    const now = this.#now();
    if (version === this.#version && now - this.#lookedAt < 60_000) return;

    const threads = this.#threads(new Date(now - RECENT_MS).toISOString());
    for (const thread of threads) this.#visit(thread);
    this.#closeAllBut(new Set(threads.map(({ id }) => officeOfThread(id))));
    this.#version = version;
    this.#lookedAt = now;
  }

  #threads(since: string): ThreadRow[] {
    return this.#all<ThreadRow>(
      `select t.thread_id as id, t.title, p.title as project, t.default_provider as provider,
        json_extract(t.payload_json, '$.modelSelection.model') as model,
        (select r.status from ${TABLE}runs r
          where r.thread_id = t.thread_id order by r.ordinal desc limit 1) as run
      from ${TABLE}threads t
      left join projection_projects p on p.project_id = t.project_id
      where t.archived_at is null and t.deleted_at is null
        and coalesce(json_extract(t.payload_json, '$.lineage.relationshipToParent'), '') <> 'subagent'
        and (
          run in ('queued', 'preparing', 'starting', 'running', 'waiting')
          or (
            t.updated_at > ?
            and json_extract(t.payload_json, '$.settledAt') is null
            and exists (select 1 from ${TABLE}subagents s where s.thread_id = t.thread_id)
          )
        )`,
      since,
    );
  }

  #visit(thread: ThreadRow): void {
    const officeId = officeOfThread(thread.id);
    const ceoId = `${officeId}:ceo`;
    this.#hub.publish({
      type: "office.opened",
      office: {
        id: officeId,
        title: short(thread.title || "Untitled", 200),
        source: T3_CODE,
        project: thread.project ? short(thread.project) : undefined,
      },
      ceo: { id: ceoId, provider: nameOf(thread.provider), model: thread.model ?? undefined },
    });

    const [prompt] = this.#all<{ text: string | null; at: string }>(
      `select json_extract(payload_json, '$.text') as text, created_at as at
      from ${TABLE}messages
      where thread_id = ? and role = 'user' and json_extract(payload_json, '$.createdBy') = 'user'
      order by updated_at desc limit 1`,
      thread.id,
    );
    const promptedAt = time(prompt?.at ?? null);
    const last = this.#hub.state.agents[ceoId]?.lastPrompt?.at ?? 0;
    if (prompt?.text?.trim() && promptedAt && promptedAt > last) {
      this.#hub.publish({ type: "ceo.prompted", officeId, text: prompt.text }, promptedAt);
    }
    const ceo = ceoState(thread.run);
    this.#hub.publish({ type: "agent.status", officeId, agentId: ceoId, status: ceo });
    if (ceo === "working") this.#watch(officeId, ceoId, thread.id);
    this.#visitHelpers(officeId, thread.id, ceoId);
  }

  #visitHelpers(officeId: string, threadId: string, managerId: string): void {
    const helpers = this.#all<HelperRow>(
      `select subagent_id as id, child_thread_id as childId, provider, status,
        json_extract(payload_json, '$.nativeTaskRef.nativeId') as nativeId,
        started_at as startedAt, completed_at as completedAt
      from ${TABLE}subagents where thread_id = ? order by started_at, subagent_id`,
      threadId,
    );
    for (const helper of helpers) {
      const { id, provider, nativeId, childId } = helper;
      const agentId = nativeId ? agentIdOf(provider, nativeId) : `${PREFIX}${id}`;
      this.#follow(officeId, agentId, managerId, helper);
      // Sub-agents can have sub-agents of their own.
      if (childId) this.#visitHelpers(officeId, childId, agentId);
    }
  }

  #follow(officeId: string, agentId: string, managerId: string, helper: HelperRow): void {
    const state = helperState(helper.status);
    const known = this.#hub.state.agents[agentId];
    const before = this.#seen.get(agentId)?.state;
    if (known && before === state && state !== "working") return;
    this.#seen.set(agentId, { ...this.#seen.get(agentId), state });

    const isBusy = !isOver(state);
    // Whoever had finished and is running again has been called back.
    if (!known || (isBusy && isOver(before ?? known.status))) {
      const { title, prompt, model } = this.#details(helper.id);
      this.#hub.publish(
        {
          type: "agent.hired",
          officeId,
          agent: {
            id: agentId,
            managerId,
            name: short(title ?? prompt ?? "Helper", 200),
            provider: nameOf(helper.provider),
            model: model ?? undefined,
            brief: prompt ?? undefined,
          },
        },
        known ? this.#now() : (time(helper.startedAt) ?? this.#now()),
      );
    }
    if (isBusy) {
      if (state === "waiting") {
        this.#hub.publish({ type: "agent.status", officeId, agentId, status: "waiting" });
      }
      if (helper.childId) this.#watch(officeId, agentId, helper.childId);
      return;
    }

    // The connector for Claude Code gets there first when it is on. Nothing is handed in twice.
    const status = this.#hub.state.agents[agentId]?.status;
    if (status !== "working" && status !== "waiting") return;
    const at = time(helper.completedAt) ?? this.#now();
    if (state === "stopped") {
      this.#hub.publish({ type: "agent.status", officeId, agentId, status: "stopped" }, at);
      return;
    }
    const reportId = `${agentId}@${at}`;
    this.#hub.publish(
      {
        type: "report.submitted",
        officeId,
        report: {
          id: reportId,
          agentId,
          outcome: state === "failed" ? "failure" : "success",
          summary: this.#details(helper.id).result ?? "",
        },
      },
      at,
    );
    // What was over before the office opened is not waiting for anybody.
    if (at <= (this.#hub.state.offices[officeId]?.openedAt ?? 0)) {
      this.#hub.publish(
        { type: "report.reviewed", officeId, reportId, verdict: "approved", by: "history" },
        at,
      );
    }
  }

  /** Says what somebody is doing, going by the last thing in their thread. */
  #watch(officeId: string, agentId: string, threadId: string): void {
    const [item] = this.#all<ItemRow>(
      `select turn_item_id as id, type,
        json_extract(payload_json, '$.toolName') as tool,
        json_extract(payload_json, '$.description') as description,
        json_extract(payload_json, '$.input') as input,
        json_extract(payload_json, '$.patterns') as patterns
      from ${TABLE}turn_items where thread_id = ? order by ordinal desc, turn_item_id desc limit 1`,
      threadId,
    );
    const seen = this.#seen.get(agentId);
    if (!item || seen?.itemId === item.id) return;
    this.#seen.set(agentId, { state: seen?.state ?? "working", itemId: item.id });
    const activity = describeItem(item);
    if (activity) this.#hub.publish({ type: "agent.activity", officeId, agentId, activity });
  }

  #details(helperId: string): HelperDetails {
    const [details] = this.#all<HelperDetails>(
      `select json_extract(payload_json, '$.title') as title,
        json_extract(payload_json, '$.prompt') as prompt,
        json_extract(payload_json, '$.model') as model,
        json_extract(payload_json, '$.result') as result
      from ${TABLE}subagents where subagent_id = ?`,
      helperId,
    );
    return details ?? { title: null, prompt: null, model: null, result: null };
  }

  #closeAllBut(open: Set<string>): void {
    const ours = Object.values(this.#hub.state.offices).filter(({ source }) => source === T3_CODE);
    for (const { id } of ours) {
      if (open.has(id)) continue;
      this.#hub.publish({ type: "office.closed", officeId: id });
    }
  }

  #all<Row>(sql: string, ...values: string[]): Row[] {
    return this.#db.prepare(sql).all(...values) as Row[];
  }
}

function describeItem({ type, tool, description, input, patterns }: ItemRow): Activity | undefined {
  switch (type) {
    case "command_execution":
      return describeCommand(input ?? undefined, description ?? undefined);
    case "dynamic_tool":
      return describeTool(tool ?? "a tool", asObject(input));
    case "web_search": {
      const [first] = asList(patterns);
      const host = hostOf(first);
      const what = host ? `Reading ${host}` : first && `Searching the web for ${first}`;
      return { kind: "web", label: short(what ?? "Searching the web") };
    }
    case "file_change":
      return { kind: "write", label: "Editing files" };
    case "subagent":
      return { kind: "delegate", label: "Giving out work" };
    case "reasoning":
      return { kind: "think", label: "Thinking" };
    case "assistant_message":
      return { kind: "think", label: "Writing it down" };
    default:
      return undefined;
  }
}

function helperState(status: string): State {
  switch (status) {
    case "completed":
      return "done";
    case "failed":
      return "failed";
    case "cancelled":
    case "interrupted":
      return "stopped";
    case "waiting":
      return "waiting";
    default:
      return "working";
  }
}

const isOver = (state: string) => state === "done" || state === "failed" || state === "stopped";

function ceoState(run: string | null): "working" | "waiting" | "idle" {
  if (run === "waiting") return "waiting";
  return ["queued", "preparing", "starting", "running"].includes(run ?? "") ? "working" : "idle";
}

/** Your notes go to the thread of the CEO, as a message from you. */
const courier =
  (hub: Hub, send: NonNullable<T3Options["send"]>): Courier =>
  async ({ office, agent, feedback }) => {
    // T3 Code would take the notes for the answer.
    if (hub.state.agents[office.ceoId]?.status === "waiting") {
      throw new Error("It has a question for you in T3 Code. Answer that one first.");
    }
    await send(office.id.slice(PREFIX.length), notesForCeo(agent, feedback));
    return "ceo";
  };

function sendWithCli(threadId: string, message: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "t3",
      ["thread", "send", threadId, "-"],
      { timeout: 30_000 },
      (error, _output, complaint) => {
        if (!error) return resolve();
        const isMissing = (error as NodeJS.ErrnoException).code === "ENOENT";
        reject(new Error(isMissing ? "The t3 command is not installed." : short(complaint, 300)));
      },
    );
    child.stdin?.end(message);
  });
}

async function open(file: string): Promise<DatabaseSync> {
  // Node prints a warning the first time SQLite is used, and nobody can do anything about it.
  const { emitWarning } = process;
  process.emitWarning = () => {};
  try {
    const { DatabaseSync } = await import("node:sqlite");
    return new DatabaseSync(file, { readOnly: true, timeout: 500 });
  } finally {
    process.emitWarning = emitWarning;
  }
}

const nameOf = (provider: string): string | undefined =>
  ({ claudeAgent: "Claude", codex: "Codex", cursor: "Cursor", opencode: "OpenCode" })[provider] ??
  (provider || undefined);

const time = (iso: string | null): number | undefined => (iso ? Date.parse(iso) : undefined);

function asObject(json: string | null): Record<string, unknown> {
  const value = parse(json);
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function asList(json: string | null): string[] {
  const value = parse(json);
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}

function parse(json: string | null): unknown {
  try {
    return JSON.parse(json ?? "null");
  } catch {
    return undefined;
  }
}
