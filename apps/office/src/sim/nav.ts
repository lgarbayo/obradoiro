import type { Point, Rect } from "./layout.ts";

const CELL = 0.2;
/** How much room a person needs around their centre. */
const BODY = 0.22;

/** Finds ways around the furniture. */
export class Floor {
  readonly #x0: number;
  readonly #z0: number;
  readonly #columns: number;
  readonly #rows: number;
  readonly #blocked: Uint8Array;

  constructor(floor: Rect, obstacles: Rect[]) {
    this.#x0 = floor.x0;
    this.#z0 = floor.z0;
    this.#columns = Math.round((floor.x1 - floor.x0) / CELL);
    this.#rows = Math.round((floor.z1 - floor.z0) / CELL);
    this.#blocked = new Uint8Array(this.#columns * this.#rows);
    for (let row = 0; row < this.#rows; row++) {
      for (let column = 0; column < this.#columns; column++) {
        const { x, z } = this.#center(column, row);
        const taken =
          x < floor.x0 + BODY ||
          x > floor.x1 - BODY ||
          z < floor.z0 + BODY ||
          z > floor.z1 - BODY ||
          obstacles.some(
            (r) => x > r.x0 - BODY && x < r.x1 + BODY && z > r.z0 - BODY && z < r.z1 + BODY,
          );
        if (taken) this.#blocked[row * this.#columns + column] = 1;
      }
    }
  }

  isFree({ x, z }: Point): boolean {
    const cell = this.#cellAt(x, z);
    return cell !== -1 && !this.#blocked[cell];
  }

  /**
   * The corners to go through to get from one point to another, ending at `to`. Goes in a straight
   * line when there is no way around.
   */
  path(from: Point, to: Point): Point[] {
    const start = this.#nearestFree(from);
    const goal = this.#nearestFree(to);
    if (start === -1 || goal === -1) return [to];
    const cells = this.#search(start, goal);
    if (!cells) return [to];

    const corners: Point[] = [];
    let anchor: Point = this.isFree(from) ? from : this.#centerOf(start);
    if (anchor !== from) corners.push(anchor);
    const points = [...cells.map((cell) => this.#centerOf(cell))];
    if (this.isFree(to)) points.push(to);
    for (let i = 0; i < points.length - 1; i++) {
      const [here, next] = [points[i], points[i + 1]];
      if (here && next && !this.#sees(anchor, next)) {
        corners.push(here);
        anchor = here;
      }
    }
    corners.push(to);
    return corners;
  }

  /** A* over the grid. Diagonal steps are fine unless they cut a corner. */
  #search(start: number, goal: number): number[] | undefined {
    const columns = this.#columns;
    const goalColumn = goal % columns;
    const goalRow = Math.floor(goal / columns);
    const estimate = (cell: number) => {
      const dx = Math.abs((cell % columns) - goalColumn);
      const dz = Math.abs(Math.floor(cell / columns) - goalRow);
      return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
    };
    const cost = new Float32Array(this.#blocked.length).fill(Number.POSITIVE_INFINITY);
    const cameFrom = new Int32Array(this.#blocked.length).fill(-1);
    const open = new Heap();
    cost[start] = 0;
    open.push(start, estimate(start));

    for (let cell = open.pop(); cell !== undefined; cell = open.pop()) {
      if (cell === goal) {
        const way = [];
        for (let at = goal; at !== -1; at = cameFrom[at] ?? -1) way.push(at);
        return way.reverse();
      }
      const column = cell % columns;
      const row = Math.floor(cell / columns);
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          if (!this.#open(column + dx, row + dz)) continue;
          const diagonal = dx !== 0 && dz !== 0;
          if (diagonal && !(this.#open(column + dx, row) && this.#open(column, row + dz))) continue;
          const next = (row + dz) * columns + column + dx;
          const total = (cost[cell] ?? 0) + (diagonal ? Math.SQRT2 : 1);
          if (total >= (cost[next] ?? 0)) continue;
          cost[next] = total;
          cameFrom[next] = cell;
          open.push(next, total + estimate(next));
        }
      }
    }
    return undefined;
  }

  #sees(a: Point, b: Point): boolean {
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (CELL / 5));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (!this.isFree({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })) return false;
    }
    return true;
  }

  #nearestFree({ x, z }: Point): number {
    const cell = this.#cellAt(x, z);
    if (cell !== -1 && !this.#blocked[cell]) return cell;
    let best = -1;
    let bestDistance = 1.5;
    this.#blocked.forEach((blocked, candidate) => {
      if (blocked) return;
      const center = this.#centerOf(candidate);
      const distance = Math.hypot(center.x - x, center.z - z);
      if (distance < bestDistance) {
        best = candidate;
        bestDistance = distance;
      }
    });
    return best;
  }

  #open(column: number, row: number): boolean {
    if (column < 0 || row < 0 || column >= this.#columns || row >= this.#rows) return false;
    return !this.#blocked[row * this.#columns + column];
  }

  #cellAt(x: number, z: number): number {
    const column = Math.floor((x - this.#x0) / CELL);
    const row = Math.floor((z - this.#z0) / CELL);
    const outside = column < 0 || row < 0 || column >= this.#columns || row >= this.#rows;
    return outside ? -1 : row * this.#columns + column;
  }

  #center(column: number, row: number): Point {
    return { x: this.#x0 + (column + 0.5) * CELL, z: this.#z0 + (row + 0.5) * CELL };
  }

  #centerOf(cell: number): Point {
    return this.#center(cell % this.#columns, Math.floor(cell / this.#columns));
  }
}

/** A queue that always gives back the cheapest item. */
class Heap {
  readonly #items: { cell: number; cost: number }[] = [];

  push(cell: number, cost: number): void {
    const items = this.#items;
    items.push({ cell, cost });
    for (let i = items.length - 1; i > 0; ) {
      const parent = (i - 1) >> 1;
      if (this.#cost(parent) <= cost) break;
      this.#swap(i, parent);
      i = parent;
    }
  }

  pop(): number | undefined {
    const items = this.#items;
    const top = items[0];
    const last = items.pop();
    if (!top || !last) return undefined;
    if (items.length > 0) {
      items[0] = last;
      for (let i = 0; ; ) {
        const left = 2 * i + 1;
        const smallest = this.#cost(left + 1) < this.#cost(left) ? left + 1 : left;
        if (this.#cost(smallest) >= this.#cost(i)) break;
        this.#swap(i, smallest);
        i = smallest;
      }
    }
    return top.cell;
  }

  #cost(i: number): number {
    return this.#items[i]?.cost ?? Number.POSITIVE_INFINITY;
  }

  #swap(a: number, b: number): void {
    const [x, y] = [this.#items[a], this.#items[b]];
    if (!x || !y) return;
    this.#items[a] = y;
    this.#items[b] = x;
  }
}
