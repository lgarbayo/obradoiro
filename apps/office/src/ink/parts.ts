import {
  BoxGeometry,
  BufferAttribute,
  type BufferGeometry,
  CylinderGeometry,
  Euler,
  Matrix4,
  Quaternion,
  SphereGeometry,
  Vector3,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { TONES, type Tone } from "./theme.ts";

type Triple = [x: number, y: number, z: number];

/**
 * Puts simple shapes together into one geometry. Each shape keeps its own number, and the pen
 * draws a line wherever two numbers meet.
 */
export class Parts {
  #shapes: BufferGeometry[] = [];
  #part = 0;
  #joined = false;

  /** Everything added in here counts as one part, with no lines where its pieces meet. */
  join(build: (parts: this) => void): this {
    this.#part += 1;
    this.#joined = true;
    build(this);
    this.#joined = false;
    return this;
  }

  add(shape: BufferGeometry, tone: Tone = "paper", at: Triple = [0, 0, 0], turn?: Triple): this {
    const rotation = new Quaternion();
    if (turn) rotation.setFromEuler(new Euler(...turn));
    shape.applyMatrix4(new Matrix4().compose(new Vector3(...at), rotation, new Vector3(1, 1, 1)));
    shape.deleteAttribute("uv");
    if (!this.#joined) this.#part += 1;
    this.#shapes.push(number(shape, this.#part, tone));
    return this;
  }

  /** A box standing on `at`: x and z are its centre, y its base. */
  box(size: Triple, at: Triple, tone?: Tone, turn?: Triple): this {
    const [x, y, z] = at;
    return this.add(new BoxGeometry(...size), tone, [x, y + size[1] / 2, z], turn);
  }

  /** A cylinder standing on `at`. */
  cylinder(radius: number, height: number, at: Triple, tone?: Tone, top = radius): this {
    const [x, y, z] = at;
    return this.add(new CylinderGeometry(top, radius, height, 24), tone, [x, y + height / 2, z]);
  }

  /** A tube between two points. */
  rod(radius: number, from: Triple, to: Triple, tone?: Tone): this {
    const a = new Vector3(...from);
    const b = new Vector3(...to);
    const shape = new CylinderGeometry(radius, radius, a.distanceTo(b), 10);
    const along = b.clone().sub(a).normalize();
    shape.applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), along));
    return this.add(shape, tone, a.add(b).multiplyScalar(0.5).toArray());
  }

  ball(radius: number, at: Triple, tone?: Tone, squash: Triple = [1, 1, 1]): this {
    const detail = radius < 0.06 ? 5 : 10;
    return this.add(new SphereGeometry(radius, detail * 2, detail).scale(...squash), tone, at);
  }

  build(): BufferGeometry {
    const merged = mergeGeometries(this.#shapes);
    if (!merged) throw new Error("These shapes do not go together.");
    for (const shape of this.#shapes) shape.dispose();
    merged.computeBoundingSphere();
    return merged;
  }
}

/** Marks a whole shape with its part number and tone. */
export function number(shape: BufferGeometry, part: number, tone: Tone): BufferGeometry {
  const count = shape.getAttribute("position").count;
  const ink = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    ink[i * 2] = part;
    ink[i * 2 + 1] = TONES.indexOf(tone);
  }
  return shape.setAttribute("ink", new BufferAttribute(ink, 2));
}
