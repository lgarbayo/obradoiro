import { beforeEach, expect, test } from "vitest";
import { Planner } from "../src/connectors/plan.ts";

let planner: Planner;
beforeEach(() => {
  planner = new Planner();
});

test("a whole list at once, in the words of each tool", () => {
  const plan = [
    { text: "Read it", status: "done" },
    { text: "Fix it", status: "active" },
    { text: "Test it", status: "pending" },
  ];
  const statuses = ["completed", "in_progress", "pending"];
  const listOf = (name: string) =>
    plan.map(({ text }, i) => ({ [name]: text, status: statuses[i] }));
  expect(planner.read("a", "TodoWrite", { todos: listOf("content") })).toEqual(plan);
  expect(planner.read("a", "update_plan", { plan: listOf("step") })).toEqual(plan);
});

test("tasks that come one by one, each with its own list", () => {
  planner.read("a", "TaskCreate", { subject: "Read it" });
  planner.read("a", "TaskCreate", { subject: "Fix it" });
  planner.read("b", "TaskCreate", { subject: "Something else" });
  planner.read("a", "TaskUpdate", { taskId: "1", status: "completed" });
  expect(planner.read("a", "TaskUpdate", { taskId: "2", subject: "Fix it well" })).toEqual([
    { text: "Read it", status: "done" },
    { text: "Fix it well", status: "pending" },
  ]);
  planner.read("a", "TaskUpdate", { taskId: "1", status: "deleted" });
  // The numbers go on from where they were.
  planner.read("a", "TaskCreate", { subject: "Test it" });
  expect(planner.read("a", "TaskUpdate", { taskId: "3", status: "in_progress" })).toEqual([
    { text: "Fix it well", status: "pending" },
    { text: "Test it", status: "active" },
  ]);
});

test.each([
  ["Read", { file_path: "a" }],
  ["TaskUpdate", { taskId: "9", status: "completed" }],
  ["TaskCreate", {}],
])("%s %o is not a plan", (tool, input) => {
  expect(planner.read("a", tool, input)).toBeUndefined();
});

test("something that is not a list is an empty plan", () => {
  expect(planner.read("a", "TodoWrite", { todos: "soon" })).toEqual([]);
  expect(planner.read("a", "TodoWrite", { todos: [null, 3, { content: " " }] })).toEqual([]);
});
