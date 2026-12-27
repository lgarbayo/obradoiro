import { useFrame } from "@react-three/fiber";
import { useMemo, useSyncExternalStore } from "react";
import { Vector3 } from "three";
import { wearing } from "../ink/material.ts";
import { sweatshirt } from "../ink/theme.ts";
import { createFigure } from "../people/figure.ts";
import { apply, draw, ease, newPose } from "../people/poses.ts";
import type { Body, Company } from "../sim/company.ts";

const heads = new WeakMap<Body, Vector3>();

/** Where somebody's head is, whatever their pose. */
export const headOf = (body: Body): Vector3 | undefined => heads.get(body);

export function People({
  company,
  onPick,
}: {
  company: Company;
  onPick: (agentId: string) => void;
}) {
  useSyncExternalStore(company.subscribe, () => company.version);
  return [...company.bodies.values()].map((body) => (
    <Person key={body.id} body={body} company={company} onPick={onPick} />
  ));
}

function Person({
  body,
  company,
  onPick,
}: {
  body: Body;
  company: Company;
  onPick: (agentId: string) => void;
}) {
  const boss = body.number === 0;
  const { mesh, bones } = useMemo(
    () =>
      createFigure(boss ? "ceo" : "employee", wearing(boss ? "#ffffff" : sweatshirt(body.number))),
    [boss, body.number],
  );
  const poses = useMemo(() => ({ now: newPose(), next: newPose(), started: false }), []);

  useFrame((_, delta) => {
    const { time } = company;
    // Everybody has their own rhythm.
    const shift = body.number * 1.37;
    draw(
      body.pose,
      {
        time: time + shift,
        since: time - body.since,
        stride: body.stride,
        carrying: body.carrying,
      },
      poses.next,
    );
    if (poses.started) ease(poses.now, poses.next, Math.min(delta, 0.1));
    else poses.now.set(poses.next);
    poses.started = true;
    apply(poses.now, bones);
    mesh.position.set(body.x, body.y, body.z);
    mesh.rotation.y = body.yaw;
    heads.set(body, bones.head.getWorldPosition(heads.get(body) ?? new Vector3()));
  });

  return (
    <primitive
      object={mesh}
      onClick={(event: { stopPropagation: () => void }) => {
        event.stopPropagation();
        onPick(body.id);
      }}
    />
  );
}
