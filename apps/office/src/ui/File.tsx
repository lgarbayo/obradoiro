import type { Agent, Office } from "@agent-factory/protocol";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { openFile } from "../view.ts";
import { Hood } from "./Hood.tsx";
import { count, doing, lasted, statusOf } from "./words.ts";

/** Somebody's file: who they are, what they were asked to do and how it is going. */
export function File({ agent, office }: { agent: Agent; office: Office }) {
  const close = useRef<HTMLButtonElement>(null);
  const now = useNow();
  const boss = agent.number === 0;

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
        <button ref={close} type="button" className="close" onClick={() => openFile(null)}>
          Close
        </button>
      </div>

      <dl className="figures">
        <Fact name="Status">{statusOf(agent)}</Fact>
        {boss ? (
          <Fact name="Hired">{count(office.hires, "employee")}</Fact>
        ) : (
          <>
            <Fact name="Time">{lasted((agent.finishedAt ?? now) - agent.hiredAt)}</Fact>
            <Fact name="Steps">{agent.steps}</Fact>
          </>
        )}
      </dl>

      {agent.status === "working" && <p className="now">{doing(agent)}</p>}

      {agent.lastPrompt && (
        <section>
          <h3>The last thing you said</h3>
          <p className="words">{agent.lastPrompt.text}</p>
        </section>
      )}
      {agent.brief && (
        <section>
          <h3>Assignment</h3>
          <p className="words">{agent.brief}</p>
        </section>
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
