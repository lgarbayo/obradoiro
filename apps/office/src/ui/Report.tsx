import type { Agent, Report as ReportData } from "@agent-factory/protocol";
import { useState } from "react";
import { Prose } from "./Prose.tsx";
import { whatBecameOf } from "./words.ts";

/** Everything somebody has handed in: the last one open, and the others folded. */
export function Reports({ agent, reports }: { agent: Agent; reports: ReportData[] }) {
  const [latest, ...older] = reports;
  if (!latest) return null;
  return (
    <section className="reports">
      <h3>{latest.round > 1 ? `Report, round ${latest.round}` : "Report"}</h3>
      <Sheet report={latest} />
      {older.map((report) => (
        <details key={report.id}>
          <summary>
            Round {report.round} <span>{whatBecameOf(report)}</span>
          </summary>
          <Sheet report={report} />
        </details>
      ))}
      {agent.status === "working" && latest.status === "changes_requested" && (
        <p className="aside">It is working on your changes.</p>
      )}
    </section>
  );
}

function Sheet({ report }: { report: ReportData }) {
  const { summary, feedback, status } = report;
  return (
    <>
      <Prose>{summary.trim() || "It finished without a word."}</Prose>
      {status !== "pending" && <p className="outcome">{whatBecameOf(report)}</p>}
      {status === "changes_requested" && feedback && (
        <>
          <blockquote>{feedback}</blockquote>
          <Journey report={report} notes={feedback} />
        </>
      )}
    </>
  );
}

/** Where the notes went. When they could not go anywhere, you can take them yourself. */
function Journey({ report: { delivery = "none" }, notes }: { report: ReportData; notes: string }) {
  const [copied, setCopied] = useState(false);
  const text = {
    agent: "Your notes went straight back to the agent.",
    ceo: "The CEO has your notes.",
    queued: "The CEO gets your notes as soon as it stops.",
    none: "There was no way to send your notes back, so they are only here.",
  }[delivery];
  const copy = async () => {
    await navigator.clipboard.writeText(notes);
    setCopied(true);
  };
  return (
    <p className="aside">
      {text}{" "}
      {(delivery === "none" || delivery === "queued") && navigator.clipboard && (
        <button type="button" className="link" onClick={copy}>
          {copied ? "Copied" : "Copy them"}
        </button>
      )}
    </p>
  );
}
