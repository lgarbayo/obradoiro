import type { Agent, Office } from "@obradoiro/protocol";
import { useEffect, useRef, useState } from "react";
import { close, dismiss, useAbilities } from "../workshop.ts";
import { called, isBusy, toolOf } from "./words.ts";

/** What a goodbye means: they go home, they only stop, or everybody goes. */
export type Goodbye = "leave" | "stop" | "close";

/** Asks whether you mean it, and lets them go. */
export function LetGo({
  agent,
  office,
  goodbye,
  onDone,
}: {
  agent: Agent;
  office: Office;
  goodbye: Goodbye;
  onDone: () => void;
}) {
  const abilities = useAbilities(office);
  const [isSending, setSending] = useState(false);
  const [complaint, setComplaint] = useState<string>();
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => keep.current?.focus(), []);

  const canStop = !isBusy(agent) || abilities.includes("stop");
  const go = async () => {
    setSending(true);
    setComplaint(undefined);
    try {
      await (goodbye === "close" ? close(office.id) : dismiss(agent.id));
      if (goodbye === "stop") onDone();
    } catch (error) {
      setComplaint((error as Error).message);
      setSending(false);
    }
  };
  const consequence = () => {
    if (goodbye === "close") {
      return `Everybody goes home, and their reports go with them. What they did in ${office.project ?? "the folder"} stays.`;
    }
    if (!canStop) return `Nothing can stop it from here. Stop it in ${toolOf(office)} first.`;
    if (!isBusy(agent)) return "They go home for good, and their reports go with them.";
    return goodbye === "stop"
      ? "It stops before its next step. You can carry on with it afterwards."
      : "It stops before its next step, and whatever it has not handed in stays halfway.";
  };

  return (
    <div className="letgo" role="alertdialog" aria-labelledby="letgo" aria-describedby="fate-of">
      <h3 id="letgo">{QUESTIONS[goodbye](agent)}</h3>
      <p id="fate-of" className={complaint && "complaint"} role={complaint && "alert"}>
        {complaint ?? consequence()}
      </p>
      <div className="verdicts">
        {canStop && (
          <button type="button" className="main" disabled={isSending} onClick={go}>
            {isSending ? "One moment" : WAYS_OUT[goodbye]}
          </button>
        )}
        <button ref={keep} type="button" disabled={isSending} onClick={onDone}>
          {canStop ? "Never mind" : "All right"}
        </button>
      </div>
    </div>
  );
}

/** What the buttons say. */
export const WAYS_OUT: Record<Goodbye, string> = {
  leave: "Let go",
  stop: "Stop",
  close: "Close the office",
};

const QUESTIONS: Record<Goodbye, (agent: Agent) => string> = {
  leave: (agent) => `Let ${called(agent)} go?`,
  stop: () => "Stop the CEO?",
  close: () => "Close this office?",
};
