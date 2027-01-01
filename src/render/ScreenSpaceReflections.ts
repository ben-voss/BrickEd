// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import {
  AlwaysDepth,
  Color,
  CustomBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  Camera,
  DepthTexture,
  HalfFloatType,
  Matrix4,
  Mesh,
  NearestFilter,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SRGBColorSpace,
  UnsignedByteType,
  Vector3,
  ShaderMaterial,
  Texture,
  Vector2,
  WebGLRenderer,
  WebGLRenderTarget,
  type IUniform,
} from "three";
import { SKY_GLSL, skyUniforms } from "./SkyOcclusion";
import { PROBE_SKY_GLSL, probeUniforms } from "./volume/SkyProbes";
import { BOUNCE_GLSL, bounceUniforms } from "./volume/BounceLight";
import { HIZ_TRACE_GLSL, HiZ } from "./hiZ";
import { gbufferUniforms } from "./materials";

/**
 * How the G-buffer is kept: lighter ones move fewer bytes per pixel, which is most of the
 * pipeline's cost (see setGBuffer).
 */
export interface GBufferOptions {
  /** Multisampling: 4, 2, or 0 (none). */
  samples: number;
  /** The base colour in 8 bits a channel (else half floats). */
  albedo8: boolean;
  /** The normal and finish in 8 bits a channel (four targets only: packed, it holds the reflected light's brightness). */
  info8: boolean;
  /** Three targets in place of four (see GBUFFER_GLSL in materials.ts). */
  packed: boolean;
  /** Smooth edges after tone mapping (FXAA), for when there is little or no multisampling. */
  fxaa: boolean;
}

/** The G-buffer as it has always been: four half-float targets, 4x multisampled. Pictures exported are drawn with it. */
export const FULL_GBUFFER: Readonly<GBufferOptions> = { samples: 4, albedo8: false, info8: false, packed: false, fxaa: false };

function makeGBuffer(o: GBufferOptions, width: number, height: number): WebGLRenderTarget {
  const t = new WebGLRenderTarget(width, height, {
    count: o.packed ? 3 : 4,
    type: HalfFloatType,
    samples: o.samples,
    depthTexture: new DepthTexture(width, height),
  });
  if (o.info8 && !o.packed) t.textures[1].type = UnsignedByteType;
  if (o.albedo8) t.textures[2].type = UnsignedByteType;
  return t;
}

/**
 * The model's light in the brick grid (BounceLight's radiance: each surface
 * cell's light, times how full it is; and the share of each cell that is
 * plastic, VolumeView's texture), where the screen can't tell what a
 * reflected ray meets: whether a ray behind a surface on screen is inside
 * the plastic there, and what a ray that leaves the screen or passes behind
 * something meets. Set by the Viewer; uSolid 0: none (a surface is then
 * taken as uThickness deep, and what the screen can't tell, as open).
 */
export const solidUniforms = {
  tSolid: { value: null as Texture | null },
  /** The brick grid's share of plastic per cell (VolumeView.texture), mipmapped as tSolid. */
  tSolidFill: { value: null as Texture | null },
  uSolidOrigin: { value: new Vector3() },
  uSolidInvExtent: { value: new Vector3(1, 1, 1) },
  uSolidCell: { value: new Vector3(10, 4, 10) },
  uSolidWorldToModel: { value: new Matrix4() },
  uSolid: { value: 0 },
  /** 1: a ground at model y = uSolidGroundY (it isn't in the grid). */
  uSolidGround: { value: 0 },
  uSolidGroundY: { value: 0 },
};

/**
 * Screen-space reflections, the same every frame.
 *
 * 1. G-buffer: the scene renders once into 4 targets (4x MSAA) + depth:
 *      [0] lit colour (linear HDR)   [1] normal (oct), metalness, roughness
 *      [2] base colour               [3] reflected environment light (part of [0])
 *    The brick shaders write these themselves (materials.ts, GBUFFER_GLSL).
 *
 * 2. Trace: each reflected ray crosses the screen against a depth pyramid
 *    (HiZ), pixel by pixel where it passes close to surfaces and in big
 *    cells elsewhere, with no random steps. Where the screen can't tell what
 *    it meets (it leaves the screen, or passes behind a surface), and in the
 *    realistic style, it goes on through the brick grid instead: the cells
 *    lit as for bounced light (solidUniforms). Output is the reflection
 *    *term* (rgb to add, a = how much of the reflected environment light it
 *    replaces: where a ray hits the model, the model is what's reflected,
 *    not the sky).
 *
 * 3. Accumulate: only for screen-space ambient occlusion (contact shadows,
 *    in the trace's hit buffer's z), which is jittered: reproject last
 *    frame's onto the same surface point and blend in the new. Without it a
 *    frame is final as drawn, and the Viewer draws a still view once.
 *
 * 4. Composite: blur the reflection term by roughness (edge-aware, so it
 *    doesn't bleed across bricks). Darken the diffuse environment light
 *    where the model hides the sky (`skyStrength`, see SkyOcclusion). Take
 *    the reflected environment light out
 *    of the colour and put back only what isn't blocked: scaled by specular
 *    occlusion (from the ambient occlusion, see specularOcclusion) and by
 *    1 - a, plus the traced rgb. Tone map, and write depth for overlays. Chrome stays sharp; brushed metal and
 *    pearl get soft reflections.
 *
 * 5. Depth of field (optional): the composite goes to an HDR target
 *    instead, and a gather blur with a per-pixel circle of confusion writes
 *    the canvas (see DOF below).
 *
 * 6. Bloom (optional): highlights brighter than the display can show glow
 *    into their surroundings, as they do through a real lens. The HDR image
 *    (after depth of field, if on) is thresholded and blurred down a mip
 *    chain, then added back before tone mapping (see BLOOM_* below).
 */
export class ScreenSpaceReflections {
  /** The G-buffer: made again when its layout changes (setGBuffer). */
  target: WebGLRenderTarget;
  private options: GBufferOptions = { ...FULL_GBUFFER };
  /** The G-buffer's textures, as the passes read them. */
  private readonly gbuffer: Record<"tColor" | "tInfo" | "tAlbedo" | "tEnvSpec" | "tDepth", IUniform>;
  /** How the passes read the G-buffer (see GBUFFER_READ). */
  private readonly gread = { uGPacked: { value: 0 }, uGSubsurface: { value: 0 } };
  /** How much subsurface scattering lessens ambient occlusion on light plastic (the realistic style's): packed, it is worked out again. */
  subsurface = 0;
  /** With FXAA: the finished picture, tone-mapped as for the canvas (a render target three.js treats as the screen), then smoothed onto it. */
  private readonly aaTarget: WebGLRenderTarget;
  private readonly fxaaMaterial: ShaderMaterial;
  private readonly traceTarget: WebGLRenderTarget;
  /** The depth pyramid reflections are traced against. */
  private readonly hiZ = new HiZ();
  /** ping-pong: [0] accumulated reflection term, [1] view-space z, [2] hit distance */
  private history: [WebGLRenderTarget, WebGLRenderTarget];

  private readonly traceMaterial: ShaderMaterial;
  private readonly temporalMaterial: ShaderMaterial;
  private readonly compositeMaterial: ShaderMaterial;
  private readonly quad: Mesh;
  private readonly quadScene = new Scene();
  private readonly quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  /** How far (LDU) a reflection ray travels. Set from the model size. */
  maxDistance = 400;
  /** Trace reflections (off: the pipeline only runs for ambient occlusion). */
  reflections = true;
  /**
   * How much ambient occlusion darkens the colour, 0 = not at all. It is
   * always computed: it also tells the composite where the sky is blocked
   * (specular occlusion).
   */
  aoStrength = 0;
  /** Ambient occlusion radius, LDU. */
  aoRadius = 12;
  /** How much the model's sky occlusion (SkyOcclusion, drawn by the caller) darkens: 0 = off. */
  skyStrength = 0;
  /** Whether the sky occlusion comes from the brick-grid probes (SkyProbes, bound by the caller) rather than SkyOcclusion. */
  skyProbes = false;
  /** Whether light bounced between parts (BounceLight, bound by the caller) is added: the probes' only. */
  bounce = false;
  /**
   * Depth of field. Sharp up to a plane through `focus` (world space), blurred beyond it; tilted
   * by `tilt` radians about the screen's horizontal axis, like a tilt-shift
   * lens. `strength` scales the blur (1 = a miniature-like shallow focus).
   */
  readonly dof = { enabled: false, focus: new Vector3(), tilt: 0, strength: 1 };
  private readonly dofSource: WebGLRenderTarget;
  private readonly dofMaterial: ShaderMaterial;
  /** Half-resolution depth of field: the blur, with each pixel's blur size in alpha. */
  private readonly dofHalf: WebGLRenderTarget;
  private readonly dofHalfMaterial: ShaderMaterial;
  /** Half-resolution depth of field: the sharp picture and the half-size blur mixed at full size. */
  private readonly dofCombine: ShaderMaterial;
  /** Trace reflections (and ambient occlusion) at half the width and height, a quarter of the pixels. */
  private halfTrace = false;
  /** Blur depth of field at half the width and height. */
  halfDof = false;
  private size = { width: 1, height: 1 };
  /**
   * Bloom on highlights. `threshold` is the HDR brightness (1 = display white
   * before tone mapping) where glow starts; `strength` scales it; `scatter`
   * (0-1) is how far it spreads (low: tight halos, high: a wide haze).
   */
  readonly bloom = { enabled: false, strength: 1, threshold: 0.9, scatter: 0.65 };
  /** Depth-of-field output when bloom follows it. */
  private readonly dofOutput: WebGLRenderTarget;
  /** Half, quarter, ... resolution: each level holds its downsample, then the upsampled sum. */
  private readonly bloomMips: WebGLRenderTarget[] = [];
  /** Light bounced between parts, times each pixel's colour (see BounceLight). */
  private readonly bounceTarget: WebGLRenderTarget;
  private readonly bounceMaterial: ShaderMaterial;
  private readonly bloomDown: ShaderMaterial;
  private readonly bloomUp: ShaderMaterial;
  private readonly bloomFinal: ShaderMaterial;

  private frame = 0;
  private staticFrames = 0;
  private historyValid = false;
  private readonly prevViewProj = new Matrix4();
  private readonly prevView = new Matrix4();
  private readonly lastCamera = new Matrix4();
  private readonly lastProj = new Matrix4();

  constructor() {
    this.target = makeGBuffer(this.options, 1, 1);
    this.aaTarget = new WebGLRenderTarget(1, 1, { depthBuffer: false });
    // Tone-mapped and sRGB-encoded by the passes (as for the canvas), and stored as they write it.
    this.aaTarget.texture.colorSpace = SRGBColorSpace;
    this.aaTarget.texture.internalFormat = "RGBA8";
    Object.assign(this.aaTarget, { isXRRenderTarget: true });
    // [0] reflection term  [1] hit: (distance, 1) or (0, 0) on a miss
    this.traceTarget = new WebGLRenderTarget(1, 1, { count: 2, type: HalfFloatType, depthBuffer: false });
    const makeHistory = () => {
      // [0] reflection term  [1] view-space z  [2] hit: (distance x weight, weight)
      const t = new WebGLRenderTarget(1, 1, { count: 3, type: HalfFloatType, depthBuffer: false });
      t.textures[1].minFilter = t.textures[1].magFilter = NearestFilter; // depth: never interpolate
      return t;
    };
    this.history = [makeHistory(), makeHistory()];
    this.bounceTarget = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
    this.dofSource = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
    this.dofOutput = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
    this.dofHalf = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      this.bloomMips.push(new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false }));
    }

    const gbuffer = (this.gbuffer = {
      tColor: { value: this.target.textures[0] },
      tInfo: { value: this.target.textures[1] },
      tAlbedo: { value: this.target.textures[2] },
      tEnvSpec: { value: this.target.textures[3] },
      tDepth: { value: this.target.depthTexture },
    });
    const camera = {
      uProj: { value: new Matrix4() },
      uInvProj: { value: new Matrix4() },
      uNear: { value: 1 },
      uFar: { value: 1000 },
      uOrtho: { value: 0 },
    };

    this.traceMaterial = pass(TRACE, {
      ...gbuffer,
      ...camera,
      uMaxDistance: { value: 400 },
      tHiZ: { value: this.hiZ.texture },
      uHiZLevels: { value: 1 },
      ...solidUniforms,
      // Bricks are solid: a ray that goes up to a brick deep behind a surface is blocked by it.
      uThickness: { value: 24 },
      // Within this (LDU) behind a surface, a ray has hit it whatever the volume says (a cell is coarse).
      uSkin: { value: 4 },
      tBounceLight: { value: null },
      uBounce: { value: 0 },
      uPlastic: { value: 1 },
      uMaxHit: { value: 2 },
      uFrame: { value: 0 },
      uReflect: { value: 1 },
      uAO: { value: 0 },
      uAORadius: { value: 12 },
      uGroundNormal: { value: new Vector3(0, 1, 0) },
      uResolution: { value: new Vector2(1, 1) },
      ...skyUniforms,
      ...probeUniforms,
      uSky: { value: 0 },
      uViewToWorld: { value: new Matrix4() },
      ...this.gread,
    });
    this.traceMaterial.defines = {};
    this.temporalMaterial = pass(TEMPORAL, {
      tDepth: gbuffer.tDepth,
      ...camera,
      tCurrent: { value: this.traceTarget.textures[0] },
      tCurrentHit: { value: this.traceTarget.textures[1] },
      tHistoryHit: { value: null },
      tHistory: { value: null },
      tHistoryZ: { value: null },
      uCamWorld: { value: new Matrix4() },
      uPrevViewProj: { value: new Matrix4() },
      uPrevView: { value: new Matrix4() },
      uAlpha: { value: 1 },
      uHistoryValid: { value: 0 },
    });
    this.compositeMaterial = pass(COMPOSITE, {
      ...gbuffer,
      ...camera,
      tReflect: { value: null },
      tHit: { value: null },
      uResolution: { value: new Vector2(1, 1) },
      // tan(cone half-angle) = roughness^2 * uConeScale
      uConeScale: { value: 1.0 },
      uAOStrength: { value: 0 },
      ...skyUniforms,
      ...probeUniforms,
      tBounceLight: { value: null },
      uBounce: { value: 0 },
      uSkyStrength: { value: 0 },
      uViewToWorld: { value: new Matrix4() },
      ...this.gread,
    });
    // Bounced light has a pass of its own: the composite has no room for six more textures.
    this.bounceMaterial = pass(BOUNCE_PASS, {
      tInfo: gbuffer.tInfo,
      tAlbedo: gbuffer.tAlbedo,
      tDepth: gbuffer.tDepth,
      uInvProj: camera.uInvProj,
      uOrtho: camera.uOrtho,
      ...probeUniforms,
      ...bounceUniforms,
      uViewToWorld: { value: new Matrix4() },
    });
    this.compositeMaterial.depthFunc = AlwaysDepth;
    this.compositeMaterial.depthWrite = true;
    this.compositeMaterial.depthTest = true;

    const dof = (shader: string, extra: Record<string, IUniform> = {}) => {
      const m = pass(shader, {
        tColor: { value: this.dofSource.texture },
        tInfo: gbuffer.tInfo,
        tDepth: gbuffer.tDepth,
        uInvProj: camera.uInvProj,
        uOrtho: camera.uOrtho,
        uResolution: { value: new Vector2(1, 1) },
        uFocus: { value: new Vector3() },
        uFocusNormal: { value: new Vector3(0, 0, 1) },
        uAperture: { value: 0 },
        uMaxBlur: { value: 1 },
        ...extra,
      });
      m.depthFunc = AlwaysDepth;
      m.depthWrite = true;
      m.depthTest = true;
      return m;
    };
    this.dofMaterial = dof(DOF);
    this.dofHalfMaterial = dof(DOF);
    this.dofHalfMaterial.defines = { HALF: "" };
    this.dofCombine = dof(DOF_COMBINE, { tBlur: { value: this.dofHalf.texture } });

    this.bloomDown = pass(BLOOM_DOWN, {
      tSource: { value: null },
      tInfo: gbuffer.tInfo,
      tDepth: gbuffer.tDepth,
      uTexel: { value: new Vector2() },
      uPrefilter: { value: 0 },
      uThreshold: { value: 1 },
    });
    this.bloomUp = pass(BLOOM_UP, {
      tSource: { value: null },
      uTexel: { value: new Vector2() },
      uScatter: { value: 0.65 },
    });
    // dst * (1 - scatter) + upsampled * scatter (the shader outputs alpha = scatter).
    this.bloomUp.blending = CustomBlending;
    this.bloomUp.blendSrc = this.bloomUp.blendSrcAlpha = OneFactor;
    this.bloomUp.blendDst = this.bloomUp.blendDstAlpha = OneMinusSrcAlphaFactor;
    this.bloomUp.transparent = true;
    this.bloomFinal = pass(BLOOM_FINAL, {
      tColor: { value: null },
      tBloom: { value: this.bloomMips[0].texture },
      tInfo: gbuffer.tInfo,
      tDepth: gbuffer.tDepth,
      uBloomTexel: { value: new Vector2() },
      uStrength: { value: 1 },
    });
    this.bloomFinal.depthFunc = AlwaysDepth;
    this.bloomFinal.depthWrite = true;
    this.bloomFinal.depthTest = true;

    this.fxaaMaterial = pass(FXAA, {
      tColor: { value: this.aaTarget.texture },
      tDepth: gbuffer.tDepth,
      uTexel: { value: new Vector2(1, 1) },
    });
    this.fxaaMaterial.depthFunc = AlwaysDepth;
    this.fxaaMaterial.depthWrite = true;
    this.fxaaMaterial.depthTest = true;

    this.quad = new Mesh(new PlaneGeometry(2, 2), this.compositeMaterial);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  setSize(width: number, height: number) {
    this.size = { width, height };
    this.target.setSize(width, height);
    this.aaTarget.setSize(width, height);
    this.fxaaMaterial.uniforms.uTexel.value.set(1 / width, 1 / height);
    this.sizeTrace();
    this.hiZ.setSize(width, height);
    this.traceMaterial.uniforms.uHiZLevels.value = this.hiZ.levelCount;
    this.bounceTarget.setSize(width, height);
    this.history[0].setSize(width, height);
    this.history[1].setSize(width, height);
    this.compositeMaterial.uniforms.uResolution.value.set(width, height);
    this.traceMaterial.uniforms.uResolution.value.set(width, height);
    this.dofSource.setSize(width, height);
    this.dofMaterial.uniforms.uResolution.value.set(width, height);
    this.dofOutput.setSize(width, height);
    const hw = Math.ceil(width / 2);
    const hh = Math.ceil(height / 2);
    this.dofHalf.setSize(hw, hh);
    this.dofHalfMaterial.uniforms.uResolution.value.set(hw, hh);
    this.dofCombine.uniforms.uResolution.value.set(width, height);
    let w = width;
    let h = height;
    for (const mip of this.bloomMips) {
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
      mip.setSize(w, h);
    }
    this.bloomFinal.uniforms.uBloomTexel.value.set(1 / this.bloomMips[0].width, 1 / this.bloomMips[0].height);
    this.resetHistory();
  }

  /**
   * How the G-buffer is kept (see GBufferOptions): made again when it changes,
   * which clears the reflection history.
   */
  setGBuffer(o: GBufferOptions) {
    const was = this.options;
    if (o.samples === was.samples && o.albedo8 === was.albedo8 && o.info8 === was.info8 && o.packed === was.packed && o.fxaa === was.fxaa)
      return;
    this.options = { ...o };
    if (o.samples === was.samples && o.albedo8 === was.albedo8 && o.info8 === was.info8 && o.packed === was.packed) return; // FXAA only
    this.target.dispose();
    this.target = makeGBuffer(o, this.size.width, this.size.height);
    const g = this.gbuffer;
    g.tColor.value = this.target.textures[0];
    g.tInfo.value = this.target.textures[1];
    g.tAlbedo.value = this.target.textures[2];
    g.tEnvSpec.value = this.target.textures[3] ?? null;
    g.tDepth.value = this.target.depthTexture;
    this.resetHistory();
  }

  /**
   * Traces reflections and ambient occlusion at half the width and height
   * (a quarter of the pixels): the composite reads them by position, so only
   * their detail is softer.
   */
  setHalfTrace(on: boolean) {
    if (on === this.halfTrace) return;
    this.halfTrace = on;
    this.sizeTrace();
    this.resetHistory();
  }

  private sizeTrace() {
    const { width, height } = this.size;
    if (this.halfTrace) this.traceTarget.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
    else this.traceTarget.setSize(width, height);
  }

  /**
   * Whether later frames of a still view differ from the first: only while ambient
   * occlusion is shown (it is jittered, and averaged over frames). Reflections are traced
   * the same way every frame, so the first frame is final.
   */
  get settles(): boolean {
    return this.aoStrength > 0;
  }

  /** Call when the scene changes (edit, load) so stale reflections aren't kept. */
  resetHistory() {
    this.historyValid = false;
    this.staticFrames = 0;
  }

  /**
   * Clears the G-buffer: the colour to the scene's background, as three.js would, and
   * the normal to one facing the camera. (three.js clears every target to the
   * background; as a normal stored 0-1, black is one turned far aside, which edge
   * pixels, partly background, took in: a picture drawn on black then differed
   * from one on grey.) The reflected environment light (the four-target layout's
   * own target) to none: cleared to the background, an edge line drawn over it
   * (which leaves the G-buffer as it is) had the background taken out of its
   * colour, so a part's outline went near-black on a light background.
   */
  private clearGBuffer(renderer: WebGLRenderer, scene: Scene) {
    const colour = renderer.getClearColor(new Color());
    const alpha = renderer.getClearAlpha();
    if (scene.background instanceof Color) renderer.setClearColor(scene.background, 1);
    renderer.clear(true, true, true);
    const gl = renderer.getContext() as WebGL2RenderingContext;
    gl.clearBufferfv(gl.COLOR, 1, [0.5, 0.5, 0, 1]);
    if (!this.options.packed) gl.clearBufferfv(gl.COLOR, 3, [0, 0, 0, 0]);
    renderer.setClearColor(colour, alpha);
  }

  private draw(renderer: WebGLRenderer, material: ShaderMaterial, target: WebGLRenderTarget | null) {
    this.quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(this.quadScene, this.quadCamera);
  }

  /** Renders `scene` with reflections to the canvas. */
  render(renderer: WebGLRenderer, scene: Scene, camera: Camera) {
    const cam = camera as PerspectiveCamera | OrthographicCamera;

    // 1. G-buffer (the materials write it in the layout chosen)
    const packed = this.options.packed ? 1 : 0;
    gbufferUniforms.uGPacked.value = packed;
    gbufferUniforms.uGHardEdges.value = this.options.samples === 0 ? 1 : 0;
    this.gread.uGPacked.value = packed;
    this.gread.uGSubsurface.value = this.subsurface;
    renderer.setRenderTarget(this.target);
    this.clearGBuffer(renderer, scene);
    const autoClear = renderer.autoClear;
    const background = scene.background;
    renderer.autoClear = false;
    scene.background = null;
    try {
      renderer.render(scene, camera);
    } finally {
      scene.background = background;
      renderer.autoClear = autoClear;
    }

    // Has the camera moved since last frame?
    const moved = !this.lastCamera.equals(cam.matrixWorld) || !this.lastProj.equals(cam.projectionMatrix);
    this.lastCamera.copy(cam.matrixWorld);
    this.lastProj.copy(cam.projectionMatrix);
    this.staticFrames = moved ? 0 : Math.min(this.staticFrames + 1, 1000);
    this.frame = (this.frame + 1) % 1024;

    // 2. Trace (against the depth pyramid)
    const ortho = (cam as OrthographicCamera).isOrthographicCamera === true;
    if (this.reflections) this.hiZ.update(renderer, this.target.depthTexture!, cam.near, cam.far, ortho);
    const t = this.traceMaterial.uniforms;
    t.uProj.value.copy(cam.projectionMatrix);
    t.uInvProj.value.copy(cam.projectionMatrixInverse);
    t.uNear.value = cam.near;
    t.uFar.value = cam.far;
    t.uOrtho.value = (cam as OrthographicCamera).isOrthographicCamera ? 1 : 0;
    t.uMaxDistance.value = this.maxDistance;
    t.uFrame.value = this.frame;
    t.uReflect.value = this.reflections ? 1 : 0;
    // Ambient occlusion is jittered and has to settle over frames: only when it is shown.
    const ao = this.aoStrength > 0;
    t.uAO.value = ao ? 1 : 0;
    t.uAORadius.value = this.aoRadius;
    // The ground is level: its normal is world up, in view space.
    t.uGroundNormal.value.set(0, 1, 0).transformDirection(cam.matrixWorldInverse);
    this.compositeMaterial.uniforms.uAOStrength.value = this.aoStrength;
    const sky = this.skyStrength > 0 && (this.skyProbes ? probeUniforms.tProbePX.value : skyUniforms.tSkyDepth.value) !== null;
    for (const m of [this.traceMaterial, this.compositeMaterial]) {
      const defines = (m.defines ??= {}) as Record<string, string>;
      if ("SKY_PROBES" in defines === this.skyProbes) continue;
      if (this.skyProbes) defines.SKY_PROBES = "";
      else delete defines.SKY_PROBES;
      m.needsUpdate = true;
    }
    this.compositeMaterial.uniforms.uBounce.value = sky && this.skyProbes && this.bounce && bounceUniforms.tBouncePX.value ? 1 : 0;
    t.uSky.value = sky ? 1 : 0;
    t.uViewToWorld.value.copy(cam.matrixWorld);
    this.compositeMaterial.uniforms.uSkyStrength.value = sky ? this.skyStrength : 0;
    this.compositeMaterial.uniforms.uViewToWorld.value.copy(cam.matrixWorld);
    // Light bounced between parts, first: reflections show it too.
    const bounce = this.compositeMaterial.uniforms.uBounce.value > 0;
    if (bounce) {
      this.bounceMaterial.uniforms.uViewToWorld.value.copy(cam.matrixWorld);
      this.draw(renderer, this.bounceMaterial, this.bounceTarget);
    }
    this.compositeMaterial.uniforms.tBounceLight.value = t.tBounceLight.value = bounce ? this.bounceTarget.texture : null;
    t.uBounce.value = bounce ? 1 : 0;
    this.draw(renderer, this.traceMaterial, this.traceTarget);

    // 3. Accumulate into the other history buffer: for the ambient occlusion only (the
    //    reflections are the same every frame, so a frame is final as drawn).
    let reflect = this.traceTarget.textures[0];
    let hits = this.traceTarget.textures[1];
    if (ao) {
      const [read, write] = this.history;
      const a = this.temporalMaterial.uniforms;
      a.tHistory.value = read.textures[0];
      a.tHistoryZ.value = read.textures[1];
      a.tHistoryHit.value = read.textures[2];
      a.uCamWorld.value.copy(cam.matrixWorld);
      a.uPrevViewProj.value.copy(this.prevViewProj);
      a.uPrevView.value.copy(this.prevView);
      a.uHistoryValid.value = this.historyValid ? 1 : 0;
      // Moving: fast blend, little lag. Still: running average, capped at 1/32.
      a.uAlpha.value = moved ? 0.25 : Math.max(1 / (this.staticFrames + 4), 1 / 32);
      this.draw(renderer, this.temporalMaterial, write);
      this.history = [write, read];
      this.historyValid = true;
      this.prevView.copy(cam.matrixWorldInverse);
      this.prevViewProj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      reflect = write.textures[0];
      hits = write.textures[2];
    } else this.historyValid = false;

    // 4. Composite to the canvas (or, with depth of field, to an HDR target)
    this.compositeMaterial.uniforms.tReflect.value = reflect;
    this.compositeMaterial.uniforms.tHit.value = hits;
    const bloom = this.bloom.enabled && this.bloom.strength > 0;
    // The finished picture goes to the canvas, or with FXAA through aaTarget.
    const final = this.options.fxaa ? this.aaTarget : null;
    this.draw(renderer, this.compositeMaterial, this.dof.enabled || bloom ? this.dofSource : final);

    // 5. Depth of field to the canvas (or, with bloom, to an HDR target; three.js
    //    only tone-maps when drawing to the canvas)
    if (this.dof.enabled) {
      const lens = (m: ShaderMaterial, h: number) => {
        const d = m.uniforms;
        d.uFocus.value.copy(this.dof.focus).applyMatrix4(cam.matrixWorldInverse);
        d.uFocusNormal.value.set(0, Math.sin(this.dof.tilt), Math.cos(this.dof.tilt));
        // In pixels: blur = aperture * (distance from the focus plane / depth).
        d.uAperture.value = this.dof.strength * 0.06 * h;
        d.uMaxBlur.value = Math.max(this.dof.strength * 0.018 * h, 1);
      };
      const out = bloom ? this.dofOutput : final;
      if (this.halfDof) {
        // The blur at half size, then mixed with the sharp picture where things are out of focus.
        lens(this.dofHalfMaterial, this.dofHalf.height);
        this.draw(renderer, this.dofHalfMaterial, this.dofHalf);
        lens(this.dofCombine, this.dofSource.height);
        this.draw(renderer, this.dofCombine, out);
      } else {
        lens(this.dofMaterial, this.dofSource.height);
        this.draw(renderer, this.dofMaterial, out);
      }
    }

    // 6. Bloom to the canvas
    if (bloom) this.renderBloom(renderer, this.dof.enabled ? this.dofOutput : this.dofSource, final);

    // 7. Edges smoothed onto the canvas
    if (final) this.draw(renderer, this.fxaaMaterial, null);
  }

  private renderBloom(renderer: WebGLRenderer, source: WebGLRenderTarget, final: WebGLRenderTarget | null) {
    const down = this.bloomDown.uniforms;
    down.uThreshold.value = this.bloom.threshold;
    let from = source;
    for (let i = 0; i < this.bloomMips.length; i++) {
      down.tSource.value = from.texture;
      down.uTexel.value.set(1 / from.width, 1 / from.height);
      down.uPrefilter.value = i === 0 ? 1 : 0;
      this.draw(renderer, this.bloomDown, this.bloomMips[i]);
      from = this.bloomMips[i];
    }
    // Upsample, blending each blurrier level into the next sharper one.
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    const up = this.bloomUp.uniforms;
    up.uScatter.value = this.bloom.scatter;
    for (let i = this.bloomMips.length - 1; i > 0; i--) {
      const lower = this.bloomMips[i];
      up.tSource.value = lower.texture;
      up.uTexel.value.set(1 / lower.width, 1 / lower.height);
      this.draw(renderer, this.bloomUp, this.bloomMips[i - 1]);
    }
    renderer.autoClear = autoClear;
    const f = this.bloomFinal.uniforms;
    f.tColor.value = source.texture;
    f.uStrength.value = this.bloom.strength * 0.5;
    this.draw(renderer, this.bloomFinal, final);
  }

  dispose() {
    this.target.dispose();
    this.aaTarget.dispose();
    this.fxaaMaterial.dispose();
    this.traceTarget.dispose();
    this.hiZ.dispose();
    this.bounceTarget.dispose();
    this.bounceMaterial.dispose();
    this.history.forEach((h) => h.dispose());
    this.traceMaterial.dispose();
    this.temporalMaterial.dispose();
    this.compositeMaterial.dispose();
    this.dofSource.dispose();
    this.dofMaterial.dispose();
    this.dofOutput.dispose();
    this.dofHalf.dispose();
    this.dofHalfMaterial.dispose();
    this.dofCombine.dispose();
    this.bloomMips.forEach((m) => m.dispose());
    this.bloomDown.dispose();
    this.bloomUp.dispose();
    this.bloomFinal.dispose();
  }
}

function pass(fragmentShader: string, uniforms: Record<string, IUniform>) {
  return new ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    fragmentShader,
    depthTest: false,
    depthWrite: false,
  });
}

const COMMON = /* glsl */ `
#include <packing>
varying vec2 vUv;
// 1 for an orthographic camera: every pixel looks straight down -Z, and
// sizes on screen don't shrink with depth.
uniform float uOrtho;

// From a point in view space towards it, as the camera sees it.
vec3 viewDir(vec3 P) {
  return uOrtho > 0.5 ? vec3(0.0, 0.0, -1.0) : normalize(P);
}

// What screen sizes are divided by at view depth z (1 when orthographic).
float depthScale(float z) {
  return uOrtho > 0.5 ? 1.0 : max(abs(z), 1e-3);
}

float depthToViewZ(float depth, float near, float far) {
  return uOrtho > 0.5 ? orthographicDepthToViewZ(depth, near, far) : perspectiveDepthToViewZ(depth, near, far);
}

vec3 octDecode(vec2 e) {
  e = e * 2.0 - 1.0; // stored as 0-1 (see GBUFFER_GLSL)
  vec3 n = vec3(e, 1.0 - abs(e.x) - abs(e.y));
  if (n.z < 0.0) {
    vec2 s = vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
    n.xy = (1.0 - abs(n.yx)) * s;
  }
  return normalize(n);
}

vec3 viewPosition(mat4 invProj, vec2 uv, float depth) {
  vec4 p = invProj * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
`;

/**
 * What the G-buffer holds at a point, in either layout (see GBUFFER_GLSL in
 * materials.ts): four targets, or packed into three. For passes that declare
 * tInfo, tAlbedo and tEnvSpec.
 */
const GBUFFER_READ = /* glsl */ `
uniform float uGPacked;
uniform float uGSubsurface;
float gMetal(vec2 uv) {
  return uGPacked > 0.5 ? clamp(1.0 - 2.0 * texture2D(tAlbedo, uv).a, 0.0, 1.0) : clamp(texture2D(tInfo, uv).b, 0.0, 1.0);
}
// The reflected environment light in the colour.
vec3 gEnvSpec(vec2 uv) {
  if (uGPacked < 0.5) return texture2D(tEnvSpec, uv).rgb;
  vec3 albedo = texture2D(tAlbedo, uv).rgb;
  float l = max(dot(albedo, vec3(0.2126, 0.7152, 0.0722)), 1e-3);
  return texture2D(tInfo, uv).b * mix(vec3(1.0), albedo / l, gMetal(uv));
}
// The share of the rest of the colour that is diffuse environment light.
float gDiffuseShare(vec2 uv) {
  return uGPacked > 0.5 ? clamp(2.0 * texture2D(tAlbedo, uv).a - 1.0, 0.0, 1.0) : texture2D(tEnvSpec, uv).a;
}
// How much ambient occlusion applies: less on light plastic (as subsurface scattering in materials.ts).
float gAOWeight(vec2 uv) {
  vec4 albedo = texture2D(tAlbedo, uv);
  if (uGPacked < 0.5) return albedo.a;
  float luma = dot(albedo.rgb, vec3(0.2126, 0.7152, 0.0722));
  float rough = texture2D(tInfo, uv).a;
  return 1.0 - 0.3 * uGSubsurface * smoothstep(0.12, 0.6, luma) * (1.0 - gMetal(uv)) * (1.0 - smoothstep(0.6, 0.85, rough));
}
`;

const TRACE = /* glsl */ `
${COMMON}
uniform sampler2D tColor;
uniform sampler2D tEnvSpec;
uniform sampler2D tInfo;
uniform sampler2D tAlbedo;
${GBUFFER_READ}
uniform sampler2D tDepth;
uniform mat4 uProj;
uniform mat4 uInvProj;
uniform float uNear;
uniform float uFar;
uniform float uMaxDistance;
uniform float uThickness;
uniform float uSkin;
// Light bounced between parts, times each pixel's colour (the bounce pass).
uniform sampler2D tBounceLight;
uniform float uBounce;
uniform float uPlastic;
uniform float uMaxHit;
uniform float uFrame;
uniform float uReflect;
uniform float uAO;
uniform float uAORadius;
uniform vec3 uGroundNormal;
uniform vec2 uResolution;
uniform float uSky;
uniform mat4 uViewToWorld;
${SKY_GLSL}
${PROBE_SKY_GLSL}
uniform highp sampler3D tSolid;
uniform highp sampler3D tSolidFill;
uniform vec3 uSolidOrigin;
uniform vec3 uSolidInvExtent;
uniform vec3 uSolidCell;
uniform mat4 uSolidWorldToModel;
uniform float uSolid;
uniform float uSolidGround;
uniform float uSolidGroundY;

vec3 toModel(vec3 P) {
  return (uSolidWorldToModel * (uViewToWorld * vec4(P, 1.0))).xyz;
}

// Whether P (view space) is inside a part: more than half its brick-grid cell is plastic.
bool hiZSolid(vec3 P) {
  if (uSolid < 0.5) return true;
  vec3 uvw = (toModel(P) - uSolidOrigin) * uSolidInvExtent;
  if (any(lessThan(uvw, vec3(0.0))) || any(greaterThan(uvw, vec3(1.0)))) return false;
  return textureLod(tSolidFill, uvw, 0.0).r > 0.5;
}

// What a reflected ray from P (surface normal N, all view space) meets, as a
// cone 'spread' wide a unit along it, through the brick grid: rgb the light
// it brings back, a the share of the cone the plastic (or the ground) takes;
// 'hitT' the average distance to it. The same cells, lit the same way, as the
// light bounced between parts.
vec4 volumeTrace(vec3 P, vec3 N, vec3 R, float spread, out float hitT) {
  mat3 rot = mat3(uSolidWorldToModel) * mat3(uViewToWorld);
  vec3 p = toModel(P);
  vec3 n = normalize(rot * N);
  vec3 d = normalize(rot * R);
  // Out of the cells of the surface's own part.
  p += n * 0.5 * uSolidCell;
  vec3 lo = uSolidOrigin;
  vec3 hi = uSolidOrigin + 1.0 / uSolidInvExtent;
  vec3 inv = 1.0 / d;
  vec3 a = min((lo - p) * inv, (hi - p) * inv);
  vec3 b = max((lo - p) * inv, (hi - p) * inv);
  float tIn = max(max(a.x, a.y), a.z);
  float tOut = min(min(b.x, b.y), b.z);
  // The ground (model y grows downwards), if the ray goes down to it.
  float tGround = uSolidGround > 0.5 && d.y > 1e-4 ? (uSolidGroundY - p.y) / d.y : -1.0;
  float end = tGround > 0.0 ? min(tOut, tGround) : tOut;
  float minStep = min(uSolidCell.x, uSolidCell.y) * 0.5;
  float t = max(minStep, tIn);
  float left = 1.0;
  vec3 light = vec3(0.0);
  float tSum = 0.0;
  for (int i = 0; i < 48; i++) {
    if (t > end || left < 0.02) break;
    float width = max(t * spread, minStep);
    vec3 q = p + d * t;
    vec3 inBox = clamp(min(q + 0.5 * width, hi) - max(q - 0.5 * width, lo), 0.0, width) / width;
    vec3 uvw = (q - lo) * uSolidInvExtent;
    float lod = max(log2(width / uSolidCell.x), 0.0);
    // Blocked by all the plastic there; lit by its surface alone (BounceLight.radianceTexture).
    vec4 s = textureLod(tSolid, uvw, lod);
    float f = textureLod(tSolidFill, uvw, lod).r * inBox.x * inBox.y * inBox.z;
    // Half a width a step: what the plastic takes of the cone, and sends back.
    float taken = 1.0 - sqrt(max(1.0 - f, 0.0));
    if (s.a > 1e-4) light += left * taken * s.rgb / s.a;
    tSum += left * taken * t;
    left *= 1.0 - taken;
    t += max(width * 0.5, minStep);
  }
  // (Past the grid's box nothing is in the way: only the ground, however far.)
  if (tGround > 0.0 && left > 0.02) {
    // The rest lands on the ground: as seen on screen there, if it is in view.
    vec3 G = (inverse(uSolidWorldToModel * uViewToWorld) * vec4(p + d * tGround, 1.0)).xyz;
    vec4 c = uProj * vec4(G, 1.0);
    vec2 guv = c.xy / c.w * 0.5 + 0.5;
    if (c.w > 0.0 && all(greaterThan(guv, vec2(0.0))) && all(lessThan(guv, vec2(1.0)))) {
      float seen = -depthToViewZ(texture2D(tDepth, guv).x, uNear, uFar);
      if (abs(seen + G.z) < 0.02 * seen + 2.0) {
        vec3 gc = max(texture2D(tColor, guv).rgb - gEnvSpec(guv), 0.0);
        light += left * gc;
        tSum += left * tGround;
        left = 0.0;
      }
    }
  }
  float blocked = 1.0 - left;
  hitT = blocked > 1e-3 ? tSum / blocked : 0.0;
  return vec4(light, blocked);
}
${HIZ_TRACE_GLSL}
// One way of seeing the sky or the other, compiled in (SKY_PROBES): with both, the pass
// would read more textures than a fragment shader may.
vec2 skySeen(vec3 W, vec3 N) {
#ifdef SKY_PROBES
  return skyVisibilityProbes(W, N);
#else
  return skyVisibility(W, N);
#endif
}
// The sky light seen, red, green and blue, from the share 'open' (as skySeen):
// coloured by the transparent parts it came through (the probes only).
vec3 skyColour(vec3 W, vec3 N, float open) {
#ifdef SKY_PROBES
  return skyColourProbes(W, N, open);
#else
  return vec3(open);
#endif
}

#define AO_SAMPLES 12
#define AO_MIN_PIXELS 2.0
layout(location = 1) out highp vec4 outHit;

// Interleaved gradient noise, offset every frame so the jitter averages out.
float ign(vec2 p) {
  p += 5.588238 * mod(uFrame, 64.0);
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

// Ambient occlusion: how much of the hemisphere above P (normal N) is
// blocked by nearby visible surfaces, sampled on a jittered golden spiral
// in screen space within uAORadius (LDU). 1 = open.
float ambientOcclusion(vec3 P, vec3 N) {
  float pixelRadius = uAORadius * 0.5 * uResolution.y * uProj[1][1] / depthScale(P.z);
  // Within a few pixels, depth (resolved from one MSAA sample, not the pixel
  // centre) is too coarse: on distant ground seen edge-on it reads as bumps.
  // AO that small is invisible anyway, so it fades out.
  float fade = smoothstep(AO_MIN_PIXELS, 2.0 * AO_MIN_PIXELS, pixelRadius);
  if (fade <= 0.0) return 1.0;
  pixelRadius = min(pixelRadius, 0.25 * uResolution.y);
  float rotation = ign(gl_FragCoord.xy) * 6.2831853;
  float r2 = uAORadius * uAORadius;
  float occlusion = 0.0;
  for (int i = 0; i < AO_SAMPLES; i++) {
    float fi = (float(i) + 0.5) / float(AO_SAMPLES);
    float angle = rotation + float(i) * 2.39996323;
    vec2 suv = vUv + vec2(cos(angle), sin(angle)) * sqrt(fi) * pixelRadius / uResolution;
    if (suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) continue;
    float sd = texture2D(tDepth, suv).x;
    if (sd >= 1.0) continue;
    vec3 D = viewPosition(uInvProj, suv, sd) - P;
    float d2 = dot(D, D);
    float cosA = dot(N, D) * inversesqrt(max(d2, 1e-6));
    occlusion += max(cosA - 0.15, 0.0) * (1.0 - smoothstep(0.4 * r2, r2, d2));
  }
  return mix(1.0, clamp(1.0 - 2.2 * occlusion / float(AO_SAMPLES), 0.0, 1.0), fade);
}

// Whether a pixel is next to the background (or the shadow-catching ground, drawn over it):
// antialiased, a part's silhouette pixel is partly the background's colour, so what a ray
// hitting it reflected would depend on the background. Drawn on black and on grey for a
// transparent picture, the two then differed there, and it didn't match the opaque one.
bool besideBackground(vec2 uv) {
  vec2 px = 1.0 / uResolution;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 suv = uv + vec2(float(x), float(y)) * px;
      if (texture2D(tDepth, suv).x >= 1.0 || texture2D(tInfo, suv).a > 0.99) return true;
    }
  }
  return false;
}

void main() {
  vec4 result = vec4(0.0);
  outHit = vec4(0.0, 0.0, 1.0, 0.0);
  float depth = texture2D(tDepth, vUv).x;
  vec4 info = texture2D(tInfo, vUv);

  if (uAO > 0.5 && depth < 1.0) {
    vec3 P = viewPosition(uInvProj, vUv, depth);
    // The ground has no normal in the G-buffer, but it is level. (A normal
    // rebuilt from depth is noisy far away, where the ground then occludes itself.)
    vec3 N = info.a > 0.99 ? uGroundNormal : octDecode(info.rg);
    if (dot(N, viewDir(P)) > 0.0) N = -N;
    outHit.z = ambientOcclusion(P, N);
  }

  // Skip background / shadow catcher (roughness 1, see materials.ts).
  if (uReflect > 0.5 && depth < 1.0 && info.a <= 0.99) {
    float metal = gMetal(vUv);
    float rough = clamp(info.a, 0.0, 1.0);
    vec3 N = octDecode(info.rg);
    vec3 P = viewPosition(uInvProj, vUv, depth);
    vec3 V = viewDir(P);

    vec3 albedo = texture2D(tAlbedo, vUv).rgb;
    vec3 F0 = mix(vec3(0.04), albedo, metal);
    float cosT = clamp(dot(N, -V), 0.0, 1.0);
    vec3 F = F0 + (1.0 - F0) * pow(1.0 - cosT, 5.0);
    // Rough surfaces still reflect, just blurred (composite pass); only matte ones fade out.
    float gloss = 1.0 - smoothstep(0.3, 0.75, rough);
    float strength = gloss * max(metal, (1.0 - metal) * uPlastic * max(F.r, max(F.g, F.b)));

    if (strength > 0.01) {
      vec3 R = normalize(reflect(V, N));
      vec3 start = P + N * (0.002 * depthScale(P.z));
      ivec2 hitPixel;
      float hitT;
      int status = hiZTrace(start, R, uMaxDistance, uSkin, uThickness, hitPixel, hitT);
      // A ray down that runs out of reach in front of everything on screen still meets the ground.
      bool toGround = status == HIZ_MISS && uSolidGround > 0.5 && (mat3(uViewToWorld) * R).y < -1e-3;
      if ((status == HIZ_UNSURE || toGround) && uSolid > 0.5) {
        // Not on screen: through the brick grid instead. The cone widens with roughness.
        float t;
        vec4 v = volumeTrace(P, N, R, 2.0 * rough * rough, t);
        result = vec4(v.rgb * F * gloss * (metal + (1.0 - metal) * uPlastic), v.a);
        if (v.a > 1e-3) outHit.xy = vec2(t, 1.0);
      } else if (status == HIZ_HIT) {
        vec2 huv = (vec2(hitPixel) + 0.5) / uResolution;
        vec3 b = start + R * hitT;
        vec3 hn = octDecode(texture2D(tInfo, huv).rg);
        float facing = smoothstep(0.0, 0.2, -dot(hn, R)); // reject back-facing hits
        vec2 edge = smoothstep(vec2(0.0), vec2(0.08), huv) * smoothstep(vec2(0.0), vec2(0.08), 1.0 - huv);
        // How sure the hit is: the environment is blocked there, however far away.
        // Not at all on a silhouette: its colour is partly the background's.
        float blocked = edge.x * edge.y * facing * (besideBackground(huv) ? 0.0 : 1.0);
        // The reflection fades out over the last fifth of the ray's reach (no hard
        // cut-off), and only there: a mirror shows what is near it at full strength.
        float w = blocked * (1.0 - smoothstep(0.8, 1.0, hitT / uMaxDistance)) * gloss;
        // What a plastic hit reflects of the environment is aimed at the camera,
        // not at this point: leave it out (its diffuse light is the same from any
        // side). A metal has no diffuse light: all it shows is what it reflects,
        // and the reflection seen from here is closer to the one the camera sees
        // than to none.
        float hitMetal = gMetal(huv);
        vec3 hc = max(texture2D(tColor, huv).rgb - gEnvSpec(huv) * (1.0 - hitMetal), 0.0);
        // Only the hit's diffuse light is the same from every side: a lit
        // surface can't be brighter than its own base colour times the light
        // falling on it. Anything above that is a highlight aimed at the
        // camera, or a transparent brick's glint drawn over the surface behind
        // it (which has no depth of its own): rays scattered over it smeared
        // it into streaks.
        hc = min(hc, texture2D(tAlbedo, huv).rgb * uMaxHit + 0.02);
        if (uSky > 0.5) {
          // The hit's diffuse environment light is shaded from the sky too
          // (gEnvSpec.a is its share of the colour): a hollow's walls,
          // reflected in its floor, would otherwise be lit as in the open.
          vec3 hw = (uViewToWorld * vec4(b, 1.0)).xyz;
          vec3 hN = normalize(mat3(uViewToWorld) * hn);
          vec2 sv = skySeen(hw, hN);
          vec3 visible = skyColour(hw, hN, sv.y > 1e-4 ? sv.x / sv.y : 1.0);
          hc *= 1.0 - gDiffuseShare(huv) * (1.0 - visible);
        }
        // And lit by the light bounced onto it, as the composite lights it.
        if (uBounce > 0.5) hc += texture2D(tBounceLight, huv).rgb;
        // The hit replaces the environment reflection (a), on metal and plastic alike.
        result = vec4(hc * F * w * (metal + (1.0 - metal) * uPlastic), blocked);
        outHit.xy = vec2(length(b - P), 1.0);
      }
    }
  }
  gl_FragColor = result;
}`;

const TEMPORAL = /* glsl */ `
${COMMON}
layout(location = 1) out highp vec4 outViewZ;
layout(location = 2) out highp vec4 outHit;
uniform sampler2D tCurrentHit;
uniform sampler2D tHistoryHit;
uniform sampler2D tDepth;
uniform sampler2D tCurrent;
uniform sampler2D tHistory;
uniform sampler2D tHistoryZ;
uniform mat4 uInvProj;
uniform mat4 uCamWorld;
uniform mat4 uPrevViewProj;
uniform mat4 uPrevView;
uniform float uFar;
uniform float uAlpha;
uniform float uHistoryValid;

void main() {
  float depth = texture2D(tDepth, vUv).x;
  vec4 current = texture2D(tCurrent, vUv);
  vec4 result = current;
  // Hit distance is kept weighted by "did it hit" so misses don't drag the mean to 0.
  vec4 cHit = texture2D(tCurrentHit, vUv);
  vec3 hit = vec3(cHit.x * cHit.y, cHit.y, cHit.z); // z: ambient occlusion
  float viewZ = -2.0 * uFar; // "nothing here"

  if (depth < 1.0) {
    vec3 vp = viewPosition(uInvProj, vUv, depth);
    viewZ = vp.z;
    vec4 wp = uCamWorld * vec4(vp, 1.0);
    vec4 pc = uPrevViewProj * wp;
    vec2 puv = pc.xy / pc.w * 0.5 + 0.5;
    if (uHistoryValid > 0.5 && pc.w > 0.0 && puv.x >= 0.0 && puv.x <= 1.0 && puv.y >= 0.0 && puv.y <= 1.0) {
      // Same surface last frame? (disocclusion test)
      float expectedZ = (uPrevView * wp).z;
      float prevZ = texture2D(tHistoryZ, puv).x;
      if (abs(prevZ - expectedZ) < 0.02 * abs(expectedZ) + 0.5) {
        result = mix(texture2D(tHistory, puv), current, uAlpha);
        hit = mix(texture2D(tHistoryHit, puv).xyz, hit, uAlpha);
      }
    }
  }
  gl_FragColor = result;
  outViewZ = vec4(viewZ);
  outHit = vec4(hit, 0.0);
}`;

/** The light bounced between parts arriving at each pixel, times its colour (BounceLight's probes). */
const BOUNCE_PASS = /* glsl */ `
${COMMON}
uniform sampler2D tInfo;
uniform sampler2D tAlbedo;
uniform sampler2D tDepth;
uniform mat4 uInvProj;
uniform mat4 uViewToWorld;
${PROBE_SKY_GLSL}
${BOUNCE_GLSL}
void main() {
  float depth = texture2D(tDepth, vUv).x;
  vec4 info = texture2D(tInfo, vUv);
  if (depth >= 1.0 || info.a > 0.99) {
    gl_FragColor = vec4(0.0);
    return;
  }
  vec3 N = octDecode(info.rg);
  vec3 P = viewPosition(uInvProj, vUv, depth);
  if (dot(N, viewDir(P)) > 0.0) N = -N;
  vec3 light = bounceLight((uViewToWorld * vec4(P, 1.0)).xyz, normalize(mat3(uViewToWorld) * N));
  gl_FragColor = vec4(texture2D(tAlbedo, vUv).rgb * light, 1.0);
}`;

const COMPOSITE = /* glsl */ `
${COMMON}
uniform sampler2D tColor;
uniform sampler2D tInfo;
uniform sampler2D tDepth;
uniform sampler2D tReflect;
uniform float uNear;
uniform float uFar;
uniform sampler2D tHit;
uniform mat4 uProj;
uniform mat4 uInvProj;
uniform vec2 uResolution;
uniform float uConeScale;
uniform float uAOStrength;
uniform sampler2D tAlbedo;
uniform sampler2D tEnvSpec;
${GBUFFER_READ}
uniform float uSkyStrength;
uniform mat4 uViewToWorld;
${SKY_GLSL}
${PROBE_SKY_GLSL}
// One way of seeing the sky or the other, compiled in (SKY_PROBES), as in the trace pass:
// with both, and the probes' tint, the pass would read more textures than a fragment shader may.
vec2 skySeen(vec3 W, vec3 N) {
#ifdef SKY_PROBES
  return skyVisibilityProbes(W, N);
#else
  return skyVisibility(W, N);
#endif
}
// The sky light seen, red, green and blue, from the share 'open' (as skySeen):
// coloured by the transparent parts it came through (the probes only).
vec3 skyColour(vec3 W, vec3 N, float open) {
#ifdef SKY_PROBES
  return skyColourProbes(W, N, open);
#else
  return vec3(open);
#endif
}
uniform float uBounce;
// Light bounced between parts, already times this pixel's colour (the bounce pass).
uniform sampler2D tBounceLight;

// Light that gets into a hollow bounces around inside before it leaves, more
// so the lighter the surface: the open share of the sky, raised for that
// (Jimenez et al., "Practical realtime strategies for accurate indirect
// occlusion", 2016: a fit to ray-traced interreflections).
vec3 multiBounce(float visible, vec3 albedo) {
  vec3 a = 2.0404 * albedo - 0.3324;
  vec3 b = -4.7951 * albedo + 0.6417;
  vec3 c = 2.7552 * albedo + 0.6903;
  return max(vec3(visible), ((visible * a + b) * visible + c) * visible);
}

#define TAPS 16

// How much reflected environment light gets past nearby geometry, from the
// ambient occlusion (Lagarde & de Rousiers, "Moving Frostbite to PBR"):
// close to ao for glossy surfaces seen head-on, less where the view grazes
// (the reflected ray skims the surface towards whatever surrounds it).
float specularOcclusion(float NoV, float ao, float rough) {
  return clamp(pow(NoV + ao, exp2(-16.0 * rough - 1.0)) - 1.0 + ao, 0.0, 1.0);
}



float viewZAt(vec2 uv) {
  return depthToViewZ(texture2D(tDepth, uv).x, uNear, uFar);
}

// Accumulated AO with a small depth-aware blur to clean up residual noise
// while the camera moves.
float occlusion(float viewZ) {
  vec2 px = 1.0 / uResolution;
  float tolerance = 0.01 * abs(viewZ) + 0.5;
  float sum = 0.0, wsum = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 suv = vUv + vec2(float(x), float(y)) * 1.5 * px;
      float w = exp(-abs(viewZAt(suv) - viewZ) / tolerance);
      sum += texture2D(tHit, suv).z * w;
      wsum += w;
    }
  }
  return sum / max(wsum, 1e-4);
}

// How much of the environment reflection is blocked (the trace's alpha),
// averaged over the 3x3 neighbours on the same surface (by depth only).
// Blockage varies slowly over a surface, but single pixels on a thin
// rounded edge or a silhouette get noisy rays: their resolved normal is an
// average over MSAA samples of different surfaces.
float blockedNearby(float viewZ) {
  vec2 px = 1.0 / uResolution;
  float tolerance = 0.01 * abs(viewZ) + 0.5;
  float sum = 0.0, wsum = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 suv = vUv + vec2(float(x), float(y)) * px;
      float w = exp(-abs(viewZAt(suv) - viewZ) / tolerance) * step(texture2D(tInfo, suv).a, 0.99);
      sum = max(sum, texture2D(tReflect, suv).a * w);
    }
  }
  return sum;
}

// Roughness-aware, edge-aware blur of the accumulated reflection term.
// The blur is the footprint of the reflection cone where it lands: its
// world-space radius is hitDistance * roughness^2 * uConeScale, projected to
// pixels at this surface's depth. So things touching a brushed surface
// reflect crisply and distant things go soft, as on real metal.
// Samples on other surfaces are rejected by depth and normal similarity.
vec4 blurredReflection(float viewZ, vec3 N, float rough) {
  vec4 centre = texture2D(tReflect, vUv);
  vec2 h = texture2D(tHit, vUv).xy;
  float hitDistance = h.y > 0.001 ? h.x / h.y : 0.0;
  float worldRadius = hitDistance * rough * rough * uConeScale;
  float pixelsPerUnit = 0.5 * uResolution.y * uProj[1][1] / depthScale(viewZ);
  float radius = min(worldRadius * pixelsPerUnit, 32.0);
  if (radius < 0.75) return centre;

  vec2 px = 1.0 / uResolution;
  float tolerance = 0.02 * abs(viewZ) + 1.0;
  vec4 sum = centre;
  float wsum = 1.0;
  for (int i = 0; i < TAPS; i++) {
    float fi = float(i) + 0.5;
    float angle = fi * 2.39996323; // golden angle spiral
    vec2 suv = vUv + vec2(cos(angle), sin(angle)) * sqrt(fi / float(TAPS)) * radius * px;
    vec4 si = texture2D(tInfo, suv);
    float w = exp(-abs(viewZAt(suv) - viewZ) / tolerance)
            * pow(max(dot(octDecode(si.rg), N), 0.0), 8.0)
            * step(si.a, 0.99); // not background / ground
    sum += texture2D(tReflect, suv) * w;
    wsum += w;
  }
  return sum / wsum;
}

void main() {
  float depth = texture2D(tDepth, vUv).x;
  gl_FragDepth = depth;
  vec3 color = texture2D(tColor, vUv).rgb;
  vec4 info = texture2D(tInfo, vUv);
  // Background and the shadow-catcher ground (roughness 1 in gInfo) are passed
  // through without tone mapping, exactly as when rendering to the canvas.
  bool passThrough = depth >= 1.0 || info.a > 0.99;
  // Reflected environment light: handled separately below.
  vec3 env = passThrough ? vec3(0.0) : min(gEnvSpec(vUv), color);
  color -= env;
  // Screen-space AO only when it is used (it jitters from frame to frame, and has to settle).
  float ao = uAOStrength > 0.0 && depth < 1.0 ? occlusion(viewZAt(vUv)) : 1.0;
  float skyOcclusion = 1.0;
  if (uSkyStrength > 0.0 && !passThrough) {
    vec3 N = octDecode(info.rg);
    vec3 P = viewPosition(uInvProj, vUv, depth);
    if (dot(N, viewDir(P)) > 0.0) N = -N;
    vec3 W = (uViewToWorld * vec4(P, 1.0)).xyz;
    vec3 WN = normalize(mat3(uViewToWorld) * N);
    vec2 sv = skySeen(W, WN);
    float open = sv.y > 1e-4 ? clamp(sv.x / sv.y, 0.0, 1.0) : 1.0;
    float sky = mix(1.0, open, uSkyStrength);
    // Coloured by the transparent parts it came through.
    vec3 colour = mix(vec3(1.0), skyColour(W, WN, open), uSkyStrength);
    // Only the diffuse environment light (its share of the colour is gEnvSpec.a) comes from the sky.
    // With bounced light worked out (below), the hidden sky isn't raised for light bouncing about
    // inside the hollow: that light is the bounce.
    vec3 albedo = texture2D(tAlbedo, vUv).rgb;
    vec3 seen = (uBounce > 0.5 ? vec3(sky) : multiBounce(sky, albedo)) + colour - sky;
    color *= 1.0 - gDiffuseShare(vUv) * (1.0 - seen);
    // Reflected sky is blocked by the same overhangs.
    skyOcclusion = sky;
    // Light bounced off the parts and the ground nearby (BounceLight), sent back in this colour.
    if (uBounce > 0.5) color += texture2D(tBounceLight, vUv).rgb;
  }
  if (uAOStrength > 0.0 && depth < 1.0) {
    // Light plastic scatters light into its own crevices: less occlusion (gAlbedo.a).
    float aoWeight = info.a > 0.99 ? 1.0 : gAOWeight(vUv);
    color *= mix(1.0, ao, uAOStrength * aoWeight);
  }
  if (!passThrough) {
    vec3 N = octDecode(info.rg);
    float rough = clamp(info.a, 0.0, 1.0);
    vec4 r = blurredReflection(viewZAt(vUv), N, rough);
    float NoV = clamp(-dot(N, viewDir(viewPosition(uInvProj, vUv, depth))), 0.0, 1.0);
    float blocked = blockedNearby(viewZAt(vUv));
    color += env * specularOcclusion(NoV, ao * skyOcclusion, rough) * (1.0 - blocked) + r.rgb;
  }
  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  if (passThrough) gl_FragColor.rgb = color;
  #include <colorspace_fragment>
}`;

/**
 * Depth of field: a single-pass gather blur (after Dennis Gustafsson's
 * "Bokeh depth of field in a single pass"). Each pixel's circle of confusion
 * (CoC, in pixels) grows with its distance behind the focus plane relative
 * to its depth, as for a thin lens; nearer than the plane stays sharp. The plane passes through the focus point;
 * tilting its normal gives a tilt-shift lens, where sharpness runs at an
 * angle through the scene.
 *
 * Samples on a golden-angle spiral are accepted if their own CoC reaches
 * this pixel, so blurred foreground spreads over sharp background but not
 * the reverse (a sample behind the centre is limited to twice the centre's
 * CoC). Tone mapping happens here, after blurring, so highlights bloom into
 * bokeh. Background and ground pass through un-tone-mapped (see COMPOSITE).
 */
const DOF = /* glsl */ `
${COMMON}
uniform sampler2D tColor;
uniform sampler2D tInfo;
uniform sampler2D tDepth;
uniform mat4 uInvProj;
uniform vec2 uResolution;
uniform vec3 uFocus;
uniform vec3 uFocusNormal;
uniform float uAperture;
uniform float uMaxBlur;

#define TAPS 48

// Only what lies BEYOND the focus plane blurs: the focus point and everything
// in front of it stays sharp, so nearby bricks never go soft. (The normal
// points towards the camera, so "beyond" is a negative distance.)
float coc(vec3 P) {
  float behind = max(-dot(P - uFocus, uFocusNormal), 0.0);
  return min(uAperture * behind / depthScale(P.z), uMaxBlur);
}

void main() {
  float depth = texture2D(tDepth, vUv).x;
  gl_FragDepth = depth;
  vec3 P = viewPosition(uInvProj, vUv, depth);
  float centreSize = coc(P);
  vec3 color = texture2D(tColor, vUv).rgb;
  float total = 1.0;
  // Rotate the spiral per pixel (the same every frame); reads as fine grain, not rings.
  float rotation = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
  float spacing = uMaxBlur / sqrt(float(TAPS));
  for (int i = 0; i < TAPS; i++) {
    float r = uMaxBlur * sqrt((float(i) + 0.5) / float(TAPS));
    float angle = rotation + float(i) * 2.39996323;
    vec2 suv = vUv + vec2(cos(angle), sin(angle)) * r / uResolution;
    float sd = texture2D(tDepth, suv).x;
    vec3 S = viewPosition(uInvProj, suv, sd);
    float size = coc(S);
    if (S.z < P.z) size = min(size, centreSize * 2.0); // behind: can't spread over us
    float m = smoothstep(r - spacing, r + spacing, size);
    color += mix(color / total, texture2D(tColor, suv).rgb, m);
    total += 1.0;
  }
  color /= total;

  vec4 info = texture2D(tInfo, vUv);
  bool passThrough = depth >= 1.0 || info.a > 0.99;
  #ifdef HALF
  // For DOF_COMBINE: linear (it is drawn to a target), and how blurred, in these pixels.
  gl_FragColor = vec4(color, centreSize);
  #else
  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  if (passThrough) gl_FragColor.rgb = color;
  #include <colorspace_fragment>
  #endif
}`;

/**
 * Half-resolution depth of field, at full size: the sharp picture where
 * things are in focus, the half-size blur (DOF with HALF) where they are not,
 * blended in from one pixel of blur to three.
 */
const DOF_COMBINE = /* glsl */ `
${COMMON}
uniform sampler2D tColor;
uniform sampler2D tBlur;
uniform sampler2D tInfo;
uniform sampler2D tDepth;
uniform mat4 uInvProj;
uniform vec3 uFocus;
uniform vec3 uFocusNormal;
uniform float uAperture;
uniform float uMaxBlur;

float coc(vec3 P) {
  float behind = max(-dot(P - uFocus, uFocusNormal), 0.0);
  return min(uAperture * behind / depthScale(P.z), uMaxBlur);
}

void main() {
  float depth = texture2D(tDepth, vUv).x;
  gl_FragDepth = depth;
  vec3 P = viewPosition(uInvProj, vUv, depth);
  vec3 sharp = texture2D(tColor, vUv).rgb;
  vec4 blur = texture2D(tBlur, vUv);
  // How blurred this pixel is, and its neighbours at half size (a sharp edge in front spreads no blur).
  // Up to a pixel of blur stays sharp: the half-size blur is softer than that already.
  float m = smoothstep(1.0, 3.0, coc(P)) * smoothstep(0.0, 0.5, blur.a);
  vec3 color = mix(sharp, blur.rgb, m);

  vec4 info = texture2D(tInfo, vUv);
  bool passThrough = depth >= 1.0 || info.a > 0.99;
  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  if (passThrough) gl_FragColor.rgb = color;
  #include <colorspace_fragment>
}`;

/**
 * Edge smoothing on the finished (tone-mapped, sRGB) picture: FXAA, after
 * Timothy Lottes. Each pixel is blurred along the edge through it, found from
 * the brightness of its corners, unless that overshoots the brightness around
 * it. Depth is written for the overlays drawn after.
 */
const FXAA = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uTexel;

void main() {
  gl_FragDepth = texture2D(tDepth, vUv).x;
  const vec3 L = vec3(0.299, 0.587, 0.114);
  float nw = dot(texture2D(tColor, vUv + vec2(-1.0, -1.0) * uTexel).rgb, L);
  float ne = dot(texture2D(tColor, vUv + vec2(1.0, -1.0) * uTexel).rgb, L);
  float sw = dot(texture2D(tColor, vUv + vec2(-1.0, 1.0) * uTexel).rgb, L);
  float se = dot(texture2D(tColor, vUv + vec2(1.0, 1.0) * uTexel).rgb, L);
  vec3 centre = texture2D(tColor, vUv).rgb;
  float m = dot(centre, L);
  float lo = min(m, min(min(nw, ne), min(sw, se)));
  float hi = max(m, max(max(nw, ne), max(sw, se)));
  vec2 dir = vec2(-((nw + ne) - (sw + se)), (nw + sw) - (ne + se));
  float reduce = max((nw + ne + sw + se) * (0.25 / 8.0), 1.0 / 128.0);
  dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + reduce), -8.0, 8.0) * uTexel;
  vec3 a = 0.5 * (texture2D(tColor, vUv + dir * (1.0 / 3.0 - 0.5)).rgb + texture2D(tColor, vUv + dir * (2.0 / 3.0 - 0.5)).rgb);
  vec3 b = a * 0.5 + 0.25 * (texture2D(tColor, vUv - dir * 0.5).rgb + texture2D(tColor, vUv + dir * 0.5).rgb);
  float lb = dot(b, L);
  gl_FragColor = vec4(lb < lo || lb > hi ? a : b, 1.0);
}`;

const BLOOM_LEVELS = 6;

/**
 * Bloom, downsample: a 13-tap filter (Jimenez, "Next generation post
 * processing in Call of Duty: Advanced Warfare", 2014), which halves the
 * size without aliasing or flicker. The first level also applies the
 * threshold, with a soft knee so glow fades in rather than switching on,
 * and leaves out the background and the ground. It averages the taps
 * weighted by 1 / (1 + brightness) (Karis), so a single very bright pixel,
 * such as a sun glint on a stud edge, can't make a big blob that flickers
 * as the camera moves.
 */
const BLOOM_DOWN = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tSource;
uniform sampler2D tInfo;
uniform sampler2D tDepth;
uniform vec2 uTexel;
uniform float uPrefilter;
uniform float uThreshold;

vec3 tap(vec2 offset) {
  vec2 uv = vUv + offset * uTexel;
  vec3 c = texture2D(tSource, uv).rgb;
  if (uPrefilter > 0.5) {
    if (texture2D(tDepth, uv).x >= 1.0 || texture2D(tInfo, uv).a > 0.99) return vec3(0.0);
    float bright = max(c.r, max(c.g, c.b));
    float knee = 0.25 * uThreshold;
    float soft = clamp(bright - uThreshold + knee, 0.0, 2.0 * knee);
    soft = soft * soft / (4.0 * knee + 1e-4);
    c *= max(soft, bright - uThreshold) / max(bright, 1e-4);
  }
  return c;
}

float karis(vec3 c) {
  return uPrefilter > 0.5 ? 1.0 / (1.0 + 0.1 * max(c.r, max(c.g, c.b))) : 1.0;
}

void main() {
  vec3 a = tap(vec2(-2.0, 2.0)), b = tap(vec2(0.0, 2.0)), c = tap(vec2(2.0, 2.0));
  vec3 d = tap(vec2(-2.0, 0.0)), e = tap(vec2(0.0, 0.0)), f = tap(vec2(2.0, 0.0));
  vec3 g = tap(vec2(-2.0, -2.0)), h = tap(vec2(0.0, -2.0)), i = tap(vec2(2.0, -2.0));
  vec3 j = tap(vec2(-1.0, 1.0)), k = tap(vec2(1.0, 1.0));
  vec3 l = tap(vec2(-1.0, -1.0)), m = tap(vec2(1.0, -1.0));
  // Five overlapping 2x2 boxes: the centre one counts half, the corners 1/8 each.
  vec3 g0 = (j + k + l + m) * 0.25;
  vec3 g1 = (a + b + d + e) * 0.25;
  vec3 g2 = (b + c + e + f) * 0.25;
  vec3 g3 = (d + e + g + h) * 0.25;
  vec3 g4 = (e + f + h + i) * 0.25;
  float w0 = 0.5 * karis(g0), w1 = 0.125 * karis(g1), w2 = 0.125 * karis(g2);
  float w3 = 0.125 * karis(g3), w4 = 0.125 * karis(g4);
  vec3 sum = g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4;
  gl_FragColor = vec4(sum / (w0 + w1 + w2 + w3 + w4), 1.0);
}`;

/**
 * Bloom, upsample: a 3x3 tent filter on the blurrier level, blended into the
 * sharper one by `scatter`. The result stays an average of the levels (not a sum),
 * weighted towards the sharp ones when scatter is low.
 */
const BLOOM_UP = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tSource;
uniform vec2 uTexel;
uniform float uScatter;

void main() {
  vec3 sum = texture2D(tSource, vUv).rgb * 4.0;
  sum += (texture2D(tSource, vUv + vec2(-1.0, 0.0) * uTexel).rgb + texture2D(tSource, vUv + vec2(1.0, 0.0) * uTexel).rgb
        + texture2D(tSource, vUv + vec2(0.0, -1.0) * uTexel).rgb + texture2D(tSource, vUv + vec2(0.0, 1.0) * uTexel).rgb) * 2.0;
  sum += texture2D(tSource, vUv + vec2(-1.0, -1.0) * uTexel).rgb + texture2D(tSource, vUv + vec2(1.0, -1.0) * uTexel).rgb
       + texture2D(tSource, vUv + vec2(-1.0, 1.0) * uTexel).rgb + texture2D(tSource, vUv + vec2(1.0, 1.0) * uTexel).rgb;
  gl_FragColor = vec4(sum / 16.0 * uScatter, uScatter);
}`;

/**
 * Bloom, final: adds the glow to the HDR image and tone-maps it to the canvas.
 * The background and ground skip tone mapping as elsewhere (see COMPOSITE), but
 * glow spilling onto them is tone-mapped on its own, so it can't clip.
 */
const BLOOM_FINAL = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tColor;
uniform sampler2D tBloom;
uniform sampler2D tInfo;
uniform sampler2D tDepth;
uniform vec2 uBloomTexel;
uniform float uStrength;

void main() {
  float depth = texture2D(tDepth, vUv).x;
  gl_FragDepth = depth;
  vec3 color = texture2D(tColor, vUv).rgb;
  // Tent upsample of the half-resolution sum, so its texels don't show.
  vec2 o = uBloomTexel * 0.5;
  vec3 glow = (texture2D(tBloom, vUv + vec2(-o.x, -o.y)).rgb + texture2D(tBloom, vUv + vec2(o.x, -o.y)).rgb
             + texture2D(tBloom, vUv + vec2(-o.x, o.y)).rgb + texture2D(tBloom, vUv + vec2(o.x, o.y)).rgb) * 0.25;
  glow *= uStrength;
  bool passThrough = depth >= 1.0 || texture2D(tInfo, vUv).a > 0.99;
  if (passThrough) {
    gl_FragColor = vec4(glow, 1.0);
    #include <tonemapping_fragment>
    gl_FragColor.rgb += color;
  } else {
    gl_FragColor = vec4(color + glow, 1.0);
    #include <tonemapping_fragment>
  }
  #include <colorspace_fragment>
}`;
