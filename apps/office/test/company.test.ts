import {
  emptyFactory,
  type FactoryEvent,
  type FactoryState,
  reduce,
} from "@agent-factory/protocol";
import { expect, test } from "vitest";
import { Company } from "../src/sim/company.ts";

const officeId = "office";

const after = (events: FactoryEvent[], from: FactoryState = emptyFactory()) =>
  events.reduce((state, event, at) => reduce(state, { at, event }), from);

const open: FactoryEvent = {
  type: "office.opened",
  office: { id: officeId, title: "Office", source: "test" },
  ceo: { id: "ceo" },
};
const hire = (id: string): FactoryEvent => ({
  type: "agent.hired",
  officeId,
  agent: { id, name: `Task ${id}` },
});

test("everybody gets a desk of their own", () => {
  const crew = Array.from({ length: 17 }, (_, i) => hire(`a${i}`));
  const company = new Company(after([open, ...crew]), officeId);
  const seats = [...company.bodies.values()].map(({ seat }) => `${seat?.x},${seat?.z}`);
  expect(company.bodies.size).toBe(18);
  expect(new Set(seats).size).toBe(18);
  expect(company.layout.desks.length).toBeGreaterThanOrEqual(17);
});

test("a desk is free again once its owner has gone", () => {
  let state = after([open, hire("first"), hire("second")]);
  const company = new Company(state, officeId);
  const desk = company.owners().indexOf("first");
  state = after(
    [{ type: "agent.status", officeId, agentId: "first", status: "stopped" }, hire("third")],
    state,
  );
  company.sync(state);
  expect(company.owners()[desk]).toBe("third");
  expect(company.owners()).toContain("second");
});

test("people do with their body what they are doing for real", () => {
  let state = after([open, hire("a")]);
  const company = new Company(state, officeId);
  const poseAfter = (event: FactoryEvent) => {
    state = after([event], state);
    company.sync(state);
    company.tick(0.02);
    return company.bodies.get("a")?.pose;
  };
  const activity = (kind: "write" | "read"): FactoryEvent => ({
    type: "agent.activity",
    officeId,
    agentId: "a",
    activity: { kind, label: "Something" },
  });
  expect(poseAfter(activity("write"))).toBe("type");
  expect(poseAfter(activity("read"))).toBe("read");
  expect(poseAfter({ type: "agent.status", officeId, agentId: "a", status: "waiting" })).toBe(
    "ask",
  );
});
