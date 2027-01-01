import type { Ability, Job, Offer, OpenTool } from "@obradoiro/hub/hub";
import type { Office, Verdict } from "@obradoiro/protocol";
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

interface Workshop extends Offer {
  link: Link;
  seq: number;
  state: WorkshopState;
  settings: Settings;
}

/** The workshop as the hub tells it. */
export const useWorkshop = create<Workshop>(() => ({
  link: "opening",
  seq: 0,
  state: emptyWorkshop(),
  settings: { review: "you" },
  abilities: {},
  openers: [],
}));

const NONE: Ability[] = [];
/** What can be done from here in an office. */
export const useAbilities = (office: Office | undefined): Ability[] =>
  useWorkshop(({ abilities }) => abilities[office?.via ?? office?.source ?? ""] ?? NONE);

/** The way to a hub. Whatever is asked of it throws with a message that can be shown. */
export interface Line {
  /** Keeps the workshop up to date until the returned function is called. */
  follow(): () => void;
  review(reportId: string, verdict: Verdict, feedback?: string): Promise<unknown>;
  configure(change: Partial<Settings>): Promise<unknown>;
  dismiss(agentId: string): Promise<unknown>;
  tell(agentId: string, text: string): Promise<unknown>;
  tools(): Promise<OpenTool[]>;
  /** Gives back the id of the office. */
  open(source: string, job: Job & { folder: string }): Promise<string>;
  /** Gives back who it is, unless the CEO is the one who has to hire them. */
  hire(officeId: string, job: Job): Promise<string | undefined>;
  close(officeId: string): Promise<unknown>;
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

/** Says something to the CEO, or to an employee who is reachable. */
export const tell: Line["tell"] = (agentId, text) => line.tell(agentId, text);

/** The tools that new offices can be opened in. */
export const tools: Line["tools"] = () => line.tools();

/** Opens an office, and waits until it is here. */
export const open: Line["open"] = async (source, job) => {
  const officeId = await line.open(source, job);
  await arrival(({ offices }) => officeId in offices);
  return officeId;
};

/** Gives somebody new something to do, and waits until they are here. */
export const hire: Line["hire"] = async (officeId, job) => {
  const agentId = await line.hire(officeId, job);
  if (agentId) await arrival(({ agents }) => agentId in agents);
  return agentId;
};

/** Closes an office that was opened from here. */
export const close: Line["close"] = (officeId) => line.close(officeId);

const ARRIVAL_MS = 5000;

/** The answer of the hub and the news of what has changed come by different ways. */
function arrival(isHere: (state: WorkshopState) => boolean): Promise<void> {
  return new Promise((resolve) => {
    const look = () => {
      if (!isHere(useWorkshop.getState().state)) return;
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const unsubscribe = useWorkshop.subscribe(look);
    const timer = setTimeout(() => {
      unsubscribe();
      resolve();
    }, ARRIVAL_MS);
    look();
  });
}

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
