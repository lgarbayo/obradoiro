import type { AddressInfo } from "node:net";
import { Guard } from "./connectors/guard.ts";
import { FrontDesk, hookCall } from "./connectors/hooks.ts";
import { refreshHook } from "./connectors/install.ts";
import { Runner } from "./connectors/runner.ts";
import { announceHub, findHub, type Home, keepSaved, loadState, openHome } from "./home.ts";
import { Hub, type HubOptions } from "./hub.ts";
import { addressesOf, isEverywhere, isPublic } from "./network.ts";
import { OFFICE_DIR } from "./place.ts";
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
  /** Runs agents for the offices that are opened from the page. */
  runner: Runner;
  /** Address without the token. */
  url: string;
  /** Address that lets a browser in. */
  link: string;
  /** The same for your other devices, when it listens on more than one address. */
  links: string[];
  /** Whether the whole internet can get to the door. */
  isExposed: boolean;
  close: () => Promise<void>;
}

export class AlreadyOpenError extends Error {
  readonly link: string;
  constructor(link: string) {
    super("Obradoiro is already open.");
    this.link = link;
  }
}

/** Opens the workshop: restores the last state, starts listening and keeps everything saved. */
export async function start({
  port = DEFAULT_PORT,
  host = "127.0.0.1",
  home = openHome(),
  webRoot = OFFICE_DIR,
  ...options
}: StartOptions = {}): Promise<Running> {
  const open = await findOpen(home);
  if (open) throw new AlreadyOpenError(open);

  const hub = new Hub({ saved: loadState(home), ...options });
  hub.closeQuiet(QUIET_MS);
  const guard = new Guard(home);
  const desk = new FrontDesk(hub, { guard });
  const runner = new Runner(hub, home, { guard });
  const routes: Record<string, Route> = {
    "/api/hooks": (body, { signal }) => desk.answer(parse(hookCall, body), signal),
  };
  const server = createServer(hub, { token: home.token, webRoot, routes });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });

  const at = (address: string) => `http://${address}:${(server.address() as AddressInfo).port}`;
  const url = at(nameOf(host));
  const addresses = addressesOf(host);
  const save = keepSaved(hub, home);
  const tidy = setInterval(() => hub.closeQuiet(QUIET_MS), TIDY_MS);
  refreshHook(home);
  const retire = announceHub(home, url);

  return {
    hub,
    runner,
    url,
    link: linkTo(url, home),
    links: isEverywhere(host)
      ? addresses.filter((each) => !isPublic(each)).map((each) => linkTo(at(each), home))
      : [],
    isExposed: addresses.some(isPublic),
    close: async () => {
      clearInterval(tidy);
      await runner.close();
      retire();
      hub.releaseAll();
      save();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/** The link to the office that is open right now, if there is one. */
export async function findOpen(home: Home): Promise<string | undefined> {
  const running = findHub(home.dir);
  return running && (await answers(running.url)) ? linkTo(running.url, home) : undefined;
}

const linkTo = (url: string, home: Home) => `${url}/?token=${home.token}`;

function nameOf(host: string): string {
  if (host === "127.0.0.1" || isEverywhere(host)) return "localhost";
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
