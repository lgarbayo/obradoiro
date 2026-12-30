import { useState } from "react";
import { useView } from "../src/view.ts";

/** For whoever comes in from the street. It steps aside when you open somebody's file. */
export function About() {
  const [isOpen, setOpen] = useState(true);
  const isReading = useView(({ personId }) => personId !== null);
  if (!isOpen || isReading) return null;
  return (
    <aside className="about" aria-label="About Obradoiro">
      <h2>Obradoiro</h2>
      <p>
        The workshop where your coding agents work. This company is made up. When somebody finishes,
        review their work as if they were yours.
      </p>
      <p className="ways">
        <a href="https://github.com/lgarbayo/obradoiro">Get it for your agents</a>
        <button type="button" className="link" onClick={() => setOpen(false)}>
          Just look around
        </button>
      </p>
    </aside>
  );
}
