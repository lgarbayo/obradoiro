import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { connect, disconnect, hasGuard, hooksForOneRun } from "../src/connectors/install.ts";
import { type Home, openHome } from "../src/home.ts";

let dir: string;
let home: Home;
let claudeFile: string;
const options = () => ({ dir: join(dir, "claude"), version: "2.1.400 (Claude Code)" });
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "install-"));
  home = openHome(join(dir, "home with spaces"));
  mkdirSync(join(dir, "claude"));
  mkdirSync(join(dir, "codex"));
  claudeFile = join(dir, "claude", "settings.json");
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true });
});

describe("connecting Claude Code", () => {
  const mine = {
    hooks: {
      Stop: [{ hooks: [{ type: "command", command: "say done" }] }],
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "check" }] }],
    },
    model: "opus",
  };

  test("starts a settings file, and takes it away again", () => {
    expect(connect("claude", home, options())).toEqual({ file: claudeFile, backup: undefined });
    const [stop] = read(claudeFile).hooks.Stop;
    expect(stop.hooks[0]).toMatchObject({
      args: [join(home.dir, "hook.mjs"), "claude-code", "wait"],
      asyncRewake: true,
    });
    expect(disconnect("claude", home, options())).toEqual({ file: claudeFile, found: true });
    expect(existsSync(claudeFile)).toBe(false);
  });

  test("has somebody look at every step if it has to stop", () => {
    expect(hasGuard(home, options().dir)).toBe(false);
    connect("claude", home, options());
    expect(hasGuard(home, options().dir)).toBe(true);
    disconnect("claude", home, options());
    expect(hasGuard(home, options().dir)).toBe(false);
  });

  test("leaves your own settings and hooks alone", () => {
    writeFileSync(claudeFile, JSON.stringify(mine));
    const { backup = "" } = connect("claude", home, options());
    expect(read(backup)).toEqual(mine);
    const now = read(claudeFile);
    expect(now.model).toBe("opus");
    expect(now.hooks.Stop).toHaveLength(2);
    expect(now.hooks.PreToolUse[0]).toEqual(mine.hooks.PreToolUse[0]);

    disconnect("claude", home, options());
    expect(read(claudeFile)).toEqual(mine);
  });

  test("can be done again without repeating anything", () => {
    writeFileSync(claudeFile, JSON.stringify(mine));
    connect("claude", home, options());
    const once = read(claudeFile);
    expect(connect("claude", home, options()).backup).toBeUndefined();
    expect(read(claudeFile)).toEqual(once);
    expect(read(`${claudeFile}.before-obradoiro`)).toEqual(mine);
  });

  test("never keeps an old version waiting", () => {
    connect("claude", home, { ...options(), version: "2.0.60 (Claude Code)" });
    const { hooks } = read(claudeFile);
    expect(hooks.Stop[0].hooks[0]).not.toHaveProperty("asyncRewake");
    expect(hooks.Stop[0].hooks[0].args).not.toContain("wait");
    expect(hooks).not.toHaveProperty("Interrupt");
  });

  test("does not touch a file it cannot read", () => {
    writeFileSync(claudeFile, "{ oops");
    expect(() => connect("claude", home, options())).toThrow("not valid JSON");
    expect(() => disconnect("claude", home, options())).toThrow("not valid JSON");
    expect(readFileSync(claudeFile, "utf8")).toBe("{ oops");
  });

  test("follows links and keeps permissions", () => {
    const real = join(dir, "dotfiles.json");
    writeFileSync(real, "{}");
    chmodSync(real, 0o640);
    symlinkSync(real, claudeFile);
    connect("claude", home, options());
    expect(lstatSync(claudeFile).isSymbolicLink()).toBe(true);
    expect(read(real)).toHaveProperty("hooks");
    expect(statSync(real).mode & 0o777).toBe(0o640);
  });
});

test("connecting Codex writes commands that survive a space in the path", () => {
  const { file } = connect("codex", home, { dir: join(dir, "codex") });
  expect(file).toBe(join(dir, "codex", "hooks.json"));
  const { command } = read(file).hooks.Stop[0].hooks[0];
  // The office is closed, so this says nothing and does not fail.
  expect(execFileSync("sh", ["-c", command], { input: "{}", encoding: "utf8" })).toBe("");
});

test("says so when the tool is not there", () => {
  vi.stubEnv("PATH", "");
  expect(() => connect("codex", home, { dir: join(dir, "nowhere") })).toThrow("not installed");
  expect(disconnect("codex", home, { dir: join(dir, "nowhere") }).found).toBe(false);
});

test("a run of ours brings its own hooks, and touches no settings", () => {
  const { hooks } = JSON.parse(hooksForOneRun(home));
  const script = join(home.dir, "hook.mjs");
  expect(hooks.Stop[0].hooks[0].args).toEqual([script, "claude-code", "run"]);
  expect(JSON.stringify(hooks.PreToolUse)).toContain("stop");
  expect(existsSync(script)).toBe(true);
  expect(existsSync(claudeFile)).toBe(false);
});
