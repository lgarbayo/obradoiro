import { useFrame } from "@react-three/fiber";
import { useMemo, useSyncExternalStore } from "react";
import { Mesh, Vector3 } from "three";
import { plain, wearing } from "../ink/material.ts";
import { Parts } from "../ink/parts.ts";
import { sweatshirt } from "../ink/theme.ts";
import { createFigure } from "../people/figure.ts";
import { apply, draw, ease, newPose } from "../people/poses.ts";
import type { Company } from "../sim/company.ts";
import type { Person } from "../sim/person.ts";

/** What people hold in their right hand. */
const PAPER = new Parts()
  .box([0.2, 0.28, 0.008], [-0.05, -0.2, 0.05], "paper", [0.5, 0, 0])
  .box([0.13, 0.012, 0.004], [-0.05, -0.02, 0.07], "ink", [0.5, 0, 0])
  .box([0.13, 0.012, 0.004], [-0.05, -0.07, 0.044], "ink", [0.5, 0, 0])
  .build();
/** What they take home when they are let go. It hangs from the chest, between the hands. */
const BOX = new Parts()
  .box([0.4, 0.24, 0.28], [0, -0.03, 0.33])
  .box([0.07, 0.16, 0.012], [-0.1, 0.15, 0.33], "ink", [0, 0, 0.14])
  .cylinder(0.035, 0.07, [0.09, 0.2, 0.31], "ink")
  .ball(0.065, [0.09, 0.31, 0.31], "accent")
  .build();
const MUG = new Parts().cylinder(0.042, 0.095, [0, -0.09, 0.055]).build();

const heads = new WeakMap<Person, Vector3>();

/** Where somebody's head is, whatever their pose. */
export const headOf = (person: Person): Vector3 | undefined => heads.get(person);

export function People({
  company,
  onPick,
}: {
  company: Company;
  onPick: (agentId: string) => void;
}) {
  useSyncExternalStore(company.subscribe, () => company.version);
  return [...company.people.values()].map((person) => (
    <Somebody key={person.id} person={person} company={company} onPick={onPick} />
  ));
}

function Somebody({
  person,
  company,
  onPick,
}: {
  person: Person;
  company: Company;
  onPick: (agentId: string) => void;
}) {
  const boss = person.number === 0;
  const { mesh, bones } = useMemo(
    () =>
      createFigure(
        boss ? "ceo" : "employee",
        wearing(boss ? "#ffffff" : sweatshirt(person.number)),
      ),
    [boss, person.number],
  );
  const poses = useMemo(() => ({ now: newPose(), next: newPose(), started: false }), []);
  const { sheet, mug, box } = useMemo(() => {
    const sheet = new Mesh(PAPER, plain);
    const mug = new Mesh(MUG, plain);
    const box = new Mesh(BOX, plain);
    bones.handR.add(sheet, mug);
    bones.spine.add(box);
    return { sheet, mug, box };
  }, [bones]);

  useFrame((_, delta) => {
    const { time } = company;
    // Everybody has their own rhythm.
    const shift = person.number * 1.37;
    draw(
      person.pose,
      {
        time: time + shift,
        since: time - person.since,
        stride: person.stride,
        carrying: person.carrying,
        glum: person.glum,
      },
      poses.next,
    );
    if (poses.started) ease(poses.now, poses.next, Math.min(delta, 0.1));
    else poses.now.set(poses.next);
    poses.started = true;
    apply(poses.now, bones);
    mesh.visible = !person.isHidden;
    sheet.visible = person.carrying === "paper";
    box.visible = person.carrying === "box";
    mug.visible = person.pose === "sip";
    mesh.position.set(person.x, person.y, person.z);
    mesh.rotation.y = person.yaw;
    heads.set(person, bones.head.getWorldPosition(heads.get(person) ?? new Vector3()));
  });

  return (
    <primitive
      object={mesh}
      onClick={(event: { stopPropagation: () => void }) => {
        event.stopPropagation();
        onPick(person.id);
      }}
    />
  );
}
