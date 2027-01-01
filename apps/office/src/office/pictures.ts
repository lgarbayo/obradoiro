import type { Agent } from "@obradoiro/protocol";
import type { Company } from "../sim/company.ts";
import type { Layout, Seat } from "../sim/layout.ts";
import { EAST, SOUTH } from "../sim/layout.ts";
import { SCREEN } from "./furniture.ts";
import { onDesk, type Picture, type Screen } from "./Screens.tsx";

const PICTURE_OF: Record<string, Picture> = {
  think: "think",
  read: "read",
  search: "read",
  write: "write",
  run: "run",
  web: "web",
  delegate: "report",
  tool: "write",
  say: "think",
};

/** What somebody has on their screen. */
export function pictureOf(agent: Agent | undefined): Picture {
  if (agent?.status === "waiting") return "help";
  if (agent?.status !== "working") return "off";
  return PICTURE_OF[agent.activity?.kind ?? "think"] ?? "write";
}

/** Every screen in the office. The ones on a desk show what its owner is doing. */
export function screensOf(company: Company, { desks, ceo, meeting }: Layout): Screen[] {
  const shownAt = (seat: Seat, id: string | undefined) => {
    const person = company.people.get(id ?? "");
    return pictureOf(person?.isAt(seat) ? company.agent(person.id) : undefined);
  };
  return [
    ...desks.map((desk, i) => ({
      ...onDesk(desk, SCREEN),
      seed: i + 1,
      picture: () => shownAt(desk.seat, company.deskOwner(i)),
    })),
    {
      ...onDesk({ ...ceo.desk, yaw: EAST }, { ...SCREEN, x: SCREEN.x - 0.04 }),
      seed: 77,
      picture: () => shownAt(ceo.seat, company.ceoId),
    },
    {
      x: meeting.table.x,
      y: 1.65,
      z: meeting.room.z0 + 0.16,
      yaw: SOUTH,
      tilt: 0,
      width: 2.74,
      height: 1.46,
      seed: 50,
      picture: () => (company.meeting?.guestIsSeated ? "report" : "blank"),
    },
  ];
}
