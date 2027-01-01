import type { Agent } from "@obradoiro/protocol";
import { type KeyboardEvent, useState } from "react";
import { tell } from "../workshop.ts";
import { called } from "./words.ts";

/** Says something to whoever can hear you: the CEO and, in some tools, the others. */
export function Talk({ agent }: { agent: Agent }) {
  const [text, setText] = useState("");
  const [isSending, setSending] = useState(false);
  const [complaint, setComplaint] = useState<string>();

  const send = async () => {
    if (!text.trim()) return;
    setSending(true);
    setComplaint(undefined);
    try {
      await tell(agent.id, text.trim());
      setText("");
    } catch (error) {
      setComplaint((error as Error).message);
    }
    setSending(false);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) send();
  };

  return (
    <form
      className="review plain talk"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <label htmlFor="message">
        {agent.number === 0 ? "Talk to the CEO" : `Talk to ${called(agent)}`}
      </label>
      <textarea
        id="message"
        rows={2}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        aria-describedby={complaint && "unheard"}
        disabled={isSending}
      />
      <div className="verdicts">
        <button type="submit" className="main" disabled={isSending || !text.trim()}>
          {isSending ? "One moment" : "Send"}
        </button>
      </div>
      {complaint && (
        <p id="unheard" className="complaint" role="alert">
          {complaint}
        </p>
      )}
    </form>
  );
}
