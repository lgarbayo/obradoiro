import type { Agent, Office } from "@obradoiro/protocol";
import { useEffect, useRef, useState } from "react";
import { dismiss, useWorkshop } from "../workshop.ts";
import { called, isBusy, toolOf } from "./words.ts";

/** Asks whether you mean it, and lets them go. The CEO is only told to stop. */
export function LetGo({
  agent,
  office,
  onDone,
}: {
  agent: Agent;
  office: Office;
  onDone: () => void;
}) {
  const abilities = useWorkshop(({ abilities }) => abilities[office.source]) ?? [];
  const [isSending, setSending] = useState(false);
  const [complaint, setComplaint] = useState<string>();
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => keep.current?.focus(), []);

  const boss = agent.number === 0;
  const isSlow = abilities.includes("stop-later");
  const canStop = !isBusy(agent) || isSlow || abilities.includes("stop");
  const go = async () => {
    setSending(true);
    setComplaint(undefined);
    try {
      await dismiss(agent.id);
      if (boss) onDone();
    } catch (error) {
      setComplaint((error as Error).message);
      setSending(false);
    }
  };
  const consequence = () => {
    if (!canStop) return `Nothing can stop it from here. Stop it in ${toolOf(office)} first.`;
    if (!isBusy(agent)) return "They go home for good, and their reports go with them.";
    const when = isSlow ? "the next time it uses a tool" : "right away";
    return boss
      ? `It stops ${when}. You can carry on with it in ${toolOf(office)}.`
      : `It stops ${when}, and whatever it has not handed in stays halfway.`;
  };

  return (
    <div className="letgo" role="alertdialog" aria-labelledby="letgo" aria-describedby="fate-of">
      <h3 id="letgo">{boss ? "Stop the CEO?" : `Let ${called(agent)} go?`}</h3>
      <p id="fate-of" className={complaint && "complaint"} role={complaint && "alert"}>
        {complaint ?? consequence()}
      </p>
      <div className="verdicts">
        {canStop && (
          <button type="button" className="main" disabled={isSending} onClick={go}>
            {isSending ? "One moment" : boss ? "Stop" : "Let go"}
          </button>
        )}
        <button ref={keep} type="button" disabled={isSending} onClick={onDone}>
          {canStop ? "Never mind" : "All right"}
        </button>
      </div>
    </div>
  );
}
