import { MathUtils } from "three";
import { BONES, type BoneName, type Bones, HIP_HEIGHT, SHIN, THIGH } from "./figure.ts";

/**
 * Every pose is a function of time that says how much each joint turns. Turning x forwards leans
 * the body, and swings limbs back; so limbs reach forward with negative angles.
 */
export type PoseName =
  | "stand"
  | "walk"
  | "ride"
  | "type"
  | "read"
  | "think"
  | "sit"
  | "talk"
  | "talkSeated"
  | "listen"
  | "ask"
  | "cheer"
  | "sulk"
  | "lounge"
  | "sip"
  | "phone";

/** What people carry: a sheet of paper in the right hand, or a box with their things in both. */
export type Load = "paper" | "box";

export interface PoseInput {
  /** Seconds, already shifted per person so nobody moves in step. */
  time: number;
  /** Seconds since this pose began. */
  since: number;
  /** Advances with the distance walked: one turn is two steps. */
  stride: number;
  carrying: Load | null;
  /** Head down. */
  glum: boolean;
}

const SLOTS = BONES.length * 3;
/** Extra slots after the joints: how far the hips move from where they rest. */
const LIFT = SLOTS;
const SLIDE = SLOTS + 1;
export type Pose = Float32Array;
export const newPose = (): Pose => new Float32Array(SLOTS + 2);

const slot = Object.fromEntries(BONES.map((name, i) => [name, i * 3])) as Record<BoneName, number>;

/** Height of a chair's seat, shared with the furniture. */
export const SEAT = 0.4;
/** Height of a desk's top. */
export const DESK = 0.68;

const { sin, cos, max, abs, PI } = Math;

class Sketch {
  readonly pose: Pose;

  constructor(pose: Pose) {
    this.pose = pose;
  }

  turn(bone: BoneName, x: number, y = 0, z = 0): this {
    this.pose.set([x, y, z], slot[bone]);
    return this;
  }

  /** Both sides at once. y and z are mirrored. */
  both(bone: "arm" | "fore" | "hand" | "leg" | "shin" | "foot", x: number, y = 0, z = 0): this {
    return this.turn(`${bone}L`, x, y, z).turn(`${bone}R`, x, -y, -z);
  }

  /** Puts the lowest foot on the floor, whatever the legs are doing. */
  ground(hop = 0): this {
    const lean = this.pose[slot.hips] ?? 0;
    const reach = (side: "L" | "R") => {
      const thigh = lean + (this.pose[slot[`leg${side}`]] ?? 0);
      const shin = thigh + (this.pose[slot[`shin${side}`]] ?? 0);
      return THIGH * cos(thigh) + SHIN * cos(shin);
    };
    this.pose[LIFT] = max(reach("L"), reach("R")) - (THIGH + SHIN) + hop;
    return this;
  }

  /** Sits down on a chair. */
  sit(slide = 0): this {
    this.pose[LIFT] = SEAT + 0.1 - HIP_HEIGHT;
    this.pose[SLIDE] = slide;
    const lean = this.pose[slot.hips] ?? 0;
    return this.both("leg", -1.42 - lean, 0.1)
      .both("shin", 1.38)
      .both("foot", 0.05);
  }
}

type Draw = (sketch: Sketch, input: PoseInput) => void;

/** The way this family stands: hunched, with loose knees. */
const stand: Draw = (s, { time }) => {
  const breath = sin(time * 1.7);
  s.turn("hips", 0.08, 0, 0.02 * sin(time * 0.6))
    .turn("spine", 0.3 + 0.02 * breath, 0.05 * sin(time * 0.43))
    .turn("head", 0.02 + 0.03 * sin(time * 0.9), 0.22 * sin(time * 0.37))
    .both("arm", -0.5 + 0.03 * breath, 0, 0.1)
    .both("fore", -0.32)
    .both("hand", -0.1)
    .both("leg", -0.3, 0.1, 0.03)
    .both("shin", 0.46)
    .both("foot", -0.24)
    .ground();
};

const walk: Draw = (s, { stride }) => {
  s.turn("hips", 0.12, 0.1 * sin(stride), 0.03 * cos(stride))
    .turn("spine", 0.3, -0.24 * sin(stride))
    .turn("head", 0.0 + 0.03 * cos(stride * 2), 0.12 * sin(stride));
  for (const [side, phase] of [
    ["L", stride],
    ["R", stride + PI],
  ] as const) {
    const swing = sin(phase);
    const thigh = -0.62 * swing - 0.18;
    const shin = 0.22 + 0.95 * max(0, cos(phase));
    s.turn(`leg${side}`, thigh)
      .turn(`shin${side}`, shin)
      .turn(`foot${side}`, -0.5 * (thigh + shin) + 0.25 * max(0, -swing))
      .turn(`arm${side}`, -0.42 + 0.62 * swing, 0, side === "L" ? 0.12 : -0.12)
      .turn(`fore${side}`, -0.95 - 0.25 * swing);
  }
  s.ground();
};

/** Fresh out of the machine: stiff, and a bit surprised. */
const ride: Draw = (s, { time }) => {
  s.turn("hips", 0, 0, 0.015 * sin(time * 21))
    .turn("spine", 0.05)
    .turn("head", -0.05, 0.35 * sin(time * 2.3))
    .both("arm", -0.06, 0, 0.16)
    .both("fore", -0.08)
    .ground();
};

/** Bent over the keyboard as if nothing else existed. */
const type: Draw = (s, { time }) => {
  // Bursts of typing with short stops to look at the screen.
  const busy = MathUtils.smoothstep(sin(time * 0.55) + 0.55 * sin(time * 1.31), -0.75, -0.35);
  const lean = 0.12 + 0.52;
  s.turn("hips", 0.12)
    .turn("spine", 0.52 - 0.1 * (1 - busy), 0.03 * sin(time * 0.8))
    .turn("head", 0.18 - 0.3 * (1 - busy) + 0.03 * sin(time * 3.1) * busy, 0.08 * sin(time * 0.7));
  for (const [side, shift] of [
    ["L", 0],
    ["R", 1.9],
  ] as const) {
    const tap = max(0, sin(time * 13 + shift)) * busy;
    s.turn(`arm${side}`, -(0.42 + lean), 0, side === "L" ? -0.06 : 0.06)
      .turn(`fore${side}`, -1.22 - 0.1 * tap, side === "L" ? -0.16 : 0.16)
      .turn(`hand${side}`, -0.05 + 0.4 * tap);
  }
  s.sit();
};

/** One hand on the mouse, following the lines. */
const read: Draw = (s, { time }) => {
  s.turn("hips", 0.1)
    .turn("spine", 0.38 + 0.02 * sin(time * 1.4), 0.06)
    .turn("head", 0.02 + 0.05 * sin(time * 0.8), 0.22 * sin(time * 1.6))
    .turn("armR", -0.92, 0, 0.02)
    .turn("foreR", -1.1, 0.1 + 0.06 * sin(time * 2.2))
    .turn("handR", -0.05)
    .turn("armL", -0.78, 0, -0.1)
    .turn("foreL", -1.2, -0.45)
    .turn("handL", -0.1)
    .sit();
};

/** Leaning back with a hand on the chin. */
const think: Draw = (s, { time }) => {
  s.turn("hips", -0.06)
    .turn("spine", 0.16 + 0.02 * sin(time * 1.2))
    .turn("head", -0.02 + 0.06 * sin(time * 0.7), 0.25 * sin(time * 0.5), 0.12 * sin(time * 0.4))
    .turn("armR", -0.72, 0, 0.12)
    .turn("foreR", -2.2, 0.35)
    .turn("handR", -0.35)
    .turn("armL", -0.42, 0, -0.1)
    .turn("foreL", -1.15, -0.7)
    .sit();
};

/** At a table, waiting for the other to speak. */
const sit: Draw = (s, { time }) => {
  s.turn("hips", 0.02)
    .turn("spine", 0.2 + 0.02 * sin(time * 1.6))
    .turn("head", 0.02, 0.18 * sin(time * 0.45))
    .both("arm", -0.58, 0, -0.04)
    .both("fore", -1.18, -0.34)
    .sit();
};

const gesture: Draw = (s, { time }) => {
  const [a, b] = [sin(time * 3.1), sin(time * 2.3 + 1)];
  s.turn("armR", -0.95 - 0.28 * a, 0, -0.18 - 0.16 * b)
    .turn("foreR", -1.25 - 0.4 * b)
    .turn("handR", -0.25 * a)
    .turn("armL", -0.7 - 0.2 * b, 0, 0.16 + 0.12 * a)
    .turn("foreL", -1.0 - 0.35 * a)
    .turn("handL", 0.25 * b);
};

const talk: Draw = (s, input) => {
  const { time } = input;
  stand(s, input);
  s.turn("spine", 0.22 + 0.04 * sin(time * 2.1), 0.12 * sin(time * 1.3)).turn(
    "head",
    -0.04 + 0.09 * sin(time * 4.3),
    0.14 * sin(time * 1.7),
  );
  gesture(s, input);
};

const talkSeated: Draw = (s, input) => {
  const { time } = input;
  s.turn("hips", 0.04)
    .turn("spine", 0.24 + 0.04 * sin(time * 2.1), 0.1 * sin(time * 1.3))
    .turn("head", -0.02 + 0.09 * sin(time * 4.3), 0.12 * sin(time * 1.7));
  gesture(s, input);
  s.sit();
};

/** Nods now and then. */
const listen: Draw = (s, input) => {
  const { time } = input;
  sit(s, input);
  const nod = MathUtils.smoothstep(sin(time * 0.9), 0.35, 0.8);
  s.turn("head", 0.04 + 0.16 * nod * (0.5 + 0.5 * sin(time * 7)), 0.05 * sin(time * 0.6));
};

/** Hand up: needs an answer from you. */
const ask: Draw = (s, { time }) => {
  s.turn("hips", 0.02)
    .turn("spine", 0.06, 0.1)
    .turn("head", -0.18, 0.1 * sin(time * 1.1), 0.08)
    .turn("armR", -2.95 + 0.06 * sin(time * 5), 0, -0.5 + 0.12 * sin(time * 5))
    .turn("foreR", -0.18)
    .turn("handR", 0)
    .turn("armL", -0.5, 0, -0.04)
    .turn("foreL", -1.15, -0.4)
    .sit();
};

const cheer: Draw = (s, { since }) => {
  const jump = abs(sin(since * 7.2));
  s.turn("hips", -0.04)
    .turn("spine", 0.02)
    .turn("head", -0.22, 0.2 * sin(since * 7.2))
    .both("arm", -2.7 - 0.25 * jump, 0, 0.3)
    .both("fore", -0.25 - 0.3 * (1 - jump))
    .both("leg", -0.55 * (1 - jump), 0, 0.05)
    .both("shin", 1.0 * (1 - jump))
    .both("foot", -0.42 * (1 - jump) + 0.45 * jump)
    .ground(0.26 * jump);
};

/** Back to the desk with corrections. */
const sulk: Draw = (s, { time }) => {
  s.turn("hips", 0.12)
    .turn("spine", 0.52)
    .turn("head", 0.42 + 0.03 * sin(time * 1.5), 0.12 * sin(time * 2.4))
    .both("arm", -0.68, 0, 0.02)
    .both("fore", -0.08)
    .both("leg", -0.34, 0.1)
    .both("shin", 0.5)
    .both("foot", -0.28)
    .ground();
};

const lounge: Draw = (s, { time }) => {
  const breath = sin(time * 1.3);
  s.turn("hips", -0.36)
    .turn("spine", 0.02 + 0.02 * breath)
    .turn("head", 0.18, 0.3 * sin(time * 0.3))
    .both("arm", -0.1, 0, 0.5)
    .both("fore", -0.55 + 0.02 * breath, -0.3)
    .sit(-0.05);
  s.turn("legL", -1.05, 0.12).turn("shinL", 0.92).turn("footL", 0.25);
  s.turn("legR", -1.05, -0.12).turn("shinR", 0.92).turn("footR", 0.25);
};

/** Standing with a mug, drinking from time to time. */
const sip: Draw = (s, input) => {
  const { time } = input;
  stand(s, input);
  const drink = MathUtils.smoothstep(sin(time * 0.62), 0.72, 0.9);
  s.turn("spine", 0.24 - 0.12 * drink)
    .turn("head", 0.02 - 0.28 * drink, 0.2 * sin(time * 0.33) * (1 - drink))
    .turn("armR", -0.72 - 0.55 * drink, 0, 0.08)
    .turn("foreR", -1.35 - 0.62 * drink, 0.25)
    .turn("handR", 0.1 - 0.35 * drink);
};

/** On the phone with you. */
const phone: Draw = (s, input) => {
  const { time } = input;
  sit(s, input);
  s.turn("spine", 0.1)
    .turn("head", 0.02 + 0.08 * sin(time * 3.4), -0.1, -0.2)
    .turn("armR", -1.05, 0, -0.34)
    .turn("foreR", -2.25, 0.2)
    .turn("handR", -0.2);
};

const POSES: Record<PoseName, Draw> = {
  stand,
  walk,
  ride,
  type,
  read,
  think,
  sit,
  talk,
  talkSeated,
  listen,
  ask,
  cheer,
  sulk,
  lounge,
  sip,
  phone,
};

/** Writes a pose into `target`. */
export function draw(name: PoseName, input: PoseInput, target: Pose): Pose {
  target.fill(0);
  const sketch = new Sketch(target);
  POSES[name](sketch, input);
  if (input.carrying === "box") {
    sketch.both("arm", -0.5, 0, 0.1).both("fore", -1.05, -0.2).both("hand", 0);
  } else if (input.carrying && !["ask", "cheer", "sulk"].includes(name)) {
    sketch.turn("armR", -0.75, 0, 0.12).turn("foreR", -1.25, 0.35).turn("handR", 0.1);
  }
  if (input.glum && name !== "sulk") {
    target[slot.spine] = (target[slot.spine] ?? 0) + 0.16;
    target[slot.head] = (target[slot.head] ?? 0) + 0.34;
  }
  return target;
}

/** Moves `current` towards `target`, so one pose melts into the next. */
export function ease(current: Pose, target: Pose, delta: number, speed = 13): void {
  const share = 1 - Math.exp(-speed * delta);
  for (let i = 0; i < current.length; i++) {
    current[i] = (current[i] ?? 0) + ((target[i] ?? 0) - (current[i] ?? 0)) * share;
  }
}

export function apply(pose: Pose, bones: Bones): void {
  for (const name of BONES) {
    const i = slot[name];
    bones[name].rotation.set(pose[i] ?? 0, pose[i + 1] ?? 0, pose[i + 2] ?? 0);
  }
  bones.hips.position.set(0, HIP_HEIGHT + (pose[LIFT] ?? 0), pose[SLIDE] ?? 0);
}
