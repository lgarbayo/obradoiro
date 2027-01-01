import type { Activity, Delivery, Envelope, PlanStep, Verdict, WorkshopEvent } from "./events.ts";

/**
 * The workshop at one moment. The hub and the office run the same reducer over the same events, so
 * the office only needs a snapshot and then the events that follow it.
 *
 * Nothing here loads the schemas, so the browser can import it on its own.
 */

/**
 * - `working`: on the job.
 * - `waiting`: stopped until you answer a question or allow something.
 * - `reporting`: finished, and the report is waiting for a verdict.
 * - `done` / `failed`: the report has been reviewed.
 * - `stopped`: ended without a report, because somebody cancelled it.
 * - `idle`: a CEO with nothing to do.
 * - `dismissed`: you let them go. They are only here so that nobody hires them again by mistake.
 */
export type AgentStatus =
  "working" | "waiting" | "reporting" | "done" | "failed" | "stopped" | "idle" | "dismissed";

export interface Office {
  id: string;
  title: string;
  source: string;
  project?: string;
  folder?: string;
  /** Who looks after it, when it is not the connector of its tool. */
  via?: string;
  /** You opened it from here, so it stays open even when there is nobody else in it. */
  isKept?: boolean;
  ceoId: string;
  /** How many people this office has hired so far. */
  hires: number;
  openedAt: number;
  updatedAt: number;
}

/** Something an agent has done, and when. */
export interface Step extends Activity {
  at: number;
}

/** How much everybody remembers of what they have done. */
const MEMORY = 80;

export interface Agent {
  id: string;
  officeId: string;
  /** Null for the CEO. */
  managerId: string | null;
  /** Employee number: 0 for the CEO, then 1, 2, 3... */
  number: number;
  name: string;
  role?: string;
  provider?: string;
  model?: string;
  brief?: string;
  /** Your notes can go straight to it, even after it has finished. */
  isReachable?: boolean;
  status: AgentStatus;
  activity: Activity | null;
  /** How many things it has done, not counting thinking and talking. */
  steps: number;
  /** The last of those things, in the order they happened, with what it has said in between. */
  log?: Step[];
  /** What it means to do, if it has said so. */
  plan?: PlanStep[];
  hiredAt: number;
  updatedAt: number;
  finishedAt: number | null;
  /** The last thing you told the CEO. */
  lastPrompt?: { text: string; at: number };
  /** What the CEO has answered to that. */
  lastAnswer?: { text: string; at: number };
}

export interface Report {
  id: string;
  officeId: string;
  agentId: string;
  /** 1 for the first delivery, 2 after a request for changes, and so on. */
  round: number;
  outcome: "success" | "failure";
  summary: string;
  submittedAt: number;
  holdUntil: number | null;
  /** `superseded`: the agent handed in a newer one before you got to this. */
  status: "pending" | "superseded" | Verdict;
  feedback?: string;
  reviewedBy?: "you" | "ceo" | "history";
  reviewedAt?: number;
  delivery?: Delivery;
}

export interface WorkshopState {
  offices: Record<string, Office>;
  agents: Record<string, Agent>;
  reports: Record<string, Report>;
}

export const emptyWorkshop = (): WorkshopState => ({ offices: {}, agents: {}, reports: {} });

/**
 * Applies one event. Events that refer to something unknown, or that change nothing, return the
 * same state object, so callers can tell them apart with `===`.
 */
export function reduce(state: WorkshopState, { at, event }: Omit<Envelope, "seq">): WorkshopState {
  switch (event.type) {
    case "office.opened":
      return openOffice(state, at, event);

    case "office.updated": {
      const office = state.offices[event.officeId];
      if (!office) return state;
      const next = patch(office, { title: event.title, project: event.project });
      return next === office ? state : putOffice(state, next);
    }

    case "office.closed": {
      if (!state.offices[event.officeId]) return state;
      const elsewhere = <T extends { officeId: string }>(all: Record<string, T>) =>
        Object.fromEntries(Object.entries(all).filter(([, x]) => x.officeId !== event.officeId));
      const { [event.officeId]: _closed, ...offices } = state.offices;
      return { offices, agents: elsewhere(state.agents), reports: elsewhere(state.reports) };
    }

    case "ceo.prompted": {
      const ceo = state.agents[state.offices[event.officeId]?.ceoId ?? ""];
      if (!ceo) return state;
      return touch(
        putAgent(state, {
          ...ceo,
          status: "working",
          activity: null,
          plan: unfinished(ceo.plan),
          lastPrompt: { text: event.text, at },
          lastAnswer: undefined,
          updatedAt: at,
        }),
        event.officeId,
        at,
      );
    }

    case "ceo.answered": {
      const ceo = state.agents[state.offices[event.officeId]?.ceoId ?? ""];
      if (!ceo || ceo.lastAnswer?.text === event.text) return state;
      // That was about something else.
      if (at < (ceo.lastPrompt?.at ?? 0)) return state;
      return putAgent(state, { ...ceo, lastAnswer: { text: event.text, at } });
    }

    case "agent.hired":
      return hire(state, at, event);

    case "agent.updated": {
      const agent = employee(state, event);
      if (!agent) return state;
      const { name, role, model, brief } = event;
      const next = patch(agent, { name, role, model, brief });
      return next === agent ? state : putAgent(state, next);
    }

    case "agent.status": {
      const agent = employee(state, event);
      if (!agent || agent.status === event.status) return state;
      const ended = ["done", "failed", "stopped"].includes(event.status);
      return touch(
        putAgent(state, {
          ...agent,
          status: event.status,
          activity: event.status === "working" ? agent.activity : null,
          updatedAt: at,
          finishedAt: ended ? (agent.finishedAt ?? at) : null,
        }),
        event.officeId,
        at,
      );
    }

    case "agent.activity": {
      const agent = employee(state, event);
      // Tools report in the background, so an activity can arrive after the agent has finished.
      if (!agent || !["working", "waiting", "idle"].includes(agent.status)) return state;
      const { activity } = event;
      const { kind, label, id, detail } = activity;
      const log = agent.log ?? [];
      const place = id === undefined ? -1 : log.findLastIndex((step) => step.id === id);
      const told = log[place];
      if (told) {
        const step = patch(told, activity);
        if (step === told) return state;
        return putAgent(state, {
          ...agent,
          activity: agent.activity?.id === id ? activity : agent.activity,
          log: log.with(place, step),
        });
      }
      // Just thinking, with nothing to tell about it.
      const isIdle = kind === "think" && !detail && id === undefined;
      const same = agent.activity?.kind === kind && agent.activity.label === label;
      if (isIdle && same && agent.status === "working") return state;
      return touch(
        putAgent(state, {
          ...agent,
          status: "working",
          activity,
          steps: agent.steps + (kind === "think" || kind === "say" ? 0 : 1),
          log: isIdle ? log : [...log, { ...activity, at }].slice(-MEMORY),
          updatedAt: Math.max(agent.updatedAt, at),
        }),
        event.officeId,
        at,
      );
    }

    case "agent.planned": {
      const agent = employee(state, event);
      if (!agent || JSON.stringify(agent.plan ?? []) === JSON.stringify(event.plan)) return state;
      return putAgent(state, { ...agent, plan: event.plan });
    }

    case "agent.dismissed":
      return dismiss(state, at, event);

    case "report.submitted":
      return submit(state, at, event);

    case "report.released": {
      const report = state.reports[event.reportId];
      if (!report || report.holdUntil === null) return state;
      return putReport(state, { ...report, holdUntil: null });
    }

    case "report.reviewed":
      return review(state, at, event);

    case "report.delivered": {
      const report = state.reports[event.reportId];
      if (report?.officeId !== event.officeId || report.delivery !== "queued") return state;
      return putReport(state, { ...report, delivery: "ceo" });
    }

    default:
      // From a newer version than this one, which knows more words.
      return state;
  }
}

/** The newest report of an agent, if it has handed one in. */
export function latestReport(state: WorkshopState, agentId: string): Report | undefined {
  let latest: Report | undefined;
  for (const report of Object.values(state.reports)) {
    if (report.agentId === agentId && report.round > (latest?.round ?? 0)) latest = report;
  }
  return latest;
}

/** Everybody who works for somebody, and for those who work for them. */
export function teamOf(state: WorkshopState, agentId: string): Agent[] {
  const everybody = Object.values(state.agents);
  const team: Agent[] = [];
  for (let bosses = new Set([agentId]); bosses.size > 0; ) {
    const next = everybody.filter(
      (agent) => bosses.has(agent.managerId ?? "") && !team.includes(agent),
    );
    team.push(...next);
    bosses = new Set(next.map(({ id }) => id));
  }
  return team;
}

/** Who gets your notes about somebody's work: they do, or else the first one above them who can. */
export function carrierOf(state: WorkshopState, agent: Agent): Agent {
  let carrier = agent;
  while (!carrier.isReachable) {
    const manager = state.agents[carrier.managerId ?? ""];
    if (!manager) break;
    carrier = manager;
  }
  return carrier;
}

type Of<T extends WorkshopEvent["type"]> = Extract<WorkshopEvent, { type: T }>;

function openOffice(state: WorkshopState, at: number, event: Of<"office.opened">): WorkshopState {
  const { office, ceo } = event;
  const known = state.offices[office.id];
  if (known) {
    const boss = state.agents[known.ceoId];
    const { title, project, folder, via, isKept } = office;
    const nextOffice = patch(known, { title, project, folder, via, isKept });
    const nextBoss = boss && patch(boss, { provider: ceo.provider, model: ceo.model });
    if (nextOffice === known && nextBoss === boss) return state;
    const renamed = putOffice(state, nextOffice);
    return nextBoss ? putAgent(renamed, nextBoss) : renamed;
  }
  return {
    ...state,
    offices: {
      ...state.offices,
      [office.id]: { ...office, ceoId: ceo.id, hires: 0, openedAt: at, updatedAt: at },
    },
    agents: {
      ...state.agents,
      [ceo.id]: {
        ...ceo,
        officeId: office.id,
        managerId: null,
        number: 0,
        name: "CEO",
        status: "idle",
        activity: null,
        steps: 0,
        hiredAt: at,
        updatedAt: at,
        finishedAt: null,
      },
    },
  };
}

function hire(state: WorkshopState, at: number, event: Of<"agent.hired">): WorkshopState {
  const office = state.offices[event.officeId];
  if (!office) return state;
  const { managerId, ...details } = event.agent;
  const known = state.agents[details.id];
  if (known) {
    if (known.officeId !== office.id || known.managerId === null) return state;
    const { name, role, model, brief, isReachable } = details;
    const back = patch(known, { name, role, model, brief, isReachable });
    if (known.status === "working") return back === known ? state : putAgent(state, back);
    return touch(
      putAgent(state, {
        ...back,
        status: "working",
        activity: null,
        plan: unfinished(known.plan),
        updatedAt: at,
        finishedAt: null,
      }),
      office.id,
      at,
    );
  }
  const boss = state.agents[managerId ?? ""];
  const number = office.hires + 1;
  const hired = putAgent(putOffice(state, { ...office, hires: number }), {
    ...details,
    officeId: office.id,
    managerId: boss?.officeId === office.id ? boss.id : office.ceoId,
    number,
    status: "working",
    activity: null,
    steps: 0,
    hiredAt: at,
    updatedAt: at,
    finishedAt: null,
  });
  return touch(hired, office.id, at);
}

function submit(state: WorkshopState, at: number, event: Of<"report.submitted">): WorkshopState {
  const { report } = event;
  const agent = state.agents[report.agentId];
  if (!agent || agent.officeId !== event.officeId || agent.managerId === null) return state;
  if (agent.status === "dismissed" || state.reports[report.id]) return state;
  const last = latestReport(state, agent.id);
  const round = (last?.round ?? 0) + 1;
  const current =
    last?.status === "pending"
      ? putReport(state, { ...last, status: "superseded", holdUntil: null })
      : state;
  const filed = putReport(current, {
    ...report,
    officeId: event.officeId,
    round,
    submittedAt: at,
    holdUntil: report.holdUntil ?? null,
    status: "pending",
  });
  return touch(
    putAgent(filed, {
      ...agent,
      status: "reporting",
      activity: null,
      updatedAt: at,
      finishedAt: at,
    }),
    event.officeId,
    at,
  );
}

function review(state: WorkshopState, at: number, event: Of<"report.reviewed">): WorkshopState {
  const report = state.reports[event.reportId];
  if (!report || report.officeId !== event.officeId || report.status !== "pending") return state;
  const reviewed = putReport(state, {
    ...report,
    status: event.verdict,
    feedback: event.feedback,
    reviewedBy: event.by,
    reviewedAt: at,
    delivery: event.delivery,
    holdUntil: null,
  });
  const agent = state.agents[report.agentId];
  // They may have been sent back to work, or handed in something newer, in the meantime.
  if (agent?.status !== "reporting" || latestReport(state, agent.id)?.id !== report.id) {
    return touch(reviewed, event.officeId, at);
  }

  const carriesOn = event.verdict === "changes_requested" && event.delivery === "agent";
  const over = report.outcome === "failure" ? "failed" : "done";
  return touch(
    putAgent(reviewed, {
      ...agent,
      status: carriesOn ? "working" : over,
      updatedAt: at,
      finishedAt: carriesOn ? null : agent.finishedAt,
    }),
    event.officeId,
    at,
  );
}

/** Nothing is left of them but who they were, in case they come back. */
function dismiss(state: WorkshopState, at: number, event: Of<"agent.dismissed">): WorkshopState {
  const agent = employee(state, event);
  if (!agent || agent.managerId === null) return state;
  const { brief: _brief, log: _log, plan: _plan, isReachable: _isReachable, ...known } = agent;
  const reports = Object.entries(state.reports).filter(([, report]) => report.agentId !== agent.id);
  return touch(
    putAgent(
      { ...state, reports: Object.fromEntries(reports) },
      { ...known, status: "dismissed", activity: null, updatedAt: at, finishedAt: at },
    ),
    event.officeId,
    at,
  );
}

/** Whoever an event is about, if they are still in the company. */
function employee(state: WorkshopState, event: { officeId: string; agentId: string }) {
  const agent = state.agents[event.agentId];
  const isHere = agent?.officeId === event.officeId && agent.status !== "dismissed";
  return isHere ? agent : undefined;
}

/** A plan that is all done says nothing about what comes next. */
const unfinished = (plan: PlanStep[] | undefined) =>
  plan?.some(({ status }) => status !== "done") ? plan : undefined;

/** Copies over the values that are given and different, or returns the same object. */
function patch<T extends object>(target: T, values: Partial<T>): T {
  const changed = Object.entries(values).filter(
    ([key, value]) => value !== undefined && value !== target[key as keyof T],
  );
  return changed.length ? { ...target, ...Object.fromEntries(changed) } : target;
}

const putOffice = (state: WorkshopState, office: Office): WorkshopState => ({
  ...state,
  offices: { ...state.offices, [office.id]: office },
});

const putAgent = (state: WorkshopState, agent: Agent): WorkshopState => ({
  ...state,
  agents: { ...state.agents, [agent.id]: agent },
});

const putReport = (state: WorkshopState, report: Report): WorkshopState => ({
  ...state,
  reports: { ...state.reports, [report.id]: report },
});

/** Notes that something happened in an office. Old news does not make it older. */
function touch(state: WorkshopState, officeId: string, at: number): WorkshopState {
  const office = state.offices[officeId];
  if (!office) return state;
  return putOffice(state, { ...office, updatedAt: Math.max(office.updatedAt, at) });
}
