import { playDemo } from "@obradoiro/hub/demo";
import { Hub } from "@obradoiro/hub/hub";
import { type Line, useWorkshop } from "../src/workshop.ts";

/** A hub inside this page, with a company that is not real. It is gone when you leave. */
export function inThisPage(): Line {
  const hub = new Hub();

  const show = () => {
    const { seq, state, settings, offer } = hub;
    useWorkshop.setState({ link: "open", seq, state, settings, ...offer });
  };
  const follow = () => {
    let leave: (() => void) | undefined;
    const onVisibility = () => {
      leave?.();
      leave = document.hidden ? undefined : hub.enter();
    };
    const unsubscribe = hub.subscribe(show);
    const stop = playDemo(hub);
    document.addEventListener("visibilitychange", onVisibility);
    onVisibility();
    show();
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stop();
      unsubscribe();
      leave?.();
    };
  };

  return {
    follow,
    review: (reportId, verdict, feedback) => hub.review(reportId, { verdict, feedback }),
    configure: async (change) => hub.configure(change),
    dismiss: (agentId) => hub.dismiss(agentId),
    tell: (agentId, text) => hub.tell(agentId, text),
    tools: async () => hub.tools,
    open: (source, job) => hub.open(source, job),
    hire: (officeId, job) => hub.hire(officeId, job),
    close: (officeId) => hub.close(officeId),
  };
}
