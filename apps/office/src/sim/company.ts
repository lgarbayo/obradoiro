import type { Activity, Agent, FactoryState, Office } from "@agent-factory/protocol";
import type { PoseName } from "../people/poses.ts";
import { type Layout, planOffice, type Seat, type Spot } from "./layout.ts";

/** Somebody in the office: where they are and what they are doing with their body. */
export interface Body {
  readonly id: string;
  /** Employee number. 0 is the CEO. */
  readonly number: number;
  x: number;
  z: number;
  /** Height of whatever they stand on. */
  y: number;
  yaw: number;
  pose: PoseName;
  /** When the pose began, on the company's clock. */
  since: number;
  /** Goes up with the distance walked. */
  stride: number;
  carrying: boolean;
  /** Where they sit, if they do. */
  seat: Seat | null;
}

/** Room for a dozen people before the office has to grow. */
const MIN_DESKS = 12;

/** The people of one office, and where each of them should be. */
export class Company {
  readonly officeId: string;
  readonly bodies = new Map<string, Body>();
  layout: Layout;
  /** Seconds since the doors opened. */
  time = 0;
  #state: FactoryState;
  readonly #desks = new Map<string, number>();
  readonly #listeners = new Set<() => void>();
  /** Changes whenever somebody comes in or leaves, or the office grows. */
  version = 0;

  constructor(state: FactoryState, officeId: string) {
    this.officeId = officeId;
    this.#state = state;
    this.layout = planOffice(MIN_DESKS);
    this.sync(state);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Takes in what has happened since the last time. */
  sync(state: FactoryState): void {
    this.#state = state;
    const office = state.offices[this.officeId];
    if (!office) return;
    const staff = staffOf(state, office);
    const present = staff.filter((agent) => agent.managerId === null || isAtDesk(agent));
    let moved = false;

    const here = new Set(present.map(({ id }) => id));
    for (const id of [...this.bodies.keys()]) {
      if (here.has(id)) continue;
      this.bodies.delete(id);
      this.#desks.delete(id);
      moved = true;
    }
    for (const agent of present) {
      if (this.bodies.has(agent.id)) continue;
      const seat = agent.managerId === null ? this.layout.ceo.seat : this.#deskFor(agent.id);
      this.bodies.set(agent.id, seated(agent, seat));
      moved = true;
    }
    if (moved) this.#announce();
  }

  tick(delta: number): void {
    this.time += delta;
    for (const body of this.bodies.values()) {
      const agent = this.#state.agents[body.id];
      if (agent) this.#strike(body, poseAtDesk(agent));
    }
  }

  agent(id: string): Agent | undefined {
    return this.#state.agents[id];
  }

  get ceoId(): string | undefined {
    return this.#state.offices[this.officeId]?.ceoId;
  }

  /** Who sits at each desk, in the order of the desks. */
  owners(): (string | undefined)[] {
    const owners: (string | undefined)[] = this.layout.desks.map(() => undefined);
    for (const [id, desk] of this.#desks) owners[desk] = id;
    return owners;
  }

  #strike(body: Body, pose: PoseName): void {
    if (body.pose === pose) return;
    body.pose = pose;
    body.since = this.time;
  }

  #deskFor(id: string): Seat {
    const taken = new Set(this.#desks.values());
    let desk = this.#desks.get(id) ?? 0;
    if (!this.#desks.has(id)) while (taken.has(desk)) desk++;
    this.#desks.set(id, desk);
    if (desk >= this.layout.desks.length) this.layout = planOffice(desk + 1);
    const { seat } = this.layout.desks[desk] ?? this.layout.ceo;
    return seat;
  }

  #announce(): void {
    this.version += 1;
    for (const listener of this.#listeners) listener();
  }
}

/** Everybody who works or has worked in an office, by employee number. */
export function staffOf(state: FactoryState, office: Office): Agent[] {
  return Object.values(state.agents)
    .filter((agent) => agent.officeId === office.id)
    .sort((a, b) => a.number - b.number);
}

const isAtDesk = ({ status }: Agent) =>
  status === "working" || status === "waiting" || status === "reporting";

const DESK_WORK: Record<Activity["kind"], PoseName> = {
  think: "think",
  read: "read",
  search: "read",
  web: "read",
  write: "type",
  run: "type",
  delegate: "talkSeated",
  tool: "type",
};

/** What the work looks like from the outside. */
export function poseAtDesk({ status, activity }: Agent): PoseName {
  if (status === "waiting" || status === "reporting") return "ask";
  if (status === "idle") return "sit";
  return activity ? DESK_WORK[activity.kind] : "think";
}

function seated(agent: Agent, seat: Seat): Body {
  return { ...standing(agent, seat), seat, pose: "sit" };
}

function standing({ id, number }: Agent, { x, z, yaw }: Spot): Body {
  return {
    id,
    number,
    x,
    z,
    y: 0,
    yaw,
    pose: "stand",
    since: 0,
    stride: 0,
    carrying: false,
    seat: null,
  };
}
