import type { WorkshopEvent } from "@obradoiro/protocol";
import { emptyWorkshop, reduce } from "@obradoiro/protocol/state";
import { expect, test } from "vitest";
import { currentOffice, waitingReports } from "../src/offices.ts";

const opened = (id: string): WorkshopEvent => ({
  type: "office.opened",
  office: { id, title: id, source: "test" },
  ceo: { id: `${id}-ceo` },
});
const hired = (officeId: string, id: string): WorkshopEvent => ({
  type: "agent.hired",
  officeId,
  agent: { id, name: id },
});
const reported = (officeId: string, agentId: string): WorkshopEvent => ({
  type: "report.submitted",
  officeId,
  report: { id: `r-${agentId}`, agentId, outcome: "success", summary: "Done" },
});
const after = (...events: WorkshopEvent[]) =>
  events.reduce((state, event, i) => reduce(state, { at: i + 1, event }), emptyWorkshop());

test("shows the office with something to read first, then the busy one, then the last", () => {
  const quiet = after(opened("a"), opened("b"));
  expect(currentOffice(quiet, null)?.id).toBe("b");
  const busy = after(opened("a"), hired("a", "x"), opened("b"));
  expect(currentOffice(busy, null)?.id).toBe("a");
  const waiting = after(
    opened("b"),
    hired("b", "y"),
    reported("b", "y"),
    opened("a"),
    hired("a", "x"),
  );
  expect(currentOffice(waiting, null)?.id).toBe("b");
});

test("stays in your office while it is open", () => {
  const state = after(opened("a"), opened("b"), hired("b", "y"));
  expect(currentOffice(state, "a")?.id).toBe("a");
  expect(currentOffice(state, "gone")?.id).toBe("b");
  expect(currentOffice(emptyWorkshop(), "a")).toBeUndefined();
});

test("the reports that wait for you come in the order they were handed in", () => {
  const state = after(
    opened("a"),
    hired("a", "x"),
    hired("a", "y"),
    hired("a", "z"),
    reported("a", "y"),
    reported("a", "x"),
    reported("a", "z"),
    { type: "report.reviewed", officeId: "a", reportId: "r-y", verdict: "approved", by: "you" },
  );
  expect(waitingReports(state).map(({ agentId }) => agentId)).toEqual(["x", "z"]);
});
