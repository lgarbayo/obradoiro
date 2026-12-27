import type { Agent, FactoryState, Office, Report } from "@agent-factory/protocol";

/**
 * The office to show: the one you are in or, when there is none, the one with most to see. That is
 * one with something for you to read, then one with people at work, then the last that changed.
 */
export function currentOffice(state: FactoryState, chosen: string | null): Office | undefined {
  const office = state.offices[chosen ?? ""];
  if (office) return office;
  const interest = ({ id }: Office) => {
    if (waitingReports(state).some(({ officeId }) => officeId === id)) return 2;
    const isBusy = ({ officeId, managerId, finishedAt }: Agent) =>
      officeId === id && managerId !== null && finishedAt === null;
    return Object.values(state.agents).some(isBusy) ? 1 : 0;
  };
  return Object.values(state.offices).sort(
    (a, b) => interest(b) - interest(a) || b.updatedAt - a.updatedAt,
  )[0];
}

/** The reports nobody has said anything about, in the order they came in. */
export const waitingReports = (state: FactoryState): Report[] =>
  Object.values(state.reports)
    .filter(({ status }) => status === "pending")
    .sort((a, b) => a.submittedAt - b.submittedAt);
