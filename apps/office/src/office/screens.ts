import type { Agent } from "@agent-factory/protocol";
import type { Company } from "../sim/company.ts";
import type { Layout } from "../sim/layout.ts";
import { EAST } from "../sim/layout.ts";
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
};

/** What somebody has on their screen. */
export function pictureOf(agent: Agent | undefined): Picture {
  if (!agent) return "off";
  if (agent.status === "waiting" || agent.status === "reporting") return "help";
  if (agent.status !== "working") return "off";
  return PICTURE_OF[agent.activity?.kind ?? "think"] ?? "write";
}

/** Every screen in the office, each showing what its owner is doing. */
export function screensOf(company: Company, { desks, ceo }: Layout): Screen[] {
  const atWork = (id: string | undefined) => {
    const body = company.bodies.get(id ?? "");
    return body?.seat ? company.agent(body.id) : undefined;
  };
  return [
    ...desks.map((desk, i) => ({
      ...onDesk(desk, SCREEN),
      seed: i + 1,
      picture: () => pictureOf(atWork(company.owners()[i])),
    })),
    {
      ...onDesk({ ...ceo.desk, yaw: EAST }, { ...SCREEN, x: SCREEN.x - 0.04 }),
      seed: 77,
      picture: () => pictureOf(atWork(company.ceoId)),
    },
  ];
}
