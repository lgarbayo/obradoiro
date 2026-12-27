import type { Agent, AgentStatus, Office } from "@agent-factory/protocol";

const STATUS: Record<AgentStatus, string> = {
  working: "Working",
  waiting: "Needs an answer",
  reporting: "To review",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
  idle: "Waiting for you",
};

export const statusOf = ({ status }: Agent) => STATUS[status];

/** Stopped until you do something about it. */
export const needsYou = ({ status }: Agent) => status === "waiting" || status === "reporting";

/** There is nothing left to do for them. */
export const isOver = ({ status }: Agent) =>
  status === "done" || status === "failed" || status === "stopped";

/** What somebody is up to, in a few words. */
export function doing(agent: Agent): string {
  if (agent.status === "working") return agent.activity?.label ?? "Thinking";
  return statusOf(agent);
}

const TOOLS: Record<string, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  "t3-code": "T3 Code",
  demo: "Demo",
};

export const toolOf = ({ source }: Pick<Office, "source">) => TOOLS[source] ?? source;

export function lasted(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return `${Math.max(1, Math.round(ms / 1000))} s`;
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ${minutes % 60} min` : `${Math.floor(hours / 24)} d`;
}

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
