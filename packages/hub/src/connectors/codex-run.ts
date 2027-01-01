import type { Activity, Agent, WorkshopEvent } from "@obradoiro/protocol";
import type { Hub } from "../hub.ts";
import { describeChange, describeCommand, describeTool, describeWords, short } from "./describe.ts";

/** One line of what `codex exec --json` prints. */
interface Line {
  type?: string;
  error?: { message?: string };
  item?: {
    id: string;
    type: string;
    status?: string;
    text?: string;
    message?: string;
    severity?: string;
    command?: string;
    changes?: { path: string }[];
    query?: string;
    server?: string;
    tool?: string;
    prompt?: string | null;
    receiver_thread_ids?: string[];
    items?: { text: string; completed: boolean }[];
  };
}

/**
 * Tells the office what Codex prints while it works for one of them. It says little about the
 * agents it launches: that they are there, and nothing of what they do.
 */
export class CodexRun {
  readonly #hub: Hub;
  readonly #officeId: string;
  /** Codex starts counting again in every run. */
  readonly #run = Date.now().toString(36);
  #lastWords = "";

  constructor(hub: Hub, officeId: string) {
    this.#hub = hub;
    this.#officeId = officeId;
  }

  take({ type, item, error }: Line): void {
    if (type === "turn.completed") this.#answer(this.#lastWords);
    if (type === "turn.failed") this.#answer(error?.message ?? "It did not work out.");
    if (!item) return;
    if (item.type === "collab_tool_call" && item.tool === "spawn_agent") this.#hire(item);
    if (item.type === "agent_message" && item.text) this.#lastWords = item.text;
    if (item.type === "todo_list") this.#plan(item.items ?? []);
    const activity = describe(item);
    if (!activity) return;
    activity.id = `${this.#officeId}/${this.#run}/${item.id}`;
    if (item.status === "failed") activity.failed = true;
    this.#publish({ type: "agent.activity", agentId: this.#ceoId, activity });
  }

  get #ceoId(): string {
    return this.#hub.state.offices[this.#officeId]?.ceoId ?? "";
  }

  #answer(text: string): void {
    if (text) this.#publish({ type: "ceo.answered", text });
    // Whoever it had launched is done by now, and nobody has said with what.
    for (const { id, officeId, managerId, status } of Object.values(this.#hub.state.agents)) {
      if (officeId !== this.#officeId || managerId === null || status !== "working") continue;
      this.#publish({ type: "agent.status", agentId: id, status: "done" });
    }
  }

  #hire({ prompt, receiver_thread_ids = [] }: NonNullable<Line["item"]>): void {
    for (const id of receiver_thread_ids) {
      const agentId = `codex:${id}`;
      if (this.#hub.state.agents[agentId]?.status === "working") continue;
      const agent: Pick<Agent, "id" | "name" | "provider" | "brief"> = {
        id: agentId,
        name: short(prompt || "Helper"),
        provider: "Codex",
        brief: prompt ?? undefined,
      };
      this.#publish({ type: "agent.hired", agent });
    }
  }

  #plan(items: { text: string; completed: boolean }[]): void {
    const current = items.findIndex(({ completed }) => !completed);
    const plan = items.map(({ text, completed }, i) => ({
      text: short(text, 400),
      status: completed ? ("done" as const) : i === current ? "active" : "pending",
    }));
    this.#publish({ type: "agent.planned", agentId: this.#ceoId, plan } as Said);
  }

  #publish(event: Said): void {
    this.#hub.publish({ ...event, officeId: this.#officeId } as WorkshopEvent);
  }
}

type Without<T> = T extends unknown ? Omit<T, "officeId"> : never;
type Said = Without<WorkshopEvent>;

function describe(item: NonNullable<Line["item"]>): Activity | undefined {
  const { type, text = "", command = "", changes = [], query, server, tool } = item;
  switch (type) {
    case "agent_message":
      return describeWords(text);
    case "reasoning":
      return describeWords(text, "think");
    case "command_execution":
      return describeCommand(withoutShell(command));
    case "file_change":
      return describeChange(changes.map(({ path }) => path));
    case "web_search":
      return describeTool("WebSearch", { query });
    case "mcp_tool_call":
      return describeTool([server, tool].filter(Boolean).join(" "), {});
    case "error":
      return item.severity === "warning"
        ? undefined
        : { kind: "tool", label: short(item.message || "Something went wrong", 240) };
    default:
      return undefined;
  }
}

/** Codex runs everything in a shell, and shows that too: /bin/bash -lc 'npm test'. */
const withoutShell = (command: string) =>
  /^\S*sh -l?c (['"]?)(.*)\1$/s.exec(command)?.[2]?.replaceAll('\\"', '"') ?? command;
