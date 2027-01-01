import { basename } from "node:path";
import type { Activity } from "@obradoiro/protocol";

type Input = Record<string, unknown>;

/**
 * Turns the use of a tool into something you would say about a colleague: "Reading server.ts".
 * It knows the tools of Claude Code and Codex, and makes do with the name of the others.
 */
export function describeTool(tool: string, input: Input = {}): Activity {
  const text = (key: string) => {
    const value = input[key];
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  };
  const file = text("file_path") ?? text("notebook_path") ?? text("path");
  const name = file && basename(file);
  const say = (kind: Activity["kind"], label: string, detail?: string): Activity => ({
    kind,
    label: short(label),
    ...inFull(detail, label),
  });

  switch (tool) {
    case "Read":
    case "NotebookRead":
    case "view_image":
      return say("read", name ? `Reading ${name}` : "Reading a file", file);
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return say("write", name ? `Editing ${name}` : "Editing a file", file);
    case "Write":
      return say("write", name ? `Writing ${name}` : "Writing a file", file);
    case "apply_patch":
      return describePatch(text("patch") ?? text("input") ?? text("command"));
    case "Glob":
    case "Grep": {
      const pattern = text("pattern");
      const where = text("glob") ?? file;
      return say(
        "search",
        pattern ? `Searching for ${pattern}` : "Searching the code",
        pattern && where && `${pattern}\nin ${where}`,
      );
    }
    case "LS":
      return say("search", name ? `Looking in ${name}` : "Looking around", file);
    case "Bash":
    case "shell":
    case "exec_command":
    case "local_shell":
      return describeCommand(text("command") ?? text("cmd"), text("description"));
    case "WebFetch":
      return say("web", `Reading ${hostOf(text("url")) ?? "a web page"}`, text("url"));
    case "WebSearch":
    case "web_search": {
      const query = text("query");
      return say("web", query ? `Searching the web for ${query}` : "Searching the web", query);
    }
    case "Task":
    case "Agent":
    case "spawn_agent":
      return say(
        "delegate",
        `Hiring: ${text("description") ?? "somebody"}`,
        text("prompt") ?? text("message"),
      );
    case "SendMessage":
    case "send_input":
      return say("delegate", "Talking to a colleague", text("message"));
    case "SubagentHandback":
      return say("think", "Writing the report");
    case "ToolSearch":
      return say("think", "Looking for the right tool");
    case "Skill":
      return say("read", `Reading up on ${text("skill") ?? "something"}`);
    case "TodoWrite":
    case "TaskCreate":
    case "TaskUpdate":
    case "update_plan":
      return say("think", "Planning");
    default: {
      if (tool.endsWith("wait_agent")) return say("think", "Waiting for the others");
      // Tools from MCP servers are called mcp__server__tool.
      const [, server, action] = /^mcp__(.+?)__(.+)$/.exec(tool) ?? [];
      return say(
        "tool",
        server && action ? `${words(action)} (${words(server)})` : `Using ${words(tool)}`,
      );
    }
  }
}

/** Commands, preferably in the words of whoever runs them. */
export function describeCommand(command = "", description?: string): Activity {
  const [line = ""] = command.split("\n");
  // The interesting part of `cd somewhere && npm test` is the end.
  const last = line.split("&&").at(-1)?.trim();
  const label = short(description || (last ? `Running ${last}` : "Running a command"));
  return { kind: "run", label, ...(label !== `Running ${command.trim()}` && inFull(command)) };
}

function describePatch(patch = ""): Activity {
  const files = [...patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map(
    ([, file = ""]) => file,
  );
  return describeChange(files);
}

/** Files that have been written. */
export function describeChange(files: string[]): Activity {
  const [first] = files;
  if (!first) return { kind: "write", label: "Editing files" };
  const more = files.length > 1 ? ` and ${files.length - 1} more` : "";
  return {
    kind: "write",
    label: short(`Editing ${basename(first)}${more}`),
    ...inFull(files.join("\n")),
  };
}

/** What somebody says while they work. Undefined when it is nothing. */
export function describeWords(text: string, kind: "say" | "think" = "say"): Activity | undefined {
  const words = text.trim();
  if (!words) return undefined;
  // It is Markdown, and in a speech bubble nobody wants to see the marks.
  const label = short(words.replace(/^\s*(#+|[-*>])\s+|\*\*|`/gm, ""), 240);
  return label ? { kind, label, ...inFull(words, label) } : undefined;
}

/** The long version, when it says more than the short one. */
function inFull(text: string | undefined, label?: string): { detail?: string } {
  const all = text?.trim();
  if (!all || all === label) return {};
  return { detail: all.length > MOST ? `${all.slice(0, MOST - 1)}…` : all };
}

/** Enough to follow somebody's work. What they hand in is kept whole. */
const MOST = 1500;

export function hostOf(url: string | undefined): string | undefined {
  return url ? URL.parse(url)?.hostname.replace(/^www\./, "") : undefined;
}

/** One line, and not a long one. */
export function short(text: string, most = 90): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > most ? `${line.slice(0, most - 1).trimEnd()}…` : line;
}

const words = (name: string) => {
  const spaced = name.replace(/[_-]+/g, " ").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};
