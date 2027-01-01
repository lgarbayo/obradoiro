import type { Envelope } from "@obradoiro/protocol";
import { reduce } from "@obradoiro/protocol/state";
import { type Line, useWorkshop } from "./workshop.ts";

/** The hub that served this page. */
export const overNetwork: Line = {
  follow,
  review: (reportId, verdict, feedback) => send("/api/reviews", { reportId, verdict, feedback }),
  configure: (change) => send("/api/settings", change),
  dismiss: (agentId) => send("/api/dismissals", { agentId }),
  tell: (agentId, text) => send("/api/messages", { agentId, text }),
  tools: () => ask("/api/tools"),
  open: async (source, job) =>
    (await send<{ officeId: string }>("/api/offices", { source, ...job })).officeId,
  hire: async (officeId, job) =>
    (await send<{ agentId?: string }>("/api/hires", { officeId, ...job })).agentId,
  close: (officeId) => send("/api/closures", { officeId }),
};

const RETRY_MS = 2500;
/** The version this page came with. */
let hubVersion: string | undefined;

/**
 * Follows the hub until the returned function is called. It also tells the hub whether this page
 * is on the screen, because agents only wait for you then.
 */
function follow(): () => void {
  let source: EventSource;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let over = false;

  const again = (ms = RETRY_MS) => {
    source.close();
    clearTimeout(timer);
    if (!over) timer = setTimeout(open, ms);
  };
  const onVisibility = () => again(0);

  const open = () => {
    source = new EventSource(document.hidden ? "/api/stream" : "/api/stream?watching");
    source.addEventListener("snapshot", ({ data }) => {
      const { version, ...workshop } = JSON.parse(data);
      // The hub was updated while this page was open, and the page has to keep up.
      hubVersion ??= version;
      if (version !== hubVersion) return location.reload();
      useWorkshop.setState({ ...workshop, link: "open" });
    });
    source.addEventListener("change", ({ data }) => {
      const envelope: Envelope = JSON.parse(data);
      const { seq, state } = useWorkshop.getState();
      // Something got lost on the way. A new snapshot puts everything right.
      if (envelope.seq !== seq + 1) return again();
      useWorkshop.setState({ seq: envelope.seq, state: reduce(state, envelope) });
    });
    source.addEventListener("settings", ({ data }) => {
      useWorkshop.setState({ settings: JSON.parse(data) });
    });
    source.addEventListener("offer", ({ data }) => useWorkshop.setState(JSON.parse(data)));
    source.onerror = async () => {
      again();
      const link = (await isLocked()) ? "locked" : "lost";
      if (!over) useWorkshop.setState({ link });
    };
  };

  open();
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    over = true;
    document.removeEventListener("visibilitychange", onVisibility);
    clearTimeout(timer);
    source.close();
  };
}

async function isLocked(): Promise<boolean> {
  try {
    return (await fetch("/api/state")).status === 401;
  } catch {
    return false;
  }
}

/** Sends something to the hub. */
const send = <T>(path: string, body: unknown) =>
  ask<T>(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/** Throws with a message that can be shown. */
async function ask<T>(path: string, request?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, request);
  } catch {
    throw new Error("The hub does not answer. Is it still running?");
  }
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(answer.error ?? `The hub said ${response.status}.`);
  return answer;
}
