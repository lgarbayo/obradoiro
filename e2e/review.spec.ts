import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openHome, playDemo, type Running, start } from "@obradoiro/hub";
import { expect, test } from "@playwright/test";

const REVIEW = /^Review \d+ reports?$/;

/** The whole thing, from the hub to the page, with the company of the demo. */
let home: string;
let workshop: Running;
let stop: () => void;
let complaints: string[];

test.beforeEach(async ({ page }) => {
  complaints = [];
  page.on("pageerror", (error) => complaints.push(error.message));
  page.on("console", (message) => message.type() === "error" && complaints.push(message.text()));
  home = mkdtempSync(join(tmpdir(), "obradoiro-e2e-"));
  workshop = await start({ port: 0, home: openHome(home) });
  stop = playDemo(workshop.hub, { speed: 6 });
  await page.goto(workshop.link);
});
test.afterEach(async () => {
  stop();
  await workshop.close();
  rmSync(home, { recursive: true });
});

test("you can follow what somebody is doing", async ({ page }) => {
  await page
    .getByRole("navigation", { name: "Staff" })
    .getByRole("button", { name: /^Rebuild the payment form/ })
    .click();
  const file = page.getByRole("complementary", { name: "File of Rebuild the payment form" });
  await expect(file.getByRole("progressbar", { name: /^Plan/ })).toBeVisible();
  await expect(file.getByText("Put its three pages together")).toBeVisible();

  const step = file.getByRole("listitem").filter({ hasText: "Writing PaymentForm.tsx" });
  await step.getByText("Writing PaymentForm.tsx").click();
  await expect(step.getByText("src/checkout/PaymentForm.tsx")).toBeVisible();
  expect(complaints).toEqual([]);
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

test("somebody can be let go, and does not come back", async ({ page }) => {
  const staff = page.getByRole("navigation", { name: "Staff" });
  const person = staff.getByRole("button", { name: /^Write end-to-end tests/ });
  await person.click();
  const file = page.getByRole("complementary", { name: "File of Write end-to-end tests" });
  await file.getByRole("button", { name: "Let go" }).click();
  const question = file.getByRole("alertdialog");
  await expect(question).toContainText("whatever it has not handed in stays halfway");
  await question.getByRole("button", { name: "Never mind" }).click();
  await expect(question).toHaveCount(0);

  await file.getByRole("button", { name: "Let go" }).click();
  await question.getByRole("button", { name: "Let go" }).click();
  await expect(file).toHaveCount(0);
  await expect(person).toHaveCount(0);
  await expect(staff.getByRole("button", { name: /^Review the new form/ })).toBeVisible();
  await expect(person).toHaveCount(0);
  expect(complaints).toEqual([]);
});

test("you can hire somebody, and talk to the CEO", async ({ page }) => {
  await page.getByRole("button", { name: "Hire" }).click();
  const panel = page.getByRole("complementary", { name: "Hire" });
  const send = panel.getByRole("button", { name: "Hire" });
  await send.click();
  await expect(panel.getByRole("alert")).toHaveText("Say what needs doing first.");
  await panel.getByLabel("What needs doing?").fill("Water the plants");
  await send.click();
  const file = page.getByRole("complementary", { name: "File of Water the plants" });
  await expect(file.getByRole("progressbar", { name: /^Plan/ })).toBeVisible();

  await page
    .getByRole("navigation", { name: "Staff" })
    .getByRole("button", { name: /^CEO/ })
    .click();
  const ceo = page.getByRole("complementary", { name: "File of CEO" });
  await ceo.getByLabel("Talk to the CEO").fill("How is it going?");
  await ceo.getByRole("button", { name: "Send" }).click();
  await expect(ceo.getByText("How is it going?")).toBeVisible();
  await expect(ceo.getByText(/^Understood/)).toBeVisible();
  await expect(ceo.getByLabel("Talk to the CEO")).toHaveValue("");
  expect(complaints).toEqual([]);
});

test("a new office opens in the folder you choose, and closes when you say so", async ({
  page,
}) => {
  const { hub } = workshop;
  const folders: string[] = [];
  const officeId = "garden";
  hub.addControls("gardener", { tell: async () => {}, close: async () => {} });
  hub.addOpener("claude-code", {
    open: async ({ folder, text }) => {
      if (folder !== "/home/me/garden") throw new Error(`There is no folder ${folder}.`);
      folders.push(folder);
      const office = { id: officeId, title: text, source: "claude-code", via: "gardener", folder };
      hub.publish({ type: "office.opened", office, ceo: { id: "gardener", provider: "Claude" } });
      return officeId;
    },
  });
  // The page hears of it without being loaded again.
  await page.getByRole("button", { name: "Hire" }).click();
  const panel = page.getByRole("complementary", { name: "Hire" });
  await panel.getByRole("radio", { name: /^In a new office/ }).check();
  await panel.getByLabel("What needs doing?").fill("Plan the garden");
  const open = panel.getByRole("button", { name: "Open the office" });
  await panel.getByLabel("Folder", { exact: true }).fill("/home/me/gardn");
  await open.click();
  await expect(panel.getByRole("alert")).toContainText("There is no folder /home/me/gardn.");
  await panel.getByLabel("Folder", { exact: true }).fill("/home/me/garden");
  await open.click();

  const ceo = page.getByRole("complementary", { name: "File of CEO" });
  await expect(ceo).toBeVisible();
  await expect(page.getByLabel("Office", { exact: true })).toHaveValue(officeId);
  expect(folders).toEqual(["/home/me/garden"]);
  await ceo.getByRole("button", { name: "Close the office" }).click();
  await ceo.getByRole("alertdialog").getByRole("button", { name: "Close the office" }).click();
  await expect(page.getByRole("heading", { name: "The corner shop" })).toBeVisible();
  // The browser says so by itself when the hub says no.
  expect(complaints.filter((text) => !text.includes("502"))).toEqual([]);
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
  expect(workshop.hub.settings.review).toBe("ceo");
  expect(complaints).toEqual([]);
});
