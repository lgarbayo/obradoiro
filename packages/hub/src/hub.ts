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
import { emptyWorkshop, reduce } from "@obradoiro/protocol/state";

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
  { type: "event"; envelope: Envelope } | { type: "settings"; settings: Settings };

/** Takes your notes to an orchestrator. Throws when they could not be delivered. */
export type Courier = (notes: {
  office: Office;
  agent: Agent;
  report: Report;
  feedback: string;
}) => Promise<Delivery>;

export interface HubOptions {
  saved?: Saved;
  now?: () => number;
  /** How long an agent may be kept waiting for a verdict. */
  holdMs?: number;
  /** How long agents keep waiting after you look away. Long enough to go and check their work. */
  graceMs?: number;
}

export class ReviewError extends Error {
  readonly reason: "unknown" | "settled" | "undelivered";
  constructor(reason: ReviewError["reason"], message: string, options?: ErrorOptions) {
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
  readonly #couriers = new Map<string, Courier>();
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

  /** Registers how notes travel back to orchestrators that run in a given tool. */
  addCourier(source: string, courier: Courier): void {
    this.#couriers.set(source, courier);
  }

  /** The tools whose orchestrators can get your notes. */
  get couriers(): string[] {
    return [...this.#couriers.keys()];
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
      throw new ReviewError("unknown", "That report is not in the office any more.");
    }
    if (report.status !== "pending" || this.#reviewing.has(reportId)) {
      throw new ReviewError("settled", "That report has already been reviewed.");
    }

    let delivery: Delivery = "none";
    const feedback = decision.feedback?.trim() ?? "";
    const hold = this.#holds.get(reportId);
    if (hold) {
      hold({ verdict: decision.verdict, feedback });
      if (decision.verdict === "changes_requested") delivery = "agent";
    } else if (decision.verdict === "changes_requested") {
      const courier = this.#couriers.get(office.source);
      this.#reviewing.add(reportId);
      try {
        if (courier) delivery = await courier({ office, agent, report, feedback });
      } catch (cause) {
        const why = cause instanceof Error ? cause.message : String(cause);
        throw new ReviewError("undelivered", `Your notes were not delivered. ${why}`, { cause });
      } finally {
        this.#reviewing.delete(reportId);
      }
    }
    this.#settle(office.id, reportId, { verdict: decision.verdict, feedback }, "you", delivery);
    return this.#state.reports[reportId] ?? report;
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
