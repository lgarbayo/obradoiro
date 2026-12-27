import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Hub, Saved } from "./hub.ts";

/**
 * The folder where the hub keeps its things. It holds what your agents say, so only you can read it.
 */
export interface Home {
  dir: string;
  token: string;
}

export function openHome(dir = process.env.AGENT_FACTORY_HOME ?? defaultDir()): Home {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  return { dir, token: readToken(dir) };
}

const defaultDir = () => join(homedir(), ".agent-factory");

function readToken(dir: string): string {
  const file = join(dir, "token");
  const known = read(file)?.trim();
  if (known) return known;
  const token = randomBytes(24).toString("base64url");
  writePrivate(file, token);
  return token;
}

/** Tells hooks and commands on this machine where the hub is listening. */
export function announceHub(home: Home, url: string): () => void {
  const file = join(home.dir, "hub.json");
  writePrivate(file, JSON.stringify({ url, token: home.token, pid: process.pid }));
  return () => {
    // Another hub may have taken over since.
    if (findHub(home.dir)?.pid === process.pid) rmSync(file, { force: true });
  };
}

export function findHub(dir: string): { url: string; token: string; pid: number } | undefined {
  try {
    return JSON.parse(read(join(dir, "hub.json")) ?? "");
  } catch {
    return undefined;
  }
}

export function loadState(home: Home): Saved | undefined {
  const file = join(home.dir, "state.json");
  const text = read(file);
  if (text === undefined) return undefined;
  try {
    const { version, ...saved } = JSON.parse(text);
    if (version === 1 && saved.state && saved.settings) return saved;
    throw new Error(`unknown version ${version}`);
  } catch (error) {
    const aside = join(home.dir, `state.unreadable-${Date.now()}.json`);
    renameSync(file, aside);
    console.warn(`Could not read the saved office (${error}). Starting fresh; it is in ${aside}`);
    return undefined;
  }
}

/** Saves the hub shortly after every change. Returns a function that saves right away. */
export function keepSaved(hub: Hub, home: Home, delayMs = 400): () => void {
  let timer: NodeJS.Timeout | undefined;
  const save = () => {
    clearTimeout(timer);
    timer = undefined;
    writePrivate(join(home.dir, "state.json"), JSON.stringify({ version: 1, ...hub.save() }));
  };
  hub.subscribe(() => {
    timer ??= setTimeout(save, delayMs);
  });
  return save;
}

function read(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** Replaces the file in one step, so a crash never leaves half of it. */
function writePrivate(file: string, text: string): void {
  const draft = `${file}.${process.pid}.tmp`;
  writeFileSync(draft, text, { mode: 0o600 });
  renameSync(draft, file);
}
