import type { Agent, Office, Report, Verdict } from "@agent-factory/protocol";
import { type KeyboardEvent, useRef, useState } from "react";
import { configure, send, useFactory } from "../factory.ts";
import { openFile } from "../view.ts";
import { called, minutesLeft, toolOf } from "./words.ts";

/** Your verdict. Always at hand while a report is waiting for it. */
export function Review({
  report,
  office,
  carrier,
  now,
}: {
  report: Report;
  office: Office;
  /** Whoever gets your notes. */
  carrier: Agent;
  now: number;
}) {
  const [notes, setNotes] = useState("");
  const [isSending, setSending] = useState(false);
  const [complaint, setComplaint] = useState<string>();
  const field = useRef<HTMLTextAreaElement>(null);
  const isReachable = useFactory(({ couriers }) => couriers.includes(office.source));

  const settle = async (verdict: Verdict) => {
    const feedback = verdict === "changes_requested" ? notes.trim() : undefined;
    if (feedback === "") {
      setComplaint("Say what should change first.");
      field.current?.focus();
      return;
    }
    setSending(true);
    setComplaint(undefined);
    try {
      await send("/api/reviews", { reportId: report.id, verdict, feedback });
    } catch (error) {
      setComplaint((error as Error).message);
      setSending(false);
    }
  };
  const whereNotesGo = () => {
    const { holdUntil, agentId } = report;
    if (holdUntil) return `It is waiting for your answer: ${minutesLeft(holdUntil - now)} left.`;
    if (!isReachable) {
      return "Notes cannot be sent back to this one, but you will be able to copy them.";
    }
    return carrier.id === agentId
      ? `Your notes go straight to its thread in ${toolOf(office)}.`
      : `Your notes go to ${called(carrier)}, who passes them on.`;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) settle("changes_requested");
  };

  return (
    <form className="review" onSubmit={(event) => event.preventDefault()}>
      <label htmlFor="notes">What should change?</label>
      <textarea
        id="notes"
        ref={field}
        rows={2}
        value={notes}
        onChange={(event) => setNotes(event.target.value)}
        onKeyDown={onKeyDown}
        aria-describedby="fate"
        disabled={isSending}
      />
      <p id="fate" className={complaint ? "complaint" : "aside"} role={complaint && "alert"}>
        {complaint ?? whereNotesGo()}
      </p>
      <div className="verdicts">
        <button
          type="button"
          className="main"
          disabled={isSending}
          onClick={() => settle("approved")}
        >
          Approve
        </button>
        <button type="button" disabled={isSending} onClick={() => settle("changes_requested")}>
          Ask for changes
        </button>
      </div>
    </form>
  );
}

/** Whether work goes through you at all. */
export function WhoReviews() {
  const { review } = useFactory(({ settings }) => settings);
  const [complaint, setComplaint] = useState<string>();
  const choose = (choice: typeof review) => {
    setComplaint(undefined);
    configure({ review: choice }).catch(({ message }) => setComplaint(message));
  };
  return (
    <section>
      <h3>Who checks finished work?</h3>
      <div className="choice">
        <label>
          <input
            type="radio"
            name="review"
            checked={review === "you"}
            onChange={() => choose("you")}
          />
          <b>You</b>
          <span>While this page is on your screen, agents wait for you to read their report.</span>
        </label>
        <label>
          <input
            type="radio"
            name="review"
            checked={review === "ceo"}
            onChange={() => choose("ceo")}
          />
          <b>The CEO</b>
          <span>Everything is approved as it comes, and nobody waits. You can still read it.</span>
        </label>
      </div>
      {complaint && (
        <p className="complaint" role="alert">
          {complaint}
        </p>
      )}
    </section>
  );
}

/** The way to the next thing that needs you, once this one is settled. */
export function NextReport({ next }: { next: { agentId: string; name: string } | undefined }) {
  if (!next) return null;
  return (
    <div className="review next">
      <button type="button" className="main" onClick={() => openFile(next.agentId)}>
        Next report: {next.name}
      </button>
    </div>
  );
}
