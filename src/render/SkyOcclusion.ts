// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import {
  DataTexture,
  DepthTexture,
  DoubleSide,
  FloatType,
  Matrix4,
  MeshBasicMaterial,
  OrthographicCamera,
  Quaternion,
  RGBAFormat,
  Vector3,
  WebGLRenderTarget,
  type Scene,
  type WebGLRenderer,
} from "three";
import { bendingPass } from "./materials";

/**
 * Sky occlusion: how much of the sky the model leaves each point.
 *
 * The environment map lights every surface as if nothing stood between it
 * and the sky, and screen-space ambient occlusion only knows what the camera
 * sees: a hollow under an overhang (a brick's underside, turned up under the
 * rest of the model) got the full sky.
 *
 * When the model changes, its depth is drawn from SKY_DIRECTIONS fixed
 * directions spread evenly over the upper hemisphere: orthographic views
 * fitted to the model's bounding sphere, as tiles of one depth atlas. Every
 * frame, each pixel tests its point against all of them (skyVisibility in
 * SKY_GLSL), weighting each direction by how much light it gives the surface
 * (the cosine) and how bright that part of the sky is. The directions never
 * change, so the picture is the same every frame: nothing to average, and
 * nothing to flicker.
 *
 * While the view turns (or the model is dragged), a rough sky can stand in:
 * SKY_ROUGH directions in the first tiles, the rest weighted 0 (the shader
 * skips them), drawn in a quarter of the time. The full sky follows once
 * things stop.
 *
 * Only opaque bricks block the sky: meshes on SKY_LAYER.
 */
export class SkyOcclusion {
  private readonly atlas: WebGLRenderTarget;
  private readonly data: DataTexture;
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  // (Bent as the parts are drawn, see bend.ts.)
  private readonly material = bendingPass(new MeshBasicMaterial({ side: DoubleSide, colorWrite: false }));
  /** The full sky's directions, and the rough sky's. */
  private readonly directions = { full: skyDirections(SKY_DIRECTIONS), rough: skyDirections(SKY_ROUGH) };

  constructor() {
    const size = SKY_TILE * SKY_TILES;
    this.atlas = new WebGLRenderTarget(size, size, { depthTexture: new DepthTexture(size, size) });
    // Row 0: direction (towards the sky) and its weight; row 1: the map's right axis.
    this.data = new DataTexture(new Float32Array(SKY_DIRECTIONS * 2 * 4), SKY_DIRECTIONS, 2, RGBAFormat, FloatType);
    this.camera.layers.set(SKY_LAYER);
    this.camera.matrixAutoUpdate = false;
    skyUniforms.tSkyDepth.value = this.atlas.depthTexture;
    skyUniforms.tSkyData.value = this.data;
  }

  /**
   * Draws the model's depth from every direction, for a model within the
   * sphere `centre`, `radius` (world space). `radiance(y)` is the sky's
   * relative brightness at height y (0 = horizon, 1 = overhead). `turn`
   * turns the sky (world space), as the light is turned when it follows the
   * view: "overhead" is then wherever it turns up. `rough`: the rough sky
   * (see the class comment), for while things move.
   */
  update(
    renderer: WebGLRenderer,
    scene: Scene,
    centre: Vector3,
    radius: number,
    radiance: (y: number) => number,
    turn = new Quaternion(),
    rough = false,
  ) {
    const r = Math.max(radius, 1) * 1.02;
    const cam = this.camera;
    Object.assign(cam, { left: -r, right: r, top: r, bottom: -r, near: r, far: 3 * r, zoom: 1 });
    cam.updateProjectionMatrix();
    const u = skyUniforms;
    u.uSkyCentre.value.copy(centre);
    u.uSkyRadius.value = r;
    const texel = (2 * r) / SKY_TILE;
    u.uSkyOffset.value = 1.5 * texel + 0.25;
    u.uSkyDepthBias.value = (1.5 * texel + 0.25) / (2 * r);

    const values = this.data.image.data as Float32Array;
    const override = scene.overrideMaterial;
    const background = scene.background;
    const autoUpdate = renderer.shadowMap.autoUpdate;
    const autoClear = renderer.autoClear;
    scene.overrideMaterial = this.material;
    scene.background = null;
    renderer.shadowMap.autoUpdate = false;
    const atlas = this.atlas;
    const m = new Matrix4();
    try {
      atlas.scissorTest = false;
      atlas.viewport.set(0, 0, atlas.width, atlas.height);
      renderer.setRenderTarget(atlas);
      renderer.clear();
      renderer.autoClear = false;
      atlas.scissorTest = true;
      const directions = rough ? this.directions.rough : this.directions.full;
      // The tiles the rough sky leaves out count for nothing.
      values.fill(0, directions.length * 4, SKY_DIRECTIONS * 4);
      directions.forEach((d, i) => {
        const [dir, right, up] = [d.dir, d.right, d.up].map((v) => v.clone().applyQuaternion(turn));
        const y = d.y;
        const x0 = (i % SKY_TILES) * SKY_TILE;
        const y0 = Math.floor(i / SKY_TILES) * SKY_TILE;
        atlas.viewport.set(x0, y0, SKY_TILE, SKY_TILE);
        atlas.scissor.set(x0, y0, SKY_TILE, SKY_TILE);
        // Looking down -dir from 2r out, with exactly the axes the shader uses.
        const p = centre.clone().addScaledVector(dir, 2 * r);
        m.makeBasis(right, up, dir).setPosition(p);
        cam.matrix.copy(m);
        cam.updateMatrixWorld(true);
        renderer.setRenderTarget(atlas);
        renderer.render(scene, cam);
        values.set([dir.x, dir.y, dir.z, radiance(y)], i * 4);
        values.set([right.x, right.y, right.z, 0], (SKY_DIRECTIONS + i) * 4);
      });
    } finally {
      atlas.scissorTest = false;
      atlas.viewport.set(0, 0, atlas.width, atlas.height);
      renderer.autoClear = autoClear;
      scene.overrideMaterial = override;
      scene.background = background;
      renderer.shadowMap.autoUpdate = autoUpdate;
      renderer.setRenderTarget(null);
    }
    this.data.needsUpdate = true;
  }

  dispose() {
    this.atlas.depthTexture?.dispose();
    this.atlas.dispose();
    this.data.dispose();
    this.material.dispose();
  }
}

/** Layer of the meshes that block the sky (opaque bricks). */
export const SKY_LAYER = 5;
/** Directions the sky is seen from (the atlas holds SKY_TILES x SKY_TILES). */
const SKY_DIRECTIONS = 64;
/** Directions of the rough sky, drawn while the view turns. */
const SKY_ROUGH = 16;
const SKY_TILES = 8;
/** Each direction's depth map, texels square. */
const SKY_TILE = 512;

interface SkyDirection {
  /** Towards the sky. */
  dir: Vector3;
  /** The depth map's axes. */
  right: Vector3;
  up: Vector3;
  /** Height above the horizon (the sky's brightness depends on it). */
  y: number;
}

/** `n` directions spread over the upper hemisphere. */
function skyDirections(n: number): SkyDirection[] {
  const out: SkyDirection[] = [];
  const up0 = new Vector3();
  for (let i = 0; i < n; i++) {
    // Spherical Fibonacci over the hemisphere: even in solid angle, no two alike in height.
    const y = 1 - (i + 0.5) / n;
    const phi = i * 2.399963229728653;
    const h = Math.sqrt(1 - y * y);
    const dir = new Vector3(h * Math.cos(phi), y, h * Math.sin(phi));
    up0.set(0, y > 0.9 ? 0 : 1, y > 0.9 ? 1 : 0);
    const right = new Vector3().crossVectors(up0, dir).normalize();
    const up = new Vector3().crossVectors(dir, right);
    out.push({ dir, right, up, y });
  }
  return out;
}

/** Shared by every pass that calls skyVisibility (set by SkyOcclusion.update). */
export const skyUniforms = {
  tSkyDepth: { value: null as DepthTexture | null },
  tSkyData: { value: null as DataTexture | null },
  uSkyCentre: { value: new Vector3() },
  uSkyRadius: { value: 1 },
  uSkyOffset: { value: 1 },
  uSkyDepthBias: { value: 0.001 },
};

/**
 * skyVisibility(W, N): (visible, total) sky light at world point W with
 * world normal N; visible / total is the open share (total 0: the surface
 * faces away from the whole sky).
 */
export const SKY_GLSL = /* glsl */ `
uniform highp sampler2D tSkyDepth;
uniform highp sampler2D tSkyData;
uniform vec3 uSkyCentre;
uniform float uSkyRadius;
uniform float uSkyOffset;
uniform float uSkyDepthBias;
vec2 skyVisibility(vec3 W, vec3 N) {
  vec3 v = W + N * uSkyOffset - uSkyCentre;
  vec2 sum = vec2(0.0);
  for (int i = 0; i < ${SKY_DIRECTIONS}; i++) {
    vec4 d = texelFetch(tSkyData, ivec2(i, 0), 0);
    float share = max(dot(N, d.xyz), 0.0) * d.w;
    if (share <= 0.0) continue;
    vec3 right = texelFetch(tSkyData, ivec2(i, 1), 0).xyz;
    vec2 s = vec2(dot(v, right), dot(v, cross(d.xyz, right))) / uSkyRadius;
    float lit = 1.0;
    if (abs(s.x) < 1.0 && abs(s.y) < 1.0) {
      // Orthographic depth: 0 at the near plane (r from the centre towards the sky), 1 at the far.
      float z = (uSkyRadius - dot(v, d.xyz)) / (2.0 * uSkyRadius);
      ivec2 tile = ivec2(i % ${SKY_TILES}, i / ${SKY_TILES}) * ${SKY_TILE};
      ivec2 texel = tile + clamp(ivec2((s * 0.5 + 0.5) * ${SKY_TILE}.0), ivec2(0), ivec2(${SKY_TILE - 1}));
      float depth = texelFetch(tSkyDepth, texel, 0).x;
      // Nothing drawn there (depth 1) is open sky, even for a point beyond the far plane.
      lit = depth >= 1.0 || depth + uSkyDepthBias >= z ? 1.0 : 0.0;
    }
    sum += vec2(lit, 1.0) * share;
  }
  return sum;
}`;
