import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openHome, playDemo, type Running, start } from "@agent-factory/hub";
import { expect, test } from "@playwright/test";

const REVIEW = /^Review \d+ reports?$/;

/** The whole thing, from the hub to the page, with the company of the demo. */
let home: string;
let factory: Running;
let stop: () => void;
let complaints: string[];

test.beforeEach(async ({ page }) => {
  complaints = [];
  page.on("pageerror", (error) => complaints.push(error.message));
  page.on("console", (message) => message.type() === "error" && complaints.push(message.text()));
  home = mkdtempSync(join(tmpdir(), "agent-factory-e2e-"));
  factory = await start({ port: 0, home: openHome(home) });
  stop = playDemo(factory.hub, { speed: 6 });
  await page.goto(factory.link);
});
test.afterEach(async () => {
  stop();
  await factory.close();
  rmSync(home, { recursive: true });
});

test("work can be sent back, and approved the second time", async ({ page }) => {
  // The labels only show up once the scene has been drawn.
  await expect(page.locator(".tag:not([hidden]) .paper").first()).toBeVisible();
  await page.getByRole("button", { name: REVIEW }).click();

  const file = page.getByRole("complementary", { name: "File of Find where people leave" });
  await expect(file.getByRole("cell", { name: "Payment" })).toBeVisible();
  await file.getByRole("button", { name: "Ask for changes" }).click();
  await expect(file.getByRole("alert")).toHaveText("Say what should change first.");

  await file.getByLabel("What should change?").fill("Look at phones as well");
  await file.getByRole("button", { name: "Ask for changes" }).click();
  await expect(file).toContainText("Your notes went straight back to the agent.");

  await expect(file.getByRole("heading", { name: "Report, round 2" })).toBeVisible();
  await file.getByRole("button", { name: "Approve" }).click();
  await expect(file).toContainText("You approved this");
  expect(complaints).toEqual([]);
});

test("the CEO can check the work instead of you", async ({ page }) => {
  // The choice has to show before the hub answers.
  await page.route("/api/settings", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue();
  });
  const review = page.getByRole("button", { name: REVIEW });
  await expect(review).toBeVisible();
  await page
    .getByRole("navigation", { name: "Staff" })
    .getByRole("button", { name: /^CEO/ })
    .click();
  await page.getByRole("radio", { name: /^The CEO/ }).check();
  await expect(review).toHaveCount(0);
  expect(factory.hub.settings.review).toBe("ceo");
  expect(complaints).toEqual([]);
});
