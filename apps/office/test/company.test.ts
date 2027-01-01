import type { Verdict, WorkshopEvent } from "@obradoiro/protocol";
import { emptyWorkshop, latestReport, reduce, type WorkshopState } from "@obradoiro/protocol/state";
import { describe, expect, test } from "vitest";
import { Company } from "../src/sim/company.ts";
import type { Point } from "../src/sim/layout.ts";
import type { Person } from "../src/sim/person.ts";

const officeId = "office";
const FRAME = 1 / 30;

const opened: WorkshopEvent = {
  type: "office.opened",
  office: { id: officeId, title: "Office", source: "test" },
  ceo: { id: "ceo" },
};
const hired = (id: string): WorkshopEvent => ({
  type: "agent.hired",
  officeId,
  agent: { id, name: `Task ${id}` },
});
const does = (agentId: string, kind: "write" | "read" | "think"): WorkshopEvent => ({
  type: "agent.activity",
  officeId,
  agentId,
  activity: { kind, label: "Something" },
});
const turned = (agentId: string, status: "waiting" | "stopped" | "working"): WorkshopEvent => ({
  type: "agent.status",
  officeId,
  agentId,
  status,
});
const reported = (agentId: string, round = 1): WorkshopEvent => ({
  type: "report.submitted",
  officeId,
  report: { id: `${agentId}-${round}`, agentId, outcome: "success", summary: "Done." },
});
const reviewed = (
  reportId: string,
  verdict: Verdict = "approved",
  delivery: "agent" | "none" = "none",
): WorkshopEvent => ({
  type: "report.reviewed",
  officeId,
  reportId,
  verdict,
  delivery,
  by: "you",
});

/** An office with its clock, to make things happen in it. */
class World {
  state: WorkshopState = emptyWorkshop();
  now = 1_000_000;
  readonly company: Company;

  constructor(...events: WorkshopEvent[]) {
    this.#apply(events);
    this.company = new Company(this.state, officeId, () => this.now);
  }

  #apply(events: WorkshopEvent[]): void {
    for (const event of events) this.state = reduce(this.state, { at: ++this.now, event });
  }

  happens(...events: WorkshopEvent[]): this {
    this.#apply(events);
    this.company.sync(this.state);
    return this;
  }

  /** Lets time go by, watching every frame. Stops when `watch` returns true. */
  passes(seconds: number, watch?: () => boolean | undefined): boolean {
    for (let t = 0; t < seconds; t += FRAME) {
      this.now += FRAME * 1000;
      this.company.tick(FRAME);
      if (watch?.()) return true;
    }
    return false;
  }

  who(id: string): Person {
    const person = this.company.people.get(id);
    if (!person) throw new Error(`${id} is not in the office`);
    return person;
  }

  deskOf(id: string) {
    const { desks } = this.company.layout;
    const desk = desks.find((_, i) => this.company.deskOwner(i) === id);
    if (!desk) throw new Error(`${id} has no desk`);
    return desk;
  }

  isAtDesk(id: string): boolean {
    const person = this.company.people.get(id);
    return person?.seat != null && person.isAt(this.deskOf(id).seat);
  }

  /** Where everybody is, for when something does not add up. */
  get map(): string {
    return [...this.company.people.values()]
      .map((p) => `${p.id}: ${p.pose} at ${p.x.toFixed(1)},${p.z.toFixed(1)}`)
      .join("\n");
  }
}

const meetingRoom = ({ company }: World) => company.layout.meeting;
const isInLounge = (world: World, id: string) => {
  const { seats, standing } = world.company.layout.lounge;
  const person = world.who(id);
  return [...seats, ...standing].some((spot: Point) => person.isAt(spot));
};

describe("opening the office", () => {
  test("everybody gets a desk of their own, and the office grows", () => {
    const crew = Array.from({ length: 17 }, (_, i) => hired(`a${i}`));
    const { company } = new World(opened, ...crew);
    const seats = [...company.people.values()].map(({ seat }) => `${seat?.x},${seat?.z}`);
    expect(company.people.size).toBe(18);
    expect(new Set(seats).size).toBe(18);
    expect(company.layout.desks.length).toBeGreaterThanOrEqual(17);
  });

  test("finds everybody where the state says they are", () => {
    const world = new World(
      opened,
      ...["working", "first", "second", "done", "gone"].map(hired),
      reported("first"),
      reported("second"),
      reported("done"),
      reviewed("done-1"),
      turned("gone", "stopped"),
    );
    expect(world.isAtDesk("working")).toBe(true);
    expect(world.who("first").isAt(meetingRoom(world).guest)).toBe(true);
    expect(world.who("ceo").isAt(meetingRoom(world).ceo)).toBe(true);
    expect(world.who("second").isAt(meetingRoom(world).queue[0] ?? { x: 0, z: 0 })).toBe(true);
    expect(isInLounge(world, "done")).toBe(true);
    expect(world.company.people.has("gone")).toBe(false);
  });

  test("those who finished long ago are not hanging around", () => {
    const world = new World(opened, hired("a"), reported("a"), reviewed("a-1"));
    world.now += 60 * 60_000;
    world.company.settle();
    expect(world.company.people.has("a")).toBe(false);
  });
});

describe("a new employee", () => {
  test("comes out of the machine, sees the CEO and gets to work", () => {
    const world = new World(opened);
    world.happens(hired("a"), does("a", "write"));
    expect(world.who("a").pose).toBe("ride");

    const saw = new Set<string>();
    let briefing = false;
    const arrived = world.passes(25, () => {
      saw.add(world.who("a").pose);
      briefing ||= world.who("ceo").pose === "talkSeated" && world.who("a").pose === "stand";
      return world.isAtDesk("a") && world.who("a").pose === "type";
    });
    expect(arrived, world.map).toBe(true);
    expect([...saw]).toEqual(expect.arrayContaining(["ride", "walk", "stand", "type"]));
    expect(briefing).toBe(true);
    expect(world.company.belt).toBeGreaterThan(2);
  });

  test("shows with their body what they are doing for real", () => {
    const world = new World(opened, hired("a"));
    const poseAfter = (event: WorkshopEvent) => {
      world.happens(event).passes(0.1);
      return world.who("a").pose;
    };
    expect(poseAfter(does("a", "write"))).toBe("type");
    expect(poseAfter(does("a", "read"))).toBe("read");
    expect(poseAfter(turned("a", "waiting"))).toBe("ask");
  });

  test("a crowd comes in one by one", () => {
    const world = new World(opened);
    const crew = ["a", "b", "c", "d", "e"];
    world.happens(...crew.map(hired));
    world.passes(3, () => {
      const riding = crew
        .map((id) => world.who(id))
        .filter((p) => p.pose === "ride" && !p.isHidden);
      const places = riding.map((p) => p.x).sort((x, y) => x - y);
      for (let i = 1; i < places.length; i++) {
        expect((places[i] ?? 0) - (places[i - 1] ?? 0)).toBeGreaterThan(0.9);
      }
      return false;
    });
    expect(
      world.passes(45, () => crew.every((id) => world.isAtDesk(id))),
      world.map,
    ).toBe(true);
  });
});

describe("finished work", () => {
  const meeting = () => {
    const world = new World(opened, hired("a"));
    world.happens(reported("a"));
    const { guest, ceo } = meetingRoom(world);
    const met = world.passes(
      40,
      () => world.who("a").isAt(guest) && world.who("ceo").isAt(ceo) && !!world.who("a").seat,
    );
    expect(met, world.map).toBe(true);
    return world;
  };

  test("is announced to the CEO and presented in the meeting room", () => {
    const world = new World(opened, hired("a"));
    world.happens(reported("a"));
    const told = world.passes(20, () => world.who("a").speech?.text === "It's done!");
    expect(told).toBe(true);
    expect(world.who("a").carrying).toBe("paper");
    const presented = world.passes(20, () => world.who("a").pose === "talkSeated");
    expect(presented, world.map).toBe(true);
    expect(world.who("ceo").pose).toBe("listen");
  });

  test("waits for you as long as it takes", () => {
    const world = meeting();
    let raised = false;
    world.passes(120, () => {
      raised ||= world.who("ceo").pose === "ask";
      return false;
    });
    expect(world.company.meeting?.stage).toBe("review");
    expect(world.who("a").isAt(meetingRoom(world).guest)).toBe(true);
    expect(raised).toBe(true);
  });

  test("once approved, earns a break while the CEO goes back to the desk", () => {
    const world = meeting();
    world.happens(reviewed("a-1"));
    expect(world.passes(8, () => world.who("a").pose === "cheer")).toBe(true);
    const settled = world.passes(
      30,
      () => isInLounge(world, "a") && world.who("ceo").isAt(world.company.layout.ceo.seat),
    );
    expect(settled, world.map).toBe(true);
    expect(world.company.meeting).toBeNull();
    // Nobody stays on the sofa for ever.
    expect(
      world.passes(700, () => !world.company.people.has("a")),
      world.map,
    ).toBe(true);
  });

  test("with changes, goes back to the desk and can come again", () => {
    const world = meeting();
    world.happens(reviewed("a-1", "changes_requested", "agent"));
    expect(world.passes(8, () => world.who("a").pose === "sulk")).toBe(true);
    expect(
      world.passes(30, () => world.isAtDesk("a")),
      world.map,
    ).toBe(true);
    world.happens(reported("a", 2));
    const again = world.passes(
      40,
      () => world.who("a").isAt(meetingRoom(world).guest) && world.company.meeting !== null,
    );
    expect(again, world.map).toBe(true);
    expect(latestReport(world.state, "a")?.id).toBe("a-2");
  });

  test("that the CEO settles alone still gets its meeting", () => {
    const world = new World(opened, hired("a"));
    world.happens(reported("a"), reviewed("a-1"));
    expect(
      world.passes(30, () => world.who("a").pose === "talkSeated"),
      world.map,
    ).toBe(true);
    expect(
      world.passes(30, () => isInLounge(world, "a")),
      world.map,
    ).toBe(true);
  });

  test("is dropped when somebody is needed back at work before the verdict", () => {
    const world = meeting();
    world.happens(turned("a", "working"));
    const back = world.passes(
      30,
      () => world.isAtDesk("a") && world.who("ceo").isAt(world.company.layout.ceo.seat),
    );
    expect(back, world.map).toBe(true);
    expect(world.company.meeting).toBeNull();
  });

  test("of several people at once goes one at a time", () => {
    const crew = ["a", "b", "c", "d", "e", "f", "g"];
    const world = new World(opened, ...crew.map(hired));
    world.happens(...crew.map((id) => reported(id)));
    world.passes(45);
    const { guest, queue } = meetingRoom(world);
    const isIn = (spots: Point[]) =>
      crew.filter((id) => spots.some((spot) => world.who(id).isAt(spot)));
    expect(isIn([guest]), world.map).toHaveLength(1);
    expect(isIn(queue), world.map).toHaveLength(4);
    // Those who do not fit outside wait at their desk with a hand up.
    const others = crew.filter((id) => world.isAtDesk(id));
    expect(others, world.map).toHaveLength(2);
    expect(others.map((id) => world.who(id).pose)).toEqual(["ask", "ask"]);

    // Reviewed from the list, in no particular order.
    for (const id of ["g", "c", "a", "f", "b", "e", "d"]) {
      world.happens(reviewed(`${id}-1`)).passes(1.5);
    }
    const over = world.passes(90, () => crew.every((id) => isInLounge(world, id)));
    expect(over, world.map).toBe(true);
    expect(world.passes(20, () => world.who("ceo").isAt(world.company.layout.ceo.seat))).toBe(true);
  });
});

describe("leaving", () => {
  test("whoever is stopped goes out through the door, and leaves the desk free", () => {
    const world = new World(opened, hired("a"), hired("b"));
    const { seat } = world.deskOf("a");
    world.happens(turned("a", "stopped"));
    expect(
      world.passes(30, () => !world.company.people.has("a")),
      world.map,
    ).toBe(true);
    world.happens(hired("c"));
    expect(world.passes(30, () => world.isAtDesk("c"))).toBe(true);
    expect(world.who("c").isAt(seat)).toBe(true);
  });

  test("whoever is let go packs their things first, wherever they are", () => {
    const world = new World(opened, hired("a"), hired("b"), reported("b"));
    world.passes(5);
    world.happens(
      { type: "agent.dismissed", officeId, agentId: "a" },
      { type: "agent.dismissed", officeId, agentId: "b" },
    );
    const withBox = new Set<string>();
    const areGone = world.passes(60, () => {
      for (const { id, carrying } of world.company.people.values()) {
        if (carrying === "box") withBox.add(id);
      }
      return world.company.people.size === 1;
    });
    expect(areGone, world.map).toBe(true);
    expect([...withBox].sort()).toEqual(["a", "b"]);
    world.passes(20);
    expect(world.company.meeting).toBeNull();

    world.happens(hired("a"));
    expect(world.passes(40, () => world.isAtDesk("a") && !world.who("a").carrying)).toBe(true);
  });

  test("whoever is called back comes in through the door", () => {
    const world = new World(opened, hired("a"), turned("a", "stopped"));
    expect(world.company.people.has("a")).toBe(false);
    world.happens(hired("a"));
    expect(world.who("a").isAt(world.company.layout.exit.outside)).toBe(true);
    expect(
      world.passes(30, () => world.isAtDesk("a")),
      world.map,
    ).toBe(true);
  });
});

test("is lively while somebody is on the move, and not once they are all in place", () => {
  const world = new World(opened, hired("a"));
  world.happens(does("a", "write")).passes(2);
  expect(world.company.isLively).toBe(false);
  world.happens(hired("b")).passes(3, () => {
    expect(world.company.isLively, world.map).toBe(true);
    return false;
  });
  world.passes(30);
  expect(world.isAtDesk("b")).toBe(true);
  expect(world.company.isLively).toBe(false);
});

test("nobody walks through the furniture", () => {
  const crew = ["a", "b", "c", "d", "e", "f"];
  const world = new World(opened);
  const { belt, exit } = world.company.layout;
  const watch = () => {
    for (const person of world.company.people.values()) {
      if (person.pose !== "walk" || person.y > 0) continue;
      const isAtTheDoor = person.x < exit.inside.x + 0.05;
      const isLeavingTheBelt = person.x < belt.off.x + 0.05 && person.z === belt.off.z;
      if (isAtTheDoor || isLeavingTheBelt) continue;
      expect(world.company.floor.isFree(person), world.map).toBe(true);
    }
    return false;
  };
  world.happens(...crew.map(hired)).passes(30, watch);
  world.happens(...crew.map((id) => reported(id))).passes(30, watch);
  for (const id of crew) world.happens(reviewed(`${id}-1`)).passes(5, watch);
  world.passes(60, watch);
});

/** A small generator, so a failure can be repeated. */
function dice(seed: number): () => number {
  let n = seed;
  return () => {
    n = (n * 1664525 + 1013904223) % 4294967296;
    return n / 4294967296;
  };
}

test.each(Array.from({ length: 40 }, (_, seed) => seed))(
  "ends up right whatever happens (%i)",
  (seed) => {
    const roll = dice(seed + 1);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(roll() * list.length)] as T;
    const world = new World(opened);
    const crew: string[] = [];

    for (let i = 0; i < 45; i++) {
      const id = crew.length ? pick(crew) : "";
      const report = latestReport(world.state, id);
      const round = (report?.round ?? 0) + 1;
      const events: (() => WorkshopEvent | WorkshopEvent[])[] = [
        () => {
          crew.push(`p${crew.length}`);
          return hired(`p${crew.length - 1}`);
        },
        () => does(id, pick(["write", "read", "think"] as const)),
        () => turned(id, pick(["waiting", "working", "stopped"] as const)),
        () => reported(id, round),
        () => [reported(id, round), reviewed(`${id}-${round}`)],
        () => reviewed(`${id}-${round - 1}`),
        () => reviewed(`${id}-${round - 1}`, "changes_requested", "agent"),
        () => reviewed(`${id}-${round - 1}`, "changes_requested"),
        () => hired(id || "p0"),
      ];
      world.happens(...[pick(id ? events : events.slice(0, 1))()].flat());
      world.passes(roll() < 0.3 ? 0.05 : roll() * 6);
    }
    world.passes(150);

    const seats = [...world.company.people.values()].map(
      (p) => `${p.x.toFixed(2)},${p.z.toFixed(2)}`,
    );
    expect(new Set(seats).size, world.map).toBe(seats.length);

    const waiting = [];
    for (const agent of world.company.staff().slice(1)) {
      const person = world.company.people.get(agent.id);
      const what = `${agent.id} is ${agent.status}\n${world.map}`;
      if (agent.status === "working" || agent.status === "waiting") {
        expect(world.isAtDesk(agent.id), what).toBe(true);
      } else if (agent.status === "reporting") {
        waiting.push(agent.id);
        expect(person?.seat, what).toBeTruthy();
      } else if (agent.status === "done") {
        expect(person === undefined || isInLounge(world, agent.id), what).toBe(true);
      } else {
        expect(person, what).toBeUndefined();
      }
    }
    const atTheTable = waiting.filter((id) => world.who(id).isAt(meetingRoom(world).guest));
    expect(atTheTable, world.map).toHaveLength(waiting.length ? 1 : 0);
    expect(world.company.meeting?.guestId).toBe(atTheTable[0]);
  },
);
