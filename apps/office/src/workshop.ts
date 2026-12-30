import type { Envelope } from "@obradoiro/protocol";
import { emptyWorkshop, reduce, type WorkshopState } from "@obradoiro/protocol/state";
import { create } from "zustand";

/**
 * - `opening`: waiting for the first answer of the hub.
 * - `open`: up to date.
 * - `lost`: the hub does not answer. Whatever is on the screen may be old.
 * - `locked`: this browser has not been let in.
 */
export type Link = "opening" | "open" | "lost" | "locked";

export interface Settings {
  review: "you" | "ceo";
}

interface Workshop {
  link: Link;
  seq: number;
  state: WorkshopState;
  settings: Settings;
  /** The tools whose orchestrators can get your notes. */
  couriers: string[];
}

/** The workshop as the hub tells it. */
export const useWorkshop = create<Workshop>(() => ({
  link: "opening",
  seq: 0,
  state: emptyWorkshop(),
  settings: { review: "you" },
  couriers: [],
}));

const RETRY_MS = 2500;

/**
 * Follows the hub until the returned function is called. It also tells the hub whether this page
 * is on the screen, because agents only wait for you then.
 */
export function follow(): () => void {
  let source: EventSource;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let over = false;

  const again = (ms = RETRY_MS) => {
    source.close();
    clearTimeout(timer);
    if (!over) timer = setTimeout(open, ms);
  };
  const onVisibility = () => again(0);

  const open = () => {
    source = new EventSource(document.hidden ? "/api/stream" : "/api/stream?watching");
    source.addEventListener("snapshot", ({ data }) => {
      useWorkshop.setState({ ...JSON.parse(data), link: "open" });
    });
    source.addEventListener("change", ({ data }) => {
      const envelope: Envelope = JSON.parse(data);
      const { seq, state } = useWorkshop.getState();
      // Something got lost on the way. A new snapshot puts everything right.
      if (envelope.seq !== seq + 1) return again();
      useWorkshop.setState({ seq: envelope.seq, state: reduce(state, envelope) });
    });
    source.addEventListener("settings", ({ data }) => {
      useWorkshop.setState({ settings: JSON.parse(data) });
    });
    source.onerror = async () => {
      again();
      const link = (await isLocked()) ? "locked" : "lost";
      if (!over) useWorkshop.setState({ link });
    };
  };

  open();
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    over = true;
    document.removeEventListener("visibilitychange", onVisibility);
    clearTimeout(timer);
    source.close();
  };
}

async function isLocked(): Promise<boolean> {
  try {
    return (await fetch("/api/state")).status === 401;
  } catch {
    return false;
  }
}

/** Sends something to the hub. Throws with a message that can be shown. */
export async function send(path: string, body: unknown): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("The hub does not answer. Is it still running?");
  }
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(answer.error ?? `The hub said ${response.status}.`);
  return answer;
}

/** Changes the settings. It shows at once, and goes back to how it was if the hub says no. */
export async function configure(change: Partial<Settings>): Promise<void> {
  const { settings } = useWorkshop.getState();
  useWorkshop.setState({ settings: { ...settings, ...change } });
  try {
    await send("/api/settings", change);
  } catch (error) {
    useWorkshop.setState({ settings });
    throw error;
  }
}
