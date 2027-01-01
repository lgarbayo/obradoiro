import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type Home, writePrivate } from "../home.ts";
import { hasGuard } from "./install.ts";

const FILE = "stop.json";
/** Whoever has not taken another step in this long is not going to. */
const KEPT_MS = 60 * 60_000;

/**
 * The agents of Claude Code that have to stop. One of its hooks looks for them here before every
 * step, and the file is only there while there is somebody to stop.
 */
export class Guard {
  readonly #file: string;
  readonly #isOn: () => boolean;
  /** Until when each of them is looked for. */
  readonly #wanted: Map<string, number>;

  constructor(home: Home, isOn = () => hasGuard(home)) {
    this.#file = join(home.dir, FILE);
    this.#isOn = isOn;
    this.#wanted = new Map(Object.entries(this.#read()).filter(([, until]) => until > Date.now()));
    this.#write();
  }

  /** Whether the hook is there. People who connected an older version do not have it. */
  get isOn(): boolean {
    return this.#isOn();
  }

  stop(id: string): void {
    this.#wanted.set(id, Date.now() + KEPT_MS);
    this.#write();
  }

  /** It has stopped, or it may go on. */
  forget(id: string): void {
    if (this.#wanted.delete(id)) this.#write();
  }

  #read(): Record<string, number> {
    try {
      return JSON.parse(readFileSync(this.#file, "utf8"));
    } catch {
      return {};
    }
  }

  #write(): void {
    if (this.#wanted.size === 0) rmSync(this.#file, { force: true });
    else writePrivate(this.#file, JSON.stringify(Object.fromEntries(this.#wanted)));
  }
}
