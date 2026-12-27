import { useMemo } from "react";
import { DoubleSide, type InstancedMesh, Matrix4, PlaneGeometry, ShaderMaterial } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { UNOUTLINED } from "../ink/InkPass.ts";
import { inkMaterial, plain } from "../ink/material.ts";
import { Parts } from "../ink/parts.ts";
import { inkUniforms } from "../ink/theme.ts";
import { EAST, type Layout, type Point } from "../sim/layout.ts";
import {
  bossDesk,
  chair,
  desk,
  GLASS,
  glassFrames,
  glassWalls,
  interior,
  meetingTable,
  plant,
  signs,
  stool,
  WALL,
  WALL_THICKNESS,
} from "./furniture.ts";

const shining = inkMaterial({ glow: true });

/** Clear, with a couple of strokes where the light hits. */
const glass = new ShaderMaterial({
  transparent: true,
  depthWrite: false,
  side: DoubleSide,
  vertexShader: /* glsl */ `
    varying vec3 vPlace;
    void main() {
      vPlace = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 uTones[5];
    varying vec3 vPlace;
    void main() {
      float across = vPlace.x + vPlace.z + vPlace.y * 0.7;
      float band = fract(across / 1.6);
      float shine = step(0.42, band) * step(band, 0.5) + step(0.54, band) * step(band, 0.56);
      gl_FragColor = vec4(uTones[0], 0.16 + 0.5 * shine);
    }
  `,
});
Object.assign(glass.uniforms, { uTones: inkUniforms.uTones });

const still = {
  chair: chair(),
  desk: desk(),
  stool: stool(),
  table: meetingTable(),
  boss: bossDesk(),
  tall: plant(1.25),
  small: plant(0.8),
};

export function Room({ layout }: { layout: Layout }) {
  const { x0, x1, z0, z1 } = layout.floor;

  const { ground, north, west, fixed, small, frames, panes } = useMemo(() => {
    const [width, depth, middle] = [x1 - x0, z1 - z0, (z0 + z1) / 2];
    return {
      ground: new Parts().box([width, 0.3, depth], [0, -0.3, middle], "floor").build(),
      north: new Parts()
        .box([width + WALL_THICKNESS, WALL + 0.3, WALL_THICKNESS], [-WALL_THICKNESS / 2, -0.3, z0])
        .build(),
      west: new Parts()
        .box([WALL_THICKNESS, WALL + 0.3, depth], [x0, -0.3, middle + WALL_THICKNESS / 2])
        .build(),
      fixed: interior(layout),
      small: signs(layout),
      frames: glassFrames(layout),
      panes: mergeGeometries(
        glassWalls(layout).map(([a, b]) => {
          const alongX = a[1] === b[1];
          const pane = new PlaneGeometry(Math.hypot(b[0] - a[0], b[1] - a[1]), GLASS);
          if (!alongX) pane.rotateY(Math.PI / 2);
          return pane.translate((a[0] + b[0]) / 2, GLASS / 2, (a[1] + b[1]) / 2);
        }),
      ),
    };
  }, [layout, x0, x1, z0, z1]);

  const { ceo, meeting, desks } = layout;
  const chairs = [...desks.map(({ seat }) => seat), ceo.seat, meeting.ceo, meeting.guest];

  return (
    <>
      <mesh geometry={ground} material={plain} receiveShadow />
      <mesh geometry={north} material={plain} receiveShadow />
      <mesh geometry={west} material={shining} />
      <mesh geometry={fixed} material={plain} castShadow receiveShadow />
      <mesh geometry={small} material={shining} layers={UNOUTLINED} />
      <mesh geometry={frames} material={plain} />
      {panes && <mesh geometry={panes} material={glass} layers={UNOUTLINED} renderOrder={2} />}
      <Copies of={still.desk} at={desks} />
      <Copies of={still.chair} at={chairs} />
      <Copies of={still.stool} at={meeting.queue} />
      <mesh
        geometry={still.boss}
        material={plain}
        position={[ceo.desk.x, 0, ceo.desk.z]}
        castShadow
        receiveShadow
      />
      <mesh
        geometry={still.table}
        material={plain}
        position={[meeting.table.x, 0, meeting.table.z]}
        castShadow
        receiveShadow
      />
      <Copies of={still.tall} at={PLANTS.tall} />
      <Copies of={still.small} at={PLANTS.small} />
    </>
  );
}

const PLANTS = {
  tall: [
    { x: 1.75, z: -6.55, yaw: 0 },
    { x: -9.5, z: 4.8, yaw: 1 },
  ],
  small: [
    { x: 9.5, z: -0.9, yaw: 2 },
    { x: -5.1, z: -6.6, yaw: 0.5 },
  ],
};

interface Placed extends Point {
  yaw: number;
}

const placed = new Matrix4();

/** Many of the same thing, drawn at once. Furniture is modelled facing east. */
function Copies({ of, at }: { of: ReturnType<typeof desk>; at: readonly Placed[] }) {
  const place = (mesh: InstancedMesh | null) => {
    if (!mesh) return;
    at.forEach(({ x, z, yaw }, i) => {
      mesh.setMatrixAt(i, placed.makeRotationY(yaw - EAST).setPosition(x, 0, z));
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  };
  return (
    <instancedMesh
      key={at.length}
      ref={place}
      args={[of, plain, at.length]}
      castShadow
      receiveShadow
    />
  );
}
