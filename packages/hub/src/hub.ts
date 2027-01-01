import type {
  Agent,
  Delivery,
  Envelope,
  Office,
  Report,
  Verdict,
  WorkshopEvent,
  WorkshopState,
} from "@obradoiro/protocol";
import { emptyWorkshop, reduce, teamOf } from "@obradoiro/protocol/state";

export interface Settings {
  /** Who gives the verdict on finished work: you, or the CEO without asking. */
  review: "you" | "ceo";
}

export interface Decision {
  verdict: Verdict;
  feedback?: string;
}

/** Everything the hub needs to pick up where it left off. */
export interface Saved {
  seq: number;
  state: WorkshopState;
  settings: Settings;
}

export type Change =
  | { type: "event"; envelope: Envelope }
  | { type: "settings"; settings: Settings }
  | { type: "offer"; offer: Offer };

interface Somebody {
  office: Office;
  agent: Agent;
}

/**
 * What can be done from here in the tool that an office runs in. Whatever its connector cannot do
 * is left out, and what goes wrong is thrown with a message that you will read.
 */
export interface Controls {
  /** Takes your notes about a report to whoever can do something about them. */
  notes?: (about: Somebody & { report: Report; feedback: string }) => Promise<Delivery>;
  /** Stops somebody who is working, before their next step at the latest. */
  stop?: (who: Somebody) => Promise<void>;
  /** Says something to the CEO, or to an employee who is reachable. */
  tell?: (to: Somebody & { text: string }) => Promise<void>;
  /** Puts somebody new to work, and gives back their id. Without this, the CEO is asked to do it. */
  hire?: (job: Job & { office: Office }) => Promise<string>;
  /** Closes an office for good. */
  close?: (office: Office) => Promise<void>;
}

export type Ability = keyof Controls;

/** What can be done from here. */
export interface Offer {
  /** In each tool. */
  abilities: Record<string, Ability[]>;
  /** The tools that new offices can be opened in. */
  openers: string[];
}

/** Something for an agent to do. */
export interface Job {
  text: string;
  /** One of the models that its tool offers. Otherwise, the one it would use on its own. */
  model?: string;
}

/** A tool that new offices can be opened in, from here. */
export interface Opener {
  /** Gives back the id of the office. */
  open: (job: Job & { folder: string }) => Promise<string>;
  /** The folders it knows about. */
  folders?: () => Folder[];
  /** It cannot work in any other. */
  isPicky?: boolean;
  models?: () => Model[];
}

export interface Folder {
  path: string;
  name: string;
}

export interface Model {
  id: string;
  name: string;
}

/** The same, for a page that offers it. */
export interface OpenTool {
  source: string;
  folders: Folder[];
  isPicky: boolean;
  models: Model[];
}

export interface HubOptions {
  saved?: Saved;
  now?: () => number;
  /** How long an agent may be kept waiting for a verdict. */
  holdMs?: number;
  /** How long agents keep waiting after you look away. Long enough to go and check their work. */
  graceMs?: number;
}

/** Something you asked for could not be done. The message says why. */
export class RefusedError extends Error {
  /**
   * - `unknown`: it is about something that is not here any more.
   * - `settled`: it has already been done.
   * - `undelivered`: the tool could not do it.
   */
  readonly reason: "unknown" | "settled" | "undelivered";
  constructor(reason: RefusedError["reason"], message: string, options?: ErrorOptions) {
    super(message, options);
    this.reason = reason;
  }
}

type SubmittedReport = Extract<WorkshopEvent, { type: "report.submitted" }>["report"];

/**
 * Keeps the state of the workshop, tells everyone who listens when it changes, and makes agents
 * wait for your verdict when they can. It also runs inside a page, for the demo on the web.
 */
export class Hub {
  #state: WorkshopState;
  #seq: number;
  #settings: Settings;
  readonly #now: () => number;
  readonly #holdMs: number;
  readonly #graceMs: number;
  readonly #listeners = new Set<(change: Change) => void>();
  readonly #controls = new Map<string, Controls>();
  readonly #openers = new Map<string, Opener>();
  readonly #holds = new Map<string, (decision: Decision | null) => void>();
  readonly #reviewing = new Set<string>();
  #viewers = 0;
  #graceTimer: ReturnType<typeof setTimeout> | undefined;

  constructor({
    saved,
    now = Date.now,
    holdMs = 10 * 60_000,
    graceMs = 2 * 60_000,
  }: HubOptions = {}) {
    this.#state = saved?.state ?? emptyWorkshop();
    this.#seq = saved?.seq ?? 0;
    this.#settings = saved?.settings ?? { review: "you" };
    this.#now = now;
    this.#holdMs = holdMs;
    this.#graceMs = graceMs;
    // Whoever was waiting when the hub stopped has already moved on.
    for (const report of Object.values(this.#state.reports)) {
      if (report.holdUntil !== null) this.#release(report);
    }
  }

  get state(): WorkshopState {
    return this.#state;
  }

  get settings(): Settings {
    return this.#settings;
  }

  get viewers(): number {
    return this.#viewers;
  }

  save(): Saved {
    return { seq: this.#seq, state: this.#state, settings: this.#settings };
  }

  get seq(): number {
    return this.#seq;
  }

  subscribe(listener: (change: Change) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Takes in an event. Returns false when it changes nothing. */
  publish(event: WorkshopEvent, at = this.#now()): boolean {
    const next = reduce(this.#state, { at, event });
    if (next === this.#state) return false;
    this.#state = next;
    this.#seq += 1;
    this.#announce({ type: "event", envelope: { seq: this.#seq, at, event } });
    if (event.type === "report.submitted" && this.#settings.review === "ceo") {
      this.#settle(event.officeId, event.report.id, { verdict: "approved" }, "ceo", "none");
    }
    return true;
  }

  /** Closes the offices where nothing has happened for a while. */
  closeQuiet(ms: number): void {
    for (const { id, updatedAt } of Object.values(this.#state.offices)) {
      if (updatedAt < this.#now() - ms) this.publish({ type: "office.closed", officeId: id });
    }
  }

  /** Registers what can be done in an office, by who looks after it: its tool, if nobody else does. */
  addControls(source: string, controls: Controls): void {
    this.#controls.set(source, controls);
    this.#announce({ type: "offer", offer: this.offer });
  }

  get offer(): Offer {
    const abilities = [...this.#controls].map(([source, all]) => [source, abilitiesOf(all)]);
    return { abilities: Object.fromEntries(abilities), openers: [...this.#openers.keys()] };
  }

  #controlsOf({ via, source }: Office): Controls {
    return this.#controls.get(via ?? source) ?? {};
  }

  /** Registers a tool that offices can be opened in. */
  addOpener(source: string, opener: Opener): void {
    this.#openers.set(source, opener);
    this.#announce({ type: "offer", offer: this.offer });
  }

  /** Where new offices can be opened, and with what. */
  get tools(): OpenTool[] {
    const worked = Object.values(this.#state.offices)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .flatMap(({ folder, project }) =>
        folder ? [{ path: folder, name: project ?? folder }] : [],
      );
    const known = [...this.#openers.values()].flatMap(({ folders }) => folders?.() ?? []);
    const everywhere = new Map([...known, ...worked].map((folder) => [folder.path, folder]));
    return [...this.#openers].map(([source, { folders, isPicky = false, models }]) => ({
      source,
      folders: isPicky ? (folders?.() ?? []) : [...everywhere.values()],
      isPicky,
      models: models?.() ?? [],
    }));
  }

  /** Opens an office, with a first thing for its CEO to do. Gives back its id. */
  async open(source: string, job: Job & { folder: string }): Promise<string> {
    const opener = this.#openers.get(source);
    if (!opener) throw new RefusedError("unknown", "No office can be opened in that tool.");
    try {
      return await opener.open(job);
    } catch (cause) {
      throw new RefusedError("undelivered", `The office did not open. ${why(cause)}`, { cause });
    }
  }

  /**
   * Gives somebody new something to do, in an office that is already open. Gives back who it is, or
   * nothing when it was left to the CEO.
   */
  async hire(officeId: string, job: Job): Promise<string | undefined> {
    const office = this.#officeOf(officeId);
    const { hire } = this.#controlsOf(office);
    if (!hire) {
      await this.tell(office.ceoId, hireForMe(job));
      return undefined;
    }
    try {
      return await hire({ ...job, office });
    } catch (cause) {
      throw new RefusedError("undelivered", `Nobody was hired. ${why(cause)}`, { cause });
    }
  }

  /** Says something to somebody. */
  async tell(agentId: string, text: string): Promise<void> {
    const { agent, office } = this.#find(agentId);
    try {
      const { tell } = this.#controlsOf(office);
      if (!tell || (agent.managerId !== null && !agent.isReachable)) {
        throw new Error("Nobody can talk to it from here.");
      }
      await tell({ office, agent, text });
    } catch (cause) {
      throw new RefusedError("undelivered", `${nameOf(agent)} did not get it. ${why(cause)}`, {
        cause,
      });
    }
    if (agent.managerId === null) {
      this.publish({ type: "ceo.prompted", officeId: office.id, text });
    }
  }

  /** Closes an office that was opened from here. */
  async close(officeId: string): Promise<void> {
    const office = this.#officeOf(officeId);
    try {
      const { close } = this.#controlsOf(office);
      if (!close) throw new Error("It closes by itself when its work is over.");
      await close(office);
    } catch (cause) {
      throw new RefusedError("undelivered", `The office did not close. ${why(cause)}`, { cause });
    }
    this.publish({ type: "office.closed", officeId });
  }

  #officeOf(officeId: string): Office {
    const office = this.#state.offices[officeId];
    if (!office) throw new RefusedError("unknown", "That office is not open any more.");
    return office;
  }

  #find(agentId: string): Somebody {
    const agent = this.#state.agents[agentId];
    const office = this.#state.offices[agent?.officeId ?? ""];
    if (!agent || !office || agent.status === "dismissed") {
      throw new RefusedError("unknown", "They are not in the office any more.");
    }
    return { agent, office };
  }

  configure(settings: Partial<Settings>): void {
    this.#settings = { ...this.#settings, ...settings };
    this.#announce({ type: "settings", settings: this.#settings });
    if (this.#settings.review === "ceo") {
      for (const report of Object.values(this.#state.reports)) {
        if (report.status !== "pending" || this.#reviewing.has(report.id)) continue;
        this.#settle(report.officeId, report.id, { verdict: "approved" }, "ceo", "none");
      }
    }
  }

  /** Somebody is watching. Call the returned function when they stop. */
  enter(): () => void {
    this.#viewers += 1;
    clearTimeout(this.#graceTimer);
    let inside = true;
    return () => {
      if (!inside) return;
      inside = false;
      this.#viewers -= 1;
      if (this.#viewers > 0 || this.#holds.size === 0) return;
      this.#graceTimer = setTimeout(() => this.releaseAll(), this.#graceMs);
    };
  }

  /**
   * Hands in a report for an agent that can wait. Resolves with your verdict, or with null when
   * the agent should finish without one: nobody is watching, time ran out, or it was cancelled.
   */
  handIn(
    officeId: string,
    report: Omit<SubmittedReport, "holdUntil">,
    { at = this.#now(), signal }: { at?: number; signal?: AbortSignal } = {},
  ): Promise<Decision | null> {
    const wait = this.#settings.review === "you" && this.#viewers > 0 && !signal?.aborted;
    const holdUntil = wait ? this.#now() + this.#holdMs : null;
    const taken = this.publish(
      { type: "report.submitted", officeId, report: { ...report, holdUntil } },
      at,
    );
    if (!taken || !wait) return Promise.resolve(null);

    return new Promise((resolve) => {
      const letGo = () => this.#letGo(report.id);
      const timer = setTimeout(letGo, this.#holdMs);
      signal?.addEventListener("abort", letGo, { once: true });
      this.#holds.set(report.id, (decision) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", letGo);
        this.#holds.delete(report.id);
        resolve(decision);
      });
    });
  }

  /** Your verdict on a report. */
  async review(reportId: string, decision: Decision): Promise<Report> {
    const report = this.#state.reports[reportId];
    const agent = this.#state.agents[report?.agentId ?? ""];
    const office = this.#state.offices[report?.officeId ?? ""];
    if (!report || !agent || !office) {
      throw new RefusedError("unknown", "That report is not in the office any more.");
    }
    if (report.status !== "pending" || this.#reviewing.has(reportId)) {
      throw new RefusedError("settled", "That report has already been reviewed.");
    }

    let delivery: Delivery = "none";
    const feedback = decision.feedback?.trim() ?? "";
    const hold = this.#holds.get(reportId);
    if (hold) {
      hold({ verdict: decision.verdict, feedback });
      if (decision.verdict === "changes_requested") delivery = "agent";
    } else if (decision.verdict === "changes_requested") {
      const { notes } = this.#controlsOf(office);
      this.#reviewing.add(reportId);
      try {
        delivery = (await notes?.({ office, agent, report, feedback })) ?? "none";
      } catch (cause) {
        throw new RefusedError("undelivered", `Your notes were not delivered. ${why(cause)}`, {
          cause,
        });
      } finally {
        this.#reviewing.delete(reportId);
      }
    }
    this.#settle(office.id, reportId, { verdict: decision.verdict, feedback }, "you", delivery);
    return this.#state.reports[reportId] ?? report;
  }

  /**
   * Lets an employee go, and with them whoever works for them. Those who are still at it are really
   * stopped first: if they cannot be, they stay. A CEO only drops what it is doing.
   */
  async dismiss(agentId: string): Promise<void> {
    const { agent, office } = this.#find(agentId);
    try {
      await this.#stop(office, agentId);
    } catch (cause) {
      throw new RefusedError("undelivered", `${nameOf(agent)} did not stop. ${why(cause)}`, {
        cause,
      });
    }
    if (agent.managerId === null) return;
    this.#sendHome(agentId);
    // They go with their boss, unless the tool lets them carry on without one.
    for (const { id } of teamOf(this.#state, agentId)) {
      await this.#stop(office, id).then(
        () => this.#sendHome(id),
        () => {},
      );
    }
  }

  async #stop(office: Office, agentId: string): Promise<void> {
    const agent = this.#state.agents[agentId];
    if (agent?.status !== "working" && agent?.status !== "waiting") return;
    const { stop } = this.#controlsOf(office);
    if (!stop) throw new Error("It can only be stopped where it runs.");
    await stop({ office, agent });
  }

  #sendHome(agentId: string): void {
    for (const { id, agentId: author } of Object.values(this.#state.reports)) {
      if (author === agentId) this.#letGo(id);
    }
    const { officeId } = this.#state.agents[agentId] ?? {};
    if (officeId) this.publish({ type: "agent.dismissed", officeId, agentId });
  }

  /** Lets every agent that is waiting for a verdict finish without one. */
  releaseAll(): void {
    clearTimeout(this.#graceTimer);
    for (const reportId of [...this.#holds.keys()]) this.#letGo(reportId);
  }

  #letGo(reportId: string): void {
    const hold = this.#holds.get(reportId);
    if (!hold) return;
    hold(null);
    const report = this.#state.reports[reportId];
    if (report) this.#release(report);
  }

  #release(report: Report): void {
    this.publish({ type: "report.released", officeId: report.officeId, reportId: report.id });
  }

  #settle(
    officeId: string,
    reportId: string,
    { verdict, feedback }: Decision,
    by: "you" | "ceo",
    delivery: Delivery,
  ): void {
    this.#holds.get(reportId)?.({ verdict, feedback });
    this.publish({
      type: "report.reviewed",
      officeId,
      reportId,
      verdict,
      feedback: feedback || undefined,
      by,
      delivery,
    });
  }

  #announce(change: Change): void {
    for (const listener of this.#listeners) listener(change);
  }
}

const abilitiesOf = (controls: Controls) =>
  (Object.keys(controls) as Ability[]).filter((ability) => controls[ability]);

/** For a CEO who can hire, in a tool where nobody else can. */
const hireForMe = ({ text, model }: Job) =>
  `Launch a sub-agent${model ? ` with the model ${model}` : ""} for this, and tell it everything it needs to know:

${text}`;

const why = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

const nameOf = ({ managerId, name }: Agent) => (managerId === null ? "The CEO" : `“${name}”`);
