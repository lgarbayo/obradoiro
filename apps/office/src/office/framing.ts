import { widthOf } from "../ink/lettering.ts";
import type { Rect } from "../sim/layout.ts";
import { SIGN, WALL, WALL_THICKNESS } from "./furniture.ts";

export const DEGREE = Math.PI / 180;
export const FIELD_OF_VIEW = 28;
/** How far down from the ceiling the camera looks. */
const POLAR = 53 * DEGREE;
/** On a phone the long side of the office goes away from you, so that it fits. */
const AZIMUTH = { landscape: 34 * DEGREE, portrait: 66 * DEGREE };
/** The share of the room that the office takes. */
const FILL = 0.96;

export type Vector = [x: number, y: number, z: number];
interface Size {
  width: number;
  height: number;
}

export const angleFor = ({ width, height }: Size): number =>
  AZIMUTH[width < height ? "portrait" : "landscape"];

/** Where the camera has to be to look at something from the south-east, where there are no walls. */
export function cameraFor([x, y, z]: Vector, azimuth: number, distance: number): Vector {
  const around = Math.sin(POLAR) * distance;
  return [
    x + Math.sin(azimuth) * around,
    y + Math.cos(POLAR) * distance,
    z + Math.cos(azimuth) * around,
  ];
}

export const middleOf = ({ x0, x1, z0, z1 }: Rect): Vector => [(x0 + x1) / 2, 0.9, (z0 + z1) / 2];

/** What has to be in the picture for it to show the whole office. */
export function cornersOf({ x0, x1, z0, z1 }: Rect): Vector[] {
  const west = x0 - WALL_THICKNESS;
  const north = z0 - WALL_THICKNESS / 2;
  const sign = widthOf(SIGN.text, SIGN.size) / 2;
  return [
    ...[west, x1].flatMap((x): Vector[] => [
      [x, -0.3, north],
      [x, -0.3, z1],
      [x, WALL, north],
    ]),
    [west, WALL, z1],
    [-sign, WALL + SIGN.size, north],
    [sign, WALL + SIGN.size, north],
  ];
}

/**
 * From how far the whole office fits in the free part of a window that is `windowHeight` pixels
 * tall. `x` and `y` say where its middle is then, in pixels from the middle of the window.
 */
export function frameOffice(
  floor: Rect,
  azimuth: number,
  room: Size,
  windowHeight: number,
): { distance: number; x: number; y: number } {
  const pixels = windowHeight / 2 / Math.tan((FIELD_OF_VIEW / 2) * DEGREE);
  const middle = middleOf(floor);
  const corners = cornersOf(floor).map((corner) => {
    const [x, y, z] = [corner[0] - middle[0], corner[1] - middle[1], corner[2] - middle[2]];
    const towards = x * Math.sin(azimuth) + z * Math.cos(azimuth);
    return {
      right: x * Math.cos(azimuth) - z * Math.sin(azimuth),
      down: towards * Math.cos(POLAR) - y * Math.sin(POLAR),
      closer: towards * Math.sin(POLAR) + y * Math.cos(POLAR),
    };
  });
  const from = (distance: number) => {
    const xs = corners.map(({ right, closer }) => (right * pixels) / (distance - closer));
    const ys = corners.map(({ down, closer }) => (down * pixels) / (distance - closer));
    const [left, right] = [Math.min(...xs), Math.max(...xs)];
    const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
    const fits = right - left <= room.width * FILL && bottom - top <= room.height * FILL;
    return { distance, fits, x: (left + right) / 2, y: (top + bottom) / 2 };
  };

  let near = Math.max(...corners.map(({ closer }) => closer)) + 1;
  let far = 1000;
  while (far - near > 0.01) {
    const distance = (near + far) / 2;
    if (from(distance).fits) far = distance;
    else near = distance;
  }
  const { distance, x, y } = from(far);
  return { distance, x, y };
}
