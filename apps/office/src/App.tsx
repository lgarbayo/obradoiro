import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { follow, type Link, useFactory } from "./factory.ts";
import type { Insets } from "./office/Camera.tsx";
import { Scene } from "./office/Scene.tsx";
import { Company, staffOf } from "./sim/company.ts";
import { File } from "./ui/File.tsx";
import { Letterhead } from "./ui/Letterhead.tsx";
import { Staff } from "./ui/Staff.tsx";
import { Tags } from "./ui/Tags.tsx";
import { currentOffice, openFile, useView } from "./view.ts";

export function App() {
  useEffect(follow, []);
  const { state, link } = useFactory();
  const { officeId, personId, theme } = useView();
  const office = currentOffice(state, officeId);
  const tags = useRef(new Map<string, HTMLElement>());

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    document.title = office ? `${office.title} · Agent Factory` : "Agent Factory";
  }, [office]);

  const id = office?.id ?? "";
  // The company outlives every change of state: people walk from where they are.
  const company = useMemo(() => new Company(useFactory.getState().state, id), [id]);
  useEffect(() => company.sync(state), [company, state]);

  const staff = useMemo(() => (office ? staffOf(state, office) : []), [state, office]);
  const person = staff.find((agent) => agent.id === personId);
  const insets = useInsets(person !== undefined);

  return (
    <main>
      <div className="scene">
        <Scene
          company={company}
          theme={theme}
          personId={person?.id ?? null}
          insets={insets}
          tags={tags}
          onPick={openFile}
        />
      </div>
      <Tags staff={staff} tags={tags} />
      <Letterhead office={office} state={state} link={link} />
      <Staff staff={staff} openId={personId} />
      {office && person && <File agent={person} office={office} />}
      {!office && <Notice link={link} />}
    </main>
  );
}

const narrow = matchMedia("(max-width: 760px)");
const onNarrow = (listener: () => void) => {
  narrow.addEventListener("change", listener);
  return () => narrow.removeEventListener("change", listener);
};

/** What the panels cover of the scene. The stylesheet has the same sizes. */
function useInsets(fileOpen: boolean): Insets {
  const small = useSyncExternalStore(onNarrow, () => narrow.matches);
  return useMemo(
    () =>
      small
        ? { left: 0, right: 0, top: 70, bottom: fileOpen ? innerHeight * 0.6 : 70 }
        : { left: 264, right: fileOpen ? 440 : 0, top: 30, bottom: 0 },
    [small, fileOpen],
  );
}

/** What to show when there is no company to look at. */
function Notice({ link }: { link: Link }) {
  if (link === "opening") return null;
  if (link !== "open") {
    const [title, text] = {
      lost: ["The factory is closed", "Start it with npm start. This page opens by itself."],
      locked: ["This door is locked", "Open the link that Agent Factory printed when it started."],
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
      <p>Threads of T3 Code show up on their own. To let in Claude Code or Codex, run:</p>
      <p>
        <code>npm start -- connect claude</code>
        <br />
        <code>npm start -- connect codex</code>
      </p>
    </section>
  );
}
