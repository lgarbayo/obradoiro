import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Agent, AgentStatus, Report } from "@obradoiro/protocol";
import { z } from "zod";
import type { Controls, Hub } from "../hub.ts";
import { command } from "../place.ts";
import { describeTool, describeWords, short } from "./describe.ts";
import type { Guard } from "./guard.ts";
import { notesForAgent, notesForCeo } from "./notes.ts";
import { Planner } from "./plan.ts";
import { RUNNER } from "./runner.ts";
import { agentIdOf, agentOfThread, officeOfThread, T3_CODE } from "./t3-code.ts";
import { lastSaid } from "./transcript.ts";

/** What hook.mjs sends. Claude Code and Codex describe their steps in almost the same words. */
export const hookCall = z.object({
  source: z.enum(["claude-code", "codex"]),
  /** When it happened. Calls run side by side and can arrive in another order. */
  at: z.number(),
  /** Whether this call can stay open without holding up the agent. */
  canWait: z.boolean().optional(),
  /** The thread of T3 Code that the agent runs in. */
  thread: z.string().optional(),
  input: z.looseObject({
    hook_event_name: z.string(),
    session_id: z.string().min(1),
    session_title: z.string().optional(),
    transcript_path: z.string().nullish(),
    cwd: z.string().optional(),
    model: z.string().optional(),
    prompt: z.string().optional(),
    agent_id: z.string().optional(),
    agent_type: z.string().optional(),
    tool_name: z.string().optional(),
    tool_use_id: z.string().optional(),
    tool_input: z.unknown().optional(),
    tool_response: z.unknown().optional(),
    last_assistant_message: z.string().nullish(),
    background_tasks: z.array(z.looseObject({ id: z.string(), type: z.string() })).optional(),
  }),
});

export type HookCall = z.infer<typeof hookCall>;
type Input = HookCall["input"];

/** What the script has to print before it exits. */
export interface Answer {
  output?: string;
  error?: string;
  exitCode?: number;
}

/** An assignment that a manager has just given out. */
interface Job {
  sessionId: string;
  type: string;
  managerId: string;
  name?: string;
  brief?: string;
}

const TOOLS = {
  "claude-code": { provider: "Claude", prefix: "claude" },
  codex: { provider: "Codex", prefix: "codex" },
} as const;

export interface DeskOptions {
  farewellMs?: number;
  listenMs?: number;
  /** What stops the agents of Claude Code. Codex has nothing like it. */
  guard?: Guard;
}

/** Time to see the last reaction before the lights go out. */
const FAREWELL_MS = 10_000;
/** How long a CEO with nobody at work listens to you. It takes a process, so it is not forever. */
const LISTEN_MS = 60 * 60_000;
const HIRES = /^(Agent|Task)$|spawn_agent$/;
/** After these, an order to stop has been carried out or makes no sense any more. */
const EVENTS_OVER = new Set([
  "Interrupt",
  "SessionEnd",
  "Stop",
  "Stopped",
  "SubagentStart",
  "SubagentStop",
  "UserPromptSubmit",
]);
const ASKS_YOU = /^(AskUserQuestion|ExitPlanMode)$|request_user_input$/;

/**
 * Where the hooks of Claude Code and Codex come in.
 *
 * An employee who finishes stays on the phone until you have read the report, as long as you are
 * looking. That way your notes reach the same agent, with everything it has learned. Afterwards
 * they go to the CEO: right away if it is resting, or else as soon as it stops.
 */
export class FrontDesk {
  readonly #hub: Hub;
  /** By the id of the tool call that hires somebody. */
  readonly #jobs = new Map<string, Job>();
  /** Reports handed over with a tool. They come before the agent stops. */
  readonly #handbacks = new Map<string, string>();
  /** What Codex calls its agents: Ptolemy, Ada... It says so before they start. */
  readonly #nicknames = new Map<string, string>();
  readonly #planner = new Planner();
  /** The last thing each of them said, by its id in the transcript. */
  readonly #said = new Map<string, string>();
  /** What you have told each CEO while it was busy, by office. */
  readonly #messages = new Map<string, string[]>();
  /** The CEOs that are resting and can be woken up, by office. */
  readonly #lines = new Map<string, (notes?: string) => void>();
  /** Offices whose session is over. They close when there is nothing left to read. */
  readonly #ended = new Map<string, { at: number; timer?: NodeJS.Timeout }>();
  readonly #farewellMs: number;
  readonly #listenMs: number;
  readonly #guard: Guard | undefined;

  constructor(
    hub: Hub,
    { farewellMs = FAREWELL_MS, listenMs = LISTEN_MS, guard }: DeskOptions = {},
  ) {
    this.#listenMs = listenMs;
    this.#hub = hub;
    this.#farewellMs = farewellMs;
    this.#guard = guard;
    const notes = this.#bringNotes;
    const tell = this.#tell;
    hub.addControls("claude-code", { notes, tell, stop: guard && this.#stop });
    hub.addControls("codex", { notes, tell });
    hub.subscribe(() => {
      for (const officeId of this.#ended.keys()) this.#closeSoon(officeId);
    });
  }

  async answer(call: HookCall, signal: AbortSignal): Promise<Answer> {
    const { source, thread, input } = call;
    const event = input.hook_event_name;
    // T3 Code says everything about its own threads. All that is missing there is the wait.
    const isT3 = thread !== undefined && T3_CODE in this.#hub.offer.abilities;
    if (isT3 && event !== "SubagentStop") return {};

    // Whatever it was told to stop, it has stopped or been told to go on.
    if (EVENTS_OVER.has(event)) this.#guard?.forget(nativeIdOf(input));

    const officeId = isT3
      ? this.#officeOf(thread, agentIdOf(TOOLS[source].prefix, input.agent_id ?? ""))
      : `${TOOLS[source].prefix}:${input.session_id}`;
    // The runner knows when a turn of its own begins and ends, and what you have said.
    const isOurRun = this.#hub.state.offices[officeId]?.via === RUNNER;
    if (isOurRun && ["SessionEnd", "UserPromptSubmit"].includes(event)) return {};
    if (event === "SessionEnd") return this.#goHome(officeId, call.at);

    const ended = this.#ended.get(officeId);
    if (ended && call.at < ended.at) return {};
    clearTimeout(ended?.timer);
    this.#ended.delete(officeId);

    this.#open(officeId, isT3 ? T3_CODE : source, call);
    const agentId = await this.#meet(officeId, call);
    if (!agentId) return {};

    switch (event) {
      case "UserPromptSubmit":
        if (!input.agent_id) this.#hear(officeId, agentId, input);
        return {};
      case "PreToolUse":
        if (source === "claude-code") await this.#listen(officeId, agentId, input);
        this.#step(officeId, agentId, call);
        return {};
      case "PostToolUse":
        this.#stepDone(officeId, agentId, call);
        return {};
      case "PostToolUseFailure":
        this.#stepFailed(officeId, agentId, input);
        return {};
      case "PermissionRequest":
        this.#set(officeId, agentId, "waiting");
        return {};
      case "SubagentStop":
        return this.#handIn(officeId, agentId, call, signal);
      case "Stop":
        return this.#rest(officeId, agentId, call, signal);
      case "StopFailure":
      case "Interrupt":
      case "Stopped":
        this.#set(officeId, agentId, "idle");
        return {};
      default:
        return {};
    }
  }

  /** Where the agents of a thread work. If another one launched it, that is not an office of its own. */
  #officeOf(thread: string, agentId: string): string {
    const { agents } = this.#hub.state;
    const colleague = agents[agentId] ?? agents[agentOfThread(thread)];
    return colleague?.officeId ?? officeOfThread(thread);
  }

  #open(officeId: string, source: string, { source: tool, input }: HookCall): void {
    if (this.#hub.state.offices[officeId]) return;
    const project = input.cwd ? short(basename(input.cwd)) : undefined;
    this.#hub.publish({
      type: "office.opened",
      office: {
        id: officeId,
        title: short(input.session_title || project || "New office"),
        source,
        project: project || undefined,
        folder: input.cwd,
      },
      ceo: { id: `${officeId}:ceo`, provider: TOOLS[tool].provider },
    });
  }

  /** Finds out who is calling, and hires them if they are new. */
  async #meet(officeId: string, call: HookCall): Promise<string | undefined> {
    const { source, input } = call;
    const event = input.hook_event_name;
    if (!input.agent_id) return this.#hub.state.offices[officeId]?.ceoId;

    const agentId = agentIdOf(TOOLS[source].prefix, input.agent_id);
    const known = this.#hub.state.agents[agentId];
    const isStart = event === "SubagentStart";
    if (known && !isStart) return agentId;

    const card = source === "claude-code" ? await readCard(input, isStart) : undefined;
    // Claude Code has helpers of its own, for things like suggesting a prompt. They have no card.
    if (event === "SubagentStop" && source === "claude-code" && !card) return undefined;
    const job = this.#jobFor(input, card);
    const brief = job?.brief ?? (event === "UserPromptSubmit" ? input.prompt : undefined);
    const name = card?.description ?? job?.name ?? known?.name ?? brief ?? input.agent_type;
    this.#hub.publish({
      type: "agent.hired",
      officeId,
      agent: {
        id: agentId,
        managerId: job?.managerId,
        name: short(name || "Helper"),
        role: roleOf(input.agent_type) ?? this.#nicknames.get(agentId),
        provider: TOOLS[source].provider,
        model: input.model ?? card?.model,
        brief,
      },
    });
    return agentId;
  }

  #jobFor({ session_id, agent_type }: Input, card: Card | undefined): Job | undefined {
    const id = card
      ? card.toolUseId
      : [...this.#jobs].find(
          ([, { sessionId, type }]) => sessionId === session_id && type === agent_type,
        )?.[0];
    const job = this.#jobs.get(id ?? "");
    this.#jobs.delete(id ?? "");
    return job;
  }

  /** The CEO gets a message. Not all of them are yours: its employees write to it as well. */
  #hear(officeId: string, ceoId: string, { prompt = "", session_title }: Input): void {
    this.#lines.get(officeId)?.();
    const text = yourWords(prompt);
    if (!text) {
      this.#set(officeId, ceoId, "working");
      return;
    }
    const isFirst = !this.#hub.state.agents[ceoId]?.lastPrompt;
    if (isFirst || session_title) {
      const title = short(session_title || text);
      this.#hub.publish({ type: "office.updated", officeId, title });
    }
    this.#hub.publish({ type: "ceo.prompted", officeId, text });
  }

  /** What they have said since their last step, which no hook tells. */
  async #listen(officeId: string, agentId: string, input: Input): Promise<void> {
    const words = await lastSaid(input.transcript_path, input.agent_id);
    const since = this.#hub.state.agents[agentId]?.hiredAt ?? 0;
    if (!words || words.at < since || this.#said.get(agentId) === words.id) return;
    this.#said.set(agentId, words.id);
    const activity = describeWords(words.text);
    if (!activity || !isBusy(this.#hub.state.agents[agentId])) return;
    this.#hub.publish({
      type: "agent.activity",
      officeId,
      agentId,
      activity: { ...activity, id: words.id },
    });
  }

  #step(officeId: string, agentId: string, { at, input }: HookCall): void {
    const { tool_name: tool = "", tool_use_id, session_id, model } = input;
    const details = asObject(input.tool_input);
    if (HIRES.test(tool) && tool_use_id) {
      this.#jobs.set(tool_use_id, {
        sessionId: session_id,
        managerId: agentId,
        type: asText(details.subagent_type) ?? asText(details.agent_type) ?? "general-purpose",
        name: asText(details.description),
        brief: asText(details.prompt) ?? asText(details.message),
      });
    }
    const handback = tool === "SubagentHandback" && asText(details.message);
    if (handback) this.#handbacks.set(agentId, handback);

    const agent = this.#hub.state.agents[agentId];
    // This call was still on its way when the agent stopped.
    if (!agent || (!isBusy(agent) && at < agent.updatedAt)) return;
    if (model) this.#hub.publish({ type: "agent.updated", officeId, agentId, model });
    const plan = this.#planner.read(agentId, tool, details);
    if (plan) this.#hub.publish({ type: "agent.planned", officeId, agentId, plan });
    if (ASKS_YOU.test(tool)) {
      this.#set(officeId, agentId, "waiting");
    } else {
      const activity = { ...describeTool(tool, details), id: tool_use_id };
      this.#hub.publish({ type: "agent.activity", officeId, agentId, activity });
    }
  }

  #stepFailed(officeId: string, agentId: string, { tool_use_id, is_interrupt }: Input): void {
    const step = this.#hub.state.agents[agentId]?.log?.find(({ id }) => id === tool_use_id);
    if (!step || !tool_use_id || is_interrupt === true) return;
    const { at: _, ...activity } = step;
    this.#hub.publish({
      type: "agent.activity",
      officeId,
      agentId,
      activity: { ...activity, failed: true },
    });
  }

  #stepDone(officeId: string, managerId: string, { source, input }: HookCall): void {
    const { tool_name: tool = "" } = input;
    if (ASKS_YOU.test(tool)) this.#set(officeId, managerId, "working");
    if (!HIRES.test(tool)) return;

    const result = asObject(input.tool_response);
    const nativeId = asText(result.agentId) ?? asText(result.agent_id);
    const agentId = agentIdOf(TOOLS[source].prefix, nativeId ?? "");
    const nickname = asText(result.nickname);
    if (nickname) this.#nicknames.set(agentId, nickname);
    const agent = this.#hub.state.agents[agentId];
    // Some of the agents that come with Claude Code leave without saying so.
    if (result.status === "completed" && agent?.status === "working") {
      this.#hub.publish({
        type: "report.submitted",
        officeId,
        report: {
          id: `${agent.id}@${Date.now()}`,
          agentId: agent.id,
          outcome: "success",
          summary: textOf(result.content),
        },
      });
    }
  }

  async #handIn(
    officeId: string,
    agentId: string,
    { at, input }: HookCall,
    signal: AbortSignal,
  ): Promise<Answer> {
    const summary = this.#handbacks.get(agentId) ?? input.last_assistant_message ?? "";
    this.#handbacks.delete(agentId);
    const decision = await this.#hub.handIn(
      officeId,
      { id: `${agentId}@${at}`, agentId, outcome: "success", summary },
      { signal },
    );
    if (decision?.verdict !== "changes_requested") return {};
    return carryOn(notesForAgent(decision.feedback ?? ""));
  }

  /** The CEO has nothing else to do, unless there are notes for it. */
  #rest(
    officeId: string,
    ceoId: string,
    { canWait = false, input }: HookCall,
    signal: AbortSignal,
  ): Answer | Promise<Answer> {
    this.#set(officeId, ceoId, "idle");
    const text = input.last_assistant_message?.trim();
    if (text) this.#hub.publish({ type: "ceo.answered", officeId, text });
    this.#countHeads(officeId, ceoId, input.background_tasks);

    const deliver = (notes: string): Answer => {
      this.#set(officeId, ceoId, "working");
      // In the background, this is how Claude Code is told to wake up.
      return canWait ? { error: notes, exitCode: 2 } : carryOn(notes);
    };
    const notes = this.#takeNotes(officeId);
    if (notes) return deliver(notes);
    if (!canWait) return {};

    return new Promise((resolve) => {
      this.#lines.get(officeId)?.();
      // You may have something to say, but not forever.
      const timer = setInterval(() => {
        if (!this.#isExpecting(officeId)) hangUp();
      }, this.#listenMs).unref();
      const hangUp = (notes?: string) => {
        clearInterval(timer);
        if (this.#lines.get(officeId) === hangUp) this.#lines.delete(officeId);
        resolve(notes ? deliver(notes) : {});
      };
      this.#lines.set(officeId, hangUp);
      signal.addEventListener("abort", () => hangUp(), { once: true });
    });
  }

  /** Whoever is supposed to be working but is not on the list was cut off along the way. */
  #countHeads(officeId: string, ceoId: string, tasks: Input["background_tasks"]): void {
    if (!tasks || tasks.some(({ type }) => type === "teammate" || type === "workflow")) return;
    const present = new Set(tasks.map(({ id }) => agentIdOf("claude", id)));
    for (const { id, managerId, status } of this.#staffOf(officeId)) {
      if (managerId === ceoId && isBusy({ status }) && !present.has(id)) {
        this.#set(officeId, id, "stopped");
      }
    }
  }

  #goHome(officeId: string, at: number): Answer {
    const office = this.#hub.state.offices[officeId];
    if (!office) return {};
    this.#lines.get(officeId)?.();
    for (const { id, status } of this.#staffOf(officeId)) {
      if (isBusy({ status })) this.#set(officeId, id, "stopped");
    }
    this.#set(officeId, office.ceoId, "idle");
    this.#ended.set(officeId, { at });
    this.#closeSoon(officeId);
    return {};
  }

  #closeSoon(officeId: string): void {
    const ended = this.#ended.get(officeId);
    if (!ended || ended.timer || this.#isExpecting(officeId) || this.#queued(officeId)[0]) return;
    ended.timer = setTimeout(() => {
      this.#ended.delete(officeId);
      this.#hub.publish({ type: "office.closed", officeId });
    }, this.#farewellMs).unref();
  }

  #bringNotes: NonNullable<Controls["notes"]> = async ({ office, agent, feedback }) => {
    const line = this.#lines.get(office.id);
    if (!line) return "queued";
    line(notesForCeo(agent, feedback));
    return "ceo";
  };

  #tell: NonNullable<Controls["tell"]> = async ({ office, text }) => {
    const line = this.#lines.get(office.id);
    if (line) return line(text);
    if (!isBusy(this.#hub.state.agents[office.ceoId])) {
      throw new Error("It is at rest and cannot hear you from here. Write to it where it runs.");
    }
    this.#messages.set(office.id, [...(this.#messages.get(office.id) ?? []), text]);
  };

  /** It happens on their next step: nothing can reach them in the middle of one. */
  #stop: NonNullable<Controls["stop"]> = async ({ office, agent }) => {
    if (!this.#guard?.isOn) {
      throw new Error(`Run “${command("connect")}” once so that Claude Code can do this.`);
    }
    const id = agent.managerId === null ? office.id : agent.id;
    this.#guard.stop(id.slice(id.indexOf(":") + 1));
  };

  /** Reports with notes that came in while the CEO was busy. */
  #queued(officeId: string): Report[] {
    return Object.values(this.#hub.state.reports).filter(
      (report) => report.officeId === officeId && report.delivery === "queued",
    );
  }

  #takeNotes(officeId: string): string | undefined {
    const notes = this.#queued(officeId).map(({ id, agentId, feedback = "" }) => {
      this.#hub.publish({ type: "report.delivered", officeId, reportId: id });
      const { name } = this.#hub.state.agents[agentId] ?? { name: "somebody who left" };
      return notesForCeo({ id: agentId, name }, feedback);
    });
    const messages = this.#messages.get(officeId) ?? [];
    this.#messages.delete(officeId);
    return [...messages, ...notes].join("\n\n---\n\n") || undefined;
  }

  /** Whether there is, or soon will be, a report you could have something to say about. */
  #isExpecting(officeId: string): boolean {
    return (
      this.#staffOf(officeId).some(({ status }) =>
        ["working", "waiting", "reporting"].includes(status),
      ) ||
      Object.values(this.#hub.state.reports).some(
        (report) => report.officeId === officeId && report.status === "pending",
      )
    );
  }

  #staffOf(officeId: string): Agent[] {
    return Object.values(this.#hub.state.agents).filter(
      (agent) => agent.officeId === officeId && agent.managerId !== null,
    );
  }

  #set(
    officeId: string,
    agentId: string,
    status: Exclude<AgentStatus, "reporting" | "dismissed">,
  ): void {
    this.#hub.publish({ type: "agent.status", officeId, agentId, status });
  }
}

const nativeIdOf = ({ agent_id, session_id }: Input) => agent_id ?? session_id;

const isBusy = (agent: Pick<Agent, "status"> | undefined) =>
  agent?.status === "working" || agent?.status === "waiting";

/** Both tools take this as "you have not finished yet, and here is why". */
const carryOn = (reason: string): Answer => ({
  output: JSON.stringify({ decision: "block", reason }),
});

interface Card {
  description?: string;
  toolUseId?: string;
  model?: string;
}

/**
 * The card that Claude Code writes for every agent it launches. It is not a public format, so it
 * may be missing. For an agent in the background it can take a moment.
 */
async function readCard(
  { transcript_path, agent_id }: Input,
  isNew: boolean,
): Promise<Card | undefined> {
  if (!transcript_path) return undefined;
  const session = transcript_path.replace(/\.jsonl$/, "");
  const file = join(session, "subagents", `agent-${agent_id}.meta.json`);
  for (let tries = isNew ? 8 : 1; tries > 0; tries--) {
    try {
      const { description, toolUseId, model } = asObject(JSON.parse(readFileSync(file, "utf8")));
      return {
        description: asText(description),
        toolUseId: asText(toolUseId),
        model: asText(model),
      };
    } catch {
      if (tries > 1) await sleep(100);
    }
  }
  return undefined;
}

/** What you wrote, without the blocks that the tool puts in or sends on its own. */
export const yourWords = (prompt: string): string =>
  prompt
    .replace(
      /<(system-reminder|task-notification|teammate-message|cross-session-message|ide_\w+)\b[^>]*>[\s\S]*?<\/\1>/g,
      "",
    )
    .replace(/<\/?pasted_content[^>]*>/g, "")
    .trim();

/** The type of an agent when it says something. Plugins put their own name in front. */
function roleOf(type = ""): string | undefined {
  const name = type.slice(type.lastIndexOf(":") + 1);
  return ["", "general-purpose", "default", "fork"].includes(name) ? undefined : short(name);
}

/** Codex sends some of these as text. */
function asObject(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      return asObject(JSON.parse(value));
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

const asText = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value : undefined;

const textOf = (content: unknown): string =>
  Array.isArray(content)
    ? content
        .map((block) => asText(asObject(block).text) ?? "")
        .join("\n\n")
        .trim()
    : (asText(content) ?? "");
