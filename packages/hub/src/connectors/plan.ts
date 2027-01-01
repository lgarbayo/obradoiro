import type { PlanStep } from "@obradoiro/protocol";
import { short } from "./describe.ts";

type Input = Record<string, unknown>;

/**
 * Agents keep a list of what they have to do with a tool. Some send the whole list each time, and
 * Claude Code adds and changes its tasks one by one.
 */
export class Planner {
  /** The tasks of each agent, by the number that Claude Code gives them: 1, 2, 3... */
  readonly #tasks = new Map<string, Map<string, PlanStep>>();

  /** The plan after using a tool. Undefined if it has nothing to do with plans. */
  read(agentId: string, tool: string, input: Input): PlanStep[] | undefined {
    switch (tool) {
      case "TodoWrite":
        return planOf(input.todos);
      case "update_plan":
        return planOf(input.plan);
      case "TaskCreate": {
        const tasks = this.#tasks.get(agentId) ?? new Map<string, PlanStep>();
        const [task] = planOf([{ text: input.subject }]);
        if (!task) return undefined;
        tasks.set(String(tasks.size + 1), task);
        this.#tasks.set(agentId, tasks);
        return left(tasks);
      }
      case "TaskUpdate": {
        const tasks = this.#tasks.get(agentId);
        const id = String(input.taskId);
        const task = tasks?.get(id);
        if (!tasks || !task) return undefined;
        const status = input.status === "deleted" ? "deleted" : statusOf(input.status);
        const text = typeof input.subject === "string" ? short(input.subject, 300) : "";
        // Its number is not used again.
        if (status === "deleted") tasks.set(id, { ...task, text: "" });
        else {
          tasks.set(id, {
            text: text || task.text,
            status: input.status === undefined ? task.status : status,
          });
        }
        return left(tasks);
      }
      default:
        return undefined;
    }
  }

  forget(agentId: string): void {
    this.#tasks.delete(agentId);
  }
}

const left = (tasks: Map<string, PlanStep>) => [...tasks.values()].filter(({ text }) => text);

/** A list of steps, whatever each tool calls its parts. */
export function planOf(steps: unknown): PlanStep[] {
  if (!Array.isArray(steps)) return [];
  return steps.slice(0, 200).flatMap((step: Input | null) => {
    const text = [step?.text, step?.content, step?.step].find((x) => typeof x === "string");
    return typeof text === "string" && text.trim()
      ? [{ text: short(text, 300), status: statusOf(step?.status) }]
      : [];
  });
}

function statusOf(status: unknown): PlanStep["status"] {
  if (status === "completed" || status === "done") return "done";
  return status === "in_progress" || status === "running" ? "active" : "pending";
}
