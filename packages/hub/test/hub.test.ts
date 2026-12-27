import type { FactoryEvent } from "@agent-factory/protocol";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type Change, Hub, type HubOptions } from "../src/hub.ts";

const open: FactoryEvent = {
  type: "office.opened",
  office: { id: "o1", title: "Launch the website", source: "test" },
  ceo: { id: "ceo" },
};
const hire: FactoryEvent = {
  type: "agent.hired",
  officeId: "o1",
  agent: { id: "a", name: "Landing page" },
};
const work = (id = "r1") => ({ id, agentId: "a", outcome: "success" as const, summary: "Done" });

function openHub(options: HubOptions = {}) {
  const hub = new Hub(options);
  hub.publish(open);
  hub.publish(hire);
  return hub;
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test("tells listeners about changes, and only about changes", () => {
  const hub = openHub();
  const seen: Change[] = [];
  const stop = hub.subscribe((change) => seen.push(change));
  expect(hub.publish(hire)).toBe(false);
  expect(hub.publish({ type: "ceo.prompted", officeId: "o1", text: "Hi" })).toBe(true);
  stop();
  hub.publish({ type: "office.closed", officeId: "o1" });
  expect(seen).toHaveLength(1);
  expect(seen[0]).toMatchObject({ envelope: { seq: 3, event: { type: "ceo.prompted" } } });
});

describe("an agent that can wait", () => {
  test("waits for you and carries on with your notes", async () => {
    const hub = openHub();
    hub.enter();
    const answer = hub.handIn("o1", work());
    expect(hub.state.reports.r1?.holdUntil).toBeGreaterThan(Date.now());

    await hub.review("r1", { verdict: "changes_requested", feedback: " Use purple " });
    expect(await answer).toEqual({ verdict: "changes_requested", feedback: "Use purple" });
    expect(hub.state.reports.r1).toMatchObject({ delivery: "agent", feedback: "Use purple" });
    expect(hub.state.agents.a?.status).toBe("working");
  });

  test("does not wait when nobody is watching", async () => {
    const hub = openHub();
    expect(await hub.handIn("o1", work())).toBeNull();
    expect(hub.state.reports.r1).toMatchObject({ status: "pending", holdUntil: null });
  });

  test("does not wait forever, and the report stays open", async () => {
    const hub = openHub({ holdMs: 5000 });
    hub.enter();
    const answer = hub.handIn("o1", work());
    await vi.advanceTimersByTimeAsync(5000);
    expect(await answer).toBeNull();
    expect(hub.state.reports.r1).toMatchObject({ status: "pending", holdUntil: null });
  });

  test("survives a page reload, but not closing the window", async () => {
    const hub = openHub({ graceMs: 1000 });
    const answer = vi.fn();
    const leave = hub.enter();
    hub.handIn("o1", work()).then(answer);

    leave();
    await vi.advanceTimersByTimeAsync(500);
    const leaveAgain = hub.enter();
    await vi.advanceTimersByTimeAsync(5000);
    expect(answer).not.toHaveBeenCalled();

    leaveAgain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(answer).toHaveBeenCalledWith(null);
  });

  test("stops waiting when it is cancelled", async () => {
    const hub = openHub();
    hub.enter();
    const cancel = new AbortController();
    const answer = hub.handIn("o1", work(), { signal: cancel.signal });
    cancel.abort();
    expect(await answer).toBeNull();
  });
});

describe("an agent that cannot wait", () => {
  test("gets your notes through its courier", async () => {
    const hub = openHub();
    const courier = vi.fn(async () => "ceo" as const);
    hub.addCourier("test", courier);
    await hub.handIn("o1", work());
    const report = await hub.review("r1", { verdict: "changes_requested", feedback: "Shorter" });
    expect(courier).toHaveBeenCalledWith(expect.objectContaining({ feedback: "Shorter" }));
    expect(report).toMatchObject({ status: "changes_requested", delivery: "ceo" });
  });

  test("keeps the report open when the notes could not be delivered", async () => {
    const hub = openHub();
    hub.addCourier("test", async () => {
      throw new Error("T3 is not running.");
    });
    await hub.handIn("o1", work());
    const review = () => hub.review("r1", { verdict: "changes_requested", feedback: "Shorter" });
    await expect(review()).rejects.toThrow("T3 is not running.");
    expect(hub.state.reports.r1?.status).toBe("pending");
  });

  test("is not bothered when you approve", async () => {
    const hub = openHub();
    const courier = vi.fn(async () => "ceo" as const);
    hub.addCourier("test", courier);
    await hub.handIn("o1", work());
    await hub.review("r1", { verdict: "approved" });
    expect(courier).not.toHaveBeenCalled();
  });
});

describe("reviews", () => {
  test("happen once", async () => {
    const hub = openHub();
    await hub.handIn("o1", work());
    await hub.review("r1", { verdict: "approved" });
    await expect(hub.review("r1", { verdict: "approved" })).rejects.toMatchObject({
      reason: "settled",
    });
    await expect(hub.review("nope", { verdict: "approved" })).rejects.toMatchObject({
      reason: "unknown",
    });
  });

  test("can be left to the CEO, which also clears the ones that were waiting", async () => {
    const hub = openHub();
    hub.enter();
    const answer = hub.handIn("o1", work());
    hub.configure({ review: "ceo" });
    expect(await answer).toMatchObject({ verdict: "approved" });
    expect(hub.state.reports.r1).toMatchObject({ status: "approved", reviewedBy: "ceo" });

    hub.publish(hire);
    expect(await hub.handIn("o1", work("r2"))).toBeNull();
    expect(hub.state.reports.r2?.status).toBe("approved");
  });
});

test("picks up where it left off, without holding anybody", () => {
  const before = openHub();
  before.enter();
  void before.handIn("o1", work());
  const after = new Hub({ saved: structuredClone(before.save()) });
  expect(after.state.agents.a?.status).toBe("reporting");
  expect(after.state.reports.r1).toMatchObject({ status: "pending", holdUntil: null });
});
