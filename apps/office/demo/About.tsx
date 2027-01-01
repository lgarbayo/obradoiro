import { useState } from "react";
import { useView } from "../src/view.ts";

/** For whoever comes in from the street. It steps aside when there is something else to read. */
export function About() {
  const [isOpen, setOpen] = useState(true);
  const isReading = useView(({ personId, isHiring }) => personId !== null || isHiring);
  if (!isOpen || isReading) return null;
  return (
    <aside className="about" aria-label="About Obradoiro">
      <h2>Obradoiro</h2>
      <p>
        The workshop where your coding agents work. This company is made up, but you can run it as
        if it were yours: hire somebody, see how they work and review what they hand in.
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
