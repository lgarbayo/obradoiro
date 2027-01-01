import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { short } from "./describe.ts";

const ANSWER_MS = 15_000;
/** The token lasts a bit longer than it is used for. */
const TOKEN_TTL = "5m";
const TOKEN_MS = 4 * 60_000;

/**
 * Asks T3 Code to do something, over the same socket its own pages use. That is not a public
 * format either, so a version that has changed it answers with an error and nothing else happens.
 */
export class T3Line {
  /** The folder with its data. */
  readonly #dir: string;
  readonly #issue: (dir: string) => Promise<string>;
  #token: { value: string; until: number } | undefined;

  constructor(dir: string, issue = issueToken) {
    this.#dir = dir;
    this.#issue = issue;
  }

  /** Something to be done to a thread. Each one is carried out once, whatever happens. */
  order(command: Record<string, unknown>): Promise<unknown> {
    return this.ask("orchestration.dispatchCommand", { ...command, commandId: randomUUID() });
  }

  async ask(tag: string, payload: Record<string, unknown>): Promise<unknown> {
    const socket = await this.#dial();
    try {
      return await converse(socket, { _tag: "Request", id: "1", tag, payload, headers: [] });
    } finally {
      socket.close();
    }
  }

  async #dial(): Promise<WebSocket> {
    const origin = this.#findServer();
    if (!this.#token || this.#token.until < Date.now()) {
      this.#token = { value: await this.#issue(this.#dir), until: Date.now() + TOKEN_MS };
    }
    const options = { headers: { authorization: `Bearer ${this.#token.value}` } };
    const url = `${origin.replace(/^http/, "ws")}/ws?orchestrationProtocol=2`;
    // Node takes headers here, and the types only know about browsers.
    return new WebSocket(url, options as unknown as string[]);
  }

  #findServer(): string {
    try {
      const { origin } = JSON.parse(readFileSync(join(this.#dir, "server-runtime.json"), "utf8"));
      if (URL.canParse(origin)) return origin;
    } catch {
      // Falls through.
    }
    throw new Error("T3 Code is not running.");
  }
}

function converse(
  socket: WebSocket,
  request: { id: string; [field: string]: unknown },
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("T3 Code does not answer.")), ANSWER_MS);
    const settle = (end: () => void) => {
      clearTimeout(timer);
      end();
    };
    const isOut = () => settle(() => reject(new Error("T3 Code did not let Obradoiro in.")));
    socket.addEventListener("error", isOut);
    socket.addEventListener("close", isOut);
    socket.addEventListener("open", () => socket.send(JSON.stringify(request)));
    socket.addEventListener("message", ({ data }) => {
      const messages = [JSON.parse(String(data))].flat();
      const answer = messages.find(
        ({ _tag, requestId }) => _tag === "Exit" && requestId === request.id,
      );
      if (!answer) return;
      const { exit } = answer;
      if (exit?._tag === "Success") settle(() => resolve(exit.value));
      else settle(() => reject(new Error(complaintIn(exit) ?? "T3 Code said no.")));
    });
  });
}

/** What went wrong, wherever it says so. */
function complaintIn(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { message } = value as { message?: unknown };
  if (typeof message === "string" && message.trim()) return short(message, 300);
  for (const inner of Object.values(value)) {
    const found = complaintIn(inner);
    if (found) return found;
  }
  return undefined;
}

/** T3 Code gives these out to whoever can already read its data: you, on this machine. */
function issueToken(dir: string): Promise<string> {
  const args = ["auth", "session", "issue", "--base-dir", dirname(dir), "--token-only"];
  args.push("--scope", "orchestration:operate", "--ttl", TOKEN_TTL, "--label", "Obradoiro");
  return runT3(args);
}

/** Runs the command of T3 Code, and gives back what it prints. */
export function runT3(args: string[], input = ""): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile("t3", args, { timeout: 30_000 }, (error, output, complaint) => {
      if (!error) return resolve(output.trim());
      const isMissing = (error as NodeJS.ErrnoException).code === "ENOENT";
      const text = short(complaint, 300) || "The t3 command failed.";
      reject(new Error(isMissing ? "The t3 command is not installed." : text));
    });
    child.stdin?.end(input);
  });
}
