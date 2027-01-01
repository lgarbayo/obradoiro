import type { Agent, PlanStep, Step } from "@obradoiro/protocol";
import { useState } from "react";
import { Prose } from "./Prose.tsx";
import { clock, done, lasted, sentence } from "./words.ts";

/** Enough to get the idea. The rest is one click away. */
const FEW = 8;
/** After this long on the same thing, it is worth saying so. */
const LONG_MS = 15_000;

/** What somebody is doing right now. */
export function Now({ agent, now }: { agent: Agent; now: number }) {
  const since = agent.log?.at(-1)?.at ?? agent.updatedAt;
  const spent = now - since;
  return (
    <p className="now">
      {sentence(agent)}
      {spent > LONG_MS && <span>for {lasted(spent)}</span>}
    </p>
  );
}

/** What they have set out to do, and how far they have got. */
export function Plan({ plan }: { plan: PlanStep[] }) {
  const ready = done(plan);
  return (
    <section className="plan">
      <h3 id="plan">
        Plan <span>{`${ready} of ${plan.length} done`}</span>
      </h3>
      <progress aria-labelledby="plan" value={ready} max={plan.length} />
      <ul>
        {plan.map(({ text, status }, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the place in the plan is all they have.
          <li key={i} data-status={status}>
            {text}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Everything they have done, the last thing first. */
export function Diary({ agent }: { agent: Agent }) {
  const [isLong, setLong] = useState(false);
  const { log = [], status } = agent;
  if (!log.length) return null;
  const steps = log.toReversed();
  const shown = isLong ? steps : steps.slice(0, FEW);
  return (
    <section className="diary">
      <h3>{status === "working" ? "Step by step" : "How it got there"}</h3>
      <ol>
        {shown.map((step) => (
          <li
            key={step.id ?? `${step.at} ${step.label}`}
            data-kind={step.kind}
            data-failed={step.failed}
          >
            <time dateTime={new Date(step.at).toISOString()}>{clock(step.at)}</time>
            <Entry step={step} />
          </li>
        ))}
      </ol>
      {steps.length > FEW && (
        <button type="button" className="link" onClick={() => setLong(!isLong)}>
          {isLong ? "Show less" : `Show all ${steps.length}`}
        </button>
      )}
    </section>
  );
}

function Entry({ step: { kind, label, detail, failed } }: { step: Step }) {
  const title = (
    <>
      {label}
      {failed && <em>It failed</em>}
    </>
  );
  if (!detail) return <p>{title}</p>;
  const isWords = kind === "say" || kind === "think";
  return (
    <details>
      <summary>{title}</summary>
      {isWords ? <Prose>{detail}</Prose> : <pre>{detail}</pre>}
    </details>
  );
}
