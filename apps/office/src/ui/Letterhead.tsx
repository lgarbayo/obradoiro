import type { Office, Report, WorkshopState } from "@obradoiro/protocol";
import { startHiring, visitOffice } from "../view.ts";
import { type Link, useAbilities, useWorkshop } from "../workshop.ts";
import { canHire } from "./Hire.tsx";
import { count, toolOf } from "./words.ts";

/** Which office this is, and the way to the others. */
export function Letterhead({
  office,
  state,
  link,
  waiting,
  onReview,
}: {
  office: Office | undefined;
  state: WorkshopState;
  link: Link;
  /** The reports that are waiting for you, in any office. */
  waiting: Report[];
  onReview: () => void;
}) {
  const offices = Object.values(state.offices).sort((a, b) => a.openedAt - b.openedAt);
  const waitingIn = (id: string) => waiting.filter(({ officeId }) => officeId === id).length;
  const here = office ? waitingIn(office.id) : 0;
  const openers = useWorkshop(({ openers }) => openers);
  const hires = canHire(useAbilities(office)) || openers.length > 0;
  const call = here ? `Review ${count(here, "report")}` : "Review in another office";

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
                {waitingIn(id) > 0 && ` (${waitingIn(id)} to review)`}
              </option>
            ))}
          </select>
        ) : (
          <h1>{office?.title ?? "Obradoiro"}</h1>
        )}
        {office && <p>{[office.project, toolOf(office)].filter(Boolean).join(" · ")}</p>}
      </div>
      <div className="switches">
        {link === "lost" && <span className="lost">Not connected</span>}
        {office && hires && link === "open" && (
          <button type="button" onClick={startHiring}>
            Hire
          </button>
        )}
        {waiting.length > 0 && (
          <button type="button" className="main" onClick={onReview} aria-label={call}>
            {/* There is no room for the whole sentence on a phone. */}
            <span className="wide">{call}</span>
            <span className="narrow">Review {waiting.length}</span>
          </button>
        )}
      </div>
    </header>
  );
}
