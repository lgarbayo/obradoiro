import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  type Material,
  MathUtils,
  Skeleton,
  SkinnedMesh,
  Vector3,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { number } from "../ink/parts.ts";
import type { Tone } from "../ink/theme.ts";

/**
 * The hooded figure everybody in the company is made from: a bucket of a hood, a sweatshirt a size
 * too big and limbs like noodles. It stands upright facing +z, and the poses do the rest.
 */
const REST = {
  hips: { parent: null, at: [0, 0.78, 0] },
  spine: { parent: "hips", at: [0, 0.2, 0] },
  head: { parent: "spine", at: [0, 0.35, 0] },
  armL: { parent: "spine", at: [0.135, 0.27, 0] },
  foreL: { parent: "armL", at: [0, -0.27, 0] },
  handL: { parent: "foreL", at: [0, -0.25, 0] },
  armR: { parent: "spine", at: [-0.135, 0.27, 0] },
  foreR: { parent: "armR", at: [0, -0.27, 0] },
  handR: { parent: "foreR", at: [0, -0.25, 0] },
  legL: { parent: "hips", at: [0.078, 0, 0] },
  shinL: { parent: "legL", at: [0, -0.38, 0] },
  footL: { parent: "shinL", at: [0, -0.35, 0] },
  legR: { parent: "hips", at: [-0.078, 0, 0] },
  shinR: { parent: "legR", at: [0, -0.38, 0] },
  footR: { parent: "shinR", at: [0, -0.35, 0] },
} as const satisfies Record<string, { parent: string | null; at: readonly number[] }>;

export type BoneName = keyof typeof REST;
export const BONES = Object.keys(REST) as BoneName[];

export const HIP_HEIGHT = REST.hips.at[1];
export const THIGH = -REST.shinL.at[1];
export const SHIN = -REST.footL.at[1];

const boneIndex = (name: BoneName) => BONES.indexOf(name);

/** Which bones move a point, and how much: the second one takes the given share. */
type Rig = (point: Vector3) => [first: BoneName, second: BoneName, share: number];

const only =
  (bone: BoneName): Rig =>
  () => [bone, bone, 0];

/** Bends smoothly from one bone to the next around a height. */
const bend =
  (upper: BoneName, lower: BoneName, height: number, softness = 0.07): Rig =>
  ({ y }) => [upper, lower, 1 - MathUtils.smoothstep(y, height - softness, height + softness)];

type Surface = (u: number, v: number) => Vector3;

/**
 * A closed skin around a vertical axis. `u` goes around (0 is the front, 0.25 the left side) and
 * `v` from the bottom to the top.
 */
function wrap(surface: Surface, around: number, along: number, rig: Rig): BufferGeometry {
  const points: Vector3[] = [];
  const index: number[] = [];
  for (let j = 0; j <= along; j++) {
    for (let i = 0; i < around; i++) points.push(surface(i / around, j / along));
  }
  for (let j = 0; j < along; j++) {
    for (let i = 0; i < around; i++) {
      const next = (i + 1) % around;
      const [a, b] = [j * around + i, j * around + next];
      index.push(a, b, a + around, b, b + around, a + around);
    }
  }
  return skin(points, index, rig);
}

/** A round patch lying on a surface: a face, a pocket, an eye. */
function patch(surface: Surface, around: number, rings: number, rig: Rig): BufferGeometry {
  const points = [surface(0, 0)];
  const index: number[] = [];
  for (let j = 1; j <= rings; j++) {
    for (let i = 0; i < around; i++) points.push(surface(i / around, j / rings));
  }
  const at = (j: number, i: number) => 1 + (j - 1) * around + (i % around);
  for (let i = 0; i < around; i++) index.push(0, at(1, i + 1), at(1, i));
  for (let j = 1; j < rings; j++) {
    for (let i = 0; i < around; i++) {
      index.push(at(j, i), at(j, i + 1), at(j + 1, i));
      index.push(at(j, i + 1), at(j + 1, i + 1), at(j + 1, i));
    }
  }
  return skin(points, index, rig);
}

function skin(points: Vector3[], index: number[], rig: Rig): BufferGeometry {
  const position = new Float32Array(points.length * 3);
  const joints = new Uint16Array(points.length * 4);
  const weights = new Float32Array(points.length * 4);
  points.forEach((point, i) => {
    point.toArray(position, i * 3);
    const [first, second, share] = rig(point);
    joints.set([boneIndex(first), boneIndex(second), 0, 0], i * 4);
    weights.set([1 - share, share, 0, 0], i * 4);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("skinIndex", new BufferAttribute(joints, 4));
  geometry.setAttribute("skinWeight", new BufferAttribute(weights, 4));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** Reads a value from a list of [position, ...values] rows, easing between them. */
function along(rows: readonly (readonly number[])[], at: number): number[] {
  let i = 1;
  while (i < rows.length - 1 && (rows[i]?.[0] ?? 0) < at) i++;
  const [a, b] = [rows[i - 1] ?? [], rows[i] ?? []];
  const t = MathUtils.clamp((at - (a[0] ?? 0)) / ((b[0] ?? 1) - (a[0] ?? 0)), 0, 1);
  return a.slice(1).map((value, k) => MathUtils.lerp(value, b[k + 1] ?? value, t));
}

const bump = (distance: number, width: number) => Math.exp(-((distance / width) ** 2));

const NECK = REST.hips.at[1] + REST.spine.at[1] + REST.head.at[1];

/** The hood, from the neck up: [share of the way, radius, height]. */
const HOOD = [
  [0, 0.075, -0.05],
  [0.1, 0.1, 0.0],
  [0.25, 0.128, 0.07],
  [0.45, 0.158, 0.17],
  [0.62, 0.182, 0.265],
  [0.74, 0.19, 0.33],
  [0.83, 0.176, 0.375],
  [0.91, 0.125, 0.405],
  [1, 0, 0.415],
] as const;

const hood: Surface = (u, v) => {
  const angle = u * Math.PI * 2;
  const [radius = 0, height = 0] = along(HOOD, v);
  const fromFront = Math.min(u, 1 - u) * Math.PI * 2;
  const tip = bump(Math.PI - fromFront, 0.75) * bump(v - 0.86, 0.15);
  const brow = bump(fromFront, 0.8) * bump(v - 0.76, 0.17);
  return new Vector3(
    Math.sin(angle) * radius,
    NECK + height + 0.038 * tip - 0.016 * brow,
    Math.cos(angle) * radius * 0.98 - 0.036 * tip + 0.045 * brow,
  );
};

/** The sweatshirt: [height, radius]. */
const SWEATER = [
  [0.755, 0.166],
  [0.8, 0.178],
  [0.9, 0.18],
  [1.0, 0.17],
  [1.1, 0.152],
  [1.2, 0.132],
  [1.28, 0.108],
  [1.36, 0.08],
] as const;

const sweater: Surface = (u, v) => {
  const angle = u * Math.PI * 2;
  const height = MathUtils.lerp(0.755, 1.36, v);
  const [radius = 0] = along(SWEATER, height);
  return new Vector3(Math.sin(angle) * radius * 1.04, height, Math.cos(angle) * radius * 0.9);
};

const sweaterRig: Rig = (point) =>
  point.y < 1.18
    ? ["hips", "spine", MathUtils.smoothstep(point.y, 0.84, 1.1)]
    : ["spine", "head", MathUtils.smoothstep(point.y, 1.26, 1.4) * 0.8];

/** A tube with round ends hanging from `top`. */
function hanging(x: number, top: number, length: number, from: number, to: number): Surface {
  return (u, v) => {
    const angle = u * Math.PI * 2;
    const down = 1 - v;
    const radius = MathUtils.lerp(from, to, down);
    const nearEnd = Math.min(down * length, v * length) / radius;
    const round = nearEnd < 1 ? Math.sqrt(1 - (1 - nearEnd) ** 2) : 1;
    return new Vector3(
      x + Math.sin(angle) * radius * round,
      top - down * length,
      Math.cos(angle) * radius * round,
    );
  };
}

/** A pebble. `flat` cuts it off below, for soles. */
function pebble(center: Vector3, size: Vector3, flat = false): Surface {
  return (u, v) => {
    const angle = u * Math.PI * 2;
    const tilt = (v - 0.5) * Math.PI;
    const y = Math.sin(tilt) * size.y;
    return new Vector3(
      center.x + Math.sin(angle) * Math.cos(tilt) * size.x,
      center.y + (flat ? Math.max(y, -size.y * 0.55) : y),
      center.z + Math.cos(angle) * Math.cos(tilt) * size.z,
    );
  };
}

/** Lays a disc on a surface, lifted a little so that it shows. */
function onto(
  surface: Surface,
  center: readonly [u: number, v: number],
  size: readonly [u: number, v: number],
  lift: number,
): Surface {
  return (around, out) => {
    const angle = around * Math.PI * 2;
    const u = center[0] + Math.sin(angle) * out * size[0];
    const v = center[1] + Math.cos(angle) * out * size[1];
    const point = surface((u + 1) % 1, v);
    const axis = new Vector3(0, point.y, 0);
    return point.add(point.clone().sub(axis).normalize().multiplyScalar(lift));
  };
}

function buildFigure(kind: "employee" | "ceo"): BufferGeometry {
  const parts: [BufferGeometry, Tone][] = [];
  const cloth: Tone = kind === "ceo" ? "ink" : "own";

  parts.push([wrap(sweater, 28, 18, sweaterRig), cloth]);
  parts.push([
    wrap(pebble(new Vector3(0, 0.75, 0), new Vector3(0.184, 0.045, 0.16)), 28, 8, only("hips")),
    cloth,
  ]);
  parts.push([
    wrap(hood, 32, 28, (p) => [
      "spine",
      "head",
      MathUtils.smoothstep(p.y, NECK - 0.05, NECK + 0.03),
    ]),
    cloth,
  ]);

  for (const [side, x] of [
    ["L", REST.armL.at[0]],
    ["R", REST.armR.at[0]],
  ] as const) {
    const elbow = 1.25 - 0.27;
    const wrist = elbow - 0.25;
    parts.push([
      wrap(
        hanging(x, 1.295, 1.295 - wrist, 0.05, 0.042),
        14,
        18,
        bend(`arm${side}`, `fore${side}`, elbow),
      ),
      cloth,
    ]);
    parts.push([
      wrap(
        pebble(new Vector3(x, wrist - 0.035, 0.004), new Vector3(0.042, 0.06, 0.05)),
        14,
        10,
        only(`hand${side}`),
      ),
      "ink",
    ]);
    const hip = REST[`leg${side}`].at[0];
    parts.push([
      wrap(
        hanging(hip, 0.82, 0.78, 0.052, 0.036),
        14,
        22,
        bend(`leg${side}`, `shin${side}`, 0.4, 0.08),
      ),
      "ink",
    ]);
    parts.push([
      wrap(
        pebble(new Vector3(hip, 0.036, 0.052), new Vector3(0.05, 0.06, 0.115), true),
        16,
        10,
        only(`foot${side}`),
      ),
      "ink",
    ]);
  }

  if (kind === "ceo") {
    // A tie is all it takes to look like the boss.
    const knot = sweater(0, 0.8).add(new Vector3(0, 0, 0.012));
    parts.push([wrap(pebble(knot, new Vector3(0.026, 0.024, 0.016)), 10, 8, sweaterRig), "accent"]);
    parts.push([
      patch(onto(sweater, [0, 0.53], [0.032, 0.24], 0.012), 18, 4, sweaterRig),
      "accent",
    ]);
  } else {
    parts.push([patch(onto(hood, [0, 0.45], [0.125, 0.23], 0.006), 28, 6, only("head")), "ink"]);
    for (const side of [-1, 1]) {
      parts.push([
        patch(onto(hood, [side * 0.046, 0.49], [0.022, 0.07], 0.014), 16, 2, only("head")),
        "paper",
      ]);
    }
    parts.push([patch(onto(sweater, [0, 0.26], [0.095, 0.13], 0.009), 24, 3, sweaterRig), "own"]);
  }

  const merged = mergeGeometries(parts.map(([shape, tone], i) => number(shape, i + 1, tone)));
  if (!merged) throw new Error("The figure does not hold together.");
  return merged;
}

const figures = new Map<string, BufferGeometry>();

function figureOf(kind: "employee" | "ceo"): BufferGeometry {
  let figure = figures.get(kind);
  if (!figure) {
    figure = buildFigure(kind);
    figures.set(kind, figure);
  }
  return figure;
}

export type Bones = Record<BoneName, Bone>;

export interface Figure {
  mesh: SkinnedMesh;
  bones: Bones;
}

export function createFigure(kind: "employee" | "ceo", material: Material): Figure {
  const bones = {} as Bones;
  for (const name of BONES) {
    const bone = new Bone();
    bone.name = name;
    const { parent, at } = REST[name];
    bone.position.set(at[0], at[1], at[2]);
    if (parent) bones[parent].add(bone);
    bones[name] = bone;
  }
  const mesh = new SkinnedMesh(figureOf(kind), material);
  mesh.add(bones.hips);
  mesh.updateMatrixWorld(true);
  mesh.bind(new Skeleton(BONES.map((name) => bones[name])));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // The bounds are those of the pose at rest, which is not where the arms end up.
  mesh.frustumCulled = false;
  return { mesh, bones };
}
