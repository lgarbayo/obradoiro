import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { FrontDesk, hookCall } from "./connectors/hooks.ts";
import { refreshHook } from "./connectors/install.ts";
import { announceHub, findHub, type Home, keepSaved, loadState, openHome } from "./home.ts";
import { Hub, type HubOptions } from "./hub.ts";
import { createServer, parse, type Route } from "./server.ts";

export const DEFAULT_PORT = 4517;
/** Offices where nothing has happened for this long are closed. */
const QUIET_MS = 24 * 60 * 60_000;
const TIDY_MS = 10 * 60_000;

export interface StartOptions extends Pick<HubOptions, "holdMs" | "graceMs"> {
  port?: number;
  /** Where to listen. Only this machine by default. */
  host?: string;
  home?: Home;
  webRoot?: string;
}

export interface Running {
  hub: Hub;
  /** Address without the token. */
  url: string;
  /** Address that lets a browser in. */
  link: string;
  close: () => Promise<void>;
}

export class AlreadyOpenError extends Error {
  readonly link: string;
  constructor(link: string) {
    super("Agent Factory is already open.");
    this.link = link;
  }
}

/** Opens the factory: restores the last state, starts listening and keeps everything saved. */
export async function start({
  port = DEFAULT_PORT,
  host = "127.0.0.1",
  home = openHome(),
  webRoot = fileURLToPath(new URL("../../../apps/office/dist", import.meta.url)),
  ...options
}: StartOptions = {}): Promise<Running> {
  const running = findHub(home.dir);
  if (running && (await answers(running.url)))
    throw new AlreadyOpenError(linkTo(running.url, home));

  const hub = new Hub({ saved: loadState(home), ...options });
  hub.closeQuiet(QUIET_MS);
  const desk = new FrontDesk(hub);
  const routes: Record<string, Route> = {
    "/api/hooks": (body, { signal }) => desk.answer(parse(hookCall, body), signal),
  };
  const server = createServer(hub, { token: home.token, webRoot, routes });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });

  const url = `http://${nameOf(host)}:${(server.address() as AddressInfo).port}`;
  const save = keepSaved(hub, home);
  const tidy = setInterval(() => hub.closeQuiet(QUIET_MS), TIDY_MS);
  refreshHook(home);
  const retire = announceHub(home, url);

  return {
    hub,
    url,
    link: linkTo(url, home),
    close: async () => {
      clearInterval(tidy);
      retire();
      hub.releaseAll();
      save();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

const linkTo = (url: string, home: Home) => `${url}/?token=${home.token}`;

function nameOf(host: string): string {
  if (host === "127.0.0.1" || host === "0.0.0.0" || host === "::") return "localhost";
  return host.includes(":") ? `[${host}]` : host;
}

async function answers(url: string): Promise<boolean> {
  try {
    const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1000) });
    return response.ok;
  } catch {
    return false;
  }
}
