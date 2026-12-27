import type { CameraControls } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { type RefObject, useEffect, useMemo } from "react";
import { MathUtils, Vector3 } from "three";
import { InkPass } from "../ink/InkPass.ts";
import type { Company } from "../sim/company.ts";
import { headOf } from "./People.tsx";

/** Seconds without drawing after which people go straight to where they should be. */
const MISSED = 12;
/** The longest step people can take at once without cutting corners. */
const STEP = 0.1;
/** From this far away there is only room for names. */
const FAR = 17;
/** And from here, only for whoever needs you. */
const VERY_FAR = 50;
/** From the neck to a bit over the tip of the hood. */
const HOOD = 0.5;
/** Pictures per second while everybody is at their desk. As in a film. */
const CALM = 24;

/**
 * Decides when to draw. The office is made to be left open all day, so it only goes as fast as the
 * screen allows while there is something moving.
 */
export function Pace({ company }: { company: Company }) {
  const advance = useThree((three) => three.advance);
  const controls = useThree((three) => three.controls) as CameraControls | null;

  useEffect(() => {
    let last = 0;
    let isTravelling = false;
    const onWake = () => {
      isTravelling = true;
    };
    const onSleep = () => {
      isTravelling = false;
    };
    controls?.addEventListener("wake", onWake);
    controls?.addEventListener("sleep", onSleep);
    let request = requestAnimationFrame(function next(now) {
      request = requestAnimationFrame(next);
      // Screens do not refresh at multiples of our pace, hence the margin.
      const isEarly = now - last < 1000 / CALM - 4;
      if (isEarly && !isTravelling && !company.isLively) return;
      last = now;
      advance(now / 1000);
    });
    return () => {
      cancelAnimationFrame(request);
      controls?.removeEventListener("wake", onWake);
      controls?.removeEventListener("sleep", onSleep);
    };
  }, [company, advance, controls]);

  return null;
}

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

  useFrame((_, delta) => {
    // Coming back to a window that was hidden, nobody wants to watch what they missed.
    if (delta > MISSED) return company.settle();
    for (let left = Math.min(delta, 0.6); left > 0; left -= STEP)
      company.tick(Math.min(left, STEP));
  }, -1);

  useFrame(({ gl, scene, camera, size, controls }) => {
    // Small drawings need a finer pen.
    const distance = controls ? (controls as unknown as CameraControls).distance : FAR;
    pen.render(gl, scene, camera, MathUtils.clamp(6.2 / distance ** 0.45, 1.1, 1.75));

    const shown: { tag: HTMLElement; x: number; y: number }[] = [];
    for (const [id, tag] of tags.current ?? []) {
      const person = company.people.get(id);
      const head = person && headOf(person);
      if (!head || person.isHidden) {
        tag.hidden = true;
        continue;
      }
      spot.copy(head);
      spot.y += HOOD;
      const away = spot.distanceTo(camera.position);
      const far = away > FAR;
      if (tag.classList.contains("far") !== far) tag.classList.toggle("far", far);
      const speech = person.speech?.text ?? "";
      const bubble = tag.querySelector(".speech");
      if (bubble && bubble.textContent !== speech) bubble.textContent = speech;
      spot.project(camera);
      const isWorthIt = tag.dataset.urgent || speech || away < (tag.dataset.over ? FAR : VERY_FAR);
      tag.hidden = spot.z > 1 || !isWorthIt;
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
