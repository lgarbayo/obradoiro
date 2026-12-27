import {
  Color,
  type ColorRepresentation,
  DoubleSide,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
} from "three";
import { inkUniforms } from "./theme.ts";

const vertexShader = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>

/** x: which part of the object this is. y: its tone. */
attribute vec2 ink;
varying vec3 vNormal;
flat varying float vTone;

void main() {
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  #include <worldpos_vertex>
  #include <shadowmap_vertex>
  vNormal = transformedNormal;
  vTone = ink.y;
}
`;

const fragmentShader = /* glsl */ `
#include <common>
#include <packing>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>

uniform vec3 uTones[5];
uniform vec3 uOwn;
uniform float uHatch;
uniform float uScale;
uniform float uGlow;
varying vec3 vNormal;
flat varying float vTone;

const int INK = 1;
const int OWN = 3;

void main() {
  int tone = int(vTone + 0.5);
  vec3 paper = uTones[0];
  vec3 ink = uTones[INK];
  vec3 base = tone == OWN ? uOwn : uTones[tone];

  vec3 normal = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  float facing = dot(normal, directionalLights[0].direction);
  float lit = smoothstep(0.02, 0.16, facing) * getShadowMask();
  float shade = (1.0 - lit) * (1.0 - uGlow);

  // Shadows are drawn, not painted: diagonal strokes at a fixed distance on the page.
  vec2 page = gl_FragCoord.xy / uScale;
  float distanceToStroke = abs(fract((page.x + page.y) / 7.0) - 0.5) * 7.0 * 0.7071;
  float stroke = 1.0 - smoothstep(0.35, 1.1, distanceToStroke);

  vec3 color = base;
  if (tone == INK) {
    // Solid ink would be a flat blot, so the light side lets a little paper through.
    color = mix(base, paper, 0.016 * lit);
  } else {
    float colourful = tone == OWN || tone == 2 ? 1.0 : 0.0;
    color = mix(color, color * 0.72, shade * colourful);
    color = mix(color, ink, shade * stroke * uHatch);
  }
  gl_FragColor = vec4(color, 1.0);
}
`;

export interface InkOptions {
  /** Colour of the parts with the tone "own". */
  own?: ColorRepresentation;
  /** Ignores the light, for things that shine. */
  glow?: boolean;
}

/** Everything in the office is made of this. */
export function inkMaterial({ own = "#ffffff", glow = false }: InkOptions = {}): ShaderMaterial {
  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    lights: true,
    side: DoubleSide,
    uniforms: {
      ...UniformsUtils.clone(UniformsLib.lights),
      ...inkUniforms,
      uOwn: { value: new Color(own) },
      uGlow: { value: glow ? 1 : 0 },
    },
  });
  // ShaderMaterial copies the uniforms object, not the shared values inside it.
  Object.assign(material.uniforms, inkUniforms);
  return material;
}

const people = new Map<string, ShaderMaterial>();

/** One material per colour, shared by everybody who wears it. */
export function wearing(color: string): ShaderMaterial {
  let material = people.get(color);
  if (!material) {
    material = inkMaterial({ own: color });
    people.set(color, material);
  }
  return material;
}

export const plain = inkMaterial();
