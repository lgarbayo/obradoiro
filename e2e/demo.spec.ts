import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";

const ROOT = join(import.meta.dirname, "..");
const DEMO = join(ROOT, "dist", "demo");
/** In a folder of somebody's website, and with nothing behind it but files. */
const SITE = "http://demo.test/some/folder/";

test.beforeAll(() => {
  execFileSync("npm", ["run", "build:demo"], { cwd: ROOT });
});

async function visit(page: Page): Promise<string[]> {
  const complaints: string[] = [];
  page.on("pageerror", (error) => complaints.push(error.message));
  page.on("console", (message) => message.type() === "error" && complaints.push(message.text()));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    const path = join(DEMO, url.slice(SITE.length) || "index.html");
    if (url.startsWith(SITE) && existsSync(path)) return route.fulfill({ path });
    complaints.push(`asked for ${url}`);
    return route.abort();
  });
  await page.goto(SITE);
  return complaints;
}

test("the demo needs no server", async ({ page }) => {
  const complaints = await visit(page);
  await expect(page.getByRole("heading", { name: "The corner shop" })).toBeVisible();
  await expect(page.locator(".tag:not([hidden]) .paper").first()).toBeVisible();
  const about = page.getByRole("complementary", { name: "About Obradoiro" });
  await expect(about.getByRole("link")).toHaveAttribute("href", /^https:\/\/github\.com\//);
  await about.getByRole("button").click();
  await expect(about).toHaveCount(0);
  expect(complaints).toEqual([]);
});

test("on a phone, what people say is not cut", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await visit(page);
  const words = page.locator(".tag.talking .paper", { hasText: "People leave at the payment" });
  await expect(words).toBeVisible();
  // Looked at once. Trying again would find them whole when whoever talks walks away from the side.
  const box = await words.boundingBox();
  expect(box?.x).toBeGreaterThan(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThan(390);
});

test("without 3D there is still a company to run", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.clock.install();
  const complaints = await visit(page);
  await expect(page.getByText("This browser cannot draw the office")).toBeVisible();

  await page.clock.runFor(40_000);
  await page
    .getByRole("navigation", { name: "Staff" })
    .getByRole("button", { name: /Find where people leave/ })
    .click();
  const file = page.getByRole("complementary", { name: "File of Find where people leave" });
  await file.getByLabel("What should change?").fill("Look at phones as well");
  await file.getByRole("button", { name: "Ask for changes" }).click();
  await expect(file).toContainText("Your notes went straight back to the agent.");
  await page.clock.runFor(20_000);
  await file.getByRole("button", { name: "Approve" }).click();
  await expect(file).toContainText("You approved this");

  await page.getByRole("button", { name: "Hire" }).click();
  const panel = page.getByRole("complementary", { name: "Hire" });
  await panel.getByLabel("What needs doing?").fill("Water the plants");
  await panel.getByRole("button", { name: "Hire" }).click();
  await expect(page.getByRole("complementary", { name: "File of Water the plants" })).toBeVisible();

  await page.getByRole("button", { name: /^CEO/ }).click();
  await page.getByRole("radio", { name: /^The CEO/ }).check();
  await expect(page.getByRole("button", { name: /^Review \d+ reports?$/ })).toHaveCount(0);
  expect(complaints).toEqual([]);
});
