import { useFrame } from "@react-three/fiber";
import { useMemo } from "react";
import { PlaneGeometry, ShaderMaterial } from "three";
import { UNOUTLINED } from "../ink/InkPass.ts";
import { inkUniforms } from "../ink/theme.ts";
import { BELT } from "./furniture.ts";

/** The moving part of the conveyor. `travelled` is how far it has gone, in metres. */
export function Belt({ travelled }: { travelled: () => number }) {
  const { surface, material } = useMemo(() => {
    const length = BELT.to - BELT.from;
    const surface = new PlaneGeometry(length, 0.9).rotateX(-Math.PI / 2);
    surface.translate((BELT.from + BELT.to) / 2, BELT.height + 0.004, BELT.z);
    const material = new ShaderMaterial({
      uniforms: { uTravelled: { value: 0 } },
      vertexShader: /* glsl */ `
        varying float vAlong;
        void main() {
          vAlong = position.x;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uTones[5];
        uniform float uTravelled;
        varying float vAlong;
        void main() {
          float slat = fract((vAlong - uTravelled) / 0.22);
          gl_FragColor = vec4(mix(uTones[0], uTones[1], step(0.82, slat)), 1.0);
        }
      `,
    });
    Object.assign(material.uniforms, { uTones: inkUniforms.uTones });
    return { surface, material };
  }, []);

  useFrame(() => {
    (material.uniforms.uTravelled as { value: number }).value = travelled();
  });

  return <mesh geometry={surface} material={material} layers={UNOUTLINED} />;
}
