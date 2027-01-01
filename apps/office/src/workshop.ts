import type { Ability } from "@obradoiro/hub/hub";
import type { Verdict } from "@obradoiro/protocol";
import { emptyWorkshop, type WorkshopState } from "@obradoiro/protocol/state";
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
  /** What can be done from here in each tool. */
  abilities: Record<string, Ability[]>;
}

/** The workshop as the hub tells it. */
export const useWorkshop = create<Workshop>(() => ({
  link: "opening",
  seq: 0,
  state: emptyWorkshop(),
  settings: { review: "you" },
  abilities: {},
}));

/** The way to a hub. Whatever is asked of it throws with a message that can be shown. */
export interface Line {
  /** Keeps the workshop up to date until the returned function is called. */
  follow(): () => void;
  review(reportId: string, verdict: Verdict, feedback?: string): Promise<unknown>;
  configure(change: Partial<Settings>): Promise<unknown>;
  dismiss(agentId: string): Promise<unknown>;
}

let line: Line;

/** Chooses the hub this page belongs to, before anything is drawn. */
export function connect(to: Line): void {
  line = to;
}

export const follow = () => line.follow();

/** Your verdict on a report. */
export const review: Line["review"] = (...verdict) => line.review(...verdict);

/** Lets an employee go, or stops the CEO. */
export const dismiss: Line["dismiss"] = (agentId) => line.dismiss(agentId);

/** Changes the settings. It shows at once, and goes back to how it was if the hub says no. */
export async function configure(change: Partial<Settings>): Promise<void> {
  const { settings } = useWorkshop.getState();
  useWorkshop.setState({ settings: { ...settings, ...change } });
  try {
    await line.configure(change);
  } catch (error) {
    useWorkshop.setState({ settings });
    throw error;
  }
}
