import type { Agent, Office, WorkshopState } from "@obradoiro/protocol";
import { carrierOf } from "@obradoiro/protocol/state";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { waitingReports } from "../offices.ts";
import { openFile } from "../view.ts";
import { Hood } from "./Hood.tsx";
import { LetGo } from "./LetGo.tsx";
import { Reports } from "./Report.tsx";
import { NextReport, Review, WhoReviews } from "./Review.tsx";
import { Diary, Now, Plan } from "./Work.tsx";
import { count, isBusy, lasted, statusOf, toolOf } from "./words.ts";

/** Somebody's file: who they are, what they were asked to do, and what came out of it. */
export function File({
  agent,
  office,
  state,
}: {
  agent: Agent;
  office: Office;
  state: WorkshopState;
}) {
  const close = useRef<HTMLButtonElement>(null);
  const now = useNow();
  const [leavingId, setLeavingId] = useState<string>();
  const boss = agent.number === 0;
  const reports = useMemo(
    () =>
      Object.values(state.reports)
        .filter(({ agentId }) => agentId === agent.id)
        .sort((a, b) => b.round - a.round),
    [state.reports, agent.id],
  );
  const [latest] = reports;
  const next = waitingReports(state).find(({ officeId }) => officeId === office.id);
  const nextAgent = state.agents[next?.agentId ?? ""];
  const carrier = carrierOf(state, agent);
  const canLeave = !boss || isBusy(agent);

  // biome-ignore lint/correctness/useExhaustiveDependencies: opening another file moves the focus too.
  useEffect(() => close.current?.focus({ preventScroll: true }), [agent.id]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && openFile(null);
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  return (
    <aside className="file" aria-label={`File of ${agent.name}`}>
      <div className="head">
        <Hood number={agent.number} size={44} />
        <div>
          <p className="number">{boss ? "Runs this office" : `Employee ${agent.number}`}</p>
          <h2>{agent.name}</h2>
          <p className="facts">
            {[agent.role, agent.provider, agent.model].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="ways">
          <button ref={close} type="button" className="close" onClick={() => openFile(null)}>
            Close
          </button>
          {canLeave && (
            <button type="button" className="link" onClick={() => setLeavingId(agent.id)}>
              {boss ? "Stop" : "Let go"}
            </button>
          )}
        </div>
      </div>
      {leavingId === agent.id && canLeave && (
        <LetGo agent={agent} office={office} onDone={() => setLeavingId(undefined)} />
      )}

      <div className="sheet">
        <dl className="figures">
          <Fact name="Status">{statusOf(agent)}</Fact>
          {boss ? (
            <Fact name="Hired">{count(office.hires, "employee")}</Fact>
          ) : (
            <Fact name="Time">{lasted((agent.finishedAt ?? now) - agent.hiredAt)}</Fact>
          )}
          <Fact name="Steps">{agent.steps}</Fact>
        </dl>

        {agent.status === "working" && <Now agent={agent} now={now} />}
        {agent.status === "waiting" && (
          <p className="now urgent">It cannot go on until you answer it in {toolOf(office)}.</p>
        )}

        {agent.plan?.length ? <Plan plan={agent.plan} /> : null}
        {/* While they work, how it is going comes first. Afterwards, what came out of it. */}
        {isBusy(agent) && <Diary key={agent.id} agent={agent} />}
        <Reports agent={agent} reports={reports} carrier={carrier} />
        {agent.lastPrompt && (
          <section>
            <h3>The last thing you said</h3>
            <p className="words">{agent.lastPrompt.text}</p>
          </section>
        )}
        {boss && <WhoReviews />}
        {agent.brief && (
          <section>
            <h3>Assignment</h3>
            <p className="words">{agent.brief}</p>
          </section>
        )}
        {!isBusy(agent) && <Diary key={agent.id} agent={agent} />}
      </div>

      {latest?.status === "pending" ? (
        <Review key={latest.id} report={latest} office={office} carrier={carrier} now={now} />
      ) : (
        <NextReport next={nextAgent && { agentId: nextAgent.id, name: nextAgent.name }} />
      )}
    </aside>
  );
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The time, every few seconds. */
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
