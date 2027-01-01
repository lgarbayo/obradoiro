import { latestReport } from "@obradoiro/protocol";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { playDemo } from "../src/demo.ts";
import { Hub } from "../src/hub.ts";

let stop = () => {};
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

const employees = (hub: Hub) => Object.values(hub.state.agents).filter((a) => a.number > 0);
const pending = (hub: Hub) =>
  Object.values(hub.state.reports).filter(({ status }) => status === "pending");

test("the demo hires, works and waits for your verdict", async () => {
  const hub = new Hub();
  hub.enter();
  stop = playDemo(hub);
  await vi.advanceTimersByTimeAsync(80_000);
  expect(employees(hub)).toHaveLength(6);
  expect(employees(hub).every(({ status }) => status === "reporting")).toBe(true);
  expect(pending(hub).every(({ holdUntil }) => holdUntil !== null)).toBe(true);
});

test("asking for changes brings a second version", async () => {
  const hub = new Hub();
  hub.enter();
  stop = playDemo(hub);
  await vi.advanceTimersByTimeAsync(40_000);
  const [first] = pending(hub);
  if (!first) throw new Error("nobody has finished yet");
  await hub.review(first.id, { verdict: "changes_requested", feedback: "Look at phones" });
  expect(hub.state.agents[first.agentId]?.status).toBe("working");
  await vi.advanceTimersByTimeAsync(20_000);
  expect(latestReport(hub.state, first.agentId)).toMatchObject({ round: 2, status: "pending" });
});

test("with everything approved, the CEO gets the next project", async () => {
  const hub = new Hub();
  hub.configure({ review: "ceo" });
  stop = playDemo(hub);
  await vi.advanceTimersByTimeAsync(300_000);
  expect(employees(hub)).toHaveLength(6);
  // It was waiting for somebody to watch.
  hub.enter();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(employees(hub).length).toBeGreaterThan(6);
});

test("whoever is let go does not come back", async () => {
  const hub = new Hub();
  stop = playDemo(hub);
  await vi.advanceTimersByTimeAsync(10_000);
  const [first] = employees(hub);
  expect(first?.status).toBe("working");
  await hub.dismiss(first?.id ?? "");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(hub.state.agents[first?.id ?? ""]?.status).toBe("dismissed");
  expect(employees(hub)).toHaveLength(6);
});

test("you can hire somebody and talk to the CEO, even if they only pretend", async () => {
  const hub = new Hub();
  stop = playDemo(hub);
  await vi.advanceTimersByTimeAsync(10_000);
  const [officeId = ""] = Object.keys(hub.state.offices);
  const hired = (await hub.hire(officeId, { text: "Water the plants\nAll of them" })) ?? "";
  expect(hub.state.agents[hired]).toMatchObject({ name: "Water the plants", status: "working" });
  const { ceoId = "" } = hub.state.offices[officeId] ?? {};
  await hub.tell(ceoId, "How is it going?");
  expect(hub.state.agents[ceoId]?.lastPrompt?.text).toBe("How is it going?");
  await vi.advanceTimersByTimeAsync(30_000);
  expect(hub.state.agents[ceoId]?.lastAnswer?.text).toContain("made up");
  expect(latestReport(hub.state, hired)?.summary).toContain("> Water the plants\n> All of them");
});
