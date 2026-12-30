import type { Agent } from "@obradoiro/protocol";
import { useEffect, useMemo, useRef } from "react";
import { Color, type InstancedMesh, Matrix4, MeshBasicMaterial } from "three";
import { Parts } from "../ink/parts.ts";
import { sweatshirt } from "../ink/theme.ts";
import type { Company } from "../sim/company.ts";
import { useWorkshop } from "../workshop.ts";
import { BOARD } from "./furniture.ts";

const NOTE = new Parts().box([0.1, 0.1, 0.012], [0, -0.05, 0]).build();
const material = new MeshBasicMaterial();
const PER_ROW = 4;
const ROWS = 6;
const MOST = PER_ROW * ROWS * 3;

/** The board with the work of the company: a note for each employee, in their colour. */
export function Board({ company }: { company: Company }) {
  const state = useWorkshop((workshop) => workshop.state);
  const mesh = useRef<InstancedMesh>(null);
  const [place, color] = useMemo(() => [new Matrix4(), new Color()], []);

  useEffect(() => {
    const notes = mesh.current;
    if (!notes || !state) return;
    const filled = [0, 0, 0];
    let count = 0;
    for (const agent of company.staff().reverse()) {
      const column = columnOf(agent);
      if (agent.number === 0 || column === undefined) continue;
      const i = filled[column] ?? 0;
      if (i >= PER_ROW * ROWS) continue;
      filled[column] = i + 1;
      // Stuck by hand, so never quite straight.
      const tilt = Math.sin(agent.number * 7.3) * 0.12;
      place
        .makeRotationZ(tilt)
        .setPosition(
          BOARD.x + (column - 1) * BOARD.column + ((i % PER_ROW) - (PER_ROW - 1) / 2) * 0.135,
          BOARD.top - Math.floor(i / PER_ROW) * 0.155,
          BOARD.z,
        );
      notes.setMatrixAt(count, place);
      notes.setColorAt(count, color.set(sweatshirt(agent.number)));
      count++;
    }
    notes.count = count;
    notes.instanceMatrix.needsUpdate = true;
    if (notes.instanceColor) notes.instanceColor.needsUpdate = true;
  }, [company, state, place, color]);

  return <instancedMesh ref={mesh} args={[NOTE, material, MOST]} frustumCulled={false} />;
}

/** In progress, to review, done. */
function columnOf({ status }: Agent): number | undefined {
  if (status === "working" || status === "waiting") return 0;
  if (status === "reporting") return 1;
  return status === "done" ? 2 : undefined;
}
