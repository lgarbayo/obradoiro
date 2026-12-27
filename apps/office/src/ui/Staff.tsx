import type { Agent } from "@agent-factory/protocol";
import { openFile } from "../view.ts";
import { Hood } from "./Hood.tsx";
import { doing, needsYou } from "./words.ts";

/** Everybody in the company. The way in for whoever does not use the 3D office. */
export function Staff({ staff, openId }: { staff: Agent[]; openId: string | null }) {
  const [ceo, ...employees] = staff;
  if (!ceo) return null;
  // Whoever is at work goes first, and then the last ones to finish.
  const order = employees.sort(
    (a, b) => Number(isOver(a)) - Number(isOver(b)) || b.updatedAt - a.updatedAt,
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

const isOver = ({ status }: Agent) => ["done", "failed", "stopped"].includes(status);
