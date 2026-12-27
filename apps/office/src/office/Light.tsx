import { useEffect, useRef, useState } from "react";
import type { DirectionalLight } from "three";
import type { Layout } from "../sim/layout.ts";

/** One lamp for everything, high up in the south-west, so shadows fall away from the camera. */
export function Light({ floor }: { floor: Layout["floor"] }) {
  const light = useRef<DirectionalLight>(null);
  // Phones have neither the pixels to tell the difference nor the power to spare.
  const [detail] = useState(() => (Math.min(screen.width, screen.height) < 600 ? 2048 : 4096));
  const middle = (floor.z0 + floor.z1) / 2;
  const reach = Math.hypot(floor.x1 - floor.x0, floor.z1 - floor.z0) / 2 + 0.5;

  useEffect(() => {
    const lamp = light.current;
    if (!lamp) return;
    lamp.target.position.set(0, 0, middle);
    lamp.position.set(-0.5 * 24, 0.85 * 24, middle + 0.42 * 24);
    lamp.target.updateMatrixWorld();
    const { camera } = lamp.shadow;
    Object.assign(camera, { left: -reach, right: reach, top: reach, bottom: -reach, far: 48 });
    camera.updateProjectionMatrix();
    lamp.shadow.needsUpdate = true;
  }, [middle, reach]);

  return (
    <directionalLight
      ref={light}
      intensity={1}
      castShadow
      shadow-mapSize={[detail, detail]}
      shadow-normalBias={0.035}
      shadow-bias={-0.0004}
    />
  );
}
