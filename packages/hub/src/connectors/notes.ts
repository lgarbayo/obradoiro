import type { Agent } from "@agent-factory/protocol";

/** For the agent that did the work and is still there. */
export const notesForAgent = (feedback: string) =>
  `Your report has been reviewed, and it needs changes:

${feedback}

Make them and report again. Whoever gave you this task has not seen these notes, so say in the new report what the review asked for.`;

/** For the CEO, when the agent has already left. */
export const notesForCeo = ({ name, id }: Pick<Agent, "id" | "name">, feedback: string) =>
  `I have reviewed the work of the sub-agent "${name}" (${id.slice(id.indexOf(":") + 1)}) and it needs changes:

${feedback}

Send these notes to that same sub-agent if it can still take messages. If not, give them to a new one.`;
