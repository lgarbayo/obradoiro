import type { PoseName } from "../people/poses.ts";
import type { Point, Seat, Spot } from "./layout.ts";
import type { Floor } from "./nav.ts";

/**
 * A piece of acting. It advances a bit on every frame, and each `yield` gives back how many
 * seconds have gone by.
 */
export type Act<Result = void> = Generator<undefined, Result, number>;

/** What people need to know about the place they are in. */
export interface Stage {
  /** Seconds since the doors opened. */
  readonly time: number;
  readonly floor: Floor;
  /** Everybody walks this many times faster when there is a lot going on. */
  readonly hurry: number;
}

const WALK = 2.1;
const TURN = 9;
/** Radians of the walking cycle per metre. */
const STRIDE = 3.7;
const always = () => true;

/** Somebody in the office: where they are and what they are doing with their body. */
export class Person {
  readonly id: string;
  /** Employee number. 0 is the CEO. */
  readonly number: number;
  readonly #stage: Stage;
  x = 0;
  z = 0;
  /** Height of whatever they stand on. */
  y = 0;
  yaw = 0;
  pose: PoseName = "stand";
  /** When the pose began, on the clock of the stage. */
  since = 0;
  /** Goes up with the distance walked. */
  stride = 0;
  /** Holding a sheet of paper. */
  carrying = false;
  /** Having a bad day. */
  glum = false;
  /** Not out of the machine yet. */
  isHidden = false;
  seat: Seat | null = null;
  speech: { text: string; until: number } | null = null;

  constructor(id: string, number: number, stage: Stage) {
    this.id = id;
    this.number = number;
    this.#stage = stage;
  }

  /** Puts them somewhere at once. */
  place(at: Spot | Seat): this {
    this.x = at.x;
    this.z = at.z;
    this.yaw = at.yaw;
    this.seat = "from" in at ? at : null;
    this.strike(this.seat ? "sit" : "stand");
    return this;
  }

  strike(pose: PoseName): void {
    if (this.pose === pose) return;
    this.pose = pose;
    this.since = this.#stage.time;
  }

  say(text: string, seconds = 2.2): void {
    this.speech = { text, until: this.#stage.time + seconds };
  }

  isAt({ x, z }: Point): boolean {
    return Math.hypot(this.x - x, this.z - z) < 0.01;
  }

  *pause(seconds: number): Act {
    for (let left = seconds; left > 0; ) left -= yield;
  }

  *face(yaw: number): Act {
    while (!this.#turn(yaw, yield));
  }

  /** Walks somewhere, getting up first. Returns false if `keep` stopped being true on the way. */
  *walk(to: Point, keep: () => boolean = always): Act<boolean> {
    if (this.seat) yield* this.rise();
    for (const corner of this.#stage.floor.path(this, to)) {
      if (!(yield* this.#go(corner, keep))) return false;
    }
    this.strike("stand");
    return true;
  }

  /** Takes a seat. Returns false if `keep` stopped being true on the way. */
  *sit(seat: Seat, keep: () => boolean = always): Act<boolean> {
    if (this.seat && this.isAt(seat)) return true;
    if (!(yield* this.walk(seat.from, keep))) return false;
    yield* this.face(seat.yaw);
    this.strike("sit");
    yield* this.glide(seat, 0.32);
    this.seat = seat;
    return true;
  }

  *rise(): Act {
    if (!this.seat) return;
    const { from } = this.seat;
    this.seat = null;
    this.strike("stand");
    yield* this.glide(from, 0.32);
  }

  /** Moves in a straight line, whatever is in the way. */
  *glide(to: Point & { y?: number }, seconds: number): Act {
    const from = { x: this.x, y: this.y, z: this.z };
    for (let t = 0; t < 1; ) {
      t = Math.min(1, t + (yield) / seconds);
      this.x = from.x + (to.x - from.x) * t;
      this.z = from.z + (to.z - from.z) * t;
      this.y = from.y + ((to.y ?? 0) - from.y) * t;
    }
  }

  *#go(corner: Point, keep: () => boolean): Act<boolean> {
    for (;;) {
      const delta = yield;
      if (!keep()) return false;
      this.strike("walk");
      const [dx, dz] = [corner.x - this.x, corner.z - this.z];
      const left = Math.hypot(dx, dz);
      const step = Math.min(left, delta * WALK * this.#stage.hurry * (this.glum ? 0.75 : 1));
      if (left > 1e-6) {
        this.#turn(Math.atan2(dx, dz), delta);
        this.x += (dx / left) * step;
        this.z += (dz / left) * step;
        this.stride += step * STRIDE;
      }
      if (left - step < 1e-6) return true;
    }
  }

  /** Turns a bit towards a direction, the short way round. Returns whether it is there. */
  #turn(yaw: number, delta: number): boolean {
    const away = Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw));
    const step = TURN * delta;
    if (Math.abs(away) <= step) {
      this.yaw = yaw;
      return true;
    }
    this.yaw += Math.sign(away) * step;
    return false;
  }
}
