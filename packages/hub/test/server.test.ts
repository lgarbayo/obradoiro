import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { WorkshopEvent } from "@obradoiro/protocol";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { findHub, openHome } from "../src/home.ts";
import type { Saved } from "../src/hub.ts";
import { AlreadyOpenError, type Running, start } from "../src/start.ts";

const events: WorkshopEvent[] = [
  {
    type: "office.opened",
    office: { id: "o1", title: "Launch the website", source: "test" },
    ceo: { id: "ceo" },
  },
  { type: "agent.hired", officeId: "o1", agent: { id: "a", name: "Landing page" } },
];

let dir: string;
let workshop: Running;

const open = () => start({ port: 0, home: openHome(join(dir, "home")), webRoot: join(dir, "web") });
const token = () => openHome(join(dir, "home")).token;
const call = (path: string, init: RequestInit & { as?: "nobody" | "cookie" } = {}) => {
  const { as, headers, ...rest } = init;
  const identity: Record<string, string> =
    as === "nobody"
      ? {}
      : as === "cookie"
        ? { cookie: `obradoiro=${token()}` }
        : { authorization: `Bearer ${token()}` };
  return fetch(workshop.url + path, {
    redirect: "manual",
    ...rest,
    headers: { ...identity, ...headers },
  });
};
const post = (path: string, body: unknown, init: Parameters<typeof call>[1] = {}) =>
  call(path, {
    method: "POST",
    body: JSON.stringify(body),
    ...init,
    headers: { "content-type": "application/json", ...init.headers },
  });

/** Reads events from the live stream. */
async function* listen(signal: AbortSignal, path = "/api/stream?watching") {
  const response = await call(path, { signal });
  let text = "";
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    text += new TextDecoder().decode(chunk);
    for (let end = text.indexOf("\n\n"); end >= 0; end = text.indexOf("\n\n")) {
      const [, event, data] = /^event: (.*)\ndata: (.*)$/s.exec(text.slice(0, end)) ?? [];
      text = text.slice(end + 2);
      if (event && data) yield { event, data: JSON.parse(data) };
    }
  }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "obradoiro-"));
  workshop = await open();
});
afterEach(async () => {
  await workshop.close();
  rmSync(dir, { recursive: true });
});

describe("who can come in", () => {
  test("nobody without the token", async () => {
    expect((await call("/api/state", { as: "nobody" })).status).toBe(401);
    expect((await post("/api/events", events, { as: "nobody" })).status).toBe(401);
    expect(workshop.hub.state.offices).toEqual({});
  });

  test("a browser that opens the link gets a cookie and a clean address", async () => {
    const response = await call(`/?token=${token()}`, { as: "nobody" });
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/");
    expect(response.headers.get("set-cookie")).toMatch(/HttpOnly; SameSite=Strict/);
    expect((await call("/api/state", { as: "cookie" })).status).toBe(200);
  });

  test("other pages on this machine cannot use that cookie", async () => {
    const from = (origin: string) =>
      post("/api/events", events, { as: "cookie", headers: { origin } });
    expect((await from("http://localhost:3000")).status).toBe(401);
    expect((await from(workshop.url)).status).toBe(200);
  });

  test("forms cannot post", async () => {
    const response = await call("/api/events", { method: "POST", body: JSON.stringify(events) });
    expect(response.status).toBe(415);
  });

  test("the folder is private", () => {
    expect(statSync(join(dir, "home")).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir, "home", "token")).mode & 0o777).toBe(0o600);
    expect(statSync(join(dir, "home", "hub.json")).mode & 0o777).toBe(0o600);
  });
});

describe("events", () => {
  test("are taken in, and repeated ones ignored", async () => {
    expect(await (await post("/api/events", events)).json()).toEqual({ applied: 2, ignored: 0 });
    expect(await (await post("/api/events", events[1])).json()).toEqual({ applied: 0, ignored: 1 });
    const { state } = (await (await call("/api/state")).json()) as Saved;
    expect(state.agents.a).toMatchObject({ name: "Landing page", number: 1 });
  });

  test("that make no sense are explained", async () => {
    const response = await post("/api/events", { type: "agent.hired", officeId: "o1" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining("[0].agent") });
  });

  test("reach an open window: first the state, then every change", async () => {
    const stop = new AbortController();
    const stream = listen(stop.signal);
    const first = (await stream.next()).value;
    expect(first).toMatchObject({
      event: "snapshot",
      data: {
        seq: 0,
        settings: { review: "you" },
        abilities: {
          "claude-code": ["notes", "tell", "stop"],
          codex: ["notes", "tell"],
          runner: ["tell", "notes", "stop", "close"],
        },
      },
    });
    expect(workshop.hub.viewers).toBe(1);

    await post("/api/events", events);
    expect((await stream.next()).value).toMatchObject({
      event: "change",
      data: { seq: 1, event: { type: "office.opened" } },
    });
    stop.abort();
    await expect.poll(() => workshop.hub.viewers).toBe(0);
  });

  test("come with what can be done from here, also when that changes", async () => {
    const stop = new AbortController();
    const stream = listen(stop.signal);
    expect((await stream.next()).value).toMatchObject({ data: { openers: [] } });
    workshop.hub.addOpener("test", { open: async () => "o1" });
    expect((await stream.next()).value).toMatchObject({
      event: "offer",
      data: { openers: ["test"], abilities: { codex: ["notes", "tell"] } },
    });
    stop.abort();
  });

  test("reach a window in the background too, but nobody is watching there", async () => {
    const stop = new AbortController();
    const stream = listen(stop.signal, "/api/stream");
    expect((await stream.next()).value).toMatchObject({ event: "snapshot" });
    expect(workshop.hub.viewers).toBe(0);
    stop.abort();
  });
});

describe("reviews", () => {
  const submit = () =>
    post("/api/events", [
      ...events,
      {
        type: "report.submitted",
        officeId: "o1",
        report: { id: "r", agentId: "a", outcome: "success", summary: "Done" },
      },
    ]);

  test("need a reason to send work back", async () => {
    await submit();
    const empty = { reportId: "r", verdict: "changes_requested", feedback: "  " };
    expect((await post("/api/reviews", empty)).status).toBe(400);
    const good = await post("/api/reviews", { ...empty, feedback: "Shorter" });
    expect(await good.json()).toMatchObject({ status: "changes_requested", feedback: "Shorter" });
    expect((await post("/api/reviews", { reportId: "r", verdict: "approved" })).status).toBe(409);
  });

  test("can be waited for", async () => {
    await post("/api/events", events);
    const report = { id: "r1", agentId: "a", summary: "Done" };
    // Nobody is looking, so there is nothing to wait for.
    const alone = await post("/api/reports", { officeId: "o1", report });
    expect(await alone.json()).toEqual({ verdict: null });

    const leave = workshop.hub.enter();
    const waiting = post("/api/reports", { officeId: "o1", report: { ...report, id: "r2" } });
    await vi.waitFor(() => expect(workshop.hub.state.reports).toHaveProperty("r2"));
    await post("/api/reviews", {
      reportId: "r2",
      verdict: "changes_requested",
      feedback: "Shorter",
    });
    expect(await (await waiting).json()).toEqual({
      verdict: "changes_requested",
      feedback: "Shorter",
    });
    leave();
  });

  test("can be left to the CEO", async () => {
    await submit();
    expect(await (await post("/api/settings", { review: "ceo" })).json()).toEqual({
      review: "ceo",
    });
    expect(workshop.hub.state.reports.r?.status).toBe("approved");
  });
});

test("people can be let go, unless the tool has no way to stop them", async () => {
  await post("/api/events", events);
  const dismiss = () => post("/api/dismissals", { agentId: "a" });
  const refused = await dismiss();
  expect(refused.status).toBe(502);
  expect(await refused.json()).toMatchObject({ error: expect.stringContaining("did not stop") });

  workshop.hub.addControls("test", { stop: async () => {} });
  expect((await dismiss()).status).toBe(200);
  expect(workshop.hub.state.agents.a?.status).toBe("dismissed");
  expect((await dismiss()).status).toBe(404);
});

describe("the web page", () => {
  test("explains itself when it is not built", async () => {
    expect((await call("/", { as: "nobody" })).status).toBe(503);
  });

  test("never serves files from outside its folder", async () => {
    mkdirSync(join(dir, "web"));
    writeFileSync(join(dir, "web", "index.html"), "<h1>Office</h1>");
    writeFileSync(join(dir, "secret.txt"), "secret");
    const response = await call("/%2e%2e/secret.txt", { as: "nobody" });
    expect(await response.text()).toBe("<h1>Office</h1>");
  });
});

test("remembers the office after a restart", async () => {
  await post("/api/events", events);
  await workshop.close();
  workshop = await open();
  expect(workshop.hub.state.agents.a?.name).toBe("Landing page");
});

test("points to the one that is already open", async () => {
  await expect(open()).rejects.toBeInstanceOf(AlreadyOpenError);
  await workshop.close();
  expect(findHub(join(dir, "home"))).toBeUndefined();
  workshop = await open();
});
