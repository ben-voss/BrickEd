// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * How much sky each point of the model sees, from the brick-grid volume, as
 * a cache of the geometry alone: a grid of probes (one a volume cell, or a
 * few cells on a big model), each holding, for each of the six axis
 * directions, how open that side is (the cosine-weighted share of the
 * hemisphere not blocked by plastic) and which way the open part leans (the
 * bent normal; Landis, "Production-ready global illumination", 2002). The
 * sky is applied when shading, every frame: turning the view or the sky
 * needs nothing drawn again, and an edit only the probes: those near it in
 * the same frame (one pass on the GPU, see nearBox), and all of them once
 * the edits pause (see Viewer.probesNear), as if traced at once.
 *
 * The openness is found by cone tracing (Crassin et al., "Interactive
 * indirect illumination using voxel cone tracing", 2011): a fixed set of
 * cones over the sphere, each walked out from the probe through the
 * volume's mipmaps, a wider level the wider the cone gets, the light let
 * through falling with the share of plastic it passes. The cones and the
 * steps are the same every time, so the same model always gives the same
 * picture.
 *
 * A point is shaded from the probes around it (trilinear), each side
 * weighted by the normal's square along that axis, as Valve's ambient cube
 * (McTaggart, "Half-Life 2 / Source shading", 2004). A probe inside plastic
 * starts its cones where each leaves the plastic, so it reads as the
 * surface next to it would, and blending it with the open probes beside it
 * neither darkens nor lightens the surface between them.
 *
 * Transparent plastic stops some of the light (the volume holds it by its
 * opacity), and colours what it lets through. The sides keep how much gets
 * through, to the eye; and a tint, from cones walked through the glass
 * texture (see VolumeView.glassTexture) red, green and blue apart: how much
 * more (or less) of each colour they let through than they do to the eye.
 * A side that sees a share `open` of its sky sees `open + tint` of each
 * colour. Under a red brick's roof: less green and blue, and red nearly all.
 *
 * Not a tint a side (the textures a pass may read are few), but one for the
 * cones above the probe and one for those below, each cone by how steep it
 * is, as the sides facing up and down take them (exact for those): a side
 * facing across takes half of each. A tint is no brighter or darker to the
 * eye (its colours, weighed as the eye weighs them, sum to 0), so red and
 * blue say what green is, and both fit one texture.
 */

import {
  ClampToEdgeWrapping,
  GLSL3,
  HalfFloatType,
  LinearFilter,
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
import type { VolumeView } from "./VolumeView";

/** Most probes in the grid: a bigger model gets one every few cells. */
const PROBE_MAX = 1 << 20;
/** Cones each probe traces, spread evenly over the sphere. */
export const CONES = 32;
/** How far past the volume the probes reach on the ground (LDU): at least this, at most the model's height. */
const GROUND_MARGIN = 40;
/**
 * How far an edit changes the probes' light much (LDU): by here a cone is at
 * its full width (see coneWidth), reading coarse mipmaps. Past it the change
 * is small, and the probes there catch up when the edits stop (see
 * Viewer.updateProbes).
 */
const REACH = 120;
/** Steps each cone takes at most. */
const STEPS = 48;
/** The sky's brightness is looked up at this many heights of the normal (from straight down to straight up). */
const SKY_TABLE = 33;

export class SkyProbes {
  /** Probes along each axis, and the cells each covers along each axis. */
  readonly dims: [number, number, number];
  readonly stride: number;
  /** Where the probe grid starts (model space, LDU), and its size. */
  readonly origin: Vector3;
  readonly extent: Vector3;
  private readonly target: WebGL3DRenderTarget;
  /** The other three sides, when they are drawn in a second pass. */
  private second: WebGL3DRenderTarget | null = null;
  private readonly material: ShaderMaterial;
  private readonly quad: Mesh;
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  /** Whether each layer is drawn in two passes (the GPU writes fewer than six targets at once). */
  private readonly halves: boolean;
  /** Time the last update took to send to the GPU, ms (for development). */
  ms = 0;
  /** How many times the probes have been traced. */
  traced = 0;

  constructor(
    renderer: WebGLRenderer,
    readonly view: VolumeView,
  ) {
    const v = view.volume;
    const lo = new Vector3(...v.origin);
    const size = new Vector3(v.dims[0] * v.cell[0], v.dims[1] * v.cell[1], v.dims[2] * v.cell[2]);
    // Out across the ground, as far as the model's shadow on the sky reaches.
    const margin = Math.max(GROUND_MARGIN, size.y);
    this.origin = lo.clone().sub(new Vector3(margin, 0, margin));
    const reach = size.clone().add(new Vector3(2 * margin, 0, 2 * margin));
    let stride = 1;
    const count = (s: number) => [0, 1, 2].map((i) => Math.max(1, Math.ceil(reach.getComponent(i) / (v.cell[i] * s))));
    while (count(stride).reduce((a, b) => a * b, 1) > PROBE_MAX) stride++;
    this.stride = stride;
    this.dims = count(stride) as [number, number, number];
    this.extent = new Vector3(...this.dims.map((n, i) => n * v.cell[i] * stride));

    const gl = renderer.getContext() as WebGL2RenderingContext;
    this.halves = (gl.getParameter(gl.MAX_DRAW_BUFFERS) as number) < 6;
    const [nx, ny, nz] = this.dims;
    this.target = new WebGL3DRenderTarget(nx, ny, nz, {
      count: this.halves ? 4 : 7,
      type: HalfFloatType,
      format: RGBAFormat,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthBuffer: false,
    });
    if (this.halves) {
      this.second = new WebGL3DRenderTarget(nx, ny, nz, {
        count: 4,
        type: HalfFloatType,
        format: RGBAFormat,
        minFilter: LinearFilter,
        magFilter: LinearFilter,
        depthBuffer: false,
      });
    }

    // Only a 3D target's first texture is made as a 3D texture: the others
    // lack its third wrap, which would otherwise repeat the probes along z.
    for (const tex of [...this.target.textures, ...(this.second?.textures ?? [])])
      (tex as Texture & { wrapR: number }).wrapR = ClampToEdgeWrapping;

    const t = view.texture;

    const half = Math.atan(Math.sqrt(4 / CONES)) * 1.1;
    this.material = new ShaderMaterial({
      glslVersion: GLSL3,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        tVolume: { value: t },
        uVolumeOrigin: { value: lo },
        uVolumeInvExtent: { value: new Vector3(1 / size.x, 1 / size.y, 1 / size.z) },
        uCell: { value: new Vector3(...v.cell) },
        uProbeOrigin: { value: this.origin },
        uProbeStep: { value: new Vector3(...v.cell).multiplyScalar(stride) },
        uLayer: { value: 0 },
        uHalf: { value: 0 },
        uTan: { value: Math.tan(half) },
        tGlass: { value: view.glassTexture ?? t },
        uDirections: { value: coneDirections(CONES) },
      },
      vertexShader: QUAD_VERTEX,
      fragmentShader: probeFragment(this.halves ? 3 : 6),
    });
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
  }

  /** The six sides' textures (+x, -x, +y, -y, +z, -z). */
  get textures(): Texture[] {
    const a = this.target.textures;
    if (!this.second) return [a[0], a[3], a[1], a[4], a[2], a[5]];
    const b = this.second.textures;
    return [a[0], b[0], a[1], b[1], a[2], b[2]];
  }

  /** Each probe's tints, below and above it (red and blue of each: see skyColourProbes). */
  get tint(): Texture {
    return this.target.textures[this.halves ? 3 : 6];
  }

  /**
   * Where the last update traced (model space: see update), or null if it
   * traced every probe. BounceLight works over the same.
   */
  lastNear: { lo: number[]; hi: number[] } | null = null;

  /**
   * Traces every probe again from the volume as it is now (call after
   * VolumeView.update has sent the changed cells), or, with `near` (the
   * model-space box that changed), only the probes near it (see nearBox).
   * `wait`: block until the GPU has finished, so `ms` is the whole time (for
   * measuring).
   */
  update(renderer: WebGLRenderer, wait = false, near: { lo: number[]; hi: number[] } | null = null) {
    const c = this.view.volume.cell;
    const box =
      near &&
      nearBox(
        near,
        this.origin.toArray(),
        [0, 1, 2].map((a) => c[a] * this.stride),
        this.dims,
      );
    this.lastNear = box ? near : null;
    const t0 = performance.now();
    const previous = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    const u = this.material.uniforms;
    // The colours apart only if there is glass (compiled in: a model without is traced as fast as before).
    const glass = this.view.glassTexture;
    u.tGlass.value = glass ?? this.view.texture;
    const defines = (this.material.defines ??= {}) as Record<string, string>;
    if ("GLASS" in defines !== !!glass) {
      if (glass) defines.GLASS = "";
      else delete defines.GLASS;
      this.material.needsUpdate = true;
    }
    const passes = this.second ? [this.target, this.second] : [this.target];
    let z0 = 0,
      z1 = 0;
    for (const target of passes) [z0, z1] = scissorTo(target, box);
    try {
      passes.forEach((target, half) => {
        u.uHalf.value = half;
        for (let z = z0; z <= z1; z++) {
          u.uLayer.value = z;
          renderer.setRenderTarget(target, z);
          renderer.render(this.quad, this.camera);
        }
      });
      if (wait) {
        const out = new Uint16Array(4);
        renderer.readRenderTargetPixels(this.target, 0, 0, 1, 1, out);
      }
    } finally {
      for (const target of passes) target.scissorTest = false;
      renderer.setRenderTarget(previous);
      renderer.autoClear = autoClear;
    }
    this.ms = performance.now() - t0;
    this.traced++;
  }

  /** Sets the shading's uniforms (see PROBE_SKY_GLSL) for these probes, the model's world matrix and the sky's overhead (world). */
  bind(modelWorld: Matrix4, skyUp: Vector3) {
    const u = probeUniforms;
    const tex = this.textures;
    u.tProbePX.value = tex[0];
    u.tProbeNX.value = tex[1];
    u.tProbePY.value = tex[2];
    u.tProbeNY.value = tex[3];
    u.tProbePZ.value = tex[4];
    u.tProbeNZ.value = tex[5];
    u.tProbeTint.value = this.tint;
    u.uWorldToModel.value.copy(modelWorld).invert();
    u.uProbeOrigin.value.copy(this.origin);
    u.uProbeInvExtent.value.set(1 / this.extent.x, 1 / this.extent.y, 1 / this.extent.z);
    const c = this.view.volume.cell;
    u.uProbeOffset.value.set(c[0] * 0.5, c[1] * 0.5, c[2] * 0.5).multiplyScalar(this.stride);
    u.uSkyUpModel.value.copy(skyUp).transformDirection(u.uWorldToModel.value);
  }

  dispose() {
    this.target.dispose();
    this.second?.dispose();
    this.material.dispose();
    this.quad.geometry.dispose();
  }
}

/** Cells (or probes) along each axis, inclusive, from `min` to `max`: an empty box has a max below its min. */
export interface IndexBox {
  min: number[];
  max: number[];
}

/**
 * The cells of a grid (starting at `origin`, `step` apart, `dims` of them)
 * whose light the plastic in model-space box `lo`..`hi` changes much: those
 * within REACH of it. Null if that is most of them (do them all).
 */
export function nearBox(
  near: { lo: readonly number[]; hi: readonly number[] },
  origin: readonly number[],
  step: readonly number[],
  dims: readonly number[],
): IndexBox | null {
  const min: number[] = [];
  const max: number[] = [];
  let share = 1;
  for (let a = 0; a < 3; a++) {
    min.push(Math.max(0, Math.floor((near.lo[a] - REACH - origin[a]) / step[a])));
    max.push(Math.min(dims[a] - 1, Math.floor((near.hi[a] + REACH - origin[a]) / step[a])));
    share *= Math.max(0, max[a] - min[a] + 1) / dims[a];
  }
  return share > 0.5 ? null : { min, max };
}

/** Draws only `box`'s x and y on `target`'s layers (or all of them, null), and the layers to draw. */
export function scissorTo(target: WebGL3DRenderTarget, box: IndexBox | null): [number, number] {
  target.scissorTest = !!box;
  if (!box) return [0, target.depth - 1];
  target.scissor.set(box.min[0], box.min[1], Math.max(0, box.max[0] - box.min[0] + 1), Math.max(0, box.max[1] - box.min[1] + 1));
  return [box.min[2], box.max[2]];
}

/** `n` directions spread evenly over the whole sphere (spherical Fibonacci). */
export function coneDirections(n: number): Vector3[] {
  const out: Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const phi = i * 2.399963229728653;
    const h = Math.sqrt(1 - y * y);
    out.push(new Vector3(h * Math.cos(phi), y, h * Math.sin(phi)));
  }
  return out;
}

/**
 * The light falling on a surface from the whole sky, by the height of its
 * normal (`SKY_TABLE` steps from straight down, -1, to straight up, 1), for
 * a sky whose brightness depends only on height (`radiance(y)`, 0 at the
 * horizon to 1 overhead) and which is dark below the horizon.
 */
export function skyIrradianceTable(radiance: (y: number) => number): number[] {
  const out: number[] = [];
  const dirs = coneDirections(4096).filter((d) => d.y > 0);
  for (let i = 0; i < SKY_TABLE; i++) {
    const mu = -1 + (2 * i) / (SKY_TABLE - 1);
    const n = new Vector3(Math.sqrt(1 - mu * mu), mu, 0);
    let sum = 0;
    for (const d of dirs) sum += radiance(d.y) * Math.max(0, n.dot(d));
    out.push(sum / dirs.length);
  }
  return out;
}

/** Shared by every pass that calls skyVisibilityProbes (set by SkyProbes.bind). */
export const probeUniforms = {
  tProbePX: { value: null as Texture | null },
  tProbeNX: { value: null as Texture | null },
  tProbePY: { value: null as Texture | null },
  tProbeNY: { value: null as Texture | null },
  tProbePZ: { value: null as Texture | null },
  tProbeNZ: { value: null as Texture | null },
  tProbeTint: { value: null as Texture | null },
  uWorldToModel: { value: new Matrix4() },
  uProbeOrigin: { value: new Vector3() },
  uProbeInvExtent: { value: new Vector3(1, 1, 1) },
  uProbeOffset: { value: new Vector3() },
  uSkyUpModel: { value: new Vector3(0, -1, 0) },
  uSkyTable: { value: new Array<number>(SKY_TABLE).fill(1) },
  /** 1 while the probes shade the realistic style (the Viewer sets it each frame): for the passes that may do without. */
  uProbesOn: { value: 0 },
};

/**
 * skyVisibilityProbes(W, N): (visible, total) sky light at world point W
 * with world normal N, as SkyOcclusion's skyVisibility: visible / total is
 * the open share.
 */
export const PROBE_SKY_GLSL = /* glsl */ `
uniform highp sampler3D tProbePX;
uniform highp sampler3D tProbeNX;
uniform highp sampler3D tProbePY;
uniform highp sampler3D tProbeNY;
uniform highp sampler3D tProbePZ;
uniform highp sampler3D tProbeNZ;
uniform highp sampler3D tProbeTint;
uniform mat4 uWorldToModel;
uniform vec3 uProbeOrigin;
uniform vec3 uProbeInvExtent;
uniform vec3 uProbeOffset;
uniform vec3 uSkyUpModel;
uniform float uSkyTable[${SKY_TABLE}];
float skyIrradiance(float mu) {
  float f = clamp(mu * 0.5 + 0.5, 0.0, 1.0) * ${SKY_TABLE - 1}.0;
  int i = min(int(f), ${SKY_TABLE - 2});
  return mix(uSkyTable[i], uSkyTable[i + 1], f - float(i));
}
// One side of the probes: its open share times the sky that the open part faces.
float probeSide(vec4 s) {
  float len = length(s.xyz);
  float mu = len > 1e-4 ? dot(s.xyz / len, uSkyUpModel) : 0.0;
  return max(s.w, 0.0) * skyIrradiance(mu);
}
// Where the probes that shade world point W, normal N, are (texture coordinates), and N in model space.
vec3 probeUvw(vec3 W, vec3 N, out vec3 n) {
  n = normalize(mat3(uWorldToModel) * N);
  vec3 P = (uWorldToModel * vec4(W, 1.0)).xyz + n * uProbeOffset;
  return (P - uProbeOrigin) * uProbeInvExtent;
}
// The sky light at W, normal N, red, green and blue, from the share 'open' that
// gets through to the eye (as skyVisibilityProbes): coloured by the transparent
// parts it came through.
vec3 skyColourProbes(vec3 W, vec3 N, float open) {
  vec3 n;
  vec4 t = textureLod(tProbeTint, probeUvw(W, N, n), 0.0);
  // The tint of the cones on the normal's side (+y: xy, -y: zw), both for a side facing across.
  vec2 rb = mix(0.5 * (t.xy + t.zw), n.y >= 0.0 ? t.xy : t.zw, n.y * n.y);
  vec3 tint = vec3(rb.x, -(0.2126 * rb.x + 0.0722 * rb.y) / 0.7152, rb.y);
  return max(vec3(open) + tint, vec3(0.0));
}
vec2 skyVisibilityProbes(vec3 W, vec3 N) {
  vec3 n;
  vec3 uvw = probeUvw(W, N, n);
  vec3 w = n * n;
  vec4 sx = n.x >= 0.0 ? textureLod(tProbePX, uvw, 0.0) : textureLod(tProbeNX, uvw, 0.0);
  vec4 sy = n.y >= 0.0 ? textureLod(tProbePY, uvw, 0.0) : textureLod(tProbeNY, uvw, 0.0);
  vec4 sz = n.z >= 0.0 ? textureLod(tProbePZ, uvw, 0.0) : textureLod(tProbeNZ, uvw, 0.0);
  float visible = w.x * probeSide(sx) + w.y * probeSide(sy) + w.z * probeSide(sz);
  // What each side would see in the open, blended the same way: the open share is the ratio.
  float open = w.x * skyIrradiance(sign(n.x) * uSkyUpModel.x)
    + w.y * skyIrradiance(sign(n.y) * uSkyUpModel.y)
    + w.z * skyIrradiance(sign(n.z) * uSkyUpModel.z);
  float total = skyIrradiance(dot(n, uSkyUpModel));
  return open > 1e-5 ? vec2(total * clamp(visible / open, 0.0, 1.0), total) : vec2(total);
}`;

const QUAD_VERTEX = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/**
 * coneWidth(t, tanHalf, minStep): a probe cone's width at t along it. Half as
 * wide near the probe, widening to the full cone from 40 to 120 LDU: a wide
 * cone reads coarse mipmaps, which average a nearby wall's face with the faces
 * beside and behind it (lit otherwise, or hidden). Measured against the
 * path-traced reference, narrow cones throughout were as good, at twice the time.
 */
export const CONE_WIDTH_GLSL = /* glsl */ `
float coneWidth(float t, float tanHalf, float minStep) {
  return max(2.0 * t * tanHalf * mix(0.5, 1.0, smoothstep(40.0, 120.0, t)), minStep);
}`;

/** The probe pass: `outputs` sides at once (6, or 3 with uHalf choosing + or -). */
function probeFragment(outputs: number): string {
  const outs = Array.from({ length: outputs }, (_, i) => `layout(location = ${i}) out highp vec4 out${i};`).join("\n");
  const outs7 = `${outs}\nlayout(location = ${outputs}) out highp vec4 out${outputs};`;
  const writes =
    outputs === 6
      ? "out0 = side[0]; out1 = side[2]; out2 = side[4]; out3 = side[1]; out4 = side[3]; out5 = side[5]; out6 = tint;"
      : "int h = int(uHalf); out0 = side[h]; out1 = side[2 + h]; out2 = side[4 + h]; out3 = tint;";
  return /* glsl */ `
precision highp float;
precision highp sampler3D;
${outs7}
uniform sampler3D tVolume;
// Share of plastic to red, green and blue light (see VolumeView.glassTexture), if GLASS.
uniform sampler3D tGlass;
uniform vec3 uVolumeOrigin;
uniform vec3 uVolumeInvExtent;
uniform vec3 uCell;
uniform vec3 uProbeOrigin;
uniform vec3 uProbeStep;
uniform float uLayer;
uniform float uHalf;
uniform float uTan;
${CONE_WIDTH_GLSL}
uniform vec3 uDirections[${CONES}];

float plastic(vec3 q, float lod) {
  return textureLod(tVolume, (q - uVolumeOrigin) * uVolumeInvExtent, lod).r;
}

// The light a cone from p along d lets through, from where it leaves the
// plastic p is in (if any) to where it leaves the volume, for each of the
// three sides it is on (x, y, z: the side d leans towards along that axis).
// A side shades surfaces facing that way half a probe step behind the
// probe: plastic behind such a surface can't hide its sky, so each side
// counts only the part of the cone in front of its surface (without this,
// cones grazing a wall run into the wall itself, and every wall is dark).
// 'rgb': the light through the glass along the whole cone, red, green and
// blue apart (for the tint: only its colour is kept).
vec3 cone(vec3 p, vec3 d, bool inside, out vec3 rgb) {
  // Where the ray is inside the volume's box.
  vec3 inv = 1.0 / d;
  vec3 boxHi = uVolumeOrigin + 1.0 / uVolumeInvExtent;
  vec3 lo = (uVolumeOrigin - p) * inv;
  vec3 hi = (boxHi - p) * inv;
  vec3 a = min(lo, hi);
  vec3 b = max(lo, hi);
  float tIn = max(max(a.x, a.y), a.z);
  float tOut = min(min(b.x, b.y), b.z);
  float minStep = min(uCell.x, uCell.y) * 0.5;
  float t = minStep;
  if (inside) {
    for (int i = 0; i < 8; i++) {
      if (plastic(p + d * t, 0.0) < 0.5) break;
      t += minStep;
    }
  }
  t = max(t, tIn);
  vec3 behind = 0.5 * uProbeStep;
  vec3 along = abs(d);
  vec3 light = vec3(1.0);
  rgb = vec3(1.0);
  for (int i = 0; i < ${STEPS}; i++) {
    if (t > tOut || max(max(max(light.x, light.y), light.z), max(max(rgb.r, rgb.g), rgb.b)) < 0.01) break;
    float width = coneWidth(t, uTan, minStep);
    float lod = max(log2(width / uCell.x), 0.0);
    vec3 q = p + d * t;
    // The mipmaps spread the plastic over the volume's box only: the part
    // of the cone's width outside the box is empty.
    vec3 inBox = clamp(min(q + 0.5 * width, boxHi) - max(q - 0.5 * width, uVolumeOrigin), 0.0, width) / width;
#ifdef GLASS
    // The share of plastic to each colour and to the eye: one read, the glass texture holds both.
    vec4 g = textureLod(tGlass, (q - uVolumeOrigin) * uVolumeInvExtent, lod) * (inBox.x * inBox.y * inBox.z);
    float f = g.a;
    rgb *= sqrt(max(1.0 - g.rgb, 0.0));
#else
    float f = plastic(q, lod) * inBox.x * inBox.y * inBox.z;
#endif
    // The share of the cone's width in front of each side's surface.
    vec3 front = clamp((along * t + behind) / width + 0.5, 0.0, 1.0);
    // Half a width a step: the cone passes the plastic for half its width.
    light *= sqrt(max(1.0 - f * front, 0.0));
    t += max(width * 0.5, minStep);
  }
  return light;
}

void main() {
  vec3 p = uProbeOrigin + (vec3(gl_FragCoord.xy, uLayer + 0.5)) * uProbeStep;
  bool inside = plastic(p, 0.0) >= 0.5;
  vec4 side[6];
  float weight[6];
  for (int k = 0; k < 6; k++) { side[k] = vec4(0.0); weight[k] = 0.0; }
  // Below (+y) and above (-y): the colour shift, and the weight.
  vec3 changed[2];
  float steep[2];
  for (int k = 0; k < 2; k++) { changed[k] = vec3(0.0); steep[k] = 0.0; }
  for (int i = 0; i < ${CONES}; i++) {
    vec3 d = uDirections[i];
    vec3 rgb;
    vec3 light = cone(p, d, inside, rgb);
    float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    int h = d.y >= 0.0 ? 0 : 1;
    steep[h] += abs(d.y);
    changed[h] += (rgb - luma) * abs(d.y);
    // Each side (+x, -x, +y, -y, +z, -z) takes the cones on its side, by cosine.
    ivec3 k = ivec3(0, 2, 4) + ivec3(lessThan(d, vec3(0.0)));
    vec3 c = abs(d);
    for (int a = 0; a < 3; a++) {
      side[k[a]] += vec4(d * light[a], light[a]) * c[a];
      weight[k[a]] += c[a];
    }
  }
  for (int k = 0; k < 6; k++) side[k] /= max(weight[k], 1e-6);
  vec3 below = changed[0] / max(steep[0], 1e-6);
  vec3 above = changed[1] / max(steep[1], 1e-6);
  vec4 tint = vec4(below.r, below.b, above.r, above.b);
  ${writes}
}`;
}
