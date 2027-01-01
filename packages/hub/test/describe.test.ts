import { expect, test } from "vitest";
import { describeCommand, describeTool, describeWords } from "../src/connectors/describe.ts";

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
  expect(describeTool(tool, input)).toMatchObject({ kind, label });
});

test("long commands are cut, and stay on one line", () => {
  const { label } = describeCommand(`echo ${"a".repeat(300)}\nrm x`);
  expect(label.length).toBeLessThanOrEqual(90);
  expect(label).not.toContain("\n");
});

test.each([
  ["Read", { file_path: "/a/b/server.ts" }, "/a/b/server.ts"],
  ["Bash", { command: "cd web && npm test" }, "cd web && npm test"],
  ["Bash", { command: "npm test" }, undefined],
  ["Bash", { command: "npm test", description: "Run the tests" }, "npm test"],
  ["Grep", { pattern: "TODO", path: "src" }, "TODO\nin src"],
  ["Grep", { pattern: "TODO" }, undefined],
  ["Agent", { description: "Fix the bug", prompt: "Find it first" }, "Find it first"],
])("the details of %s %o", (tool, input, detail) => {
  expect(describeTool(tool, input).detail).toBe(detail);
});

test("words lose their marks in the short version, and only there", () => {
  const text = "## Found it\n\nThe **cart** counts `my_total` twice.";
  expect(describeWords(text)).toEqual({
    kind: "say",
    label: "Found it The cart counts my_total twice.",
    detail: text,
  });
  expect(describeWords("Done.")).toEqual({ kind: "say", label: "Done." });
  expect(describeWords(" \n ")).toBeUndefined();
});

test("nobody has to remember a whole book", () => {
  const { detail = "" } = describeTool("Agent", { description: "Read", prompt: "a".repeat(9000) });
  expect(detail.length).toBe(1500);
  expect(detail.endsWith("…")).toBe(true);
});
