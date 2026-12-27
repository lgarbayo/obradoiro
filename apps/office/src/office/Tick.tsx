import type { CameraControls } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { type RefObject, useEffect, useMemo } from "react";
import { MathUtils, Vector3 } from "three";
import { InkPass } from "../ink/InkPass.ts";
import type { Company } from "../sim/company.ts";
import { headOf } from "./People.tsx";

/** From this far away there is only room for names. */
const FAR = 17;
/** And from here, only for whoever needs you. */
const VERY_FAR = 50;
/** From the neck to a bit over the tip of the hood. */
const HOOD = 0.5;

/** Moves the company forward, draws it, and keeps the name tags above everybody's head. */
export function Tick({
  company,
  tags,
}: {
  company: Company;
  tags: RefObject<Map<string, HTMLElement>>;
}) {
  const pen = useMemo(() => new InkPass(), []);
  useEffect(() => () => pen.dispose(), [pen]);
  const spot = useMemo(() => new Vector3(), []);

  useFrame((_, delta) => company.tick(Math.min(delta, 0.1)), -1);

  useFrame(({ gl, scene, camera, size, controls }) => {
    // Small drawings need a finer pen.
    const distance = controls ? (controls as unknown as CameraControls).distance : FAR;
    pen.render(gl, scene, camera, MathUtils.clamp(6.2 / distance ** 0.45, 1.1, 1.75));

    const shown: { tag: HTMLElement; x: number; y: number }[] = [];
    for (const [id, tag] of tags.current ?? []) {
      const body = company.bodies.get(id);
      const head = body && headOf(body);
      if (!head) {
        tag.hidden = true;
        continue;
      }
      spot.copy(head);
      spot.y += HOOD;
      const away = spot.distanceTo(camera.position);
      const far = away > FAR;
      if (tag.classList.contains("far") !== far) tag.classList.toggle("far", far);
      spot.project(camera);
      tag.hidden = spot.z > 1 || (away > VERY_FAR && !tag.dataset.urgent);
      if (tag.hidden) continue;
      shown.push({
        tag,
        x: ((spot.x + 1) / 2) * size.width,
        y: ((1 - spot.y) / 2) * size.height,
      });
    }
    spread(shown);
  }, 1);

  return null;
}

/** Moves up the tags that would cover another one closer to the camera. */
function spread(shown: { tag: HTMLElement; x: number; y: number }[]): void {
  const placed: { left: number; right: number; top: number; bottom: number }[] = [];
  shown.sort((a, b) => b.y - a.y);
  shown.forEach(({ tag, x, y }, i) => {
    const paper = tag.firstElementChild as HTMLElement;
    const { offsetWidth: width, offsetHeight: height } = paper;
    const box = { left: x - width / 2, right: x + width / 2, top: y - height, bottom: y };
    for (const other of placed) {
      const apart =
        box.right < other.left ||
        box.left > other.right ||
        box.bottom < other.top ||
        box.top > other.bottom;
      if (apart) continue;
      box.bottom = other.top - 1;
      box.top = box.bottom - height;
    }
    placed.push(box);
    tag.style.transform = `translate(${x.toFixed(1)}px, ${box.bottom.toFixed(1)}px)`;
    tag.style.zIndex = String(shown.length - i);
  });
}
