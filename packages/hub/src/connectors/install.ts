import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import type { Home } from "../home.ts";

/** The tools that can be connected with hooks, by their command. */
export const TOOLS = { claude: "Claude Code", codex: "Codex" } as const;
export type Tool = keyof typeof TOOLS;

export interface InstallOptions {
  /** The settings folder of the tool. */
  dir?: string;
  /** The version of the tool, if it is known. */
  version?: string;
  node?: string;
}

type Handler = Record<string, unknown>;
type Groups = { matcher?: string; hooks?: Handler[] }[];
type Settings = { hooks?: Record<string, Groups> } & Record<string, unknown>;

const SCRIPT = "hook.mjs";
const BACKUP = ".before-obradoiro";
/** Longer than the hub ever keeps an agent waiting. */
const REVIEW_SECONDS = 15 * 60;
/** For how long a CEO at rest can be woken up. */
const REST_SECONDS = 4 * 60 * 60;
/** The first Claude Code with everything this uses. Older ones refuse settings they do not know. */
const RECENT_CLAUDE = [2, 1, 335];

/**
 * Adds our hooks to the settings of a tool, and leaves everything else in there as it was. Doing it
 * again brings them up to date.
 */
export function connect(
  tool: Tool,
  home: Home,
  options: InstallOptions = {},
): { file: string; backup?: string } {
  const file = settingsFile(tool, options.dir);
  const folder = dirname(file);
  if (!isInstalled(tool, options.dir)) {
    throw new Error(`There is no ${tool} command and no ${folder}, so it is not installed.`);
  }
  // The tool makes this folder itself the first time it runs, but that may be still to come.
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const script = join(home.dir, SCRIPT);
  copyFileSync(join(import.meta.dirname, SCRIPT), script);

  const settings = readSettings(file);
  const clean = without(settings ?? {}, script);
  const isFirst = clean === settings;
  if (isFirst) copyFileSync(file, file + BACKUP);

  const node = options.node ?? findNode();
  const ours =
    tool === "claude"
      ? claudeHooks(node, script, {
          isRecent: isAtLeast(options.version ?? versionOf("claude") ?? "", RECENT_CLAUDE),
        })
      : codexHooks(node, script);
  const hooks: Record<string, Groups> = { ...clean.hooks };
  for (const [event, groups] of Object.entries(ours)) {
    hooks[event] = [...(hooks[event] ?? []), ...groups];
  }
  writeSettings(file, { ...clean, hooks });
  return { file, backup: isFirst ? file + BACKUP : undefined };
}

/** Takes our hooks out again. Returns false if there were none. */
export function disconnect(
  tool: Tool,
  home: Home,
  { dir }: Pick<InstallOptions, "dir"> = {},
): { file: string; found: boolean } {
  const file = settingsFile(tool, dir);
  const settings = readSettings(file);
  if (!settings) return { file, found: false };
  const clean = without(settings, join(home.dir, SCRIPT));
  if (clean === settings) return { file, found: false };
  if (Object.keys(clean).length === 0) rmSync(realpathSync(file));
  else writeSettings(file, clean);
  return { file, found: true };
}

/** Whether a tool is on this machine. Inside an editor or an app it has a folder, but no command. */
export function isInstalled(tool: Tool, dir?: string): boolean {
  return onPath(tool).length > 0 || existsSync(dirname(settingsFile(tool, dir)));
}

/** It takes a moment to ask, and it is asked before every run. */
let claudeVersion: string | undefined;

/** The settings that bring our hooks to a single run of Claude Code, connected or not. */
export function hooksForOneRun(home: Home): string {
  const script = join(home.dir, SCRIPT);
  copyFileSync(join(import.meta.dirname, SCRIPT), script);
  claudeVersion ??= versionOf("claude") ?? "";
  const isRecent = isAtLeast(claudeVersion, RECENT_CLAUDE);
  return JSON.stringify({ hooks: claudeHooks(findNode(), script, { isRecent, isOurRun: true }) });
}

/** Whether you have told Claude Code what it may do without asking. */
export function hasOwnMode(dir?: string): boolean {
  const file = settingsFile("claude", dir);
  try {
    const { permissions } = readSettings(file) ?? {};
    return Boolean((permissions as { defaultMode?: string } | undefined)?.defaultMode);
  } catch {
    return false;
  }
}

/** Whether Claude Code looks before every step if it has to stop. */
export function hasGuard(home: Home, dir?: string): boolean {
  const script = join(home.dir, SCRIPT);
  const file = settingsFile("claude", dir);
  if (!existsSync(file)) return false;
  const groups = readSettings(file)?.hooks?.PreToolUse ?? [];
  return groups
    .flatMap(({ hooks = [] }) => hooks)
    .some(({ command, args }) => {
      const words = [command, args ?? []].flat().join(" ");
      return words.includes(script) && words.endsWith(" stop");
    });
}

/** Keeps the script at the version of this hub, if any tool is using it. */
export function refreshHook(home: Home): void {
  const script = join(home.dir, SCRIPT);
  if (existsSync(script)) copyFileSync(join(import.meta.dirname, SCRIPT), script);
}

function settingsFile(tool: Tool, dir?: string): string {
  return tool === "claude"
    ? join(dir ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "settings.json")
    : join(dir ?? process.env.CODEX_HOME ?? join(homedir(), ".codex"), "hooks.json");
}

/** In a run of ours, nobody has to wait for the CEO to be called: it just runs again. */
function claudeHooks(
  node: string,
  script: string,
  { isRecent = false, isOurRun = false },
): Record<string, Groups> {
  const run = (extra: Handler = {}, mode = isOurRun ? "run" : undefined): Handler => ({
    type: "command",
    command: node,
    args: [script, "claude-code", ...(mode ? [mode] : [])],
    ...extra,
  });
  // Everything runs in the background, except what has to hold an agent back.
  const tell = [{ hooks: [run({ async: true })] }];
  return {
    UserPromptSubmit: tell,
    PreToolUse: [...tell, { hooks: [claudeGuard(node, script) ?? run({}, "stop")] }],
    PostToolUse: [
      { matcher: "Agent|Task|AskUserQuestion|ExitPlanMode", hooks: [run({ async: true })] },
    ],
    PermissionRequest: tell,
    SubagentStart: tell,
    SubagentStop: [
      { hooks: [run({ timeout: REVIEW_SECONDS, statusMessage: "Handing in the report" })] },
    ],
    Stop: [
      {
        hooks: [
          isRecent && !isOurRun ? run({ asyncRewake: true, timeout: REST_SECONDS }, "wait") : run(),
        ],
      },
    ],
    SessionEnd: [{ hooks: [run()] }],
    ...(isRecent && {
      PostToolUseFailure: tell,
      StopFailure: tell,
      Interrupt: [{ hooks: [run()] }],
    }),
  };
}

/**
 * The agent waits for this one on every step, so it does not even start Node unless there is
 * somebody to stop. That takes a shell, which Windows may not have.
 */
function claudeGuard(node: string, script: string): Handler | undefined {
  if (process.platform === "win32") return undefined;
  const list = join(dirname(script), "stop.json");
  const command = `[ ! -e "${list}" ] || "${node}" "${script}" claude-code stop`;
  return { type: "command", command };
}

function codexHooks(node: string, script: string): Record<string, Groups> {
  const run = (extra: Handler = {}): Handler => ({
    type: "command",
    command: `"${node}" "${script}" codex`,
    ...extra,
  });
  const tell = [{ hooks: [run({ async: true })] }];
  return {
    UserPromptSubmit: tell,
    PreToolUse: tell,
    PostToolUse: [{ matcher: "spawn_agent|request_user_input", hooks: [run({ async: true })] }],
    PermissionRequest: tell,
    SubagentStart: tell,
    SubagentStop: [
      { hooks: [run({ timeout: REVIEW_SECONDS, statusMessage: "Handing in the report" })] },
    ],
    Stop: [{ hooks: [run()] }],
    Interrupt: [{ hooks: [run({ timeout: 3 })] }],
    SessionEnd: [{ hooks: [run({ timeout: 3 })] }],
  };
}

/** The settings without our hooks, or the same object if there are none. */
function without(settings: Settings, script: string): Settings {
  const isOurs = ({ command, args }: Handler) =>
    String(command).includes(script) || (Array.isArray(args) && args.includes(script));
  let found = false;
  const theirs: Record<string, Groups> = {};
  for (const [event, groups] of Object.entries(settings.hooks ?? {})) {
    const left = groups.flatMap((group) => {
      const hooks = group.hooks?.filter((hook) => !isOurs(hook));
      if (hooks?.length === group.hooks?.length) return [group];
      found = true;
      return hooks?.length ? [{ ...group, hooks }] : [];
    });
    if (left.length || !groups.length) theirs[event] = left;
  }
  if (!found) return settings;
  const clean = { ...settings, hooks: theirs };
  if (!Object.keys(theirs).length) delete (clean as Settings).hooks;
  return clean;
}

function readSettings(file: string): Settings | undefined {
  if (!existsSync(file)) return undefined;
  const text = readFileSync(file, "utf8");
  try {
    const settings = JSON.parse(text.trim() || "{}");
    if (settings && typeof settings === "object" && !Array.isArray(settings)) return settings;
  } catch {
    // Falls through.
  }
  throw new Error(`${file} is not valid JSON, so it was left as it is.`);
}

/** Replaces the file in one step. If it is a link, the file it points to. */
function writeSettings(file: string, settings: Settings): void {
  const target = existsSync(file) ? realpathSync(file) : file;
  const mode = existsSync(target) ? statSync(target).mode : 0o600;
  const draft = `${target}.${process.pid}.tmp`;
  writeFileSync(draft, `${JSON.stringify(settings, null, 2)}\n`, { mode });
  renameSync(draft, target);
}

/** Prefers the node on the path, which stays in place when it is updated. */
function findNode(): string {
  const current = realpathSync(process.execPath);
  return onPath("node").find((file) => realpathSync(file) === current) ?? process.execPath;
}

/** Every place on the path where a command is. */
export function onPath(command: string): string[] {
  const names = process.platform === "win32" ? [`${command}.exe`, `${command}.cmd`] : [command];
  return (process.env.PATH ?? "")
    .split(delimiter)
    .filter((dir) => dir)
    .flatMap((dir) => names.map((name) => join(dir, name)))
    .filter((file) => existsSync(file));
}

function versionOf(command: string): string | undefined {
  try {
    return execFileSync(command, ["--version"], { encoding: "utf8", timeout: 10_000 });
  } catch {
    return undefined;
  }
}

function isAtLeast(version: string, wanted: number[]): boolean {
  const [, ...parts] = /(\d+)\.(\d+)\.(\d+)/.exec(version) ?? [];
  if (!parts.length) return false;
  for (const [i, part] of wanted.entries()) {
    const have = Number(parts[i]);
    if (have !== part) return have > part;
  }
  return true;
}
