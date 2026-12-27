import {
  type Camera,
  Color,
  DoubleSide,
  NearestFilter,
  type Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { inkUniforms } from "./theme.ts";

/** Things on this layer are seen but not outlined: glass, smoke, confetti. */
export const UNOUTLINED = 1;

/** Paints every part with a number and the way it faces, for the pen to follow. */
const surfaces = new ShaderMaterial({
  side: DoubleSide,
  uniforms: { uObject: { value: 0 } },
  vertexShader: /* glsl */ `
    #include <common>
    #include <skinning_pars_vertex>
    uniform float uObject;
    attribute vec2 ink;
    varying vec3 vNormal;
    flat varying vec2 vNumber;

    void main() {
      #include <beginnormal_vertex>
      #include <skinbase_vertex>
      #include <skinnormal_vertex>
      #include <defaultnormal_vertex>
      #include <begin_vertex>
      #include <skinning_vertex>
      #include <project_vertex>
      vNormal = transformedNormal;
      float instance = 0.0;
      #ifdef USE_INSTANCING
        instance = float(gl_InstanceID);
      #endif
      float n = fract(sin(dot(vec3(ink.x, uObject, instance), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
      vNumber = vec2(floor(n * 255.0) / 255.0, fract(n * 255.0));
    }
  `,
  fragmentShader: /* glsl */ `
    varying vec3 vNormal;
    flat varying vec2 vNumber;

    void main() {
      vec3 normal = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
      gl_FragColor = vec4(vNumber, normal.xy * 0.5 + 0.5);
    }
  `,
});
surfaces.onBeforeRender = (_renderer, _scene, _camera, _geometry, object) => {
  // Kept small: the hash loses precision with big numbers.
  (surfaces.uniforms.uObject as { value: number }).value = object.id % 997;
  surfaces.uniformsNeedUpdate = true;
};

const page = new ShaderMaterial({
  depthTest: false,
  depthWrite: false,
  uniforms: {
    ...inkUniforms,
    tColor: { value: null },
    tSurfaces: { value: null },
    uTexel: { value: new Vector2() },
    uWidth: { value: 1 },
    uWobble: { value: 0.9 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tColor;
    uniform sampler2D tSurfaces;
    uniform vec2 uTexel;
    uniform float uScale;
    uniform float uWidth;
    uniform float uWobble;
    uniform vec3 uTones[4];
    varying vec2 vUv;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
    }
    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
        f.y
      );
    }

    /** 1 where the pen should leave a line between two spots. */
    float between(vec4 a, vec4 b) {
      vec2 number = abs(a.rg - b.rg);
      vec2 turn = a.ba - b.ba;
      return max(step(0.003, number.x + number.y), step(0.035, dot(turn, turn)));
    }

    float inkness(vec3 color) {
      return 1.0 - smoothstep(0.18, 0.4, distance(sqrt(color), sqrt(uTones[1])));
    }

    void main() {
      vec2 spot = vUv / uTexel / uScale;
      // A hand is never perfectly steady, and never presses the same.
      vec2 slip = vec2(noise(spot * 0.05), noise(spot * 0.05 + 40.0)) * 2.0 - 1.0;
      vec2 uv = vUv + slip * uWobble * uScale * uTexel;
      vec2 reach = uTexel * uScale * uWidth * (0.55 + 0.35 * noise(spot * 0.03 + 9.0));

      vec4 here = texture2D(tSurfaces, uv);
      vec3 color = texture2D(tColor, uv).rgb;
      float line = 0.0;
      float allInk = inkness(color);
      const vec2 AROUND[8] = vec2[8](
        vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0),
        vec2(0.7, 0.7), vec2(-0.7, 0.7), vec2(0.7, -0.7), vec2(-0.7, -0.7)
      );
      for (int i = 0; i < 8; i++) {
        vec2 there = uv + AROUND[i] * reach;
        line += between(here, texture2D(tSurfaces, there));
        if (i < 4) allInk = min(allInk, inkness(texture2D(tColor, uv + AROUND[i] * reach * 1.6).rgb));
      }
      float pressure = smoothstep(0.5, 3.2, line);

      // Ink over ink would not show, so there the line is a thin scratch.
      vec3 pen = mix(uTones[1], mix(color, uTones[0], 0.22), allInk);
      pressure = mix(pressure, smoothstep(2.0, 4.5, line), allInk);
      gl_FragColor = vec4(mix(color, pen, pressure), 1.0);
      #include <colorspace_fragment>
    }
  `,
});
Object.assign(page.uniforms, inkUniforms);

/** Renders the scene as a pen drawing. */
export class InkPass {
  readonly #color = new WebGLRenderTarget(1, 1, { colorSpace: SRGBColorSpace });
  readonly #surfaces = new WebGLRenderTarget(1, 1, {
    minFilter: NearestFilter,
    magFilter: NearestFilter,
  });
  readonly #quad = new FullScreenQuad(page);
  readonly #size = new Vector2();
  readonly #clear = new Color();

  /** `nib` is how thick the pen is, in CSS pixels. */
  render(renderer: WebGLRenderer, scene: Scene, camera: Camera, nib = 1.7): void {
    renderer.getDrawingBufferSize(this.#size);
    const { x: width, y: height } = this.#size;
    if (this.#color.width !== width || this.#color.height !== height) {
      this.#color.setSize(width, height);
      this.#surfaces.setSize(width, height);
    }
    const density = renderer.getPixelRatio();
    // Smooth edges cost a lot, and with small pixels the pen already covers them.
    const samples = density < 1.5 ? 4 : 0;
    if (this.#color.samples !== samples) {
      this.#color.samples = samples;
      this.#color.dispose();
    }
    inkUniforms.uScale.value = density;
    page.uniforms.tColor = { value: this.#color.texture };
    page.uniforms.tSurfaces = { value: this.#surfaces.texture };
    page.uniforms.uTexel?.value.set(1 / width, 1 / height);
    page.uniforms.uWidth = { value: nib };

    camera.layers.enable(UNOUTLINED);
    renderer.setRenderTarget(this.#color);
    renderer.render(scene, camera);

    const { background } = scene;
    const { autoUpdate } = renderer.shadowMap;
    renderer.getClearColor(this.#clear);
    const alpha = renderer.getClearAlpha();
    camera.layers.disable(UNOUTLINED);
    scene.background = null;
    scene.overrideMaterial = surfaces;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.#surfaces);
    renderer.setClearColor(0x000000, 0);
    renderer.render(scene, camera);
    renderer.setClearColor(this.#clear, alpha);
    renderer.shadowMap.autoUpdate = autoUpdate;
    scene.overrideMaterial = null;
    scene.background = background;
    camera.layers.enable(UNOUTLINED);

    renderer.setRenderTarget(null);
    this.#quad.render(renderer);
  }

  dispose(): void {
    this.#color.dispose();
    this.#surfaces.dispose();
    this.#quad.dispose();
  }
}
