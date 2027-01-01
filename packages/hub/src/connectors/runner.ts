import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import type { Agent, Office } from "@obradoiro/protocol";
import type { Home } from "../home.ts";
import type { Controls, Hub, Job } from "../hub.ts";
import { CodexRun } from "./codex-run.ts";
import { short } from "./describe.ts";
import type { Guard } from "./guard.ts";
import { hasOwnMode, hooksForOneRun, onPath } from "./install.ts";
import { notesForCeo } from "./notes.ts";

/** Whoever looks after the offices that Obradoiro runs itself. */
export const RUNNER = "runner";
/** In the environment of what it runs, so that the hooks you have connected do not tell it twice. */
const MARK = "OBRADOIRO_RUN";
/** How long it has to leave by itself. */
const PATIENCE_MS = 4000;
/** How often to see whether anybody is still at work. */
const ROUND_MS = 2000;
/** What you say as a turn ends begins another one within this time. */
const BREATH_MS = 500;

const TOOLS = {
  "claude-code": { command: "claude", prefix: "claude", provider: "Claude" },
  codex: { command: "codex", prefix: "codex", provider: "Codex" },
} as const;
type Source = keyof typeof TOOLS;

/** What an orchestrator is launched for. */
interface Errand {
  source: Source;
  folder: string;
  text: string;
  model?: string;
  /** The conversation it belongs to, by the id that its tool knows. Codex gives out its own. */
  session?: string;
  isFirst?: boolean;
}

interface Run {
  child: ChildProcess;
  /** Tells it something more, if it can still hear. */
  say: (text: string) => boolean;
  /** What you have said while it could not hear. */
  queue: string[];
  wasStopped: boolean;
  over: Promise<void>;
}

export interface RunnerOptions {
  guard: Guard;
  /** What to run for each tool. */
  commands?: Partial<Record<Source, string>>;
}

/**
 * Runs Claude Code and Codex without their windows, for the offices that you open from here. A
 * process ends when there is nothing left to do, and the next one picks up the same conversation.
 * They belong to Obradoiro, so they stop when it closes.
 */
export class Runner {
  readonly #hub: Hub;
  readonly #home: Home;
  readonly #guard: Guard;
  readonly #commands: Partial<Record<Source, string>>;
  /** By office. Only those that are at it. */
  readonly #runs = new Map<string, Run>();

  constructor(hub: Hub, home: Home, { guard, commands = {} }: RunnerOptions) {
    this.#hub = hub;
    this.#home = home;
    this.#guard = guard;
    this.#commands = commands;
    hub.addControls(RUNNER, {
      tell: ({ office, text }) => this.#tell(office, text),
      notes: async ({ office, agent, feedback }) => {
        await this.#tell(office, notesForCeo(agent, feedback));
        return "ceo";
      },
      stop: this.#stop,
      close: ({ id }) => this.#kill(id),
    });
    // Whatever was running when it closed without a goodbye is not running any more.
    for (const { id, via } of Object.values(hub.state.offices)) {
      if (via === RUNNER) this.#settle(id);
    }
  }

  /** Lets you open offices in the tools that this machine has. */
  offer(): void {
    for (const source of Object.keys(TOOLS) as Source[]) {
      if (!this.#commands[source] && !onPath(TOOLS[source].command).length) continue;
      const models = source === "claude-code" ? ["opus", "sonnet", "haiku"] : [];
      this.#hub.addOpener(source, {
        open: (job) => this.#open(source, job),
        models: () => models.map((name) => ({ id: name, name })),
      });
    }
  }

  /** Stops everybody. */
  async close(): Promise<void> {
    await Promise.all([...this.#runs.keys()].map((officeId) => this.#kill(officeId)));
  }

  #commandOf(source: Source): string {
    return this.#commands[source] ?? TOOLS[source].command;
  }

  async #open(source: Source, { folder: given, text, model }: Job & { folder: string }) {
    const folder = folderAt(given);
    const { provider, prefix } = TOOLS[source];
    const welcome = (officeId: string) => {
      const project = short(basename(folder) || folder);
      this.#hub.publish({
        type: "office.opened",
        office: { id: officeId, title: short(text), source, project, folder, via: RUNNER },
        ceo: { id: `${officeId}:ceo`, provider, model },
      });
      this.#hub.publish({ type: "ceo.prompted", officeId, text });
    };
    const errand: Errand = { source, folder, text, model, isFirst: true };
    if (source === "codex") return this.#start(errand, welcome);

    // Its hooks may call before it has said a word, and they need an office to call.
    const session = randomUUID();
    const officeId = `${prefix}:${session}`;
    welcome(officeId);
    try {
      return await this.#start({ ...errand, session });
    } catch (error) {
      this.#hub.publish({ type: "office.closed", officeId });
      throw error;
    }
  }

  /** Claude Code hears you at once, and Codex when it has finished what it is doing. */
  async #tell(office: Office, text: string): Promise<void> {
    const run = this.#runs.get(office.id);
    if (run && !run.wasStopped) {
      if (!run.say(text)) run.queue.push(text);
      return;
    }
    await run?.over;
    const source = office.source as Source;
    await this.#start({
      source,
      folder: folderAt(office.folder ?? ""),
      text,
      model: this.#hub.state.agents[office.ceoId]?.model,
      session: office.id.slice(TOOLS[source].prefix.length + 1),
    });
  }

  #stop: NonNullable<Controls["stop"]> = async ({ office, agent }) => {
    if (agent.managerId === null) return this.#kill(office.id);
    if (office.source === "codex") {
      throw new Error("Codex cannot stop only one of them. Stop the CEO, and everybody stops.");
    }
    this.#guard.stop(agent.id.slice(agent.id.indexOf(":") + 1));
  };

  /** Resolves with the office once it is on its way. */
  #start(errand: Errand, onBegin?: (officeId: string) => void): Promise<string> {
    const { source, folder, text, session } = errand;
    const { prefix } = TOOLS[source];
    return new Promise((resolve, reject) => {
      const child = spawn(this.#commandOf(source), this.#argsFor(errand), {
        cwd: folder,
        env: cleanEnvironment(),
        // A group of its own, so that whatever it has launched stops with it.
        detached: process.platform !== "win32",
        stdio: "pipe",
      });
      let officeId = session && `${prefix}:${session}`;
      let codex: CodexRun | undefined;
      let hasBegun = false;
      let isAtRest = false;
      let complaint = "";
      let end = () => {};
      const over = new Promise<void>((done) => {
        end = done;
      });
      const say = (text: string) => {
        if (source === "codex" || !child.stdin.writable) return false;
        isAtRest = false;
        const message = { type: "user", message: { role: "user", content: text } };
        child.stdin.write(`${JSON.stringify(message)}\n`);
        return true;
      };
      const run: Run = { child, say, queue: [], wasStopped: false, over };
      if (officeId) this.#runs.set(officeId, run);
      // Claude Code stays for as long as somebody may have something to tell it.
      const letLeave = () => {
        if (isAtRest && officeId && !this.#isBusy(officeId)) child.stdin.end();
      };
      const rounds = setInterval(letLeave, ROUND_MS);
      let breath: NodeJS.Timeout | undefined;
      const rest = (where: string, answer: string) => {
        isAtRest = true;
        this.#setCeo(where, "idle");
        if (answer) this.#answer(where, answer);
        letLeave();
      };

      const begin = (id: string) => {
        officeId = `${prefix}:${id}`;
        hasBegun = true;
        this.#runs.set(officeId, run);
        onBegin?.(officeId);
        this.#setCeo(officeId, "working");
        if (source === "codex") codex = new CodexRun(this.#hub, officeId);
        resolve(officeId);
      };
      createInterface({ input: child.stdout }).on("line", (line) => {
        const said = parse(line);
        if (!said) {
          complaint = line;
          return;
        }
        const id = said.type === "thread.started" ? said.thread_id : said.session_id;
        if (!hasBegun && typeof id === "string") begin(id);
        codex?.take(said);
        // Everything else Claude Code does, its hooks tell.
        if (source === "codex" || !officeId) return;
        if (said.type === "system" && said.subtype === "init") {
          clearTimeout(breath);
          isAtRest = false;
          this.#setCeo(officeId, "working");
        }
        if (said.type === "result") {
          clearTimeout(breath);
          breath = setTimeout(rest, BREATH_MS, officeId, String(said.result ?? ""));
        }
      });
      child.stderr.on("data", (chunk) => {
        complaint = `${complaint}${chunk}`.slice(-2000);
      });
      child.on("error", () => {
        complaint = `There is no ${this.#commandOf(source)} command.`;
      });
      child.on("close", (code) => {
        clearInterval(rounds);
        clearTimeout(breath);
        if (officeId) this.#runs.delete(officeId);
        end();
        const why = short(complaint, 300) || `${prefix} ended with code ${code}.`;
        if (!hasBegun || !officeId) return reject(new Error(why));
        this.#rest(officeId, run, code ? why : undefined);
      });
      child.stdin.on("error", () => {});
      if (!say(text)) child.stdin.end(text);
    });
  }

  /** Nobody is left running. */
  #rest(officeId: string, { queue, wasStopped }: Run, complaint: string | undefined): void {
    const office = this.#hub.state.offices[officeId];
    if (!office) return;
    this.#settle(officeId);
    if (wasStopped) return;
    if (complaint) this.#answer(officeId, complaint);
    if (queue.length) {
      this.#tell(office, queue.join("\n\n")).catch((error: Error) => {
        this.#setCeo(officeId, "idle");
        this.#answer(officeId, error.message);
      });
    }
  }

  #settle(officeId: string): void {
    for (const { id, status } of this.#staffOf(officeId)) {
      if (status !== "working" && status !== "waiting") continue;
      this.#hub.publish({ type: "agent.status", officeId, agentId: id, status: "stopped" });
    }
    this.#setCeo(officeId, "idle");
  }

  /** Unless its hooks have already told. */
  #answer(officeId: string, text: string): void {
    const ceoId = this.#hub.state.offices[officeId]?.ceoId ?? "";
    if (this.#hub.state.agents[ceoId]?.lastAnswer) return;
    this.#hub.publish({ type: "ceo.answered", officeId, text });
  }

  #staffOf(officeId: string): Agent[] {
    return Object.values(this.#hub.state.agents).filter(
      (agent) => agent.officeId === officeId && agent.managerId !== null,
    );
  }

  /** Somebody is at work, or has handed in something that you can still send back. */
  #isBusy(officeId: string): boolean {
    return (
      this.#staffOf(officeId).some(({ status }) => status === "working" || status === "waiting") ||
      Object.values(this.#hub.state.reports).some(
        (report) => report.officeId === officeId && report.holdUntil !== null,
      )
    );
  }

  async #kill(officeId: string): Promise<void> {
    const run = this.#runs.get(officeId);
    if (!run) return;
    run.wasStopped = true;
    end(run.child, "SIGTERM");
    const timer = setTimeout(() => end(run.child, "SIGKILL"), PATIENCE_MS);
    await run.over;
    clearTimeout(timer);
  }

  #setCeo(officeId: string, status: "working" | "idle"): void {
    const agentId = this.#hub.state.offices[officeId]?.ceoId;
    if (agentId) this.#hub.publish({ type: "agent.status", officeId, agentId, status });
  }

  /** What you say goes in by itself, and never as part of the command. */
  #argsFor({ source, model, session = "", isFirst }: Errand): string[] {
    const withModel = model ? ["--model", model] : [];
    if (source === "codex") {
      // It can change what is in its folder, and nothing outside. Later turns keep that.
      const how = isFirst ? ["--sandbox", "workspace-write"] : ["resume"];
      return ["exec", ...how, "--json", ...withModel, ...(isFirst ? [] : [session]), "-"];
    }
    return [
      "--print",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      ...(isFirst ? ["--session-id", session] : ["--resume", session]),
      "--settings",
      hooksForOneRun(this.#home),
      // There is nobody to ask. Anything else it needs has to be allowed in its settings.
      ...(hasOwnMode() ? [] : ["--permission-mode", "acceptEdits"]),
      ...withModel,
    ];
  }
}

/** Ours may have been started by an agent, and what it runs has nothing to do with that one. */
function cleanEnvironment(): NodeJS.ProcessEnv {
  const ours = Object.entries(process.env).filter(
    ([name]) =>
      !/^(T3CODE_|CLAUDECODE$|CLAUDE_CODE_(ENTRYPOINT|SESSION|SSE)|CODEX_THREAD)/.test(name),
  );
  return { ...Object.fromEntries(ours), [MARK]: "1" };
}

function end({ pid, exitCode }: ChildProcess, signal: NodeJS.Signals): void {
  if (!pid || exitCode !== null) return;
  try {
    process.kill(process.platform === "win32" ? pid : -pid, signal);
  } catch {
    // It has just left.
  }
}

function folderAt(given: string): string {
  const folder = given.trim().replace(/^~(?=$|[\\/])/, homedir());
  if (!isAbsolute(folder)) throw new Error("Write the whole path of the folder.");
  const isFolder = statSync(join(folder), { throwIfNoEntry: false })?.isDirectory();
  if (!isFolder) throw new Error(`There is no folder ${folder}.`);
  return folder;
}

function parse(line: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(line);
    return value && typeof value === "object" ? value : undefined;
  } catch {
    return undefined;
  }
}
