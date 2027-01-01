import { timingSafeEqual } from "node:crypto";
import { createReadStream, statSync } from "node:fs";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer as createHttpServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { workshopEvent } from "@obradoiro/protocol";
import { z } from "zod";
import { type Hub, RefusedError } from "./hub.ts";
import { version } from "./place.ts";

export interface ServerOptions {
  token: string;
  /** Folder with the built office. */
  webRoot: string;
  /** Extra POST routes, used by the connectors. */
  routes?: Record<string, Route>;
}

/** Handles a JSON request. Whatever it returns is sent back as JSON. */
export type Route = (body: unknown, context: { signal: AbortSignal }) => unknown;

const COOKIE = "obradoiro";
const MAX_BODY = 8 * 1024 * 1024;
const HEARTBEAT_MS = 15_000;

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const reviewBody = z.object({
  reportId: z.string(),
  verdict: z.enum(["approved", "changes_requested"]),
  feedback: z.string().max(100_000).optional(),
});
const text = z.string().trim().min(1, "Say what to do.").max(100_000);
const model = z.string().max(400).optional();
const officeBody = z.object({ source: z.string(), folder: z.string().max(4000), text, model });
const hireBody = z.object({ officeId: z.string(), text, model });
const messageBody = z.object({ agentId: z.string(), text });
const closureBody = z.object({ officeId: z.string() });
const dismissalBody = z.object({ agentId: z.string() });
const settingsBody = z.object({ review: z.enum(["you", "ceo"]).optional() });
const reportBody = z.object({
  officeId: z.string(),
  report: z.object({
    id: z.string().min(1).max(400),
    agentId: z.string(),
    outcome: z.enum(["success", "failure"]).default("success"),
    summary: z.string().max(200_000),
  }),
});
const eventsBody = z.array(workshopEvent).max(1000);

/**
 * The hub over HTTP. Every request for data needs the token, as a cookie or a bearer: notes you
 * write here end up in front of agents that can run commands, so nobody else may send them.
 */
export function createServer(hub: Hub, { token, webRoot, routes = {} }: ServerOptions): Server {
  const post: Record<string, Route> = {
    ...routes,
    "/api/events": (body) => {
      const events = parse(eventsBody, Array.isArray(body) ? body : [body]);
      const applied = events.filter((event) => hub.publish(event)).length;
      return { applied, ignored: events.length - applied };
    },
    // Answers when you have read the report, or with a null verdict when there is no need to wait.
    "/api/reports": async (body, { signal }) => {
      const { officeId, report } = parse(reportBody, body);
      return (await hub.handIn(officeId, report, { signal })) ?? { verdict: null };
    },
    "/api/reviews": (body) => {
      const { reportId, ...decision } = parse(reviewBody, body);
      if (decision.verdict === "changes_requested" && !decision.feedback?.trim()) {
        throw new HttpError(400, "Say what should change.");
      }
      return hub.review(reportId, decision);
    },
    "/api/offices": async (body) => {
      const { source, ...job } = parse(officeBody, body);
      return { officeId: await hub.open(source, job) };
    },
    "/api/hires": async (body) => {
      const { officeId, ...job } = parse(hireBody, body);
      return { agentId: await hub.hire(officeId, job) };
    },
    "/api/messages": (body) => {
      const { agentId, text } = parse(messageBody, body);
      return hub.tell(agentId, text);
    },
    "/api/closures": (body) => hub.close(parse(closureBody, body).officeId),
    "/api/dismissals": (body) => hub.dismiss(parse(dismissalBody, body).agentId),
    "/api/settings": (body) => {
      hub.configure(parse(settingsBody, body));
      return hub.settings;
    },
  };

  const server = createHttpServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", "http://hub");
      const path = url.pathname;
      const reading = request.method === "GET" || request.method === "HEAD";
      const isData = path.startsWith("/api/") || path in post;

      if (!isData) {
        if (!reading) throw new HttpError(405, "Not allowed.");
        const given = url.searchParams.get("token");
        if (given !== null && matches(given, token)) return letIn(response, url, token);
        return sendFile(response, webRoot, path);
      }

      if (path === "/api/health") return sendJson(response, 200, { ok: true });
      if (!isAuthorized(request, token)) {
        throw new HttpError(401, "Open the link that obradoiro printed when it started.");
      }
      if (reading && path === "/api/stream") {
        return stream(hub, response, url.searchParams.has("watching"));
      }
      if (reading && path === "/api/state") return sendJson(response, 200, snapshot(hub));
      if (reading && path === "/api/tools") return sendJson(response, 200, hub.tools);

      const route = post[path];
      if (!route) throw new HttpError(404, "There is nothing here.");
      if (request.method !== "POST") throw new HttpError(405, "Use POST.");
      const body = await readJson(request);
      const gone = new AbortController();
      response.on("close", () => gone.abort());
      sendJson(response, 200, (await route(body, { signal: gone.signal })) ?? {});
    } catch (error) {
      sendError(response, error);
    }
  });
  // An agent may be waiting for a verdict on an open request for a long time.
  server.requestTimeout = 0;
  return server;
}

const snapshot = (hub: Hub) => ({
  version: version(),
  seq: hub.seq,
  state: hub.state,
  settings: hub.settings,
  ...hub.offer,
});

/**
 * Sends the whole state first and then every change, until the window closes. Agents only wait
 * for a verdict while somebody is watching: a window left in the background does not count.
 */
function stream(hub: Hub, response: ServerResponse, isWatching: boolean): void {
  response.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-store",
    "x-accel-buffering": "no",
  });
  const send = (event: string, data: unknown) =>
    response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  send("snapshot", snapshot(hub));
  const unsubscribe = hub.subscribe((change) => {
    if (change.type === "event") send("change", change.envelope);
    else if (change.type === "settings") send("settings", change.settings);
    else send("offer", change.offer);
  });
  const leave = isWatching ? hub.enter() : undefined;
  const heartbeat = setInterval(() => response.write(": still here\n\n"), HEARTBEAT_MS);
  response.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
    leave?.();
  });
}

function letIn(response: ServerResponse, url: URL, token: string): void {
  url.searchParams.delete("token");
  response.writeHead(302, {
    "set-cookie": `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`,
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    location: `${url.pathname}${url.search}`,
  });
  response.end();
}

function isAuthorized(request: IncomingMessage, token: string): boolean {
  const bearer = /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1];
  if (bearer !== undefined) return matches(bearer, token);

  const cookie = request.headers.cookie
    ?.split(";")
    .map((pair) => pair.trim())
    .find((pair) => pair.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  if (cookie === undefined || !matches(cookie, token)) return false;
  // Browsers send the cookie from any page on this machine, whatever its port. Only ours counts.
  const { origin, host } = request.headers;
  return origin === undefined || URL.parse(origin)?.host === host;
}

function matches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  if (!request.headers["content-type"]?.startsWith("application/json")) {
    throw new HttpError(415, "Send JSON.");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, "That is too big.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "That is not valid JSON.");
  }
}

export function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new HttpError(400, z.prettifyError(result.error));
  return result.data;
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  if (response.destroyed) return;
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

function sendError(response: ServerResponse, error: unknown): void {
  if (response.headersSent) {
    response.end();
    return;
  }
  const [status, message] = explain(error);
  sendJson(response, status, { error: message });
}

function explain(error: unknown): [status: number, message: string] {
  if (error instanceof HttpError) return [error.status, error.message];
  if (error instanceof RefusedError) {
    return [{ unknown: 404, settled: 409, undelivered: 502 }[error.reason], error.message];
  }
  console.error(error);
  return [500, "Something broke in the hub. Its terminal has the details."];
}

/** Reports are written by agents, who read all sorts of pages. Nothing in them may run or call out. */
const POLICY = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

function sendFile(response: ServerResponse, root: string, path: string): void {
  const wanted = normalize(join(root, decodeURIComponent(path)));
  const inside = wanted === normalize(root) || wanted.startsWith(normalize(root) + sep);
  const file = inside && isFile(wanted) ? wanted : join(root, "index.html");
  if (!isFile(file)) {
    throw new HttpError(503, "The office is not built yet. Run `npm run build` first.");
  }
  // Built files have a hash in their name, so they never change.
  const forever = path.startsWith("/assets/") && file === wanted;
  response.writeHead(200, {
    "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    "cache-control": forever ? "public, max-age=31536000, immutable" : "no-cache",
    "content-security-policy": POLICY,
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  createReadStream(file).pipe(response);
}

const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
