/**
 * The floor plan, in metres. x grows to the east, z to the south, and the camera looks from the
 * south-east, so there are walls only to the north and to the west.
 */

export interface Point {
  x: number;
  z: number;
}

/** Somewhere to stand, looking in a direction. Yaw 0 looks south; a quarter turn looks east. */
export interface Spot extends Point {
  yaw: number;
}

/** Somewhere to sit. `from` is where you stand right before sitting down. */
export interface Seat extends Spot {
  from: Point;
  soft?: boolean;
}

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface Desk extends Point {
  /** Who sits here looks this way. */
  yaw: number;
  seat: Seat;
}

export interface Layout {
  floor: Rect;
  desks: Desk[];
  /** Where a new employee is on the belt, and where they step off. */
  belt: { start: Spot; end: Spot; off: Spot };
  exit: { inside: Spot; outside: Spot };
  ceo: { room: Rect; desk: Point; seat: Seat; visitors: Spot[] };
  meeting: { room: Rect; table: Point; ceo: Seat; guest: Seat; queue: Seat[] };
  lounge: { seats: Seat[]; standing: Spot[] };
  obstacles: Rect[];
}

export const EAST = Math.PI / 2;
export const WEST = -Math.PI / 2;
export const SOUTH = 0;
export const NORTH = Math.PI;

/** How far apart the desks of a pod are from its centre, and the pods from each other. */
const DESK_X = 0.42;
const DESK_Z = 0.78;
const SEAT_X = 1.02;
const POD_COLUMNS = [-2.6, 2.1, 6.8];
const FIRST_ROW = 1.9;
const ROW = 4.6;
const DESKS_PER_POD = 4;
const DESKS_PER_ROW = POD_COLUMNS.length * DESKS_PER_POD;

const around = (x: number, z: number, width: number, depth: number): Rect => ({
  x0: x - width / 2,
  z0: z - depth / 2,
  x1: x + width / 2,
  z1: z + depth / 2,
});

const seat = (x: number, z: number, yaw: number, from: Point, soft = false): Seat => ({
  x,
  z,
  yaw,
  from,
  soft,
});

/** Lays out an office with room for this many employees. It grows to the south, a row at a time. */
export function planOffice(employees: number): Layout {
  const rows = Math.max(1, Math.ceil(employees / DESKS_PER_ROW));
  const floor = { x0: -10, z0: -7, x1: 10, z1: 5.2 + (rows - 1) * ROW };

  const desks: Desk[] = [];
  const obstacles: Rect[] = [];
  for (let row = 0; row < rows; row++) {
    for (const podX of POD_COLUMNS) {
      const podZ = FIRST_ROW + row * ROW;
      for (const z of [podZ - DESK_Z, podZ + DESK_Z]) {
        for (const side of [-1, 1]) {
          const yaw = side < 0 ? EAST : WEST;
          const seatX = podX + side * SEAT_X;
          desks.push({
            x: podX + side * DESK_X,
            z,
            yaw,
            seat: seat(seatX, z, yaw, { x: podX + side * 1.75, z }),
          });
        }
      }
      obstacles.push(around(podX, podZ, 2.7, 3.1));
    }
  }

  const ceoRoom = { x0: -4.6, z0: -7, x1: 2.2, z1: -2.9 };
  const meetingRoom = { x0: 4.2, z0: -7, x1: 10, z1: -2.6 };
  const ceoDesk = { x: -1.75, z: -5 };
  const table = { x: 7.2, z: -4.7 };
  const queue = [6.4, 7.3, 8.2, 9.1].map((x) => seat(x, -2.05, SOUTH, { x, z: -1.45 }));

  obstacles.push(
    // Glass around the CEO, with a door to the south.
    { x0: ceoRoom.x0 - 0.05, z0: -7, x1: ceoRoom.x0 + 0.05, z1: ceoRoom.z1 },
    { x0: ceoRoom.x1 - 0.05, z0: -7, x1: ceoRoom.x1 + 0.05, z1: ceoRoom.z1 },
    { x0: ceoRoom.x0, z0: ceoRoom.z1 - 0.05, x1: 0.2, z1: ceoRoom.z1 + 0.05 },
    { x0: 1.6, z0: ceoRoom.z1 - 0.05, x1: ceoRoom.x1, z1: ceoRoom.z1 + 0.05 },
    around(ceoDesk.x, ceoDesk.z, 0.95, 2),
    around(-2.75, ceoDesk.z, 0.6, 0.6),
    { x0: -4.6, z0: -7, x1: -2.2, z1: -6.55 },
    // Glass around the meeting room, with a door to the south.
    { x0: meetingRoom.x0 - 0.05, z0: -7, x1: meetingRoom.x0 + 0.05, z1: meetingRoom.z1 },
    { x0: 5.8, z0: meetingRoom.z1 - 0.05, x1: 10, z1: meetingRoom.z1 + 0.05 },
    around(table.x, table.z, 2.5, 1.3),
    around(5.45, table.z, 0.55, 0.55),
    around(8.95, table.z, 0.55, 0.55),
    around(table.x, -5.85, 2.4, 0.6),
    // Chairs of the queue.
    { x0: 6.05, z0: -2.4, x1: 9.45, z1: -1.75 },
    // The hiring line.
    { x0: -10, z0: -6.05, x1: -6.75, z1: -4.35 },
    // Servers, in the corridor.
    { x0: 2.7, z0: -7, x1: 3.8, z1: -6.2 },
    // Lounge: bar, sofa, table and beanbags.
    { x0: -10, z0: -1.1, x1: -9.3, z1: 1.1 },
    { x0: -10, z0: 1.7, x1: -8.75, z1: 4.4 },
    around(-7.75, 3.05, 0.8, 0.8),
    around(-6.45, 2.3, 0.8, 0.8),
    around(-6.45, 3.8, 0.8, 0.8),
    // Plants.
    around(-9.5, 4.8, 0.5, 0.5),
    around(1.75, -6.55, 0.5, 0.5),
    around(9.5, -0.9, 0.5, 0.5),
    around(-5.1, -6.6, 0.5, 0.5),
  );

  return {
    floor,
    desks,
    obstacles,
    belt: {
      start: { x: -9.7, z: -5.2, yaw: EAST },
      end: { x: -7, z: -5.2, yaw: EAST },
      off: { x: -6.3, z: -5.2, yaw: EAST },
    },
    exit: {
      inside: { x: -9.4, z: -2.6, yaw: WEST },
      outside: { x: -10.7, z: -2.6, yaw: WEST },
    },
    ceo: {
      room: ceoRoom,
      desk: ceoDesk,
      seat: seat(-2.62, ceoDesk.z, EAST, { x: -3.35, z: ceoDesk.z }),
      visitors: [
        { x: -0.55, z: -5, yaw: WEST },
        { x: -0.4, z: -4, yaw: WEST - 0.5 },
        { x: -0.4, z: -6, yaw: WEST + 0.5 },
        { x: 0.35, z: -4.55, yaw: WEST - 0.2 },
        { x: 0.35, z: -5.5, yaw: WEST + 0.2 },
        { x: 1.1, z: -5, yaw: WEST },
      ],
    },
    meeting: {
      room: meetingRoom,
      table,
      ceo: seat(5.5, table.z, EAST, { x: 4.8, z: table.z }),
      guest: seat(8.9, table.z, WEST, { x: 9.55, z: table.z }),
      queue,
    },
    lounge: {
      seats: [
        seat(-9.25, 2.35, EAST, { x: -8.55, z: 2.2 }, true),
        seat(-9.25, 3.05, EAST, { x: -8.55, z: 3.05 }, true),
        seat(-9.25, 3.75, EAST, { x: -8.55, z: 3.9 }, true),
        seat(-6.4, 2.3, WEST, { x: -7.1, z: 2.1 }, true),
        seat(-6.4, 3.8, WEST, { x: -7.1, z: 4.05 }, true),
      ],
      standing: [
        { x: -8.85, z: -0.35, yaw: EAST - 0.5 },
        { x: -8.05, z: 0.35, yaw: WEST - 0.6 },
        { x: -8.75, z: 0.75, yaw: NORTH + 0.9 },
      ],
    },
  };
}
