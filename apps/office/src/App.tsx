import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { Insets } from "./office/Camera.tsx";
import { Scene } from "./office/Scene.tsx";
import { currentOffice, waitingReports } from "./offices.ts";
import { Company, staffOf } from "./sim/company.ts";
import { File } from "./ui/File.tsx";
import { Hire } from "./ui/Hire.tsx";
import { Letterhead } from "./ui/Letterhead.tsx";
import { Staff } from "./ui/Staff.tsx";
import { Tags } from "./ui/Tags.tsx";
import { openFile, startHiring, useView, visitOffice } from "./view.ts";
import { follow, type Link, useWorkshop } from "./workshop.ts";

export function App() {
  useEffect(follow, []);
  const { state, link } = useWorkshop();
  const { officeId, personId, isHiring } = useView();
  const office = currentOffice(state, officeId);
  const tags = useRef(new Map<string, HTMLElement>());

  const waiting = useMemo(() => waitingReports(state), [state]);
  useEffect(() => {
    const title = office ? `${office.title} · Obradoiro` : "Obradoiro";
    document.title = waiting.length ? `(${waiting.length}) ${title}` : title;
  }, [office, waiting]);

  const id = office?.id ?? "";
  // You stay in the same office until it closes or you leave.
  useEffect(() => {
    if (id && id !== officeId) visitOffice(id);
  }, [id, officeId]);
  // The company outlives every change of state: people walk from where they are.
  const company = useMemo(() => new Company(useWorkshop.getState().state, id), [id]);
  useEffect(() => company.sync(state), [company, state]);

  const everybody = useMemo(() => (office ? staffOf(state, office) : []), [state, office]);
  // Whoever has been let go may still be on the way to the door, but is not one of them.
  const staff = useMemo(
    () => everybody.filter(({ status }) => status !== "dismissed"),
    [everybody],
  );
  const person = staff.find((agent) => agent.id === personId);
  useSyncExternalStore(company.subscribe, () => company.version);
  // You see them to the door.
  const isLeaving = CAN_DRAW && !person && company.people.has(personId ?? "");
  useEffect(() => {
    if (personId && !person && !isLeaving) openFile(null);
  }, [personId, person, isLeaving]);
  const insets = useInsets(person !== undefined || isHiring);

  /** Opens whatever is in the meeting room or, if that is nothing of yours, what came in first. */
  const review = () => {
    const here = waiting.filter((report) => report.officeId === id);
    const next = here.find(({ agentId }) => agentId === company.meeting?.guestId) ?? here[0];
    const { officeId, agentId } = next ?? waiting[0] ?? {};
    if (!officeId || !agentId) return;
    if (officeId !== id) visitOffice(officeId);
    openFile(agentId);
  };

  return (
    <main>
      <div className="scene">
        {CAN_DRAW ? (
          <Scene
            company={company}
            personId={person || isLeaving ? personId : null}
            insets={insets}
            tags={tags}
            onPick={openFile}
          />
        ) : (
          office && <Undrawn />
        )}
      </div>
      <Tags staff={everybody} tags={tags} />
      <Letterhead office={office} state={state} link={link} waiting={waiting} onReview={review} />
      <Staff staff={staff} openId={personId} />
      {office && person && <File agent={person} office={office} state={state} />}
      {!office && <Notice link={link} />}
      {isHiring && <Hire office={office} />}
    </main>
  );
}

const CAN_DRAW = document.createElement("canvas").getContext("webgl2") !== null;

const narrow = matchMedia("(max-width: 760px)");
const onNarrow = (listener: () => void) => {
  narrow.addEventListener("change", listener);
  return () => narrow.removeEventListener("change", listener);
};

/** What the panels cover of the scene. The stylesheet has the same sizes. */
function useInsets(panelOpen: boolean): Insets {
  const small = useSyncExternalStore(onNarrow, () => narrow.matches);
  return useMemo(
    () =>
      small
        ? { left: 0, right: 0, top: 70, bottom: panelOpen ? innerHeight * 0.6 : 70 }
        : { left: 264, right: panelOpen ? 440 : 0, top: 30, bottom: 0 },
    [small, panelOpen],
  );
}

/** In the place of the drawing, so the panels go over it. */
function Undrawn() {
  return (
    <section className="notice">
      <h2>This browser cannot draw the office</h2>
      <p>It needs WebGL 2. Everybody is on the list, and you can review their work from there.</p>
    </section>
  );
}

/** People who install the package have no folder to go to, and type something else. */
const { VITE_COMMAND: PACKAGE } = import.meta.env;
const PLACE = PACKAGE ? "in a terminal" : "in the folder of Obradoiro";

/** What to show when there is no company to look at. */
function Notice({ link }: { link: Link }) {
  const openers = useWorkshop(({ openers }) => openers);
  if (link === "opening") return null;
  if (link !== "open") {
    const [title, text] = {
      lost: [
        "The office is closed",
        `Run ${PACKAGE ?? "npm start"} ${PLACE}. This page opens by itself.`,
      ],
      locked: ["This door is locked", "Open the link that Obradoiro printed when it started."],
    }[link];
    return (
      <section className="notice">
        <h2>{title}</h2>
        <p>{text}</p>
      </section>
    );
  }
  return (
    <section className="notice">
      <h2>Nobody has come in yet</h2>
      <p>
        Talk to your agents as always, in any of your projects, and their office opens here. If you
        have not connected your tools yet, run this {PLACE}:
      </p>
      <p>
        <code>{PACKAGE ?? "npm start --"} connect</code>
      </p>
      {openers.length > 0 && (
        <p className="verdicts">
          <button type="button" className="main" onClick={startHiring}>
            Open an office from here
          </button>
        </p>
      )}
    </section>
  );
}
