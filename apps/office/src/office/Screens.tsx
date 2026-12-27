import { useFrame } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import {
  Euler,
  InstancedBufferAttribute,
  type InstancedMesh,
  Matrix4,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Vector3,
} from "three";
import { UNOUTLINED } from "../ink/InkPass.ts";
import { inkUniforms } from "../ink/theme.ts";
import { EAST } from "../sim/layout.ts";

/** What a screen can show. The order is the one the shader knows them by. */
const PICTURES = [
  "off",
  "write",
  "read",
  "run",
  "web",
  "think",
  "help",
  "report",
  "blank",
] as const;
export type Picture = (typeof PICTURES)[number];

export interface Screen {
  x: number;
  y: number;
  z: number;
  /** Where the screen faces. */
  yaw: number;
  tilt: number;
  width: number;
  height: number;
  /** Decides what the text looks like, so no two screens are the same. */
  seed: number;
  /** Asked every frame. */
  picture: () => Picture;
}

const material = new ShaderMaterial({
  uniforms: { uTime: { value: 0 } },
  vertexShader: /* glsl */ `
    attribute float seed;
    attribute float picture;
    varying vec2 vUv;
    flat varying float vSeed;
    flat varying int vPicture;
    void main() {
      vUv = uv;
      vSeed = seed;
      vPicture = int(picture + 0.5);
      gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 uTones[4];
    uniform float uTime;
    varying vec2 vUv;
    flat varying float vSeed;
    flat varying int vPicture;

    float hash(float n) {
      return fract(sin(n * 12.9898 + vSeed * 78.233) * 43758.5453);
    }
    float inside(vec2 p, vec2 from, vec2 to) {
      vec2 s = step(from, p) * step(p, to);
      return s.x * s.y;
    }

    /** Lines of text. "typed" is how many have been written so far. */
    float text(vec2 p, float rows, float typed, float indents) {
      float shown = rows - 1.0;
      float y = (1.0 - p.y) * rows + max(0.0, typed - shown);
      float row = floor(y);
      if (row > typed) return 0.0;
      float start = 0.08 + floor(hash(row) * indents) * 0.09;
      float end = min(0.92, start + 0.2 + 0.6 * hash(row + 50.0));
      if (row == floor(typed)) end = mix(start, end, fract(typed)) + 0.02;
      float gap = step(0.86, hash(row + 90.0));
      return inside(vec2(p.x, fract(y)), vec2(start, 0.26), vec2(end, 0.74)) * (1.0 - gap);
    }

    void main() {
      vec3 paper = uTones[0];
      vec3 ink = uTones[1];
      vec3 accent = uTones[2];
      vec2 p = vUv;
      vec3 color = paper;

      if (vPicture == 0) {
        color = ink;
      } else if (vPicture == 1) {
        float typed = uTime * 1.5 + vSeed * 40.0;
        color = mix(paper, ink, text(p, 8.0, typed, 4.0));
      } else if (vPicture == 2) {
        float turn = floor(uTime * 0.16 + vSeed);
        float row = floor((1.0 - p.y) * 7.0);
        float at = floor(mod(uTime * 1.7 + vSeed * 9.0, 7.0));
        float bar = row == at ? 0.22 * inside(p, vec2(0.04, 0.0), vec2(0.96, 1.0)) : 0.0;
        color = mix(paper, ink, max(bar, text(p + vec2(0.0, turn), 7.0, 1e5, 1.0)));
      } else if (vPicture == 3) {
        float typed = floor(uTime * 3.2 + vSeed * 40.0) + 0.99;
        color = mix(ink, paper, text(p, 8.0, typed, 1.0));
      } else if (vPicture == 4) {
        float top = inside(p, vec2(0.0, 0.86), vec2(1.0));
        float image = inside(p, vec2(0.08, 0.34), vec2(0.42, 0.74));
        float words = p.x > 0.42 ? text(vec2((p.x - 0.42) / 0.58, p.y * 1.2), 7.0, 1e5, 1.0) : 0.0;
        float below = p.y < 0.28 ? text(vec2(p.x, p.y * 3.4), 3.0, 1e5, 1.0) : 0.0;
        color = mix(paper, ink, max(max(top, image), max(p.y < 0.8 ? words : 0.0, below)));
      } else if (vPicture == 5) {
        float dots = 0.0;
        for (int i = 0; i < 3; i++) {
          float hop = 0.07 * max(0.0, sin(uTime * 5.0 - float(i) * 0.8 + vSeed));
          vec2 away = (p - vec2(0.3 + 0.2 * float(i), 0.46 + hop)) * vec2(1.65, 1.0);
          dots = max(dots, step(length(away), 0.075));
        }
        color = mix(paper, ink, dots);
      } else if (vPicture == 6) {
        vec2 q = (p - 0.5) * vec2(1.65, 1.0);
        float mark = max(step(length(q - vec2(0.0, -0.27)), 0.065), inside(q, vec2(-0.055, -0.12), vec2(0.055, 0.32)));
        float blink = step(0.35, fract(uTime * 0.9));
        color = mix(paper, accent, blink);
        color = mix(color, mix(accent, paper, blink), mark);
      } else if (vPicture == 7) {
        float title = inside(p, vec2(0.07, 0.8), vec2(0.6, 0.88));
        float words = p.x < 0.55 && p.y < 0.7 ? text(vec2(p.x / 0.55, p.y / 0.7), 6.0, 1e5, 2.0) : 0.0;
        float bars = 0.0;
        for (int i = 0; i < 4; i++) {
          float left = 0.62 + 0.08 * float(i);
          bars = max(bars, inside(p, vec2(left, 0.12), vec2(left + 0.055, 0.25 + 0.4 * hash(float(i) + 7.0))));
        }
        color = mix(mix(paper, ink, max(title, words)), ink, bars);
      }
      gl_FragColor = vec4(color, 1.0);
    }
  `,
});
Object.assign(material.uniforms, { uTones: inkUniforms.uTones });

const plane = new PlaneGeometry(1, 1);

/** Every screen in the office. */
export function Screens({ screens }: { screens: Screen[] }) {
  const mesh = useRef<InstancedMesh>(null);

  const geometry = useMemo(() => {
    const own = plane.clone();
    const seeds = Float32Array.from(screens, ({ seed }) => (seed * 0.618) % 1);
    own.setAttribute("seed", new InstancedBufferAttribute(seeds, 1));
    own.setAttribute("picture", new InstancedBufferAttribute(new Float32Array(screens.length), 1));
    return own;
  }, [screens]);

  useLayoutEffect(() => {
    const matrix = new Matrix4();
    const turn = new Quaternion();
    screens.forEach(({ x, y, z, yaw, tilt, width, height }, i) => {
      turn.setFromEuler(new Euler(tilt, yaw, 0, "YXZ"));
      matrix.compose(new Vector3(x, y, z), turn, new Vector3(width, height, 1));
      mesh.current?.setMatrixAt(i, matrix);
    });
    if (mesh.current) mesh.current.instanceMatrix.needsUpdate = true;
    mesh.current?.computeBoundingSphere();
  }, [screens]);

  useFrame(({ clock }) => {
    (material.uniforms.uTime as { value: number }).value = clock.elapsedTime;
    const shown = geometry.getAttribute("picture");
    screens.forEach(({ picture }, i) => {
      const number = PICTURES.indexOf(picture());
      if (shown.getX(i) === number) return;
      shown.setX(i, number);
      shown.needsUpdate = true;
    });
  });

  return (
    <instancedMesh
      key={screens.length}
      ref={mesh}
      args={[geometry, material, screens.length]}
      layers={UNOUTLINED}
    />
  );
}

/** Puts a screen on top of the monitor of a desk. */
export function onDesk(
  desk: { x: number; z: number; yaw: number },
  {
    x,
    y,
    tilt,
    width,
    height,
  }: { x: number; y: number; tilt: number; width: number; height: number },
): Omit<Screen, "seed" | "picture"> {
  // Furniture is modelled facing east, so its monitor looks west.
  const forward = desk.yaw === EAST ? 1 : -1;
  return { x: desk.x + forward * x, y, z: desk.z, yaw: desk.yaw + Math.PI, tilt, width, height };
}
