import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, test } from "vitest";
import {
  angleFor,
  cameraFor,
  cornersOf,
  FIELD_OF_VIEW,
  frameOffice,
  middleOf,
} from "../src/office/framing.ts";
import { planOffice } from "../src/sim/layout.ts";

describe.each([
  ["a laptop", 1440, 860],
  ["a wide screen", 2560, 1080],
  ["a tablet", 820, 1180],
  ["a phone", 390, 700],
])("on %s", (_, width, height) => {
  test.each([12, 13, 60])("the whole office is in the picture, with %i desks", (desks) => {
    const { floor } = planOffice(desks);
    const azimuth = angleFor({ width, height });
    const { distance, x, y } = frameOffice(floor, azimuth, { width, height }, height);

    const camera = new PerspectiveCamera(FIELD_OF_VIEW, width / height, 1, 1000);
    camera.position.set(...cameraFor(middleOf(floor), azimuth, distance));
    camera.lookAt(...middleOf(floor));
    camera.setViewOffset(width, height, x, y, width, height);
    camera.updateMatrixWorld();

    const seen = cornersOf(floor).map((corner) => new Vector3(...corner).project(camera));
    const [xs, ys] = [seen.map((point) => point.x), seen.map((point) => point.y)];
    const reach = Math.max(...xs, ...ys);
    // As close as it can be, and the same on both sides.
    expect(reach).toBeCloseTo(0.96, 2);
    expect(Math.min(...xs)).toBeCloseTo(-Math.max(...xs), 2);
    expect(Math.min(...ys)).toBeCloseTo(-Math.max(...ys), 2);
  });
});
