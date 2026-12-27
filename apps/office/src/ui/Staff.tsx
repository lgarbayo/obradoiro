import type { Agent } from "@agent-factory/protocol";
import { openFile } from "../view.ts";
import { Hood } from "./Hood.tsx";
import { doing, isOver, needsYou } from "./words.ts";

/** Everybody in the company. The way in for whoever does not use the 3D office. */
export function Staff({ staff, openId }: { staff: Agent[]; openId: string | null }) {
  const [ceo, ...employees] = staff;
  if (!ceo) return null;
  // Whoever needs you goes first, in the order they came. Then the ones at work, who keep their
  // place whatever they do, and then the last ones to finish.
  const group = (agent: Agent) => (needsYou(agent) ? 0 : isOver(agent) ? 2 : 1);
  const order = employees.sort(
    (a, b) =>
      group(a) - group(b) ||
      [a.updatedAt - b.updatedAt, a.number - b.number, b.updatedAt - a.updatedAt][group(a)] ||
      0,
  );
  return (
    <nav className="staff" aria-label="Staff">
      <ul>
        {[ceo, ...order].map((agent) => (
          <li key={agent.id}>
            <button
              type="button"
              className={isOver(agent) ? "over" : undefined}
              data-urgent={needsYou(agent) || undefined}
              aria-current={agent.id === openId || undefined}
              onClick={() => openFile(agent.id === openId ? null : agent.id)}
            >
              <Hood number={agent.number} />
              <span className="name">{agent.name}</span>
              <span className="doing">{doing(agent)}</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
