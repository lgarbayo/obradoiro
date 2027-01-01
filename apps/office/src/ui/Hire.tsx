import type { OpenTool } from "@obradoiro/hub/hub";
import type { Office } from "@obradoiro/protocol";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { openFile, visitOffice } from "../view.ts";
import { hire, open, tools, useAbilities, useWorkshop } from "../workshop.ts";
import { toolOf } from "./words.ts";

const ELSEWHERE = "elsewhere";

/** Gives somebody new something to do, here or in an office of their own. */
export function Hire({ office }: { office: Office | undefined }) {
  const openers = useWorkshop(({ openers }) => openers);
  const abilities = useAbilities(office);
  const canStay = canHire(abilities);
  const [isNew, setNew] = useState(!canStay);
  const [offers, setOffers] = useState<OpenTool[]>([]);
  const [source, setSource] = useState(office?.source);
  const [folder, setFolder] = useState(office?.folder);
  const [path, setPath] = useState("");
  const [model, setModel] = useState("");
  const [text, setText] = useState("");
  const [isSending, setSending] = useState(false);
  const [complaint, setComplaint] = useState<string>();
  const field = useRef<HTMLTextAreaElement>(null);

  const here = office && canStay && !(isNew && openers.length) ? office : undefined;
  const offer = here
    ? offers.find((each) => each.source === here.source)
    : (offers.find((each) => each.source === source) ?? offers[0]);
  const folders = offer?.folders ?? [];
  const chosen = folders.find((each) => each.path === folder)?.path ?? folders[0]?.path;
  const isElsewhere = offer && !offer.isPicky && (folder === ELSEWHERE || !chosen);
  const models = offer?.models ?? [];

  useEffect(() => {
    tools().then(setOffers, ({ message }) => setComplaint(message));
    // On a phone, the keyboard would cover everything else.
    if (matchMedia("(pointer: fine)").matches) field.current?.focus({ preventScroll: true });
    const onKey = (event: globalThis.KeyboardEvent) => event.key === "Escape" && openFile(null);
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const send = async () => {
    if (!text.trim()) {
      setComplaint("Say what needs doing first.");
      field.current?.focus();
      return;
    }
    setSending(true);
    setComplaint(undefined);
    const job = { text: text.trim(), model: models.find(({ id }) => id === model)?.id };
    try {
      if (here) return openFile((await hire(here.id, job)) ?? here.ceoId);
      const where = isElsewhere ? path.trim() : chosen;
      if (!offer || !where) throw new Error("Choose a folder first.");
      const officeId = await open(offer.source, { ...job, folder: where });
      visitOffice(officeId);
      openFile(useWorkshop.getState().state.offices[officeId]?.ceoId ?? null);
    } catch (error) {
      setComplaint((error as Error).message);
      setSending(false);
    }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) send();
  };
  const whatHappens = () => {
    if (here) {
      return abilities.includes("hire")
        ? "They start right away, and hand their work in to you."
        : "The CEO gets this, and hires somebody for it.";
    }
    if (!offer) return "";
    return offer.source === "t3-code"
      ? "It starts as a new thread in T3 Code, and hires whoever it needs."
      : `${toolOf(offer)} starts there, and can change its files without asking. It stops when you close Obradoiro.`;
  };

  return (
    <aside className="file hiring" aria-label="Hire">
      <div className="head">
        <h2>{here ? "Hire somebody" : "Open an office"}</h2>
        <button type="button" className="close" onClick={() => openFile(null)}>
          Close
        </button>
      </div>

      <div className="sheet">
        <fieldset disabled={isSending}>
          {office && canStay && openers.length > 0 && (
            <fieldset className="choice">
              <legend>Where?</legend>
              <label>
                <input type="radio" name="where" checked={!isNew} onChange={() => setNew(false)} />
                <b>In this office</b>
                <span>{office.title}</span>
              </label>
              <label>
                <input type="radio" name="where" checked={isNew} onChange={() => setNew(true)} />
                <b>In a new office</b>
                <span>With a CEO of its own, in the folder you choose.</span>
              </label>
            </fieldset>
          )}
          {!here && offer && (
            <>
              {offers.length > 1 && (
                <Choice
                  name="Tool"
                  value={offer.source}
                  options={offers.map((each) => ({ id: each.source, name: toolOf(each) }))}
                  onChange={setSource}
                />
              )}
              {folders.length > 0 && (
                <Choice
                  name={offer.isPicky ? "Project" : "Folder"}
                  value={isElsewhere ? ELSEWHERE : chosen}
                  options={[
                    ...folders.map((each) => ({ id: each.path, name: each.name })),
                    ...(offer.isPicky ? [] : [{ id: ELSEWHERE, name: "Another folder" }]),
                  ]}
                  onChange={setFolder}
                />
              )}
              {isElsewhere && (
                <div>
                  <label htmlFor="path">{folders.length ? "Which one?" : "Folder"}</label>
                  <input
                    id="path"
                    value={path}
                    placeholder="/home/you/your-project"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    onChange={(event) => setPath(event.target.value)}
                  />
                </div>
              )}
              {!isElsewhere && chosen && <p className="path">{chosen}</p>}
              {offer.isPicky && !chosen && (
                <p className="aside">{toolOf(offer)} has no projects yet. Add one there first.</p>
              )}
            </>
          )}
          {models.length > 0 && (
            <Choice
              name="Model"
              value={model}
              options={[{ id: "", name: here ? "Same as the CEO" : "The one you use" }, ...models]}
              onChange={setModel}
            />
          )}
        </fieldset>
      </div>

      <div className="review plain">
        <label htmlFor="task">What needs doing?</label>
        <textarea
          id="task"
          ref={field}
          rows={4}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          aria-describedby="outcome"
          disabled={isSending}
        />
        <p id="outcome" className={complaint ? "complaint" : "aside"} role={complaint && "alert"}>
          {complaint ?? whatHappens()}
        </p>
        <div className="verdicts">
          <button type="button" className="main" disabled={isSending} onClick={send}>
            {isSending ? "One moment" : here ? "Hire" : "Open the office"}
          </button>
        </div>
      </div>
    </aside>
  );
}

function Choice({
  name,
  value,
  options,
  onChange,
}: {
  name: string;
  value: string | undefined;
  options: { id: string; name: string }[];
  onChange: (id: string) => void;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id}>{name}</label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Somebody who cannot be hired from here can still be asked for. */
export const canHire = (abilities: string[]) =>
  abilities.includes("hire") || abilities.includes("tell");
