import type { Agent } from "@agent-factory/protocol";
import type { RefObject } from "react";
import { doing, needsYou } from "./words.ts";

/** The labels over everybody's head. The scene moves them; this only writes them. */
export function Tags({
  staff,
  tags,
}: {
  staff: Agent[];
  tags: RefObject<Map<string, HTMLElement>>;
}) {
  return (
    <div className="tags" aria-hidden="true">
      {staff.map((agent) => (
        <div
          key={agent.id}
          className="tag"
          data-urgent={needsYou(agent) || undefined}
          hidden
          ref={(element) => {
            if (element) tags.current.set(agent.id, element);
            return () => {
              tags.current.delete(agent.id);
            };
          }}
        >
          <div className="paper">
            <b>{agent.name}</b>
            {agent.number > 0 && <span>{doing(agent)}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}
