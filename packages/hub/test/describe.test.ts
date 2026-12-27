import { expect, test } from "vitest";
import { describeCommand, describeTool } from "../src/connectors/describe.ts";

test.each([
  ["Read", { file_path: "/a/b/server.ts" }, "read", "Reading server.ts"],
  ["Edit", { file_path: "C:/a/b.ts" }, "write", "Editing b.ts"],
  ["Grep", { pattern: "TODO" }, "search", "Searching for TODO"],
  ["Bash", { command: "cd web && npm test" }, "run", "Running npm test"],
  ["Bash", { command: "npm test", description: "Run the tests" }, "run", "Run the tests"],
  ["WebFetch", { url: "https://www.example.com/a" }, "web", "Reading example.com"],
  ["Agent", { description: "Fix the bug" }, "delegate", "Hiring: Fix the bug"],
  ["mcp__linear__create_issue", {}, "tool", "Create issue (Linear)"],
  ["SomethingNew", {}, "tool", "Using SomethingNew"],
  [
    "apply_patch",
    { command: "*** Begin Patch\n*** Update File: src/a.ts\n*** Add File: src/b.ts\n" },
    "write",
    "Editing a.ts and 1 more",
  ],
])("%s %o", (tool, input, kind, label) => {
  expect(describeTool(tool, input)).toEqual({ kind, label });
});

test("long commands are cut, and stay on one line", () => {
  const { label } = describeCommand(`echo ${"a".repeat(300)}\nrm x`);
  expect(label.length).toBeLessThanOrEqual(90);
  expect(label).not.toContain("\n");
});
