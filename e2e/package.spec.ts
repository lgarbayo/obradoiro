import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { expect, test } from "@playwright/test";

const ROOT = join(import.meta.dirname, "..");
const { version } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));

/** Somebody else's computer: nothing on it but Node, and the folder of Claude Code. */
let dir: string;
let office: ChildProcess | undefined;
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "obradoiro-package-"));
  mkdirSync(join(dir, ".claude"));
});
test.afterEach(async () => {
  if (office?.kill()) await once(office, "exit");
  rmSync(dir, { recursive: true });
});

test("the package works without the repository", async ({ page }) => {
  execFileSync(process.execPath, [join(ROOT, "scripts", "package.ts")]);
  const packed = join(ROOT, "dist", `obradoiro-${version}.tgz`);
  // It brings everything with it, so there is nothing to download.
  execFileSync("npm", ["install", "--offline", "--no-audit", "--no-fund", packed], { cwd: dir });

  // On npm there is no repository next to it.
  const readme = readFileSync(join(dir, "node_modules", "obradoiro", "README.md"), "utf8");
  expect(readme.match(/\]\((?!https:|#)[^)]*\)/g)).toBeNull();

  const env = {
    HOME: dir,
    USERPROFILE: dir,
    PATH: [dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter),
  };
  const command = join(dir, "node_modules", ".bin", "obradoiro");
  const run = (...args: string[]) => execFileSync(command, args, { env, encoding: "utf8" });
  expect(run("--version").trim()).toBe(version);
  expect(run("connect", "claude")).toContain("Now open the office: npx obradoiro");

  office = spawn(command, ["--port", "0"], { env, stdio: ["ignore", "pipe", "inherit"] });
  let link: string | undefined;
  for await (const line of createInterface({ input: office.stdout as NodeJS.ReadableStream })) {
    link = /http:\S+token=\S+/.exec(line)?.[0];
    if (link) break;
  }
  await page.goto(link ?? "");
  await expect(page.getByText("npx obradoiro connect")).toBeVisible();

  // What Claude Code does when you send it a message.
  const { hooks } = JSON.parse(readFileSync(join(dir, ".claude", "settings.json"), "utf8"));
  const [hook] = hooks.UserPromptSubmit[0].hooks;
  execFileSync(hook.command, hook.args, {
    env,
    input: JSON.stringify({
      hook_event_name: "UserPromptSubmit",
      session_id: "s1",
      prompt: "Fix the menu",
      cwd: join(dir, "corner-shop"),
    }),
  });
  await expect(page.getByText("corner-shop · Claude Code")).toBeVisible();
});
