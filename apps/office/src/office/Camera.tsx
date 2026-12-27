import { CameraControls } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import { MathUtils, type PerspectiveCamera } from "three";
import type { Company } from "../sim/company.ts";
import type { Rect } from "../sim/layout.ts";
import { angleFor, cameraFor, DEGREE, frameOffice, middleOf, type Vector } from "./framing.ts";

/** How far the camera is from whoever it follows. */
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
  const room = {
    width: Math.max(200, width - left - right),
    height: Math.max(200, height - top - bottom),
  };
  const azimuth = angleFor(room);
  const whole = frameOffice(floor, azimuth, room, height);

  useEffect(() => {
    const view = controls.current;
    if (!view) return;
    const person = personId ? company.people.get(personId) : undefined;
    const target: Vector = person ? [person.x, 0.8, person.z] : middleOf(floor);
    const from = cameraFor(target, azimuth, person ? CLOSE_UP : whole.distance);
    view.setLookAt(...from, ...target, true);
  }, [company, floor, personId, azimuth, whole.distance]);

  useFrame((_, delta) => {
    const person = personId ? company.people.get(personId) : undefined;
    if (person && !person.seat) controls.current?.moveTo(person.x, 0.8, person.z, true);

    // Keeps the middle of the picture in the middle of what the panels leave free.
    const share = 1 - Math.exp(-9 * Math.min(delta, 0.1));
    const { x, y } = person ? { x: 0, y: 0 } : whole;
    shift.current.x = MathUtils.lerp(shift.current.x, x + (right - left) / 2, share);
    shift.current.y = MathUtils.lerp(shift.current.y, y + (bottom - top) / 2, share);
    camera.setViewOffset(width, height, shift.current.x, shift.current.y, width, height);
  });

  return (
    <CameraControls
      ref={controls}
      makeDefault
      minDistance={5}
      maxDistance={Math.max(80, whole.distance)}
      minPolarAngle={20 * DEGREE}
      maxPolarAngle={82 * DEGREE}
      minAzimuthAngle={4 * DEGREE}
      maxAzimuthAngle={86 * DEGREE}
      smoothTime={0.32}
      draggingSmoothTime={0.08}
    />
  );
}
