import type { Agent, AgentStatus, Office, PlanStep, Report } from "@obradoiro/protocol";

const STATUS: Record<AgentStatus, string> = {
  working: "Working",
  waiting: "Needs an answer",
  reporting: "To review",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
  idle: "Waiting for you",
  dismissed: "Let go",
};

export const statusOf = ({ status }: Agent) => STATUS[status];

/** Stopped until you do something about it. */
export const needsYou = ({ status }: Agent) => status === "waiting" || status === "reporting";

/** There is nothing left to do for them. */
export const isOver = ({ status }: Agent) =>
  ["done", "failed", "stopped", "dismissed"].includes(status);

/** In the middle of something. */
export const isBusy = ({ status }: Agent) => status === "working" || status === "waiting";

/** What somebody is up to. */
export const sentence = (agent: Agent): string =>
  agent.status === "working" ? (agent.activity?.label ?? "Thinking") : statusOf(agent);

export const done = (plan: PlanStep[]) => plan.filter(({ status }) => status === "done").length;

/** The same in very little room, with how far along their plan they are. */
export function doing(agent: Agent): string {
  const { plan = [], status } = agent;
  const progress = plan.length && status === "working" ? `${done(plan)}/${plan.length} · ` : "";
  return progress + sentence(agent);
}

const TOOLS: Record<string, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  "t3-code": "T3 Code",
  demo: "Demo",
};

export const toolOf = ({ source }: Pick<Office, "source">) => TOOLS[source] ?? source;

/** The verdict on a report, and whose it was. */
export function whatBecameOf({ status, reviewedBy }: Report): string {
  if (status === "pending") return "Waiting for you";
  if (status === "superseded") return "A newer report took its place";
  if (reviewedBy === "history") return "Finished before this office opened";
  if (reviewedBy === "ceo") return "The CEO approved this";
  return status === "approved" ? "You approved this" : "You asked for changes";
}

/** Somebody in the middle of a sentence. */
export const called = ({ number, name }: Agent) => (number === 0 ? "the CEO" : `“${name}”`);

export function minutesLeft(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  return minutes <= 1 ? "less than a minute" : `${minutes} minutes`;
}

/** The time of day, the way it is written where you are. */
export const clock = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function lasted(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return `${Math.max(1, Math.round(ms / 1000))} s`;
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ${minutes % 60} min` : `${Math.floor(hours / 24)} d`;
}

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
