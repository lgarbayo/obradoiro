import { CylinderGeometry, TorusGeometry } from "three";
import { letter, widthOf } from "../ink/lettering.ts";
import { Parts } from "../ink/parts.ts";
import { DESK, SEAT } from "../people/poses.ts";
import type { Layout } from "../sim/layout.ts";

/**
 * Everything is made of plain shapes and built facing east, which is how it stands in the drawings
 * this office comes from: chair to the left, screen to the right.
 */

const { PI } = Math;

export const WALL = 2.7;
/** Walls are centred on the edge of the floor. */
export const WALL_THICKNESS = 0.2;
/** On top of the north wall. */
export const SIGN = { text: "AGENT FACTORY", size: 0.92 };

export function chair() {
  const parts = new Parts()
    .box([0.46, 0.06, 0.46], [0.02, SEAT - 0.06, 0])
    .box([0.055, 0.44, 0.4], [-0.24, SEAT + 0.12, 0], "paper", [0, 0, 0.1])
    .box([0.04, 0.16, 0.07], [-0.225, SEAT - 0.02, 0])
    .cylinder(0.032, 0.2, [0, 0.13, 0]);
  for (let i = 0; i < 5; i++) {
    const angle = (i / 5) * PI * 2 + 0.3;
    const [x, z] = [Math.cos(angle) * 0.25, Math.sin(angle) * 0.25];
    parts.rod(0.02, [0, 0.14, 0], [x, 0.075, z]).ball(0.036, [x, 0.036, z]);
  }
  return parts.build();
}

/** A desk with its computer. The seat goes to the west of it. */
export function desk() {
  const [width, depth] = [0.78, 1.46];
  const parts = new Parts().box([width, 0.05, depth], [0, DESK - 0.05, 0]);
  for (const x of [-width / 2 + 0.06, width / 2 - 0.06]) {
    for (const z of [-depth / 2 + 0.06, depth / 2 - 0.06]) {
      parts.box([0.055, DESK - 0.05, 0.055], [x, 0, z]);
    }
  }
  return parts
    .box([0.3, 0.42, 0.34], [0.12, DESK - 0.5, 0.48])
    .box([0.012, 0.015, 0.12], [-0.035, DESK - 0.2, 0.48], "ink")
    .box([0.012, 0.015, 0.12], [-0.035, DESK - 0.36, 0.48], "ink")
    .box([0.15, 0.022, 0.42], [-0.2, DESK, 0])
    .box([0.12, 0.012, 0.38], [-0.2, DESK + 0.02, 0], "ink")
    .ball(0.035, [-0.2, DESK + 0.012, 0.32], "paper", [1.3, 0.5, 0.8])
    .box([0.16, 0.02, 0.24], [0.17, DESK, 0])
    .box([0.045, 0.16, 0.06], [0.2, DESK + 0.02, 0], "paper", [0, 0, -0.14])
    .box([0.05, 0.4, 0.62], [0.16, DESK + 0.13, 0], "paper", [0, 0, -0.14])
    .build();
}

/** Where the picture goes on the screen of a desk, relative to the desk. */
export const SCREEN = { x: 0.131, y: DESK + 0.334, tilt: -0.14, width: 0.55, height: 0.33 };

/** Things people leave on their desks. */
export function clutter(kind: number) {
  const parts = new Parts();
  switch (kind % 4) {
    case 0:
      parts
        .cylinder(0.04, 0.09, [0.05, DESK, -0.5], "own")
        .cylinder(0.032, 0.004, [0.05, DESK + 0.09, -0.5], "ink");
      break;
    case 1:
      parts
        .box([0.21, 0.035, 0.29], [0.02, DESK, -0.5], "paper", [0, 0.2, 0])
        .box([0.19, 0.03, 0.26], [0.03, DESK + 0.035, -0.5], "own", [0, -0.1, 0])
        .box([0.2, 0.025, 0.27], [0.02, DESK + 0.065, -0.5], "paper", [0, 0.05, 0]);
      break;
    case 2:
      parts
        .cylinder(0.05, 0.08, [0.1, DESK, -0.52], "own", 0.062)
        .ball(0.075, [0.1, DESK + 0.14, -0.52], "ink", [1, 1.1, 1])
        .ball(0.04, [0.14, DESK + 0.22, -0.5], "ink");
      break;
    default:
      parts
        .box([0.012, 0.15, 0.12], [0.12, DESK, -0.5], "own", [0, 0.4, 0.15])
        .box([0.006, 0.11, 0.08], [0.105, DESK + 0.02, -0.505], "paper", [0, 0.4, 0.15]);
  }
  return parts.build();
}

export function bossDesk() {
  const parts = new Parts()
    .box([0.92, 0.06, 1.95], [0, DESK - 0.06, 0])
    .box([0.06, DESK - 0.06, 1.8], [0.34, 0, 0])
    .box([0.72, DESK - 0.06, 0.07], [-0.02, 0, -0.88])
    .box([0.72, DESK - 0.06, 0.07], [-0.02, 0, 0.88])
    .box([0.15, 0.022, 0.42], [-0.26, DESK, 0])
    .box([0.12, 0.012, 0.38], [-0.26, DESK + 0.02, 0], "ink")
    .box([0.16, 0.02, 0.24], [0.13, DESK, 0])
    .box([0.045, 0.16, 0.06], [0.16, DESK + 0.02, 0], "paper", [0, 0, -0.14])
    .box([0.05, 0.4, 0.62], [0.12, DESK + 0.13, 0], "paper", [0, 0, -0.14])
    // The telephone that rings when you send a prompt.
    .box([0.17, 0.05, 0.2], [-0.14, DESK, 0.6], "accent")
    .box([0.05, 0.035, 0.24], [-0.18, DESK + 0.055, 0.6], "accent")
    .box([0.05, 0.012, 0.1], [-0.1, DESK + 0.05, 0.6], "paper")
    // A lamp.
    .cylinder(0.08, 0.02, [0.1, DESK, -0.72], "ink")
    .rod(0.012, [0.1, DESK, -0.72], [0.02, DESK + 0.3, -0.72], "ink")
    .rod(0.012, [0.02, DESK + 0.3, -0.72], [-0.1, DESK + 0.42, -0.62], "ink")
    .add(
      new CylinderGeometry(0.03, 0.09, 0.11, 18),
      "ink",
      [-0.12, DESK + 0.39, -0.6],
      [0.35, 0, -0.35],
    )
    .box([0.07, 0.13, 0.5], [0.4, DESK, 0.55], "ink");
  return parts.build();
}

export function meetingTable() {
  const parts = new Parts()
    .add(new CylinderGeometry(1, 1, 0.055, 48).scale(1.22, 1, 0.62), "paper", [0, 0.66, 0])
    .cylinder(0.16, 0.6, [-0.55, 0.03, 0])
    .cylinder(0.16, 0.6, [0.55, 0.03, 0])
    .cylinder(0.3, 0.03, [-0.55, 0, 0])
    .cylinder(0.3, 0.03, [0.55, 0, 0]);
  for (const x of [-0.72, 0.72]) {
    parts.cylinder(0.034, 0.1, [x, 0.688, -0.3]).box([0.2, 0.006, 0.27], [x * 0.92, 0.688, 0.08]);
  }
  return parts.build();
}

/** Visitors' chair: no wheels. */
export function stool() {
  const parts = new Parts()
    .box([0.46, 0.05, 0.46], [0.02, SEAT - 0.05, 0])
    .box([0.05, 0.42, 0.44], [-0.22, SEAT + 0.05, 0], "paper", [0, 0, 0.1]);
  for (const x of [-0.17, 0.21]) {
    for (const z of [-0.19, 0.19])
      parts.rod(0.016, [x, 0, z], [x * 0.92, SEAT - 0.05, z * 0.92], "ink");
  }
  return parts.build();
}

export function plant(height = 1) {
  const parts = new Parts()
    .cylinder(0.15, 0.3, [0, 0, 0], "paper", 0.2)
    .cylinder(0.18, 0.02, [0, 0.29, 0], "ink");
  for (let i = 0; i < 9; i++) {
    const angle = i * 2.4;
    const reach = 0.12 + 0.24 * ((i % 3) / 2);
    const top = 0.42 + (height * (9 - i)) / 11;
    const [x, z] = [Math.cos(angle) * reach, Math.sin(angle) * reach];
    parts
      .rod(0.01, [0, 0.3, 0], [x, top, z], "ink")
      .add(
        new CylinderGeometry(0.002, 0.085, 0.34, 7).scale(1, 1, 0.25),
        "ink",
        [x * 1.15, top + 0.1, z * 1.15],
        [Math.sin(angle) * 0.6, -angle, -Math.cos(angle) * 0.5],
      );
  }
  return parts.build();
}

/** Where notes go on the board: the middle of the first row. */
export const BOARD = { x: -5.95, top: 1.86, z: -6.84, column: 0.68 };

/** The middle of the clock's face. */
export const CLOCK = { x: 3.25, y: 2.2, z: -6.83 };

/** Everything that never moves, as one piece. */
export function interior({ ceo, floor }: Layout) {
  const parts = new Parts();
  const [east, west, north] = [floor.x1, floor.x0 + WALL_THICKNESS / 2, floor.z0];

  // CEO: carpet, shelf with books, window.
  const middle = (ceo.room.x0 + ceo.room.x1) / 2;
  parts.box([4.6, 0.012, 2.7], [middle, 0, -4.75]).box([4.4, 0.016, 2.5], [middle, 0, -4.75]);
  parts.box([2.2, 1.5, 0.3], [-3.4, 0, north + 0.2]);
  for (let shelf = 0; shelf < 3; shelf++) {
    const y = 0.1 + shelf * 0.47;
    parts.box([2.06, 0.38, 0.02], [-3.4, y, north + 0.36], "ink");
    for (let i = 0, x = -4.36; x < -2.5 && i < 14; i++) {
      const thick = 0.05 + ((i * 7 + shelf * 5) % 4) * 0.022;
      const tall = 0.24 + ((i * 5 + shelf * 3) % 5) * 0.025;
      if ((i + shelf * 2) % 6 !== 5)
        parts.box([thick, tall, 0.03], [x + thick / 2, y, north + 0.385]);
      x += thick + ((i + shelf) % 6 === 4 ? 0.3 : 0.012);
    }
  }
  framed(parts, 0.1, 1.15, 2.6, 1.15, north);

  // Meeting room: carpet and a screen on the wall.
  parts
    .box([4.9, 0.012, 3.5], [7.2, 0, -4.7])
    .box([2.9, 1.62, 0.07], [7.2, 0.84, north + 0.12])
    .box([1.9, 0.09, 0.34], [7.2, 0.5, north + 0.25]);
  for (const x of [6.6, 7.8]) chairAt(parts, x, -5.75);

  // Corridor: servers.
  for (const x of [2.98, 3.52]) {
    parts.box([0.5, 1.75, 0.6], [x, 0, north + 0.38], "ink");
    for (let i = 0; i < 9; i++) parts.box([0.4, 0.09, 0.02], [x, 0.16 + i * 0.17, north + 0.69]);
  }

  // Lounge: rug, sofa, coffee bar.
  parts
    .cylinder(1.75, 0.01, [-7.6, 0, 3.05])
    .cylinder(1.6, 0.014, [-7.6, 0, 3.05])
    .box([0.86, 0.3, 2.6], [-9.42, 0.08, 3.05])
    .box([0.26, 0.72, 2.6], [-9.82, 0.08, 3.05])
    .box([0.9, 0.5, 0.2], [-9.4, 0.08, 1.7])
    .box([0.9, 0.5, 0.2], [-9.4, 0.08, 4.4]);
  for (const z of [2.35, 3.05, 3.75]) parts.box([0.66, 0.08, 0.68], [-9.35, 0.36, z]);
  parts
    .cylinder(0.4, 0.04, [-7.75, 0.34, 3.05])
    .cylinder(0.035, 0.34, [-7.75, 0, 3.05], "ink")
    .box([0.22, 0.02, 0.16], [-7.85, 0.38, 3.0], "ink", [0, 0.4, 0])
    .cylinder(0.04, 0.07, [-7.6, 0.38, 3.18]);
  for (const z of [2.3, 3.8]) {
    parts
      .ball(0.42, [-6.42, 0.2, z], "paper", [1, 0.62, 1])
      .ball(0.26, [-6.2, 0.46, z], "paper", [0.7, 0.9, 1.15]);
  }
  parts
    .box([0.62, 0.9, 2.1], [-9.66, 0, 0])
    .box([0.68, 0.05, 2.2], [-9.65, 0.9, 0])
    .box([0.36, 0.42, 0.46], [-9.72, 0.95, -0.5], "ink")
    .box([0.12, 0.05, 0.3], [-9.52, 1.18, -0.5])
    .box([0.2, 0.03, 0.34], [-9.5, 0.95, -0.5])
    .cylinder(0.045, 0.09, [-9.5, 0.98, -0.5]);
  for (const z of [0.1, 0.26, 0.42]) parts.cylinder(0.045, 0.09, [-9.6, 0.95, z]);
  parts.cylinder(0.12, 0.05, [-9.6, 0.95, 0.78], "paper", 0.17);
  for (const [x, z] of [
    [-9.62, 0.74],
    [-9.56, 0.8],
    [-9.62, 0.84],
  ] as const)
    parts.ball(0.05, [x, 1.03, z], "ink");

  // A clock without hands: those move.
  parts
    .add(
      new CylinderGeometry(0.3, 0.3, 0.06, 40),
      "paper",
      [CLOCK.x, CLOCK.y, north + 0.13],
      [PI / 2, 0, 0],
    )
    .add(new TorusGeometry(0.3, 0.025, 10, 40), "ink", [CLOCK.x, CLOCK.y, north + 0.16]);

  // The board where the work is pinned.
  parts
    .box([2.1, 1.35, 0.05], [BOARD.x, 0.85, north + 0.13])
    .box([0.012, 1.2, 0.01], [BOARD.x - BOARD.column / 2, 0.9, north + 0.16], "ink")
    .box([0.012, 1.2, 0.01], [BOARD.x + BOARD.column / 2, 0.9, north + 0.16], "ink");

  // The door people leave through.
  parts
    .box([0.1, 2.1, 0.09], [west + 0.05, 0, -3.13])
    .box([0.1, 2.1, 0.09], [west + 0.05, 0, -2.07])
    .box([0.1, 0.09, 1.15], [west + 0.05, 2.1, -2.6])
    .box([0.03, 2.1, 0.97], [west + 0.015, 0, -2.6], "ink")
    .box([0.05, 0.32, 0.92], [west + 0.05, 2.25, -2.6], "ink");

  // Skirting boards.
  const front = floor.z1 - 0.1;
  parts
    .box([east - west, 0.1, 0.03], [(east + west) / 2, 0, north + 0.115])
    .box([0.03, 0.1, front + 2.03], [west + 0.015, 0, (front - 2.03) / 2]);

  hiringLine(parts);
  letter(parts, SIGN.text, {
    size: SIGN.size,
    at: [-widthOf(SIGN.text, SIGN.size) / 2, WALL, north],
    depth: 0.2,
  });
  return parts.build();
}

function chairAt(parts: Parts, x: number, z: number): void {
  parts
    .box([0.44, 0.05, 0.44], [x, SEAT - 0.05, z])
    .box([0.42, 0.4, 0.05], [x, SEAT + 0.06, z - 0.22]);
  for (const dx of [-0.18, 0.18]) {
    for (const dz of [-0.18, 0.18])
      parts.box([0.03, SEAT - 0.05, 0.03], [x + dx, 0, z + dz], "ink");
  }
}

/** A window in the north wall, with some city behind it. */
function framed(parts: Parts, x: number, y: number, width: number, height: number, wall: number) {
  const z = wall + 0.09;
  parts.box([width, height, 0.03], [x, y, z]);
  const heights = [0.35, 0.62, 0.45, 0.78, 0.5, 0.66, 0.3, 0.55];
  heights.forEach((share, i) => {
    const step = width / heights.length;
    parts.box([step, height * share, 0.02], [x - width / 2 + step * (i + 0.5), y, z + 0.012]);
  });
  parts
    .box([width + 0.14, 0.07, 0.1], [x, y - 0.07, z + 0.02])
    .box([width + 0.14, 0.07, 0.1], [x, y + height, z + 0.02])
    .box([0.07, height, 0.1], [x - width / 2 - 0.035, y, z + 0.02])
    .box([0.07, height, 0.1], [x + width / 2 + 0.035, y, z + 0.02])
    .box([0.045, height, 0.07], [x, y, z + 0.03])
    .box([width, 0.045, 0.07], [x, y + height * 0.62, z + 0.03]);
}

export const BELT = { height: 0.34, from: -9.1, to: -6.85, z: -5.2 };

/** Where employees come from: a hatch in the wall and a conveyor belt. */
function hiringLine(parts: Parts): void {
  const { height, from, to, z } = BELT;
  const length = to - from;
  const middle = (from + to) / 2;
  parts
    .box([length, 0.05, 0.91], [middle, height - 0.05, z])
    .box([length, 0.1, 0.09], [middle, height - 0.06, z - 0.5])
    .box([length, 0.1, 0.09], [middle, height - 0.06, z + 0.5]);
  for (const x of [from + 0.3, to - 0.25]) {
    for (const side of [-0.5, 0.5]) parts.box([0.09, height - 0.06, 0.09], [x, 0, z + side], "ink");
  }
  for (const x of [from, to]) {
    parts.add(
      new CylinderGeometry(0.075, 0.075, 0.9, 18),
      "ink",
      [x, height - 0.075, z],
      [PI / 2, 0, 0],
    );
  }
  parts
    .box([0.95, 2.45, 0.2], [-9.5, 0, z - 0.72])
    .box([0.95, 2.45, 0.2], [-9.5, 0, z + 0.72])
    .box([0.95, 0.4, 1.24], [-9.5, 2.05, z])
    .box([0.03, 2.05, 1.24], [-9.885, 0, z], "ink")
    .box([0.05, 0.36, 1.4], [-9.0, 2.07, z], "ink");
}

/** Small letters, on signs and on the board. They are too small to be outlined. */
export function signs({ ceo, floor }: Layout) {
  const parts = new Parts();
  const sign = (text: string, size: number, x: number, y: number, z: number) =>
    letter(parts, text, {
      size,
      at: [x, y, z + widthOf(text, size) / 2],
      depth: 0.01,
      tone: "paper",
      along: "z",
    });
  sign("EXIT", 0.17, floor.x0 + 0.185, 2.325, -2.6);
  sign("HIRING", 0.19, -8.97, 2.155, BELT.z);
  sign("CEO", 0.075, ceo.desk.x + 0.44, DESK + 0.028, ceo.desk.z + 0.55);
  ["DOING", "REVIEW", "DONE"].forEach((title, column) => {
    const x = BOARD.x + (column - 1) * BOARD.column - widthOf(title, 0.09) / 2;
    letter(parts, title, { size: 0.09, at: [x, 2.02, BOARD.z], depth: 0.01 });
  });
  return parts.build();
}

/** Posts and rails of the glass walls. The panes are drawn apart. */
export function glassFrames({ ceo, meeting }: Layout) {
  const parts = new Parts();
  for (const [a, b] of glassWalls({ ceo, meeting })) {
    const alongX = a[1] === b[1];
    const length = Math.abs(alongX ? b[0] - a[0] : b[1] - a[1]);
    const [x, z] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const bar = (thick: number): [number, number, number] =>
      alongX ? [length, thick, thick] : [thick, thick, length];
    parts.box(bar(0.05), [x, 0, z]).box(bar(0.05), [x, GLASS - 0.05, z]);
    const posts = Math.max(1, Math.round(length / 1.6));
    for (let i = 0; i <= posts; i++) {
      const t = i / posts;
      parts.box([0.05, GLASS, 0.05], [a[0] + (b[0] - a[0]) * t, 0, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return parts.build();
}

export const GLASS = 2.05;

type Wall = [from: [number, number], to: [number, number]];

export function glassWalls({ ceo, meeting }: Pick<Layout, "ceo" | "meeting">): Wall[] {
  const { room: a } = ceo;
  const { room: b } = meeting;
  return [
    [
      [a.x0, a.z0],
      [a.x0, a.z1],
    ],
    [
      [a.x1, a.z0],
      [a.x1, a.z1],
    ],
    [
      [a.x0, a.z1],
      [0.2, a.z1],
    ],
    [
      [1.6, a.z1],
      [a.x1, a.z1],
    ],
    [
      [b.x0, b.z0],
      [b.x0, b.z1],
    ],
    [
      [5.8, b.z1],
      [b.x1, b.z1],
    ],
  ];
}
