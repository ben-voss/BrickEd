// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Light bounced between parts. Sunlight and skylight falling on a brick
 * don't stop there: part of it leaves again in the brick's colour and
 * lights what is nearby (the side of the next brick, the ground under a
 * wing, the inside of an arch). Measured against the path-traced
 * reference, that bounced light was the largest part of what the renderer
 * left out: everything came out too dark, most of all next to light-coloured
 * parts.
 *
 * It is worked out on the brick-grid volume in two passes on the GPU, each
 * the same every time for the same model and light (nothing accumulates
 * over frames, so nothing settles):
 *
 *   1. Light the cells. Each cell with plastic at its surface gets a normal
 *      (the way its share of plastic falls off), its colour (the volume's
 *      colour, BrickVolume.colour), and the light falling on it: the sun,
 *      as far as a cone towards the sun gets through the volume, and the
 *      studio's light (studioIrradiance) as far as the sky probes say the
 *      cell sees it. What it sends back out is its colour times that, over
 *      pi (a diffuse surface), stored with its share of plastic so the
 *      mipmaps average the light over the surface. Buried cells send
 *      nothing and don't count: a wide cone sees a thick part's surface,
 *      not that light spread through its inside.
 *
 *   2. Gather at the probes. Each sky probe walks the same fixed cones
 *      through those lit cells (Crassin et al.'s voxel cone tracing, 2011):
 *      at each step the plastic there (the volume's own mipmaps) takes its
 *      share of what is left of the cone, and sends back its surface's
 *      light. Faces turned to the sun also mirror it to the probes in
 *      their path (mirroredSun): all of it off chrome, a few percent off
 *      plastic. A cone that reaches the ground
 *      (the baseplates under the model) sees the ground lit by the sun and
 *      the studio. Each of the probe's six sides keeps the average light
 *      arriving on that side; plastic behind the surface a side shades
 *      doesn't count (as for the sky).
 *
 * A pixel's bounced light is its colour times the light arriving on the
 * sides its normal faces (the composite adds it: see BOUNCE_GLSL). One
 * bounce: light that bounces twice is left out (a tenth or so of the first,
 * among parts of middling colour).
 */

import {
  ClampToEdgeWrapping,
  GLSL3,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix3,
  Matrix4,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  ShaderMaterial,
  Vector3,
  WebGL3DRenderTarget,
  type Texture,
  type WebGLRenderer,
} from "three";
import { SH_IRRADIANCE_GLSL } from "../studioLight";
import {
  CONES,
  CONE_WIDTH_GLSL,
  PROBE_SKY_GLSL,
  coneDirections,
  nearBox,
  probeUniforms,
  scissorTo,
  type IndexBox,
  type SkyProbes,
} from "./SkyProbes";

/** Steps each cone takes at most. */
const STEPS = 48;

/** The light in the scene, for BounceLight.update (model space). */
export interface BounceLighting {
  /** Towards the sun (normalised), its colour times strength, and tan of its angular radius. */
  sunDirection: Vector3;
  sunColour: Vector3;
  sunTan: number;
  /** The studio's irradiance (studioIrradiance, times the environment's intensity) and the turn from model to studio space. */
  studio: Float32Array;
  modelToStudio: Matrix3;
  /** The ground's top (model y: LDraw is -y up, so the ground is below larger y) and colour; null without ground. */
  ground: { y: number; colour: Vector3 } | null;
}

/**
 * How the bounced light keeps up when the light turns (as it does with the
 * view: Viewer.setLightFollowsView), for comparing (the renderer settings):
 *
 *   full    worked out again in the frame the light turns, on the sky
 *           probes' grid (tens of ms a frame on a large model, while it turns)
 *   spread  worked out a share at a time over the frames that follow, into a
 *           set of textures not shown; once complete, the light shown blends
 *           over to it as the next is worked out. The bounced light follows
 *           the turning light smoothly, half a second or so behind, and is
 *           the same as 'full' once it has caught up
 *   coarse  as 'full', on a grid half as fine each way (an eighth the probes)
 *
 * A change to the model is worked out at once, whichever.
 */
export type BounceUpdates = "full" | "spread" | "coarse";

/** The probes' sides a working-out fills. */
interface Sides {
  gathered: WebGL3DRenderTarget;
  /** The other three sides, where the GPU draws to fewer than six targets at once. */
  second: WebGL3DRenderTarget | null;
}

/** One draw of a working-out, and roughly what it costs (in probes gathered). */
interface Step {
  run: (renderer: WebGLRenderer) => void;
  cost: number;
}

/** Lighting a cell against gathering at a probe (GPU time, measured on the train model). */
const CELL_COST = 0.08;
/** The frames a working-out is spread over (its steps shared out by cost). */
const SPREAD_FRAMES = 16;

export class BounceLight {
  /** The probe grid this gathers on: the sky probes', or (coarse) one half as fine each way. */
  readonly dims: [number, number, number];
  readonly origin: Vector3;
  readonly step: Vector3;
  readonly extent: Vector3;
  /**
   * The cells' light: shown (the reflections read it), and the one being worked out
   * over frames. The probes' sides: the latest worked out (current), the one before
   * (previous: what is shown blends from it to the current, over SPREAD_FRAMES), and
   * the one being worked out.
   */
  private radiance: WebGL3DRenderTarget;
  private nextRadiance: WebGL3DRenderTarget | null = null;
  private current: Sides;
  private previous: Sides | null = null;
  private next: Sides | null = null;
  /** Frames since the current sides were worked out (blended in fully at SPREAD_FRAMES). */
  private blended = SPREAD_FRAMES;
  private job: { steps: Step[]; next: number; budget: number } | null = null;
  private readonly halves: boolean;
  private readonly inject: ShaderMaterial;
  private readonly gather: ShaderMaterial;
  private readonly quad: Mesh;
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  /** Time the last whole working-out took to send to the GPU, ms (for development). */
  ms = 0;

  constructor(
    renderer: WebGLRenderer,
    readonly probes: SkyProbes,
    readonly coarse = false,
  ) {
    const view = probes.view;
    const v = view.volume;
    const [nx, ny, nz] = v.dims;
    const scale = coarse ? 2 : 1;
    this.dims = probes.dims.map((n) => Math.ceil(n / scale)) as [number, number, number];
    this.step = new Vector3(...v.cell).multiplyScalar(probes.stride * scale);
    this.extent = new Vector3(...this.dims).multiply(this.step);
    // Where the grid ends at the bottom (larger model y), on the ground, as the sky probes':
    // rounded up to whole probes, a coarse grid reaches past the top instead. (Reaching past
    // the bottom, its lowest probes would sit on the ground, half seeing under it.)
    this.origin = probes.origin.clone();
    this.origin.y += probes.extent.y - this.extent.y;
    const gl = renderer.getContext() as WebGL2RenderingContext;
    this.halves = (gl.getParameter(gl.MAX_DRAW_BUFFERS) as number) < 6;
    this.radiance = this.radianceTarget();
    this.current = this.sides();

    const size = new Vector3(nx * v.cell[0], ny * v.cell[1], nz * v.cell[2]);
    const volume = {
      tVolume: { value: view.texture },
      tColour: { value: view.colourTexture },
      tGlass: { value: view.glassTexture ?? view.texture },
      uGlass: { value: 0 },
      uVolumeOrigin: { value: new Vector3(...v.origin) },
      uVolumeInvExtent: { value: new Vector3(1 / size.x, 1 / size.y, 1 / size.z) },
      uCell: { value: new Vector3(...v.cell) },
      uSunDirection: { value: new Vector3(0, -1, 0) },
      uSunColour: { value: new Vector3() },
      uSunTan: { value: 0.03 },
      uShIrradiance: { value: Array.from({ length: 9 }, () => new Vector3()) },
      uModelToStudio: { value: new Matrix3() },
      uGround: { value: 0 },
      uGroundY: { value: 0 },
      uGroundColour: { value: new Vector3() },
    };
    // The probes' sky, read in model space (the shared uniforms otherwise: SkyProbes.bind sets them).
    const sky = { ...probeUniforms, uWorldToModel: { value: new Matrix4() } };
    this.inject = new ShaderMaterial({
      glslVersion: GLSL3,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: { ...volume, ...sky, uLayer: { value: 0 } },
      vertexShader: QUAD_VERTEX,
      fragmentShader: INJECT,
    });
    const halfAngle = Math.atan(Math.sqrt(4 / CONES)) * 1.1;
    this.gather = new ShaderMaterial({
      glslVersion: GLSL3,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        ...volume,
        ...sky,
        tRadiance: { value: this.radiance.texture },
        uProbeStart: { value: this.origin },
        uProbeStep: { value: this.step },
        uLayer: { value: 0 },
        uHalf: { value: 0 },
        uTan: { value: Math.tan(halfAngle) },
        uDirections: { value: coneDirections(CONES) },
      },
      vertexShader: QUAD_VERTEX,
      fragmentShader: gatherFragment(this.halves ? 3 : 6),
    });
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.inject);
    this.quad.frustumCulled = false;
  }

  private radianceTarget(): WebGL3DRenderTarget {
    const [nx, ny, nz] = this.probes.view.volume.dims;
    const radiance = new WebGL3DRenderTarget(nx, ny, nz, {
      type: HalfFloatType,
      format: RGBAFormat,
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
      depthBuffer: false,
    });
    radiance.texture.wrapR = ClampToEdgeWrapping;
    return radiance;
  }

  private sides(): Sides {
    const [px, py, pz] = this.dims;
    const target = (count: number) => {
      const t = new WebGL3DRenderTarget(px, py, pz, {
        count,
        type: HalfFloatType,
        format: RGBAFormat,
        minFilter: LinearFilter,
        magFilter: LinearFilter,
        depthBuffer: false,
      });
      for (const tex of t.textures) (tex as Texture & { wrapR: number }).wrapR = ClampToEdgeWrapping;
      return t;
    };
    return { gathered: target(this.halves ? 3 : 6), second: this.halves ? target(3) : null };
  }

  /**
   * The cells' light (3D, mipmapped, model space as the volume): rgb the light the plastic at a
   * cell's surface sends out (radiance, before light bounced onto it) times a, the share of the
   * cell it fills; buried cells 0. What blocks light is the volume's own texture (VolumeView).
   */
  get radianceTexture(): Texture {
    return this.radiance.texture;
  }

  /** The six sides' textures (+x, -x, +y, -y, +z, -z), as last worked out. */
  get textures(): Texture[] {
    return sidesOf(this.current);
  }

  /** Whether what is shown is still blending over to the last worked out (see advance). */
  get blending(): boolean {
    return this.blended < SPREAD_FRAMES;
  }

  /** A frame further into the blend. */
  advance() {
    if (this.blended < SPREAD_FRAMES) this.blended++;
  }

  /** Whether a working-out is being spread over frames (see spread). */
  get spreading(): boolean {
    return this.job !== null;
  }

  /** Lights the cells and gathers at the probes for `light`, now. `wait`: block until the GPU is done (for timing). */
  update(renderer: WebGLRenderer, light: BounceLighting, wait = false, near: { lo: number[]; hi: number[] } | null = null) {
    const t0 = performance.now();
    this.job = null;
    this.blended = SPREAD_FRAMES;
    this.setLighting(light);
    const v = this.probes.view.volume;
    const cells = near && nearBox(near, v.origin, v.cell, v.dims);
    const probes = near && cells && nearBox(near, this.origin.toArray(), this.step.toArray(), this.dims);
    for (const s of this.steps(this.radiance, this.current, cells && probes ? { cells, probes } : null)) this.draw(renderer, s);
    if (wait) renderer.readRenderTargetPixels(this.current.gathered, 0, 0, 1, 1, new Uint16Array(4));
    this.ms = performance.now() - t0;
  }

  /**
   * Starts working out the light for `light` a share at a time (continue), into the set not
   * shown. A working-out already under way is finished first: start again only when it is done.
   */
  spread(light: BounceLighting) {
    if (this.job) return;
    this.nextRadiance ??= this.radianceTarget();
    this.next ??= this.sides();
    this.setLighting(light);
    const steps = this.steps(this.nextRadiance, this.next);
    this.job = { steps, next: 0, budget: steps.reduce((a, s) => a + s.cost, 0) / SPREAD_FRAMES };
  }

  /** Does about a frame's share of the working-out under way; true when it finished (and is now shown). */
  continue(renderer: WebGLRenderer): boolean {
    const job = this.job;
    if (!job) return false;
    let done = 0;
    while (job.next < job.steps.length && (done === 0 || done + job.steps[job.next].cost <= job.budget)) {
      const s = job.steps[job.next++];
      this.draw(renderer, s);
      done += s.cost;
    }
    if (job.next < job.steps.length) return false;
    // Done: shown once the blend to the current has finished (as it nearly has: a working-out
    // takes as many frames), so what is shown never jumps.
    if (this.blending) return false;
    [this.radiance, this.nextRadiance] = [this.nextRadiance!, this.radiance];
    const previous = this.previous;
    this.previous = this.current;
    this.current = this.next!;
    this.next = previous;
    this.blended = 0;
    this.job = null;
    return true;
  }

  private setLighting(light: BounceLighting) {
    const view = this.probes.view;
    for (const m of [this.inject, this.gather]) {
      const u = m.uniforms;
      u.tGlass.value = view.glassTexture ?? view.texture;
      u.uGlass.value = view.glassTexture ? 1 : 0;
      u.uSunDirection.value.copy(light.sunDirection);
      u.uSunColour.value.copy(light.sunColour);
      u.uSunTan.value = light.sunTan;
      (u.uShIrradiance.value as Vector3[]).forEach((c, k) => c.fromArray(light.studio, k * 3));
      u.uModelToStudio.value.copy(light.modelToStudio);
      u.uGround.value = light.ground ? 1 : 0;
      u.uGroundY.value = light.ground?.y ?? 0;
      u.uGroundColour.value.copy(light.ground?.colour ?? new Vector3());
    }
  }

  /**
   * The draws that fill `radiance` then `into`: light the cells layer by layer, their mipmaps,
   * then gather layer by layer. Only the cells and probes in `only`, if given (the rest as they
   * were: see SkyProbes.update).
   */
  private steps(radiance: WebGL3DRenderTarget, into: Sides, only: { cells: IndexBox; probes: IndexBox } | null = null): Step[] {
    const steps: Step[] = [];
    const [nx, ny] = this.probes.view.volume.dims;
    // (Each draw sets its target's scissor: the targets are shared by the steps of a spread working-out.)
    const [z0, z1] = scissorTo(radiance, only?.cells ?? null);
    radiance.scissorTest = false;
    for (let z = z0; z <= z1; z++)
      steps.push({
        cost: nx * ny * CELL_COST,
        run: (r) => {
          this.quad.material = this.inject;
          this.inject.uniforms.uLayer.value = z;
          scissorTo(radiance, only?.cells ?? null);
          r.setRenderTarget(radiance, z);
          r.render(this.quad, this.camera);
          radiance.scissorTest = false;
        },
      });
    steps.push({
      cost: 0,
      run: (r) => {
        // The mipmaps once, not after every layer.
        r.setRenderTarget(null);
        const gl = r.getContext() as WebGL2RenderingContext;
        const texture = (r.properties.get(radiance.texture) as { __webglTexture: WebGLTexture }).__webglTexture;
        r.state.bindTexture(gl.TEXTURE_3D, texture);
        gl.generateMipmap(gl.TEXTURE_3D);
        r.state.unbindTexture();
      },
    });
    const [px, py] = this.dims;
    const passes = into.second ? [into.gathered, into.second] : [into.gathered];
    passes.forEach((target, half) => {
      const [g0, g1] = scissorTo(target, only?.probes ?? null);
      target.scissorTest = false;
      for (let z = g0; z <= g1; z++)
        steps.push({
          cost: px * py,
          run: (r) => {
            this.quad.material = this.gather;
            const u = this.gather.uniforms;
            u.tRadiance.value = radiance.texture;
            u.uHalf.value = half;
            u.uLayer.value = z;
            scissorTo(target, only?.probes ?? null);
            r.setRenderTarget(target, z);
            r.render(this.quad, this.camera);
            target.scissorTest = false;
          },
        });
    });
    return steps;
  }

  private draw(renderer: WebGLRenderer, step: Step) {
    const previous = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      step.run(renderer);
    } finally {
      renderer.setRenderTarget(previous);
      renderer.autoClear = autoClear;
    }
  }

  /** Points the composite's uniforms (bounceUniforms) at what is shown, and at this grid's placing. */
  bind() {
    const u = bounceUniforms;
    const t = this.textures;
    const p = this.previous && this.blending ? sidesOf(this.previous) : t;
    BOUNCE_SIDES.forEach((name, k) => {
      u[name].value = t[k];
      u[`${name}Was`].value = p[k];
    });
    u.uBounceBlend.value = this.blending ? this.blended / SPREAD_FRAMES : 1;
    u.uBounceOrigin.value.copy(this.origin);
    u.uBounceInvExtent.value.set(1 / this.extent.x, 1 / this.extent.y, 1 / this.extent.z);
    // Half the sky probes' step out of the surface, whichever grid: further out (half a coarse
    // step) the surface's own light is blended from farther from it, and reads darker.
    u.uBounceOffset.value.set(...this.probes.view.volume.cell).multiplyScalar(0.5 * this.probes.stride);
  }

  dispose() {
    this.radiance.dispose();
    this.nextRadiance?.dispose();
    for (const b of [this.current, this.previous, this.next]) {
      b?.gathered.dispose();
      b?.second?.dispose();
    }
    this.inject.dispose();
    this.gather.dispose();
    this.quad.geometry.dispose();
  }
}

function sidesOf(b: Sides): Texture[] {
  const a = b.gathered.textures;
  if (!b.second) return [a[0], a[3], a[1], a[4], a[2], a[5]];
  const c = b.second.textures;
  return [a[0], c[0], a[1], c[1], a[2], c[2]];
}

const BOUNCE_SIDES = ["tBouncePX", "tBounceNX", "tBouncePY", "tBounceNY", "tBouncePZ", "tBounceNZ"] as const;

/** Shared by the passes that add bounced light (set by BounceLight.bind). */
export const bounceUniforms = {
  tBouncePX: { value: null as Texture | null },
  tBounceNX: { value: null as Texture | null },
  tBouncePY: { value: null as Texture | null },
  tBounceNY: { value: null as Texture | null },
  tBouncePZ: { value: null as Texture | null },
  tBounceNZ: { value: null as Texture | null },
  /** The sides worked out before (blended from), and how far the blend is to the current (1: all of it). */
  tBouncePXWas: { value: null as Texture | null },
  tBounceNXWas: { value: null as Texture | null },
  tBouncePYWas: { value: null as Texture | null },
  tBounceNYWas: { value: null as Texture | null },
  tBouncePZWas: { value: null as Texture | null },
  tBounceNZWas: { value: null as Texture | null },
  uBounceBlend: { value: 1 },
  /** The bounce probes' grid (model space): where it starts, 1 / its size, and how far out of a surface it is read. */
  uBounceOrigin: { value: new Vector3() },
  uBounceInvExtent: { value: new Vector3(1, 1, 1) },
  uBounceOffset: { value: new Vector3() },
};

/**
 * bounceLight(W, N): the bounced light (average radiance, rgb) arriving at
 * world point W on a surface facing N; times the surface's colour, what it
 * sends back. Needs PROBE_SKY_GLSL's uWorldToModel, and bounceUniforms (BounceLight.bind).
 */
export const BOUNCE_GLSL = /* glsl */ `
uniform highp sampler3D tBouncePX;
uniform highp sampler3D tBounceNX;
uniform highp sampler3D tBouncePY;
uniform highp sampler3D tBounceNY;
uniform highp sampler3D tBouncePZ;
uniform highp sampler3D tBounceNZ;
uniform highp sampler3D tBouncePXWas;
uniform highp sampler3D tBounceNXWas;
uniform highp sampler3D tBouncePYWas;
uniform highp sampler3D tBounceNYWas;
uniform highp sampler3D tBouncePZWas;
uniform highp sampler3D tBounceNZWas;
uniform float uBounceBlend;
uniform vec3 uBounceOrigin;
uniform vec3 uBounceInvExtent;
uniform vec3 uBounceOffset;
vec3 bounceLight(vec3 W, vec3 N) {
  vec3 n = normalize(mat3(uWorldToModel) * N);
  vec3 P = (uWorldToModel * vec4(W, 1.0)).xyz + n * uBounceOffset;
  vec3 uvw = (P - uBounceOrigin) * uBounceInvExtent;
  vec3 w = n * n;
  vec3 x = n.x >= 0.0 ? textureLod(tBouncePX, uvw, 0.0).rgb : textureLod(tBounceNX, uvw, 0.0).rgb;
  vec3 y = n.y >= 0.0 ? textureLod(tBouncePY, uvw, 0.0).rgb : textureLod(tBounceNY, uvw, 0.0).rgb;
  vec3 z = n.z >= 0.0 ? textureLod(tBouncePZ, uvw, 0.0).rgb : textureLod(tBounceNZ, uvw, 0.0).rgb;
  vec3 light = x * w.x + y * w.y + z * w.z;
  if (uBounceBlend < 1.0) {
    // Blending over from the light worked out before (BounceUpdates "spread").
    x = n.x >= 0.0 ? textureLod(tBouncePXWas, uvw, 0.0).rgb : textureLod(tBounceNXWas, uvw, 0.0).rgb;
    y = n.y >= 0.0 ? textureLod(tBouncePYWas, uvw, 0.0).rgb : textureLod(tBounceNYWas, uvw, 0.0).rgb;
    z = n.z >= 0.0 ? textureLod(tBouncePZWas, uvw, 0.0).rgb : textureLod(tBounceNZWas, uvw, 0.0).rgb;
    light = mix(x * w.x + y * w.y + z * w.z, light, uBounceBlend);
  }
  return max(light, vec3(0.0));
}`;

const QUAD_VERTEX = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** Shared by both passes: the volume, the sun, the studio, the ground. */
const LIGHT_GLSL = /* glsl */ `
precision highp float;
precision highp sampler3D;
uniform sampler3D tVolume;
// Per cell: the plastic's average colour (rgb, linear) and metalness (a).
uniform sampler3D tColour;
// Per cell: the share of plastic to red, green and blue light (see VolumeView.glassTexture), if uGlass.
uniform sampler3D tGlass;
uniform float uGlass;
uniform vec3 uVolumeOrigin;
uniform vec3 uVolumeInvExtent;
uniform vec3 uCell;
uniform vec3 uSunDirection;
uniform vec3 uSunColour;
uniform float uSunTan;
uniform mat3 uModelToStudio;
uniform float uGround;
uniform float uGroundY;
uniform vec3 uGroundColour;
${SH_IRRADIANCE_GLSL}
${PROBE_SKY_GLSL}

float plastic(vec3 q, float lod) {
  return textureLod(tVolume, (q - uVolumeOrigin) * uVolumeInvExtent, lod).r;
}

// Where a ray from p along d is inside the volume's box (t from, to).
vec2 inVolume(vec3 p, vec3 d) {
  vec3 hi = uVolumeOrigin + 1.0 / uVolumeInvExtent;
  vec3 inv = 1.0 / d;
  vec3 a = min((uVolumeOrigin - p) * inv, (hi - p) * inv);
  vec3 b = max((uVolumeOrigin - p) * inv, (hi - p) * inv);
  return vec2(max(max(a.x, a.y), a.z), min(min(b.x, b.y), b.z));
}

// The share of sunlight that reaches p, red, green and blue: a cone as wide as the
// sun, through the volume (coloured by the transparent parts it passes, if any).
vec3 sunlight(vec3 p) {
  vec2 span = inVolume(p, uSunDirection);
  float minStep = min(uCell.x, uCell.y) * 0.5;
  float t = max(minStep, span.x);
  vec3 light = vec3(1.0);
  for (int i = 0; i < 32; i++) {
    if (t > span.y || max(max(light.r, light.g), light.b) < 0.02) break;
    float width = max(2.0 * t * uSunTan, minStep);
    vec3 q = p + uSunDirection * t;
    float lod = max(log2(width / uCell.x), 0.0);
    vec3 f = uGlass > 0.5 ? textureLod(tGlass, (q - uVolumeOrigin) * uVolumeInvExtent, lod).rgb : vec3(plastic(q, lod));
    light *= sqrt(max(1.0 - f, 0.0));
    t += max(width * 0.5, minStep);
  }
  return light;
}

// The light a surface of colour 'colour' at p facing n sends out (radiance), as if
// diffuse. 'metal' (0..1): a mirror sends on the light from the mirrored direction,
// and to the parts beside it, which hide some of its sky, that is from the side away
// from them: the open sky. So it is lit as if its sky were open. The sun it sends
// one way only (see mirroredSun), not about.
vec3 litSurface(vec3 p, vec3 n, vec3 colour, float metal) {
  vec3 sun = uSunColour * max(dot(n, uSunDirection), 0.0) * sunlight(p) * (1.0 - metal);
  vec2 sky = skyVisibilityProbes(p, n);
  float open = sky.y > 1e-4 ? clamp(sky.x / sky.y, 0.0, 1.0) : 1.0;
  open = mix(open, 1.0, metal);
  // Coloured by the transparent parts the sky light came through.
  vec3 studio = shIrradiance(normalize(uModelToStudio * n)) * skyColourProbes(p, n, open);
  return colour * (sun + studio) * ${(1 / Math.PI).toFixed(6)};
}`;

// 1. Light the cells: one cell (x, y, uLayer) a fragment.
const INJECT = /* glsl */ `
layout(location = 0) out highp vec4 outRadiance;
${LIGHT_GLSL}
uniform float uLayer;

float occupancy(ivec3 c) {
  ivec3 size = textureSize(tVolume, 0);
  if (any(lessThan(c, ivec3(0))) || any(greaterThanEqual(c, size))) return 0.0;
  return texelFetch(tVolume, c, 0).r;
}

void main() {
  ivec3 c = ivec3(ivec2(gl_FragCoord.xy), int(uLayer));
  float f = occupancy(c);
  if (f <= 0.0) {
    outRadiance = vec4(0.0);
    return;
  }
  // The way the plastic falls off: out of the surface.
  vec3 g = vec3(occupancy(c + ivec3(1, 0, 0)) - occupancy(c - ivec3(1, 0, 0)),
                occupancy(c + ivec3(0, 1, 0)) - occupancy(c - ivec3(0, 1, 0)),
                occupancy(c + ivec3(0, 0, 1)) - occupancy(c - ivec3(0, 0, 1))) / uCell;
  if (dot(g, g) < 1e-8) {
    // Buried: no surface to light, nothing to send (or a lone cell, lit from nowhere in particular).
    outRadiance = vec4(0.0);
    return;
  }
  vec3 n = -normalize(g);
  // Half a cell out of the surface: clear of the partly filled cells along it, which would
  // otherwise shade the first steps towards the sun (most where it grazes the face).
  vec3 p = uVolumeOrigin + (vec3(c) + 0.5) * uCell + n * uCell;
  vec4 colour = texelFetch(tColour, c, 0);
  outRadiance = vec4(litSurface(p, n, colour.rgb, colour.a) * f, f);
}`;

/** 2. Gather at the probes: `outputs` sides at once (6, or 3 with uHalf choosing + or -). */
function gatherFragment(outputs: number): string {
  const outs = Array.from({ length: outputs }, (_, i) => `layout(location = ${i}) out highp vec4 out${i};`).join("\n");
  const writes =
    outputs === 6
      ? "out0 = side[0]; out1 = side[2]; out2 = side[4]; out3 = side[1]; out4 = side[3]; out5 = side[5];"
      : "int h = int(uHalf); out0 = side[h]; out1 = side[2 + h]; out2 = side[4 + h];";
  return /* glsl */ `
${outs}
${LIGHT_GLSL}
uniform sampler3D tRadiance;
uniform vec3 uProbeStart;
uniform vec3 uProbeStep;
uniform float uLayer;
uniform float uHalf;
uniform float uTan;
${CONE_WIDTH_GLSL}
uniform vec3 uDirections[${CONES}];

// The light arriving at p along d, for the three sides d leans towards
// (x, y, z): each counts only the cone in front of its surface, half a
// probe step behind p (as SkyProbes' cones).
mat3 cone(vec3 p, vec3 d, bool inside) {
  vec2 span = inVolume(p, d);
  float minStep = min(uCell.x, uCell.y) * 0.5;
  float t = minStep;
  if (inside) {
    for (int i = 0; i < 8; i++) {
      if (plastic(p + d * t, 0.0) < 0.5) break;
      t += minStep;
    }
  }
  // The ground, if the cone goes down to it before leaving the volume (model y grows downwards).
  float tGround = uGround > 0.5 && d.y > 1e-4 ? (uGroundY - p.y) / d.y : -1.0;
  float end = tGround > 0.0 ? min(span.y, tGround) : span.y;
  t = max(t, span.x);
  vec3 boxHi = uVolumeOrigin + 1.0 / uVolumeInvExtent;
  vec3 behind = 0.5 * uProbeStep;
  vec3 along = abs(d);
  vec3 left = vec3(1.0);
  mat3 light = mat3(0.0);
  for (int i = 0; i < ${STEPS}; i++) {
    if (t > end || max(max(left.x, left.y), left.z) < 0.01) break;
    float width = coneWidth(t, uTan, minStep);
    float lod = max(log2(width / uCell.x), 0.0);
    vec3 q = p + d * t;
    vec3 inBox = clamp(min(q + 0.5 * width, boxHi) - max(q - 0.5 * width, uVolumeOrigin), 0.0, width) / width;
    vec3 uvw = (q - uVolumeOrigin) * uVolumeInvExtent;
    // What blocks the cone is all the plastic there; what it sees is the surface's light alone
    // (buried cells, dark, would otherwise dim a wide cone's view of a thick part).
    vec4 s = textureLod(tRadiance, uvw, lod);
    float f = textureLod(tVolume, uvw, lod).r * inBox.x * inBox.y * inBox.z;
    vec3 radiance = s.a > 1e-4 ? s.rgb / s.a : vec3(0.0);
    vec3 front = clamp((along * t + behind) / width + 0.5, 0.0, 1.0);
    for (int a = 0; a < 3; a++) {
      // Half a width a step: what the plastic takes of the cone, and sends back.
      float taken = 1.0 - sqrt(max(1.0 - f * front[a], 0.0));
      light[a] += left[a] * taken * radiance;
      left[a] *= 1.0 - taken;
    }
    t += max(width * 0.5, minStep);
  }
  if (tGround > 0.0 && tGround <= span.y + 1e-3) {
    // What is left of the cone lands on the ground, lit as any surface facing up (model -y).
    vec3 g = p + d * tGround;
    vec3 ground = litSurface(g - vec3(0.0, 0.5 * uCell.y, 0.0), vec3(0.0, -1.0, 0.0), uGroundColour, 0.0);
    for (int a = 0; a < 3; a++) light[a] += left[a] * ground;
  }
  return light;
}

// Sunlight that faces mirror to p, added to its sides. A face of a brick is square
// to the grid: for each of the (up to three) ways a face can turn to the sun, look
// back along the path the sun takes off such a face to p; if the first plastic
// there faces that way, its reflection of the sun arrives from there: the sun times
// the metal's colour, or for plastic the few percent its gloss reflects (most where
// the sun grazes it). Metal sends nothing else: see litSurface.
void mirroredSun(vec3 p, inout vec4 side[6]) {
  float minStep = min(uCell.x, uCell.y) * 0.5;
  for (int k = 0; k < 6; k++) {
    vec3 n = vec3(0.0);
    n[k / 2] = (k % 2 == 0) ? 1.0 : -1.0;
    float ln = dot(uSunDirection, n);
    if (ln <= 0.05) continue;
    vec3 back = uSunDirection - 2.0 * ln * n; // from p towards the mirror
    vec2 span = inVolume(p, back);
    float t = max(minStep, span.x);
    float clear = 1.0;
    for (int i = 0; i < 64; i++) {
      if (t > span.y || clear < 0.05) break;
      vec3 q = p + back * t;
      float f = plastic(q, 0.0);
      if (f >= 0.5) {
        ivec3 c = ivec3(floor((q - uVolumeOrigin) / uCell));
        vec4 colour = texelFetch(tColour, c, 0);
        // Is it a face turned that way (the plastic falls off towards n)?
        vec3 g = vec3(plastic(q + vec3(uCell.x, 0.0, 0.0), 0.0) - plastic(q - vec3(uCell.x, 0.0, 0.0), 0.0),
                      plastic(q + vec3(0.0, uCell.y, 0.0), 0.0) - plastic(q - vec3(0.0, uCell.y, 0.0), 0.0),
                      plastic(q + vec3(0.0, 0.0, uCell.z), 0.0) - plastic(q - vec3(0.0, 0.0, uCell.z), 0.0));
        if (dot(g, g) > 1e-6 && dot(-normalize(g), n) > 0.5) {
          // (Half a cell out of the surface, as the cells are lit.)
          vec3 surface = uVolumeOrigin + (vec3(c) + 0.5) * uCell + n * uCell;
          // Metal reflects in its colour; plastic (ABS, n = 1.54) uncoloured, by Fresnel at the sun's angle.
          vec3 mirror = mix(vec3(0.045 + 0.955 * pow(1.0 - ln, 5.0)), colour.rgb, colour.a);
          vec3 beam = mirror * uSunColour * sunlight(surface) * clear;
          // Arriving from 'back': a surface facing an axis takes it by its cosine (as irradiance / pi).
          for (int a = 0; a < 3; a++) {
            float cs = back[a];
            side[2 * a + (cs < 0.0 ? 1 : 0)] += vec4(beam * abs(cs) * ${(1 / Math.PI).toFixed(6)}, 0.0);
          }
        }
        break;
      }
      clear *= 1.0 - f;
      t += minStep;
    }
  }
}

void main() {
  vec3 p = uProbeStart + vec3(gl_FragCoord.xy, uLayer + 0.5) * uProbeStep;
  bool inside = plastic(p, 0.0) >= 0.5;
  vec4 side[6];
  float weight[6];
  for (int k = 0; k < 6; k++) { side[k] = vec4(0.0); weight[k] = 0.0; }
  for (int i = 0; i < ${CONES}; i++) {
    vec3 d = uDirections[i];
    mat3 light = cone(p, d, inside);
    ivec3 k = ivec3(0, 2, 4) + ivec3(lessThan(d, vec3(0.0)));
    vec3 c = abs(d);
    for (int a = 0; a < 3; a++) {
      side[k[a]] += vec4(light[a], 0.0) * c[a];
      weight[k[a]] += c[a];
    }
  }
  for (int k = 0; k < 6; k++) side[k] = vec4(side[k].rgb / max(weight[k], 1e-6), 1.0);
  if (!inside) mirroredSun(p, side);
  ${writes}
}`;
}
