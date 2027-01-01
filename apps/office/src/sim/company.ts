import type { Activity } from "@obradoiro/protocol";
import {
  type Agent,
  latestReport,
  type Office,
  type WorkshopState,
} from "@obradoiro/protocol/state";
import type { PoseName } from "../people/poses.ts";
import { type Layout, planOffice, type Seat, type Spot } from "./layout.ts";
import { Floor } from "./nav.ts";
import { type Act, Person, type Stage } from "./person.ts";

/** Room for a dozen people before the office has to grow. */
const MIN_DESKS = 12;
const BELT_HEIGHT = 0.34;
const BELT_SPEED = 1.2;
/** How far apart people travel on the belt. */
const BELT_GAP = 1.1;
/** Meetings about work that is already settled. With more than these, the rest are skipped. */
const FORMALITIES = 2;
/** After this long on the sofa, people go home. */
const BREAK_MS = 10 * 60_000;
/** Poses in which people hardly move. */
const STILL = new Set<PoseName>([
  "ask",
  "listen",
  "lounge",
  "phone",
  "read",
  "sip",
  "sit",
  "think",
  "type",
]);

type Wish = "work" | "report" | "rest" | "leave";

interface Meeting {
  guestId: string;
  stage: "gathering" | "presenting" | "review" | "verdict";
  guestIsSeated: boolean;
  /** The guest has heard the verdict, or had to go. */
  isOver: boolean;
}

/**
 * The people of one office and the life they lead. The state of the workshop only says what is true
 * now; from it, everybody works out where they should be and walks there. That way it does not
 * matter how fast things happen or in what order: people always end up in the right place.
 */
export class Company implements Stage {
  readonly officeId: string;
  readonly people = new Map<string, Person>();
  layout: Layout;
  floor: Floor;
  time = 0;
  /** How far the hiring belt has moved, in metres. */
  belt = 0;
  /** Changes whenever somebody comes in or leaves, or the office grows. */
  version = 0;

  #state: WorkshopState;
  readonly #now: () => number;
  readonly #listeners = new Set<() => void>();
  readonly #acts = new Map<string, Act>();
  readonly #known = new Set<string>();

  readonly #desks = new Places();
  readonly #lounge = new Places();
  readonly #outside = new Places();
  readonly #visitors = new Places();
  readonly #onBelt: Person[] = [];

  /** Whoever has a report to hand in, first come first served. */
  readonly #line: string[] = [];
  /** Those in the line the CEO already knows about. */
  readonly #announced = new Set<string>();
  /** The last report of each person that has been dealt with. */
  readonly #settled = new Map<string, string>();
  readonly #sentHome = new Set<string>();
  readonly #briefing = new Set<string>();
  #meeting: Meeting | null = null;
  #promptedAt: number | undefined;
  /** The last words of each person that they have said aloud. */
  readonly #spoken = new Map<string, string>();
  #phoneUntil = 0;

  constructor(state: WorkshopState, officeId: string, now: () => number = Date.now) {
    this.officeId = officeId;
    this.#state = state;
    this.#now = now;
    this.layout = planOffice(MIN_DESKS);
    this.floor = new Floor(this.layout.floor, this.layout.obstacles);
    this.settle();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Everybody hurries when there are people waiting. */
  get hurry(): number {
    return 1 + 0.2 * Math.min(4, Math.max(0, this.#line.length - 1) + this.#onBelt.length / 2);
  }

  get ceoId(): string | undefined {
    return this.#state.offices[this.officeId]?.ceoId;
  }

  agent(id: string): Agent | undefined {
    return this.#state.agents[id];
  }

  /** Who sits at a desk, by its place in the layout. */
  deskOwner(desk: number): string | undefined {
    return this.#desks.at(desk);
  }

  /** Everybody who has worked here, gone home or not. */
  staff(): Agent[] {
    const office = this.#state.offices[this.officeId];
    return office ? staffOf(this.#state, office) : [];
  }

  /** Whether somebody is on the move, or was a moment ago. */
  get isLively(): boolean {
    for (const { pose, since } of this.people.values()) {
      if (!STILL.has(pose) || this.time - since < 1) return true;
    }
    return false;
  }

  /** What is going on in the meeting room. */
  get meeting(): Readonly<Meeting> | null {
    return this.#meeting;
  }

  /** Puts everybody where they should be at once. For opening the office, and for coming back. */
  settle(): void {
    this.people.clear();
    this.#acts.clear();
    this.#line.length = 0;
    this.#onBelt.length = 0;
    for (const places of [this.#desks, this.#lounge, this.#outside, this.#visitors]) places.clear();
    for (const group of [this.#announced, this.#settled, this.#sentHome, this.#briefing]) {
      group.clear();
    }
    this.#meeting = null;

    const [ceo, ...employees] = this.staff();
    if (ceo) {
      this.#promptedAt = ceo.lastPrompt?.at;
      const reporting = employees
        .filter((agent) => {
          const report = latestReport(this.#state, agent.id);
          if (report && agent.status !== "reporting") this.#settled.set(agent.id, report.id);
          return agent.status === "reporting";
        })
        .sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0));
      const busy = reporting.length > 0;
      const boss = this.#enter(ceo).place(busy ? this.layout.meeting.ceo : this.layout.ceo.seat);
      this.#acts.set(ceo.id, this.#runOffice(boss));

      for (const agent of reporting) this.#line.push(agent.id);
      for (const agent of employees) this.#known.add(agent.id);
      for (const agent of [...reporting, ...employees.filter((x) => !reporting.includes(x))]) {
        const spot = this.#placeFor(agent, reporting.indexOf(agent));
        if (spot) this.#start(this.#enter(agent).place(spot));
      }
    }
    this.#announceChange();
  }

  /** Takes in what has happened since the last time. */
  sync(state: WorkshopState): void {
    const before = this.#state;
    this.#state = state;
    const office = state.offices[this.officeId];
    if (!office) return;
    if (!before.offices[this.officeId]) {
      this.settle();
      return;
    }

    const prompt = this.agent(office.ceoId)?.lastPrompt;
    if (prompt && prompt.at !== this.#promptedAt) {
      this.#promptedAt = prompt.at;
      this.#phoneUntil = this.time + 4;
      this.#boss?.say(`“${prompt.text}”`, 4);
    }
    this.#speakUp();
    this.#callIn();
  }

  /** People say at their desk what their agents say while they work. */
  #speakUp(): void {
    for (const person of this.people.values()) {
      const { activity, status } = this.agent(person.id) ?? {};
      if (activity?.kind !== "say" || status !== "working" || !person.seat || person.speech) {
        continue;
      }
      if (this.#spoken.get(person.id) === activity.label) continue;
      this.#spoken.set(person.id, activity.label);
      person.say(activity.label, 5);
    }
  }

  /** Brings in whoever should be here and is not. */
  #callIn(): void {
    for (const agent of this.staff()) {
      if (this.people.has(agent.id) || this.#wish(agent.id) === "leave") continue;
      this.#start(this.#enter(agent), this.#known.has(agent.id) ? "door" : "belt");
      this.#known.add(agent.id);
      this.#announceChange();
    }
  }

  tick(delta: number): void {
    this.time += delta;
    for (const [id, act] of this.#acts) {
      if (!act.next(delta).done) continue;
      this.#acts.delete(id);
      this.people.delete(id);
      this.#announceChange();
      this.#callIn();
    }
    for (const person of this.people.values()) {
      if (person.speech && person.speech.until < this.time) person.speech = null;
    }
  }

  #enter({ id, number }: Agent): Person {
    const person = new Person(id, number, this);
    this.people.set(id, person);
    return person;
  }

  #start(person: Person, by?: "belt" | "door"): void {
    if (by) person.place(by === "belt" ? this.layout.belt.start : this.layout.exit.outside);
    const act = this.#employee(person, by);
    // The first step sets the scene, so nobody is ever seen in the wrong pose.
    act.next();
    this.#acts.set(person.id, act);
  }

  /** Where somebody is when the office opens. Undefined if they have gone home. */
  #placeFor(agent: Agent, turn: number): Seat | Spot | undefined {
    switch (this.#wish(agent.id)) {
      case "work":
        return this.#deskOf(agent.id);
      case "report": {
        this.#announced.add(agent.id);
        if (turn === 0) return this.layout.meeting.guest;
        return this.#seatOutside(agent.id) ?? this.#deskOf(agent.id);
      }
      case "rest": {
        const isRecent = this.#now() - (agent.finishedAt ?? 0) < BREAK_MS;
        const spot = isRecent ? this.#spotInLounge(agent.id, false) : undefined;
        if (!spot) this.#sentHome.add(agent.id);
        return spot;
      }
      case "leave":
        return undefined;
    }
  }

  /** Whether somebody's last report is waiting for a verdict. */
  #isPending(id: string): boolean {
    return latestReport(this.#state, id)?.status === "pending";
  }

  /** What somebody should be doing, going only by what is true now. */
  #wish(id: string): Wish {
    const agent = this.agent(id);
    if (!agent || agent.status === "stopped" || agent.status === "dismissed") return "leave";
    if (agent.status !== "reporting" && agent.finishedAt === null) return "work";
    const report = latestReport(this.#state, id);
    if (report && this.#settled.get(id) !== report.id) return "report";
    if (agent.status === "failed" || this.#sentHome.has(id)) return "leave";
    return "rest";
  }

  *#employee(person: Person, by?: "belt" | "door"): Act {
    if (by === "belt") yield* this.#getHired(person);
    if (by === "door") {
      person.strike("walk");
      yield* person.glide(this.layout.exit.inside, 0.7);
    }
    for (;;) {
      switch (this.#wish(person.id)) {
        case "work":
          yield* this.#work(person);
          break;
        case "report":
          yield* this.#report(person);
          break;
        case "rest":
          yield* this.#rest(person);
          break;
        case "leave":
          if (yield* this.#leave(person)) return;
      }
      yield;
    }
  }

  /** Comes out of the machine, meets the CEO and gets an assignment. */
  *#getHired(person: Person): Act {
    const { end, off } = this.layout.belt;
    person.y = BELT_HEIGHT;
    person.strike("ride");
    person.isHidden = true;
    this.#onBelt.push(person);
    while (person.x < end.x) {
      const delta = yield;
      const place = this.#onBelt.indexOf(person);
      const ahead = this.#onBelt[place - 1];
      if (ahead && ahead.x - person.x < BELT_GAP) continue;
      person.isHidden = false;
      const step = Math.min(end.x - person.x, delta * BELT_SPEED * this.hurry);
      person.x += step;
      if (place === 0) this.belt += step;
    }
    remove(this.#onBelt, person);
    person.strike("walk");
    yield* person.glide(off, 0.4);

    const isNeeded = () => this.#wish(person.id) === "work" && this.#bossIsIn();
    const spot = isNeeded() && this.#claimVisitorSpot(person.id);
    if (spot && (yield* person.walk(spot, isNeeded))) {
      yield* person.face(spot.yaw);
      this.#briefing.add(person.id);
      yield* person.pause(1.9);
      person.carrying = "paper";
      person.say("On it!", 1.6);
      yield* person.pause(0.5);
    }
    this.#briefing.delete(person.id);
    this.#visitors.leave(person.id);
  }

  *#work(person: Person): Act {
    const isWorking = () => this.#wish(person.id) === "work";
    this.#sentHome.delete(person.id);
    const seat = this.#deskOf(person.id);
    if (!(yield* person.sit(seat, isWorking))) return;
    person.carrying = null;
    person.glum = false;
    while (isWorking()) {
      const agent = this.agent(person.id);
      if (agent) person.strike(poseAtDesk(agent));
      yield;
    }
  }

  /** Tells the CEO, waits for a turn, presents the work and hears the verdict. */
  *#report(person: Person): Act {
    const { id } = person;
    const hasNews = () => this.#wish(id) === "report";
    person.carrying = "paper";
    if (!this.#line.includes(id)) this.#line.push(id);

    if (!this.#announced.has(id) && this.#bossIsIn()) {
      const spot = this.#claimVisitorSpot(id);
      if (spot && (yield* person.walk(spot, () => hasNews() && this.#bossIsIn()))) {
        yield* person.face(spot.yaw);
        const failed = latestReport(this.#state, id)?.outcome === "failure";
        person.say(failed ? "It didn't work" : "It's done!");
        person.strike("talk");
        yield* person.pause(1.3);
        person.strike("stand");
      }
      this.#visitors.leave(id);
    }
    this.#announced.add(id);

    while (hasNews() && this.#meeting?.guestId !== id) {
      // You may have settled it already, from the list. There is no need to wait for a meeting
      // then, unless the CEO is about to be free.
      const isSettled = !this.#isPending(id);
      const isBusy = this.#meeting?.stage === "review" || this.#line.indexOf(id) >= FORMALITIES;
      if (isSettled && isBusy) break;
      // Nobody waits standing: outside the meeting room or, when it is full, at their desk.
      if (this.#meeting) {
        const seat = this.#seatOutside(id) ?? this.#deskOf(id);
        yield* person.sit(seat, () => hasNews() && this.#meeting?.guestId !== id);
      }
      if (person.seat) person.strike(this.#outside.of(id) === undefined ? "ask" : "sit");
      yield;
    }
    this.#outside.leave(id);
    if (this.#meeting?.guestId === id) yield* this.#attend(person, this.#meeting);
    this.#announced.delete(id);
    remove(this.#line, id);
    yield* this.#react(person);
  }

  /** The meeting, from the chair of the employee. */
  *#attend(person: Person, meeting: Meeting): Act {
    // Somebody may need them back at work before there is a verdict.
    const canStay = () => !this.#isPending(person.id) || this.#wish(person.id) === "report";
    if (yield* person.sit(this.layout.meeting.guest, canStay)) {
      meeting.guestIsSeated = true;
      while (meeting.stage !== "verdict" && canStay()) {
        person.strike(meeting.stage === "presenting" ? "talkSeated" : "sit");
        yield;
      }
      yield* this.#react(person);
    }
    meeting.isOver = true;
  }

  /** Hears the verdict, if there is one and it is news. */
  *#react(person: Person): Act {
    const report = latestReport(this.#state, person.id);
    if (!report || report.status === "pending") return;
    if (this.#settled.get(person.id) === report.id) return;
    this.#settled.set(person.id, report.id);
    if (person.seat) yield* person.rise();
    if (report.status === "approved" && report.outcome === "success") {
      person.carrying = null;
      person.strike("cheer");
      person.say("Yes!", 1.4);
      yield* person.pause(1.5);
    } else {
      person.glum = true;
      person.strike("sulk");
      yield* person.pause(1.4);
    }
  }

  *#rest(person: Person): Act {
    const isResting = () => this.#wish(person.id) === "rest";
    person.carrying = null;
    person.glum = false;
    this.#desks.leave(person.id);
    const spot = this.#spotInLounge(person.id, true);
    if (!spot) {
      this.#sentHome.add(person.id);
      return;
    }
    if ("from" in spot) yield* person.sit(spot, isResting);
    else if (yield* person.walk(spot, isResting)) yield* person.face(spot.yaw);
    for (let left = BREAK_MS / 1000; isResting(); left -= yield) {
      person.strike(person.seat ? "lounge" : "sip");
      if (left <= 0) this.#sentHome.add(person.id);
    }
    this.#lounge.leave(person.id);
  }

  /** Goes home. Returns false if they are called back on the way out. */
  *#leave(person: Person): Act<boolean> {
    this.#desks.leave(person.id);
    if (this.agent(person.id)?.status === "dismissed") yield* this.#packUp(person);
    const { inside, outside } = this.layout.exit;
    if (!(yield* person.walk(inside, () => this.#wish(person.id) === "leave"))) return false;
    person.strike("walk");
    yield* person.glide(outside, 0.7);
    return true;
  }

  /** Hears that there is no more work here, and puts everything in a box. */
  *#packUp(person: Person): Act {
    if (person.carrying === "box") return;
    if (person.seat) yield* person.rise();
    person.carrying = null;
    person.glum = true;
    person.strike("sulk");
    person.say("Oh.", 1.4);
    yield* person.pause(1.5);
    person.carrying = "box";
  }

  /** The life of the CEO: meetings first, and otherwise at the desk. */
  *#runOffice(boss: Person): Act {
    for (;;) {
      const guestId = this.#line.find((id) => this.#announced.has(id));
      if (guestId) {
        yield* this.#meet(boss, guestId);
      } else {
        const isFree = () => !this.#line.some((id) => this.#announced.has(id));
        if (yield* boss.sit(this.layout.ceo.seat, isFree)) boss.strike(this.#bossPose());
      }
      yield;
    }
  }

  /** The meeting, from the chair of the CEO. */
  *#meet(boss: Person, guestId: string): Act {
    const meeting: Meeting = {
      guestId,
      stage: "gathering",
      guestIsSeated: false,
      isOver: false,
    };
    this.#meeting = meeting;
    const goesOn = () => !meeting.isOver && this.#line.includes(guestId);

    if (yield* boss.sit(this.layout.meeting.ceo, goesOn)) {
      boss.strike("sit");
      while (goesOn() && !meeting.guestIsSeated) yield;

      meeting.stage = "presenting";
      boss.strike("listen");
      for (let left = 3.4; left > 0 && goesOn(); ) left -= yield;

      meeting.stage = "review";
      for (let waited = 0; goesOn() && this.#isPending(guestId); waited += yield) {
        // Puts a hand up from time to time: this one is for you.
        boss.strike(waited % 9 < 4 ? "ask" : "sit");
      }

      meeting.stage = "verdict";
      const isApproved = latestReport(this.#state, guestId)?.status === "approved";
      boss.strike(isApproved ? "listen" : "talkSeated");
      while (goesOn()) yield;
    }
    meeting.isOver = true;
    this.#meeting = null;
  }

  #bossPose(): PoseName {
    const ceo = this.agent(this.ceoId ?? "");
    if (!ceo) return "sit";
    if (this.#briefing.size > 0) return "talkSeated";
    if (this.time < this.#phoneUntil) return "phone";
    if (this.#visitors.size > 0) return "listen";
    if (ceo.status === "working") return Math.sin(this.time * 0.31) > 0.55 ? "think" : "type";
    return poseAtDesk(ceo);
  }

  get #boss(): Person | undefined {
    return this.people.get(this.ceoId ?? "");
  }

  #bossIsIn(): boolean {
    const boss = this.#boss;
    return this.#meeting === null && boss?.seat != null && boss.isAt(this.layout.ceo.seat);
  }

  #claimVisitorSpot(id: string): Spot | undefined {
    const { visitors } = this.layout.ceo;
    return visitors[this.#visitors.claim(id, visitors.length) ?? -1];
  }

  #seatOutside(id: string): Seat | undefined {
    const { queue } = this.layout.meeting;
    return queue[this.#outside.claim(id, queue.length) ?? -1];
  }

  /** A place in the lounge. When it is full, whoever has been there the longest goes home. */
  #spotInLounge(id: string, insist: boolean): Seat | Spot | undefined {
    const spots = [...this.layout.lounge.seats, ...this.layout.lounge.standing];
    let place = this.#lounge.claim(id, spots.length);
    if (place === undefined && insist) {
      const veteran = this.#lounge.first();
      if (veteran !== undefined) {
        this.#sentHome.add(veteran);
        this.#lounge.leave(veteran);
        place = this.#lounge.claim(id, spots.length);
      }
    }
    return spots[place ?? -1];
  }

  /** Their desk. The office grows when there are none left. */
  #deskOf(id: string): Seat {
    const place = this.#desks.claim(id, Number.POSITIVE_INFINITY) ?? 0;
    if (place >= this.layout.desks.length) {
      this.layout = planOffice(place + 1);
      this.floor = new Floor(this.layout.floor, this.layout.obstacles);
      this.#announceChange();
    }
    return (this.layout.desks[place] ?? this.layout.ceo).seat;
  }

  #announceChange(): void {
    this.version += 1;
    for (const listener of this.#listeners) listener();
  }
}

function remove<T>(list: T[], item: T): void {
  const at = list.indexOf(item);
  if (at !== -1) list.splice(at, 1);
}

/** Numbered places that people take and leave. */
class Places {
  readonly #taken = new Map<string, number>();

  get size(): number {
    return this.#taken.size;
  }

  /** Gives back the place somebody has or, if they have none, the first that is free. */
  claim(id: string, places: number): number | undefined {
    const own = this.#taken.get(id);
    if (own !== undefined) return own;
    const taken = new Set(this.#taken.values());
    let place = 0;
    while (taken.has(place)) place++;
    if (place >= places) return undefined;
    this.#taken.set(id, place);
    return place;
  }

  of(id: string): number | undefined {
    return this.#taken.get(id);
  }

  at(place: number): string | undefined {
    for (const [id, taken] of this.#taken) if (taken === place) return id;
    return undefined;
  }

  /** Whoever has been here the longest. */
  first(): string | undefined {
    return this.#taken.keys().next().value;
  }

  leave(id: string): void {
    this.#taken.delete(id);
  }

  clear(): void {
    this.#taken.clear();
  }
}

/** Everybody who works or has worked in an office, by employee number. */
export function staffOf(state: WorkshopState, office: Office): Agent[] {
  return Object.values(state.agents)
    .filter((agent) => agent.officeId === office.id)
    .sort((a, b) => a.number - b.number);
}

const DESK_WORK: Record<Activity["kind"], PoseName> = {
  think: "think",
  read: "read",
  search: "read",
  web: "read",
  write: "type",
  run: "type",
  delegate: "talkSeated",
  tool: "type",
  say: "think",
};

/** What the work looks like from the outside. */
export function poseAtDesk({ status, activity }: Agent): PoseName {
  if (status === "waiting") return "ask";
  if (status === "working") return activity ? DESK_WORK[activity.kind] : "think";
  return "sit";
}
