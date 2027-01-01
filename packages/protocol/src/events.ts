import { z } from "zod";

/**
 * What can happen in a workshop. Connectors translate whatever their tool says into these events,
 * and everything else (the hub, the office, the demo) only knows about them.
 *
 * Ids are opaque and chosen by the source. They only have to be unique and stable.
 */

const id = z.string().min(1).max(400);
const line = z.string().min(1).max(500);
const longText = z.string().max(200_000);

export const activityKind = z.enum([
  "think",
  "read",
  "search",
  "write",
  "run",
  "web",
  "delegate",
  "tool",
  /** Words of its own: "The discount is applied twice." */
  "say",
]);

export const activity = z.object({
  kind: activityKind,
  /** A few words for a speech bubble: "Reading server.ts". */
  label: line,
  /** All of it, when a few words are not enough: the command, the path, what it said. */
  detail: z.string().max(4000).optional(),
  /** With an id it can be told again, with something new about it. */
  id: id.optional(),
  /** It did not work out. */
  failed: z.boolean().optional(),
});

/** One of the things an agent has set out to do. */
export const planStep = z.object({
  text: line,
  status: z.enum(["pending", "active", "done"]),
});

/** `reporting` is not here on purpose: an agent gets there by submitting a report. */
export const settableStatus = z.enum(["working", "waiting", "idle", "done", "failed", "stopped"]);

export const verdict = z.enum(["approved", "changes_requested"]);

/**
 * Where a request for changes ended up:
 * - `agent`: the employee had stopped to wait for you and carries on with your notes.
 * - `ceo`: the orchestrator got your notes as a message.
 * - `queued`: the orchestrator will get them the next time it does something.
 * - `none`: there is no way back to this agent, or none was needed.
 */
export const delivery = z.enum(["agent", "ceo", "queued", "none"]);

export const workshopEvent = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("office.opened"),
    office: z.object({
      id,
      title: line,
      /** The tool the orchestrator runs in: "claude-code", "codex", "t3-code"... */
      source: line,
      project: line.optional(),
      /** The folder they work in. */
      folder: z.string().max(4000).optional(),
      /** Who looks after it, when it is not the connector of its tool. */
      via: line.optional(),
      /** You opened it from here, so it stays open even when there is nobody else in it. */
      isKept: z.boolean().optional(),
    }),
    ceo: z.object({
      id,
      provider: line.optional(),
      model: line.optional(),
    }),
  }),
  z.object({
    type: z.literal("office.updated"),
    officeId: id,
    title: line.optional(),
    project: line.optional(),
  }),
  z.object({ type: z.literal("office.closed"), officeId: id }),
  /** You told the CEO something. */
  z.object({ type: z.literal("ceo.prompted"), officeId: id, text: longText }),
  /** What the CEO said when it stopped, as Markdown. */
  z.object({ type: z.literal("ceo.answered"), officeId: id, text: longText }),
  /** Also used when somebody who had finished is called back. */
  z.object({
    type: z.literal("agent.hired"),
    officeId: id,
    agent: z.object({
      id,
      /** Who asked for this agent. The CEO when it is left out. */
      managerId: id.optional(),
      /** What the agent is there to do, in a few words. */
      name: line,
      role: line.optional(),
      provider: line.optional(),
      model: line.optional(),
      /** The full assignment. */
      brief: longText.optional(),
      /** Whether it stays around after finishing, so that your notes can go straight to it. */
      isReachable: z.boolean().optional(),
    }),
  }),
  z.object({
    type: z.literal("agent.updated"),
    officeId: id,
    agentId: id,
    name: line.optional(),
    role: line.optional(),
    model: line.optional(),
    brief: longText.optional(),
  }),
  z.object({
    type: z.literal("agent.status"),
    officeId: id,
    agentId: id,
    status: settableStatus,
  }),
  z.object({ type: z.literal("agent.activity"), officeId: id, agentId: id, activity }),
  /** You have let an employee go. Whatever else it does is ignored, unless it is hired again. */
  z.object({ type: z.literal("agent.dismissed"), officeId: id, agentId: id }),
  /** What an agent means to do, and how far it has got. The whole plan every time. */
  z.object({
    type: z.literal("agent.planned"),
    officeId: id,
    agentId: id,
    plan: z.array(planStep).max(200),
  }),
  z.object({
    type: z.literal("report.submitted"),
    officeId: id,
    report: z.object({
      id,
      agentId: id,
      outcome: z.enum(["success", "failure"]),
      /** What the agent has to say about its work, as Markdown. */
      summary: longText,
      /** Set while the agent is stopped, waiting for a verdict. Epoch milliseconds. */
      holdUntil: z.number().nullable().optional(),
    }),
  }),
  /** The agent stopped waiting. The report can still be reviewed. */
  z.object({ type: z.literal("report.released"), officeId: id, reportId: id }),
  z.object({
    type: z.literal("report.reviewed"),
    officeId: id,
    reportId: id,
    verdict,
    feedback: longText.optional(),
    /** `history` marks work that was already finished when the hub first saw it. */
    by: z.enum(["you", "ceo", "history"]),
    delivery: delivery.optional(),
  }),
  /** Notes that were queued have reached the CEO. */
  z.object({ type: z.literal("report.delivered"), officeId: id, reportId: id }),
]);

export type WorkshopEvent = z.infer<typeof workshopEvent>;
export type ActivityKind = z.infer<typeof activityKind>;
export type Activity = z.infer<typeof activity>;
export type PlanStep = z.infer<typeof planStep>;
export type Verdict = z.infer<typeof verdict>;
export type Delivery = z.infer<typeof delivery>;

/** An event once the hub has taken it in. */
export interface Envelope {
  seq: number;
  /** When it happened, in epoch milliseconds. */
  at: number;
  event: WorkshopEvent;
}
