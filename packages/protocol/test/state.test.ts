import { describe, expect, test } from "vitest";
import {
  type ActivityKind,
  emptyWorkshop,
  latestReport,
  type PlanStep,
  reduce,
  teamOf,
  type WorkshopEvent,
  workshopEvent,
} from "../src/index.ts";

const open: WorkshopEvent = {
  type: "office.opened",
  office: { id: "o1", title: "Launch the website", source: "test" },
  ceo: { id: "ceo", provider: "claude" },
};
const hire = (id: string, extra: object = {}): WorkshopEvent => ({
  type: "agent.hired",
  officeId: "o1",
  agent: { id, name: `Task ${id}`, ...extra },
});
const report = (id: string, agentId: string, extra: object = {}): WorkshopEvent => ({
  type: "report.submitted",
  officeId: "o1",
  report: { id, agentId, outcome: "success", summary: "All done", ...extra },
});
const reviewed = (reportId: string, extra: object): WorkshopEvent =>
  ({ type: "report.reviewed", officeId: "o1", reportId, by: "you", ...extra }) as WorkshopEvent;

/** Plays events one second apart. */
const play = (...events: WorkshopEvent[]) =>
  events.reduce((state, event, i) => reduce(state, { at: (i + 1) * 1000, event }), emptyWorkshop());

describe("opening an office", () => {
  test("puts an idle CEO in it", () => {
    const state = play(open);
    expect(state.offices.o1).toMatchObject({ ceoId: "ceo", hires: 0, openedAt: 1000 });
    expect(state.agents.ceo).toMatchObject({ number: 0, managerId: null, status: "idle" });
  });

  test("twice keeps the people and takes the new title", () => {
    const again = { ...open, office: { ...open.office, title: "Relaunch" } } as WorkshopEvent;
    const state = play(open, hire("a"), again);
    expect(state.offices.o1?.title).toBe("Relaunch");
    expect(state.agents.a?.status).toBe("working");
  });

  test("and closing it takes everyone with it, but nobody from other offices", () => {
    const other: WorkshopEvent = {
      type: "office.opened",
      office: { id: "o2", title: "Other", source: "test" },
      ceo: { id: "ceo2" },
    };
    const state = play(open, other, hire("a"), report("r", "a"), {
      type: "office.closed",
      officeId: "o1",
    });
    expect(Object.keys(state.offices)).toEqual(["o2"]);
    expect(Object.keys(state.agents)).toEqual(["ceo2"]);
    expect(state.reports).toEqual({});
  });
});

describe("the CEO", () => {
  test("gets to work when you send a prompt", () => {
    const state = play(open, { type: "ceo.prompted", officeId: "o1", text: "Ship it" });
    expect(state.agents.ceo).toMatchObject({
      status: "working",
      lastPrompt: { text: "Ship it", at: 2000 },
    });
  });

  test("is remembered for its last answer, until you say something else", () => {
    const say = (text: string): WorkshopEvent => ({ type: "ceo.prompted", officeId: "o1", text });
    const answer = (text: string): WorkshopEvent => ({
      type: "ceo.answered",
      officeId: "o1",
      text,
    });
    const state = play(open, say("How is it going?"), answer("Well."));
    expect(state.agents.ceo?.lastAnswer).toEqual({ text: "Well.", at: 3000 });
    const late = { at: 1500, event: answer("Hello.") };
    expect(reduce(state, late)).toBe(state);
    expect(play(open, say("A"), answer("B"), say("C")).agents.ceo?.lastAnswer).toBeUndefined();
  });
});

describe("hiring", () => {
  test("numbers people in order and has them report to the CEO by default", () => {
    const state = play(
      open,
      hire("a"),
      hire("b", { managerId: "a" }),
      hire("c", { managerId: "x" }),
    );
    expect([state.agents.a, state.agents.b, state.agents.c].map((x) => x?.number)).toEqual([
      1, 2, 3,
    ]);
    expect([state.agents.a, state.agents.b, state.agents.c].map((x) => x?.managerId)).toEqual([
      "ceo",
      "a",
      "ceo",
    ]);
  });

  test("somebody who had finished puts them back to work with the same number", () => {
    const state = play(
      open,
      hire("a"),
      report("r", "a"),
      reviewed("r", { verdict: "approved" }),
      hire("a"),
    );
    expect(state.agents.a).toMatchObject({ number: 1, status: "working", finishedAt: null });
    expect(state.offices.o1?.hires).toBe(1);
  });

  test("into an office that does not exist changes nothing", () => {
    const state = emptyWorkshop();
    expect(reduce(state, { at: 1, event: hire("a") })).toBe(state);
  });
});

describe("activity", () => {
  const doing = (kind: ActivityKind, label: string, extra: object = {}): WorkshopEvent => ({
    type: "agent.activity",
    officeId: "o1",
    agentId: "a",
    activity: { kind, label, ...extra },
  });
  const planned = (...statuses: PlanStep["status"][]): WorkshopEvent => ({
    type: "agent.planned",
    officeId: "o1",
    agentId: "a",
    plan: statuses.map((status, i) => ({ text: `Step ${i + 1}`, status })),
  });

  test("is remembered in order, with the words in between", () => {
    const state = play(
      open,
      hire("a"),
      doing("think", "Thinking"),
      doing("read", "Reading a.ts", { detail: "/src/a.ts" }),
      doing("say", "It is a typo."),
      doing("think", "Should I look further?", { detail: "Should I look further? No." }),
    );
    expect(state.agents.a?.log).toEqual([
      { kind: "read", label: "Reading a.ts", detail: "/src/a.ts", at: 4000 },
      { kind: "say", label: "It is a typo.", at: 5000 },
      {
        kind: "think",
        label: "Should I look further?",
        detail: "Should I look further? No.",
        at: 6000,
      },
    ]);
    expect(state.agents.a?.steps).toBe(1);
  });

  test("can be told again when there is something new about it", () => {
    const before = play(
      open,
      hire("a"),
      doing("run", "Running npm test", { id: "1" }),
      doing("say", "Let me", { id: "2" }),
    );
    const failed = { at: 9000, event: doing("run", "Running npm test", { id: "1", failed: true }) };
    const state = reduce(before, failed);
    expect(state.agents.a).toMatchObject({
      steps: 1,
      activity: { label: "Let me" },
      log: [{ id: "1", failed: true, at: 3000 }, { id: "2" }],
    });
    expect(reduce(state, failed)).toBe(state);
    const more = reduce(state, { at: 9000, event: doing("say", "Let me see", { id: "2" }) });
    expect(more.agents.a?.activity?.label).toBe("Let me see");
    expect(more.agents.a?.log).toHaveLength(2);
  });

  test("is not remembered for ever", () => {
    const many = Array.from({ length: 200 }, (_, i) => doing("read", `Reading ${i}`));
    const { a } = play(open, hire("a"), ...many).agents;
    expect(a?.steps).toBe(200);
    expect(a?.log).toHaveLength(80);
    expect(a?.log?.at(-1)?.label).toBe("Reading 199");
  });

  test("goes with a plan, until the plan is done and there is something else to do", () => {
    const halfway = play(open, hire("a"), planned("done", "active"));
    expect(halfway.agents.a?.plan?.map(({ status }) => status)).toEqual(["done", "active"]);
    expect(reduce(halfway, { at: 9000, event: planned("done", "active") })).toBe(halfway);
    const back = (...plan: PlanStep["status"][]) =>
      play(open, hire("a"), planned(...plan), report("r", "a"), hire("a")).agents.a?.plan;
    expect(back("done", "active")).toHaveLength(2);
    expect(back("done", "done")).toBeUndefined();
  });

  test("counts steps, but not thinking", () => {
    const state = play(open, hire("a"), doing("read", "Reading a.ts"), doing("think", "Thinking"));
    expect(state.agents.a).toMatchObject({ steps: 1, activity: { kind: "think" } });
  });

  test("that arrives late does not pull somebody out of a meeting", () => {
    const state = play(open, hire("a"), report("r", "a"), doing("read", "Reading a.ts"));
    expect(state.agents.a).toMatchObject({ status: "reporting", activity: null });
  });

  test("means the agent got its answer", () => {
    const state = play(
      open,
      hire("a"),
      { type: "agent.status", officeId: "o1", agentId: "a", status: "waiting" },
      doing("read", "Reading a.ts"),
    );
    expect(state.agents.a?.status).toBe("working");
  });
});

describe("reports", () => {
  test("wait for a verdict", () => {
    const state = play(open, hire("a"), report("r", "a", { holdUntil: 9000 }));
    expect(state.reports.r).toMatchObject({ status: "pending", round: 1, holdUntil: 9000 });
    expect(state.agents.a?.status).toBe("reporting");
  });

  test("approved ones end the job", () => {
    const state = play(open, hire("a"), report("r", "a"), reviewed("r", { verdict: "approved" }));
    expect(state.reports.r).toMatchObject({ status: "approved", reviewedAt: 4000 });
    expect(state.agents.a).toMatchObject({ status: "done", finishedAt: 3000 });
  });

  test("sent back to the agent put it to work again, and the next one is round two", () => {
    const changes = reviewed("r", {
      verdict: "changes_requested",
      feedback: "Use purple",
      delivery: "agent",
    });
    const back = play(open, hire("a"), report("r", "a"), changes);
    expect(back.agents.a?.status).toBe("working");
    const again = reduce(back, { at: 9000, event: report("r2", "a") });
    expect(latestReport(again, "a")).toMatchObject({ id: "r2", round: 2 });
  });

  test("sent to the CEO leave the employee free", () => {
    const changes = reviewed("r", { verdict: "changes_requested", delivery: "ceo" });
    expect(play(open, hire("a"), report("r", "a"), changes).agents.a?.status).toBe("done");
  });

  test("are superseded by a newer one that arrives before the verdict", () => {
    const state = play(open, hire("a"), report("r1", "a"), hire("a"), report("r2", "a"));
    expect(state.reports.r1?.status).toBe("superseded");
    expect(latestReport(state, "a")).toMatchObject({ id: "r2", status: "pending", round: 2 });
  });

  test("get one verdict only", () => {
    const state = play(open, hire("a"), report("r", "a"), reviewed("r", { verdict: "approved" }));
    const late = reviewed("r", { verdict: "changes_requested", delivery: "agent" });
    expect(reduce(state, { at: 9000, event: late })).toBe(state);
  });

  test("of a failure end as failed", () => {
    const state = play(
      open,
      hire("a"),
      report("r", "a", { outcome: "failure" }),
      reviewed("r", { verdict: "approved" }),
    );
    expect(state.agents.a?.status).toBe("failed");
  });

  test("the CEO does not hand any in", () => {
    const state = play(open);
    expect(reduce(state, { at: 5, event: report("r", "ceo") })).toBe(state);
  });
});

describe("letting somebody go", () => {
  const dismiss = (agentId: string): WorkshopEvent => ({
    type: "agent.dismissed",
    officeId: "o1",
    agentId,
  });
  const state = play(open, hire("a", { brief: "Look" }), report("r", "a"), dismiss("a"));

  test("leaves nothing of theirs behind", () => {
    expect(state.agents.a).toMatchObject({ number: 1, status: "dismissed", finishedAt: 4000 });
    expect(state.agents.a).not.toHaveProperty("brief");
    expect(state.reports).toEqual({});
  });

  test("means that whatever else they do is ignored", () => {
    for (const event of [
      { type: "agent.status", officeId: "o1", agentId: "a", status: "working" },
      {
        type: "agent.activity",
        officeId: "o1",
        agentId: "a",
        activity: { kind: "run", label: "Running" },
      },
      { type: "agent.planned", officeId: "o1", agentId: "a", plan: [] },
      report("r2", "a"),
      dismiss("a"),
    ] as WorkshopEvent[]) {
      expect(reduce(state, { at: 9000, event })).toBe(state);
    }
  });

  test("can be taken back by hiring them again", () => {
    const event = hire("a", { brief: "Look again" });
    const { agents } = reduce(state, { at: 9000, event });
    expect(agents.a).toMatchObject({ number: 1, status: "working", brief: "Look again" });
  });

  test("is not for the CEO", () => {
    expect(reduce(state, { at: 9000, event: dismiss("ceo") })).toBe(state);
  });
});

test("everybody who works for somebody is their team", () => {
  const state = play(open, hire("a"), hire("b", { managerId: "a" }), hire("c", { managerId: "b" }));
  expect(teamOf(state, "a").map(({ id }) => id)).toEqual(["b", "c"]);
  expect(teamOf(state, "ceo")).toHaveLength(3);
});

test("events from outside are checked", () => {
  expect(workshopEvent.safeParse(hire("a")).success).toBe(true);
  expect(workshopEvent.safeParse({ type: "agent.hired", officeId: "o1" }).success).toBe(false);
  expect(workshopEvent.safeParse({ type: "agent.fired", officeId: "o1" }).success).toBe(false);
});
