import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import type { Group } from "three";
import { plain } from "../ink/material.ts";
import { Parts } from "../ink/parts.ts";
import { CLOCK } from "./furniture.ts";

/** It tells the real time. */
export function Clock() {
  const hours = useRef<Group>(null);
  const minutes = useRef<Group>(null);
  const [short, long] = useMemo(
    () => [
      new Parts().box([0.03, 0.15, 0.012], [0, -0.02, 0], "ink").build(),
      new Parts().box([0.022, 0.235, 0.012], [0, -0.02, 0.012], "ink").build(),
    ],
    [],
  );

  useFrame(() => {
    const now = new Date();
    const minute = now.getMinutes() + now.getSeconds() / 60;
    const turn = -Math.PI * 2;
    minutes.current?.rotation.set(0, 0, (minute / 60) * turn);
    hours.current?.rotation.set(0, 0, (((now.getHours() % 12) + minute / 60) / 12) * turn);
  });

  return (
    <group position={[CLOCK.x, CLOCK.y, CLOCK.z]}>
      <group ref={hours}>
        <mesh geometry={short} material={plain} />
      </group>
      <group ref={minutes}>
        <mesh geometry={long} material={plain} />
      </group>
    </group>
  );
}
