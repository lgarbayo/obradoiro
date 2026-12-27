import { CameraControls } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import { MathUtils, type PerspectiveCamera } from "three";
import type { Company } from "../sim/company.ts";
import type { Rect } from "../sim/layout.ts";

const DEGREE = Math.PI / 180;
/** On a phone the long side of the office goes away from you, so that it fits. */
const AZIMUTH = { landscape: 34 * DEGREE, portrait: 66 * DEGREE };
const POLAR = 53 * DEGREE;
export const FIELD_OF_VIEW = 28;
const CLOSE_UP = 10.5;

/** How much of the window is covered by panels, in pixels. */
export interface Insets {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Looks at the office from the south-east, where there are no walls. */
export function Camera({
  company,
  floor,
  personId,
  insets,
}: {
  company: Company;
  floor: Rect;
  /** Follows this person around. Null shows the whole office. */
  personId: string | null;
  insets: Insets;
}) {
  const controls = useRef<CameraControls>(null);
  const shift = useRef({ x: 0, y: 0 });
  const camera = useThree((three) => three.camera) as PerspectiveCamera;
  const { width, height } = useThree((three) => three.size);
  const { left, right, top, bottom } = insets;
  const room = { width: width - left - right, height: height - top - bottom };
  const azimuth = AZIMUTH[room.width < room.height ? "portrait" : "landscape"];
  const far = fit(floor, azimuth, room, height);

  useEffect(() => {
    const view = controls.current;
    if (!view) return;
    const person = personId ? company.people.get(personId) : undefined;
    const middle = { x: 0, z: (floor.z0 + floor.z1) / 2 - 0.2 };
    const { x, z } = person ?? middle;
    const [y, distance] = person ? [0.8, CLOSE_UP] : [0.9, far];
    const around = Math.sin(POLAR) * distance;
    view.setLookAt(
      x + Math.sin(azimuth) * around,
      y + Math.cos(POLAR) * distance,
      z + Math.cos(azimuth) * around,
      x,
      y,
      z,
      true,
    );
  }, [company, floor, personId, azimuth, far]);

  useFrame((_, delta) => {
    const person = personId ? company.people.get(personId) : undefined;
    if (person && !person.seat) controls.current?.moveTo(person.x, 0.8, person.z, true);

    // Keeps the middle of the picture in the middle of what the panels leave free.
    const share = 1 - Math.exp(-9 * Math.min(delta, 0.1));
    shift.current.x = MathUtils.lerp(shift.current.x, (right - left) / 2, share);
    shift.current.y = MathUtils.lerp(shift.current.y, (bottom - top) / 2, share);
    camera.setViewOffset(width, height, shift.current.x, shift.current.y, width, height);
  });

  return (
    <CameraControls
      ref={controls}
      makeDefault
      minDistance={5}
      maxDistance={80}
      minPolarAngle={20 * DEGREE}
      maxPolarAngle={82 * DEGREE}
      minAzimuthAngle={4 * DEGREE}
      maxAzimuthAngle={86 * DEGREE}
      smoothTime={0.32}
      draggingSmoothTime={0.08}
    />
  );
}

/** How far away the whole floor fits in the part of the window that is free. */
function fit(
  floor: Rect,
  azimuth: number,
  room: { width: number; height: number },
  height: number,
): number {
  const [width, depth] = [floor.x1 - floor.x0, floor.z1 - floor.z0];
  const across = width * Math.cos(azimuth) + depth * Math.sin(azimuth);
  const deep = width * Math.sin(azimuth) + depth * Math.cos(azimuth);
  const tall = deep * Math.cos(POLAR) + 3.6 * Math.sin(POLAR);
  const needed = Math.max(across / Math.max(room.width, 200), tall / Math.max(room.height, 200));
  return ((needed * height) / 2 / Math.tan((FIELD_OF_VIEW / 2) * DEGREE)) * 1.1;
}
