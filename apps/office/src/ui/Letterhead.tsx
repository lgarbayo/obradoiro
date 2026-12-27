import type { FactoryState, Office } from "@agent-factory/protocol";
import type { Link } from "../factory.ts";
import { setTheme, useView, visitOffice } from "../view.ts";
import { toolOf } from "./words.ts";

/** Which office this is, and the way to the others. */
export function Letterhead({
  office,
  state,
  link,
}: {
  office: Office | undefined;
  state: FactoryState;
  link: Link;
}) {
  const theme = useView((view) => view.theme);
  const offices = Object.values(state.offices).sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <header className="letterhead">
      <div className="where">
        {offices.length > 1 ? (
          <select
            aria-label="Office"
            value={office?.id}
            onChange={(event) => visitOffice(event.target.value)}
          >
            {offices.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        ) : (
          <h1>{office?.title ?? "Agent Factory"}</h1>
        )}
        {office && <p>{[office.project, toolOf(office)].filter(Boolean).join(" · ")}</p>}
      </div>
      <div className="switches">
        {link === "lost" && <span className="lost">Not connected</span>}
        <button type="button" onClick={() => setTheme(theme === "day" ? "night" : "day")}>
          {theme === "day" ? "Night" : "Day"}
        </button>
      </div>
    </header>
  );
}
