import { describe, expect, test } from "vitest";
import { type Point, planOffice } from "../src/sim/layout.ts";
import { Floor } from "../src/sim/nav.ts";

const placesIn = (employees: number) => {
  const plan = planOffice(employees);
  const places: Record<string, Point> = {
    "off the belt": plan.belt.off,
    "the exit": plan.exit.inside,
    "the CEO's chair": plan.ceo.seat.from,
    "the CEO at the table": plan.meeting.ceo.from,
    "the guest at the table": plan.meeting.guest.from,
  };
  plan.desks.forEach((desk, i) => {
    places[`desk ${i + 1}`] = desk.seat.from;
  });
  plan.ceo.visitors.forEach((spot, i) => {
    places[`visitor ${i + 1}`] = spot;
  });
  plan.meeting.queue.forEach((seat, i) => {
    places[`queue ${i + 1}`] = seat.from;
  });
  plan.lounge.seats.forEach((seat, i) => {
    places[`sofa ${i + 1}`] = seat.from;
  });
  plan.lounge.standing.forEach((spot, i) => {
    places[`coffee ${i + 1}`] = spot;
  });
  return { plan, places, floor: new Floor(plan.floor, plan.obstacles) };
};

/** Walks a path in small steps. */
function* walk(from: Point, path: Point[]) {
  let last = from;
  for (const corner of path) {
    const steps = Math.ceil(Math.hypot(corner.x - last.x, corner.z - last.z) / 0.05);
    for (let i = 1; i <= steps; i++) {
      yield {
        x: last.x + ((corner.x - last.x) * i) / steps,
        z: last.z + ((corner.z - last.z) * i) / steps,
      };
    }
    last = corner;
  }
}

describe.each([4, 12, 30])("an office for %i", (employees) => {
  const { plan, places, floor } = placesIn(employees);

  test("has a desk for everybody", () => {
    expect(plan.desks.length).toBeGreaterThanOrEqual(employees);
    const seats = new Set(plan.desks.map(({ seat }) => `${seat.x},${seat.z}`));
    expect(seats.size).toBe(plan.desks.length);
  });

  test("keeps every place clear of furniture", () => {
    const taken = Object.entries(places).filter(([, point]) => !floor.isFree(point));
    expect(taken.map(([name]) => name)).toEqual([]);
  });

  test("lets you walk from the belt to anywhere without going through anything", () => {
    for (const [name, place] of Object.entries(places)) {
      const steps = [...walk(plan.belt.off, floor.path(plan.belt.off, place))];
      const bumps = steps.filter((point) => !floor.isFree(point));
      expect(bumps, `on the way to ${name}`).toEqual([]);
      const end = steps.at(-1) ?? plan.belt.off;
      expect(Math.hypot(end.x - place.x, end.z - place.z), `the end of ${name}`).toBeLessThan(1e-6);
    }
  });
});

test("paths only turn when they have to", () => {
  const room = new Floor({ x0: 0, z0: 0, x1: 10, z1: 10 }, []);
  expect(room.path({ x: 1, z: 1 }, { x: 9, z: 5 })).toEqual([{ x: 9, z: 5 }]);
  const wall = new Floor({ x0: 0, z0: 0, x1: 10, z1: 10 }, [{ x0: 4, z0: 0, x1: 5, z1: 8 }]);
  const way = wall.path({ x: 1, z: 1 }, { x: 9, z: 1 });
  expect(way.length).toBeGreaterThan(1);
  expect(way.length).toBeLessThan(5);
});

test("somebody standing inside the furniture still finds the way out", () => {
  const room = new Floor({ x0: 0, z0: 0, x1: 10, z1: 10 }, [{ x0: 4, z0: 4, x1: 5, z1: 5 }]);
  const path = room.path({ x: 4.5, z: 4.5 }, { x: 9, z: 9 });
  expect(path.at(-1)).toEqual({ x: 9, z: 9 });
});
