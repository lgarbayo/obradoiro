import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { type Activity, carrierOf, latestReport, type WorkshopEvent } from "@obradoiro/protocol";
import type { Controls, Folder, Hub, Model, Opener } from "../hub.ts";
import {
  describeChange,
  describeCommand,
  describeTool,
  describeWords,
  hostOf,
  short,
} from "./describe.ts";
import { notesForAgent, notesForCeo } from "./notes.ts";
import { planOf } from "./plan.ts";
import { runT3, T3Line } from "./t3-line.ts";

/**
 * T3 Code keeps its threads in a SQLite file. This reads it, and never writes to it: every thread
 * that gives out work is an office. Its employees are its sub-agents and the threads it launches.
 *
 * It is not a public format, so everything here has to survive a table that has changed.
 */

export const T3_CODE = "t3-code";
const EVERY_MS = 800;
/** Threads quiet for longer than this are left out. */
const RECENT_MS = 24 * 60 * 60_000;
/** How long somebody may take to stop. */
const STOP_MS = 10_000;
/** How far back to go in the work of somebody seen for the first time. */
const LOOK_BACK = 80;
const TABLE = "orchestration_v2_projection_";

const PREFIX = "t3:";
export const officeOfThread = (threadId: string) => `${PREFIX}${threadId}`;
const LAUNCHED = "t3-thread:";
/** A thread that was launched by another one works for it. */
export const agentOfThread = (threadId: string) => `${LAUNCHED}${threadId}`;
/** The id that a tool gives to a sub-agent, shared with the connector for its hooks. */
export const agentIdOf = (provider: string, nativeId: string) =>
  `${provider === "claudeAgent" ? "claude" : provider}:${nativeId}`;

type State = "working" | "waiting" | "done" | "failed" | "stopped";

interface ThreadRow {
  id: string;
  title: string;
  project: string | null;
  folder: string | null;
  provider: string;
  model: string | null;
  run: string | null;
  createdAt: string | null;
  settledAt: string | null;
  hasHelpers: number;
  /** The thread that launched this one, if you did not. */
  launcher: string | null;
}

interface RunRow {
  id: string;
  status: string;
  startedBy: string | null;
  completedAt: string | null;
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
  ordinal: number;
  type: string;
  status: string;
  startedAt: string | null;
  tool: string | null;
  title: string | null;
  text: string | null;
  description: string | null;
  input: string | null;
  patterns: string | null;
  file: string | null;
  steps: string | null;
  prompt: string | null;
  complaint: string | null;
}

interface RunOf {
  runId: string;
  /** Who runs it: the tool of its boss, or T3 Code itself. */
  origin: string | null;
}

/** What T3 Code needs to know to open a thread like another one. */
interface Setup {
  projectId: string;
  modelSelection: { instanceId: string; model: string };
  runtimeMode: string;
  interactionMode: string;
  branch?: string | null;
  worktreePath?: string | null;
}

/** How far somebody's work has been read. */
interface Bookmark {
  ordinal: number;
  /** Steps that were still going on, and may have changed. */
  open: string[];
}

export interface T3Options {
  /** The data folder of T3 Code. */
  dir?: string;
  now?: () => number;
  /** Sends a message to a thread. */
  send?: (threadId: string, message: string) => Promise<unknown>;
  /** Has something done to a thread. */
  order?: (command: Record<string, unknown>) => Promise<unknown>;
  /** Opens a thread. */
  launch?: (thread: Record<string, unknown>) => Promise<unknown>;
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
  const line = new T3Line(dirname(file));
  const {
    send = (threadId, text) =>
      runT3(["thread", "send", "--base-dir", dirname(dirname(file)), threadId, "-"], text),
    order = (command) => line.order(command),
    launch = (thread) => line.ask("orchestration.launchThread", thread),
  } = options;
  const openThread = async (setup: Setup, text: string, prepare: (threadId: string) => void) => {
    const threadId = randomUUID();
    prepare(threadId);
    await launch({ commandId: randomUUID(), threadId, ...threadLike(setup, text) });
    reader.look();
    return threadId;
  };
  hub.addOpener(T3_CODE, {
    isPicky: true,
    folders: () => reader.projects(),
    models: () => reader.models(),
    open: async ({ folder, text, model }) => {
      const setup = reader.setupFor(folder, model);
      let officeId = "";
      await openThread(setup, text, (threadId) => {
        officeId = reader.keep(threadId);
      });
      return officeId;
    },
  } satisfies Opener);
  hub.addControls(T3_CODE, {
    notes: bringNotes(hub, send),
    tell: async ({ office, agent, text }) => {
      if (agent.status === "waiting") throw new Error(ANSWER_FIRST);
      await send(threadOf(office.id, agent.id), text);
    },
    hire: async ({ office, text, model }) => {
      const boss = office.id.slice(PREFIX.length);
      const setup = reader.setupLike(boss, model);
      const id = await openThread(setup, text, (threadId) => reader.adopt(threadId, boss));
      return agentOfThread(id);
    },
    stop: async ({ office, agent }) => {
      const command = reader.howToStop(office.id, agent.id);
      if (!command) return;
      await order(command);
      for (let left = STOP_MS; reader.howToStop(office.id, agent.id); left -= 200) {
        if (left <= 0) throw new Error("T3 Code knows, but it is still working.");
        await sleep(200);
      }
    },
  });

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

const RELATION = "json_extract(t.payload_json, '$.lineage.relationshipToParent')";
/** Only the first message says who launched a thread. Later ones can come from anywhere. */
const THREADS = `select t.thread_id as id, t.title, p.title as project, p.workspace_root as folder,
    t.default_provider as provider, t.created_at as createdAt,
    json_extract(t.payload_json, '$.modelSelection.model') as model,
    json_extract(t.payload_json, '$.settledAt') as settledAt,
    exists (select 1 from ${TABLE}subagents s where s.thread_id = t.thread_id) as hasHelpers,
    case when json_extract(t.payload_json, '$.createdBy') = 'agent' then
      (select json_extract(m.payload_json, '$.senderThreadId') from ${TABLE}messages m
        where m.thread_id = t.thread_id and m.role = 'user'
        order by m.created_at, m.message_id limit 1)
    end as launcher,
    (select r.status from ${TABLE}runs r
      where r.thread_id = t.thread_id order by r.ordinal desc limit 1) as run
  from ${TABLE}threads t
  left join projection_projects p on p.project_id = t.project_id
  where t.archived_at is null and t.deleted_at is null`;

const ITEMS = `select turn_item_id as id, ordinal, type, status,
    json_extract(payload_json, '$.startedAt') as startedAt,
    json_extract(payload_json, '$.toolName') as tool,
    json_extract(payload_json, '$.title') as title,
    json_extract(payload_json, '$.text') as text,
    json_extract(payload_json, '$.description') as description,
    json_extract(payload_json, '$.input') as input,
    json_extract(payload_json, '$.patterns') as patterns,
    json_extract(payload_json, '$.fileName') as file,
    json_extract(payload_json, '$.steps') as steps,
    json_extract(payload_json, '$.prompt') as prompt,
    json_extract(payload_json, '$.failure.message') as complaint
  from ${TABLE}turn_items`;

/** Compares what T3 Code says now with the last time, and tells the hub what is new. */
export class T3Reader {
  readonly #hub: Hub;
  readonly #db: DatabaseSync;
  readonly #now: () => number;
  /** What was seen the last time, by agent id. */
  readonly #seen = new Map<string, State>();
  readonly #bookmarks = new Map<string, Bookmark>();
  /** What T3 Code calls each sub-agent, by agent id. */
  readonly #helpers = new Map<string, string>();
  /** The threads that you have launched from here, and for whom they work. */
  readonly #adopted = new Map<string, string>();
  /** Those that you have opened an office with. */
  readonly #kept = new Set<string>();
  /** The threads that each thread has launched. */
  #launched = new Map<string, ThreadRow[]>();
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

  /** The folders that T3 Code can work in. */
  projects(): Folder[] {
    return this.#all<{ path: string; name: string }>(
      `select workspace_root as path, title as name from projection_projects p
      where deleted_at is null and archived_at is null
      order by (select max(t.updated_at) from ${TABLE}threads t
        where t.project_id = p.project_id) desc`,
    );
  }

  /** The models you have used, the last one first. */
  models(): Model[] {
    return this.#all<{ tool: string; model: string }>(
      `select json_extract(payload_json, '$.modelSelection.instanceId') as tool,
        json_extract(payload_json, '$.modelSelection.model') as model
      from ${TABLE}threads where deleted_at is null and model is not null
      group by 1, 2 order by max(updated_at) desc limit 12`,
    ).map(({ tool, model }) => ({
      id: `${tool}/${model}`,
      name: [nameOf(tool), model].filter(Boolean).join(" · "),
    }));
  }

  /** How to open a thread in a folder: like the last one you had there or, if none, anywhere. */
  setupFor(folder: string, model?: string): Setup {
    const [project] = this.#all<{ id: string }>(
      `select project_id as id from projection_projects
      where workspace_root = ? and deleted_at is null and archived_at is null`,
      folder,
    );
    if (!project) throw new Error("T3 Code has no project in that folder. Add it there first.");
    const last =
      this.#setup("project_id = ?", project.id) ?? this.#setup("deleted_at is null") ?? undefined;
    if (!last) throw new Error("Open a first thread in T3 Code, so that there is one to go by.");
    return this.#with(model, { ...last, projectId: project.id, branch: null, worktreePath: null });
  }

  /** How to open a thread next to another one, in the same place. */
  setupLike(threadId: string, model?: string): Setup {
    const setup = this.#setup("thread_id = ?", threadId);
    if (!setup) throw new Error("That thread is not in T3 Code any more.");
    return this.#with(model, setup);
  }

  #setup(where: string, ...values: string[]): Setup | undefined {
    const [thread] = this.#all<{ payload: string }>(
      `select payload_json as payload from ${TABLE}threads
      where ${where} and json_extract(payload_json, '$.modelSelection.model') is not null
      order by coalesce(json_extract(payload_json, '$.createdBy'), '') = 'user' desc,
        updated_at desc limit 1`,
      ...values,
    );
    return thread && (parse(thread.payload) as Setup);
  }

  #with(model: string | undefined, setup: Setup): Setup {
    if (!model) return setup;
    const slash = model.indexOf("/");
    const chosen = this.#setup(
      `json_extract(payload_json, '$.modelSelection.instanceId') = ?
        and json_extract(payload_json, '$.modelSelection.model') = ?`,
      model.slice(0, slash),
      model.slice(slash + 1),
    );
    if (!chosen) throw new Error("You have not used that model in T3 Code yet.");
    return { ...setup, modelSelection: chosen.modelSelection };
  }

  /** A thread that you are about to launch for another one. */
  adopt(threadId: string, boss: string): void {
    this.#adopted.set(threadId, boss);
  }

  /** A thread that you are about to open an office with. Gives back which one. */
  keep(threadId: string): string {
    this.#kept.add(threadId);
    return officeOfThread(threadId);
  }

  /** Whoever it works for, if you launched it from here. The state remembers it after a restart. */
  #bossOf(threadId: string): string | null {
    const adopted = this.#adopted.get(threadId);
    if (adopted) return adopted;
    const officeId = this.#hub.state.agents[agentOfThread(threadId)]?.officeId;
    return officeId?.startsWith(PREFIX) ? officeId.slice(PREFIX.length) : null;
  }

  #isKept(threadId: string): boolean {
    const office = this.#hub.state.offices[officeOfThread(threadId)];
    return this.#kept.has(threadId) || office?.isKept === true;
  }

  /** The order that stops somebody, or undefined when there is nothing to stop. */
  howToStop(officeId: string, agentId: string): Record<string, unknown> | undefined {
    const helperId = this.#helpers.get(agentId);
    if (helperId === undefined) {
      const isLaunched = agentId.startsWith(LAUNCHED);
      return this.#howToInterrupt(
        isLaunched ? agentId.slice(LAUNCHED.length) : officeId.slice(PREFIX.length),
      );
    }
    const [helper] = this.#all<{ threadId: string; childId: string; status: string } & RunOf>(
      `select thread_id as threadId, child_thread_id as childId, status,
        json_extract(payload_json, '$.runId') as runId,
        json_extract(payload_json, '$.origin') as origin
      from ${TABLE}subagents where subagent_id = ?`,
      helperId,
    );
    if (!helper || isOver(helperState(helper.status))) return undefined;
    // These are threads that T3 Code runs itself, so they stop like any other.
    if (helper.origin === "app_owned") return this.#howToInterrupt(helper.childId);
    const { threadId, runId } = helper;
    return { type: "subagent.stop", threadId, runId, subagentId: helperId };
  }

  #howToInterrupt(threadId: string): Record<string, unknown> | undefined {
    const run = this.#lastRun(threadId);
    if (!run || isOver(helperState(run.status))) return undefined;
    return { type: "run.interrupt", threadId, runId: run.id };
  }

  look(): void {
    // Changes whenever somebody else writes. Now and then it looks anyway, to close old offices.
    const version = this.#db.prepare("pragma data_version").get()?.data_version;
    const now = this.#now();
    if (version === this.#version && now - this.#lookedAt < 60_000) return;

    const threads = this.#companies(new Date(now - RECENT_MS).toISOString());
    for (const thread of threads) this.#visit(thread);
    this.#closeAllBut(new Set(threads.map(({ id }) => officeOfThread(id))));
    this.#version = version;
    this.#lookedAt = now;
  }

  /** The threads that run a company, and who has launched whom. */
  #companies(since: string): ThreadRow[] {
    const recent = this.#recent(since);
    for (const thread of recent) thread.launcher ??= this.#bossOf(thread.id);
    const threads = new Map(recent.map((thread) => [thread.id, thread]));
    const companies = new Map<ThreadRow, ThreadRow[]>();
    const launched = new Map<string, Set<ThreadRow>>();
    for (const thread of [...threads.values()]) {
      const chain = [thread];
      for (;;) {
        const [top] = chain;
        const boss = top && this.#launcherOf(top, threads);
        if (!top?.launcher || !boss) break;
        launched.set(top.launcher, (launched.get(top.launcher) ?? new Set()).add(top));
        chain.unshift(boss);
      }
      const [home = thread] = chain;
      companies.set(home, [...(companies.get(home) ?? []), thread]);
    }
    this.#launched = new Map([...launched].map(([id, all]) => [id, [...all].sort(byAge)]));

    const isOpen = ([home, everybody]: [ThreadRow, ThreadRow[]]) =>
      everybody.some(({ run }) => ceoState(run) !== "idle") ||
      (!home.settledAt &&
        (home.hasHelpers > 0 ||
          everybody.some((thread) => thread !== home) ||
          this.#isKept(home.id)));
    return [...companies].filter(isOpen).map(([home]) => home);
  }

  /** Threads that are working, or that something has happened in lately. */
  #recent(since: string): ThreadRow[] {
    return this.#all<ThreadRow>(
      `${THREADS} and coalesce(${RELATION}, '') <> 'subagent' and (
        run in ('queued', 'preparing', 'starting', 'running', 'waiting') or t.updated_at > ?
      )`,
      since,
    );
  }

  /** The thread that launched this one. When a sub-agent did it, the thread that it works for. */
  #launcherOf(thread: ThreadRow, threads: Map<string, ThreadRow>): ThreadRow | undefined {
    if (!thread.launcher) return undefined;
    const [row] = this.#all<{ id: string }>(
      `select case when ${RELATION} = 'subagent'
        then json_extract(t.payload_json, '$.lineage.rootThreadId') else t.thread_id end as id
      from ${TABLE}threads t where t.thread_id = ?`,
      thread.launcher,
    );
    if (!row?.id) return undefined;
    const boss =
      threads.get(row.id) ?? this.#all<ThreadRow>(`${THREADS} and t.thread_id = ?`, row.id)[0];
    // It was there first. This also keeps two threads from working for each other.
    if (!boss || byAge(boss, thread) >= 0) return undefined;
    boss.launcher ??= this.#bossOf(boss.id);
    threads.set(boss.id, boss);
    return boss;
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
        folder: thread.folder ?? undefined,
        isKept: this.#kept.has(thread.id) || undefined,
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
    this.#watch(officeId, ceoId, thread.id);
    const status = ceoState(thread.run);
    this.#hub.publish({ type: "agent.status", officeId, agentId: ceoId, status });
    const run = status === "idle" ? this.#lastRun(thread.id) : undefined;
    const answer = run && this.#lastWords(run.id);
    if (run && answer) {
      const at = time(run.completedAt) ?? this.#now();
      this.#hub.publish({ type: "ceo.answered", officeId, text: answer }, at);
    }
    this.#visitHelpers(officeId, thread.id, ceoId);
    this.#missLaunched(officeId);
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
      this.#helpers.set(agentId, id);
      this.#follow(officeId, agentId, managerId, helper);
      // Sub-agents can have sub-agents of their own.
      if (childId) this.#visitHelpers(officeId, childId, agentId);
    }
    for (const thread of this.#launched.get(threadId) ?? []) {
      this.#followLaunched(officeId, managerId, thread);
      this.#visitHelpers(officeId, thread.id, agentOfThread(thread.id));
    }
  }

  /** A launched thread hands in a report whenever it stops, and can always be called back. */
  #followLaunched(officeId: string, managerId: string, thread: ThreadRow): void {
    const run = this.#lastRun(thread.id);
    if (!run) return;
    const agentId = agentOfThread(thread.id);
    const known = this.#hub.state.agents[agentId];
    const state = helperState(run.status);
    const name = short(thread.title || "Untitled", 200);
    if (!known || (!isOver(state) && !isBusy(known.status))) {
      this.#hub.publish(
        {
          type: "agent.hired",
          officeId,
          agent: {
            id: agentId,
            managerId,
            name,
            role: "Thread",
            provider: nameOf(thread.provider),
            model: thread.model ?? undefined,
            brief: known?.brief ?? this.#firstMessage(thread.id),
            isReachable: true,
          },
        },
        known ? this.#now() : (time(thread.createdAt) ?? this.#now()),
      );
    } else {
      const model = thread.model ?? undefined;
      this.#hub.publish({ type: "agent.updated", officeId, agentId, name, model });
    }
    this.#watch(officeId, agentId, thread.id);
    if (!isOver(state)) {
      const status = state === "waiting" ? "waiting" : "working";
      this.#hub.publish({ type: "agent.status", officeId, agentId, status });
      return;
    }

    const reportId = `${agentId}@${run.id}`;
    if (this.#hub.state.reports[reportId]) return;
    const at = time(run.completedAt) ?? this.#now();
    // If you wrote to it yourself, you are reading the answer over there.
    const isBetweenYou =
      run.startedBy === "user" && latestReport(this.#hub.state, agentId)?.status === "approved";
    if (state === "stopped" || isBetweenYou) {
      const status = state === "stopped" ? "stopped" : "done";
      this.#hub.publish({ type: "agent.status", officeId, agentId, status }, at);
      return;
    }
    const summary = this.#lastWords(run.id);
    this.#handIn(officeId, { id: reportId, agentId, outcome: outcomeOf(state), summary }, at);
  }

  /** Threads that were archived or deleted halfway do not come back. */
  #missLaunched(officeId: string): void {
    const here = new Set([...this.#launched.values()].flat().map(({ id }) => agentOfThread(id)));
    for (const { id, officeId: where, status } of Object.values(this.#hub.state.agents)) {
      if (where !== officeId || !id.startsWith(LAUNCHED) || here.has(id) || !isBusy(status)) {
        continue;
      }
      this.#hub.publish({ type: "agent.status", officeId, agentId: id, status: "stopped" });
    }
  }

  #follow(officeId: string, agentId: string, managerId: string, helper: HelperRow): void {
    const state = helperState(helper.status);
    const known = this.#hub.state.agents[agentId];
    const before = this.#seen.get(agentId);
    if (known && before === state && isOver(state)) return;
    this.#seen.set(agentId, state);

    const isWorking = !isOver(state);
    // Whoever had finished and is running again has been called back.
    if (!known || (isWorking && isOver(before ?? known.status))) {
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
    if (helper.childId) this.#watch(officeId, agentId, helper.childId);
    if (isWorking) {
      // Another connector may already know that it has finished.
      const isWaiting = this.#hub.state.agents[agentId]?.status === "waiting";
      if (state === "waiting" || isWaiting) {
        this.#hub.publish({ type: "agent.status", officeId, agentId, status: state });
      }
      return;
    }

    // The connector for Claude Code gets there first when it is on. Nothing is handed in twice.
    if (!isBusy(this.#hub.state.agents[agentId]?.status)) return;
    const at = time(helper.completedAt) ?? this.#now();
    if (state === "stopped") {
      this.#hub.publish({ type: "agent.status", officeId, agentId, status: "stopped" }, at);
      return;
    }
    const summary = this.#details(helper.id).result ?? "";
    this.#handIn(
      officeId,
      { id: `${agentId}@${at}`, agentId, outcome: outcomeOf(state), summary },
      at,
    );
  }

  #handIn(
    officeId: string,
    report: Extract<WorkshopEvent, { type: "report.submitted" }>["report"],
    at: number,
  ): void {
    this.#hub.publish({ type: "report.submitted", officeId, report }, at);
    // What was over before the office opened is not waiting for anybody.
    if (at <= (this.#hub.state.offices[officeId]?.openedAt ?? 0)) {
      this.#hub.publish(
        {
          type: "report.reviewed",
          officeId,
          reportId: report.id,
          verdict: "approved",
          by: "history",
        },
        at,
      );
    }
  }

  /** Tells everything somebody has done since the last time, going by what is in their thread. */
  #watch(officeId: string, agentId: string, threadId: string): void {
    // Whoever has finished has nothing to add.
    const status = this.#hub.state.agents[agentId]?.status;
    if (!isBusy(status) && status !== "idle") return;

    const bookmark = this.#bookmarks.get(agentId);
    const items = bookmark
      ? this.#all<ItemRow>(
          `${ITEMS} where thread_id = ? and (
            ordinal > ? or turn_item_id in (${bookmark.open.map(() => "?")})
          ) order by ordinal, turn_item_id`,
          threadId,
          bookmark.ordinal,
          ...bookmark.open,
        )
      : this.#all<ItemRow>(
          `${ITEMS} where thread_id = ? order by ordinal desc, turn_item_id desc limit ${LOOK_BACK}`,
          threadId,
        ).reverse();
    for (const item of items) {
      const at = time(item.startedAt) ?? this.#now();
      if (item.type === "todo_list") {
        const plan = planOf(parse(item.steps));
        this.#hub.publish({ type: "agent.planned", officeId, agentId, plan }, at);
      }
      const activity = describeItem(item);
      if (!activity) continue;
      // It has begun to think or to write, and there is nothing to read yet.
      const isEmpty = activity.kind === "think" && !item.text?.trim();
      if (!isEmpty) Object.assign(activity, { id: item.id });
      if (item.status === "failed") activity.failed = true;
      this.#hub.publish({ type: "agent.activity", officeId, agentId, activity }, at);
    }
    this.#bookmarks.set(agentId, {
      ordinal: Math.max(bookmark?.ordinal ?? -1, ...items.map(({ ordinal }) => ordinal)),
      open: items.filter(({ status }) => isGoingOn(status)).map(({ id }) => id),
    });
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

  /** The last turn of a thread, not counting those that were undone or called off in the queue. */
  #lastRun(threadId: string): RunRow | undefined {
    const [run] = this.#all<RunRow>(
      `select r.run_id as id, r.status, r.completed_at as completedAt,
        (select json_extract(m.payload_json, '$.createdBy') from ${TABLE}messages m
          where m.message_id = json_extract(r.payload_json, '$.userMessageId')) as startedBy
      from ${TABLE}runs r where r.thread_id = ? and r.status <> 'rolled_back'
        and not (r.status = 'cancelled' and json_extract(r.payload_json, '$.startedAt') is null)
      order by r.ordinal desc limit 1`,
      threadId,
    );
    return run;
  }

  #firstMessage(threadId: string): string | undefined {
    const [message] = this.#all<{ text: string | null }>(
      `select json_extract(payload_json, '$.text') as text from ${TABLE}messages
      where thread_id = ? and role = 'user' order by created_at, message_id limit 1`,
      threadId,
    );
    return message?.text ?? undefined;
  }

  #lastWords(runId: string): string {
    const [message] = this.#all<{ text: string | null }>(
      `select json_extract(payload_json, '$.text') as text from ${TABLE}messages
      where run_id = ? and role = 'assistant' order by created_at desc, message_id desc limit 1`,
      runId,
    );
    return message?.text ?? "";
  }

  #closeAllBut(open: Set<string>): void {
    const ours = Object.values(this.#hub.state.offices).filter(({ source }) => source === T3_CODE);
    for (const { id } of ours) {
      if (open.has(id)) continue;
      this.#hub.publish({ type: "office.closed", officeId: id });
    }
  }

  #all<Row>(sql: string, ...values: (string | number)[]): Row[] {
    return this.#db.prepare(sql).all(...values) as Row[];
  }
}

function describeItem(item: ItemRow): Activity | undefined {
  const { type, tool, description, input, text } = item;
  switch (type) {
    case "command_execution":
      return describeCommand(input ?? undefined, description ?? undefined);
    case "dynamic_tool":
      return describeTool(tool ?? "a tool", asObject(input));
    case "web_search": {
      const patterns = asList(item.patterns);
      const host = hostOf(patterns[0]);
      return host
        ? describeTool("WebFetch", { url: patterns[0] })
        : describeTool("WebSearch", { query: patterns.join("\n") });
    }
    case "file_change":
      return describeChange(item.file ? [item.file] : []);
    case "subagent":
      return describeTool("Agent", { description: item.title, prompt: item.prompt });
    case "todo_list":
      return { kind: "think", label: "Planning" };
    case "reasoning":
      return describeWords(text ?? "", "think") ?? { kind: "think", label: "Thinking" };
    case "assistant_message":
      return describeWords(text ?? "") ?? { kind: "think", label: "Writing it down" };
    case "error":
      return { kind: "tool", label: short(item.complaint ?? "Something went wrong", 240) };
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

const isOver = (state: string) => ["done", "failed", "stopped", "dismissed"].includes(state);
const isBusy = (status?: string) => status === "working" || status === "waiting";
const isGoingOn = (status: string) =>
  ["pending", "running", "waiting", "in_progress"].includes(status);
const outcomeOf = (state: State) => (state === "failed" ? "failure" : "success");
const byAge = (a: ThreadRow, b: ThreadRow) => (a.createdAt ?? "").localeCompare(b.createdAt ?? "");

function ceoState(run: string | null): "working" | "waiting" | "idle" {
  if (run === "waiting") return "waiting";
  return ["queued", "preparing", "starting", "running"].includes(run ?? "") ? "working" : "idle";
}

/** T3 Code would take whatever you say for the answer. */
const ANSWER_FIRST = "It has a question for you in T3 Code. Answer that one first.";

/** The thread of somebody who has one: an employee who was launched as a thread, or the CEO. */
const threadOf = (officeId: string, agentId: string): string =>
  agentId.startsWith(LAUNCHED) ? agentId.slice(LAUNCHED.length) : officeId.slice(PREFIX.length);

function threadLike(setup: Setup, text: string) {
  const { projectId, modelSelection, runtimeMode, interactionMode, branch, worktreePath } = setup;
  return {
    projectId,
    modelSelection,
    runtimeMode,
    interactionMode,
    title: short(text),
    generateTitle: true,
    workspaceStrategy: worktreePath
      ? { type: "existing_worktree", worktreePath, ...(branch && { branch }) }
      : { type: "root" },
    initialMessage: { text, attachments: [] },
  };
}

/**
 * Your notes travel as a message from you: to the thread that did the work or, for a sub-agent, to
 * the one that gave it out.
 */
const bringNotes =
  (hub: Hub, send: NonNullable<T3Options["send"]>): Controls["notes"] =>
  async ({ office, agent, feedback }) => {
    const carrier = carrierOf(hub.state, agent);
    if (carrier.status === "waiting") throw new Error(ANSWER_FIRST);
    const isDirect = carrier.id === agent.id;
    await send(
      threadOf(office.id, carrier.id),
      isDirect ? notesForAgent(feedback) : notesForCeo(agent, feedback),
    );
    return isDirect ? "agent" : "ceo";
  };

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
