// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import {
  FloatType,
  Mesh,
  NearestFilter,
  NearestMipmapNearestFilter,
  OrthographicCamera,
  PlaneGeometry,
  RedFormat,
  ShaderMaterial,
  Texture,
  WebGLRenderTarget,
  type WebGLRenderer,
} from "three";

/**
 * A depth pyramid for tracing rays across the screen (McGuire and Mara,
 * "Efficient GPU screen-space ray tracing", 2014; Uludag, "Hi-Z screen-space
 * cone-traced reflections", GPU Pro 5): level 0 holds each pixel's distance
 * in front of the camera (-z, view space), and each level above it the
 * nearest of the 2 x 2 cells below (3 at an odd edge, so nothing is left
 * out). A ray in front of a cell's nearest surface can't hit anything in it,
 * so it skips the whole cell; it only goes down to single pixels next to
 * surfaces. Every pixel it passes is accounted for, without random steps: the
 * same ray finds the same surface every frame.
 */
export class HiZ {
  readonly target: WebGLRenderTarget;
  private readonly first: ShaderMaterial;
  private readonly down: ShaderMaterial;
  private readonly quad: Mesh;
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private levels = 1;

  constructor() {
    this.target = new WebGLRenderTarget(1, 1, {
      type: FloatType,
      format: RedFormat,
      depthBuffer: false,
      generateMipmaps: false,
      minFilter: NearestMipmapNearestFilter,
      magFilter: NearestFilter,
    });
    this.first = new ShaderMaterial({
      uniforms: { tDepth: { value: null }, uNear: { value: 1 }, uFar: { value: 1000 }, uOrtho: { value: 0 } },
      vertexShader: QUAD_VERTEX,
      fragmentShader: FIRST,
      depthTest: false,
      depthWrite: false,
    });
    this.down = new ShaderMaterial({
      uniforms: { tLevel: { value: this.target.texture } },
      vertexShader: QUAD_VERTEX,
      fragmentShader: DOWN,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.first);
    this.quad.frustumCulled = false;
  }

  get texture(): Texture {
    return this.target.texture;
  }

  /** Levels in the pyramid (level 0 is full size; the last is 1 pixel wide or high). */
  get levelCount() {
    return this.levels;
  }

  setSize(width: number, height: number) {
    this.levels = Math.floor(Math.log2(Math.max(1, Math.min(width, height)))) + 1;
    // A mip entry a level: three.js then gives each level a framebuffer to draw into.
    const t = this.target.texture;
    t.mipmaps = Array.from({ length: this.levels }, (_, l) => ({
      data: null,
      width: Math.max(1, width >> l),
      height: Math.max(1, height >> l),
    })) as unknown as typeof t.mipmaps;
    this.target.setSize(width, height);
    this.target.dispose(); // reallocated, with the new levels, the next time it is drawn into
  }

  /** Builds the pyramid from `depth` (the G-buffer's depth). */
  update(renderer: WebGLRenderer, depth: Texture, near: number, far: number, ortho: boolean) {
    const previous = renderer.getRenderTarget();
    const u = this.first.uniforms;
    u.tDepth.value = depth;
    u.uNear.value = near;
    u.uFar.value = far;
    u.uOrtho.value = ortho ? 1 : 0;
    this.quad.material = this.first;
    renderer.setRenderTarget(this.target, 0, 0);
    renderer.render(this.quad, this.camera);

    const gl = renderer.getContext() as WebGL2RenderingContext;
    const texture = (renderer.properties.get(this.target.texture) as { __webglTexture: WebGLTexture }).__webglTexture;
    this.quad.material = this.down;
    // While a level is drawn, the texture's levels are that one and the one below, with
    // no mipmap filter: only its base level (the one below) is read, so there's no
    // feedback loop, and the level drawn is in range, so it can be drawn into.
    renderer.state.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    for (let l = 1; l < this.levels; l++) {
      renderer.state.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, l - 1);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, l);
      renderer.setRenderTarget(this.target, 0, l);
      renderer.render(this.quad, this.camera);
    }
    renderer.state.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, this.levels - 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_NEAREST);
    renderer.state.unbindTexture();
    renderer.setRenderTarget(previous);
  }

  dispose() {
    this.target.dispose();
    this.first.dispose();
    this.down.dispose();
    this.quad.geometry.dispose();
  }
}

const QUAD_VERTEX = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** Level 0: each pixel's distance in front of the camera; the background far beyond everything. */
const FIRST = /* glsl */ `
#include <packing>
uniform highp sampler2D tDepth;
uniform float uNear;
uniform float uFar;
uniform float uOrtho;
void main() {
  float depth = texelFetch(tDepth, ivec2(gl_FragCoord.xy), 0).x;
  float z = uOrtho > 0.5 ? orthographicDepthToViewZ(depth, uNear, uFar) : perspectiveDepthToViewZ(depth, uNear, uFar);
  gl_FragColor = vec4(depth >= 1.0 ? 1e30 : -z);
}`;

/** Level l from level l - 1 (the texture's only readable level while this is drawn): the nearest. */
const DOWN = /* glsl */ `
uniform highp sampler2D tLevel;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  ivec2 size = textureSize(tLevel, 0);
  ivec2 dst = max(size / 2, ivec2(1));
  ivec2 s = c * 2;
  // The last cell of an odd row (or column) below takes in its third pixel.
  ivec2 extra = ivec2(c.x == dst.x - 1 && (size.x & 1) == 1 ? 2 : 1, c.y == dst.y - 1 && (size.y & 1) == 1 ? 2 : 1);
  ivec2 hi = min(s + extra, size - 1);
  float d = 1e30;
  for (int y = s.y; y <= hi.y; y++)
    for (int x = s.x; x <= hi.x; x++)
      d = min(d, texelFetch(tLevel, ivec2(x, y), 0).r);
  gl_FragColor = vec4(d);
}`;

/**
 * hiZTrace: a ray across the screen, against the pyramid (tHiZ). Needs
 * uProj, uNear and uResolution, and bool hiZSolid(vec3 P): whether a point
 * (view space) behind the visible surface is inside it. All view space.
 */
export const HIZ_TRACE_GLSL = /* glsl */ `
uniform highp sampler2D tHiZ;
uniform int uHiZLevels;

#define HIZ_MISS 0
#define HIZ_HIT 1
#define HIZ_UNSURE 2
#define HIZ_ITERATIONS 96

// Traces from P0 along R (unit) for up to maxT: HIZ_HIT with the surface
// hit (its pixel, and the distance along the ray); HIZ_MISS if the ray runs
// its length on screen in front of everything (nothing is in its way);
// HIZ_UNSURE if the screen can't tell: it leaves the screen, passes behind
// a surface (what is there is hidden), or runs out of steps. A ray up to 'skin' behind a surface hits it; further
// behind, up to 'thickness', only if hiZSolid says it is inside; further
// still, it passes behind. Only where the ray reaches the surface's depth,
// though: one that comes into a pixel already well behind it has slipped in
// past an edge, beneath what is seen there, and passes behind it.
int hiZTrace(vec3 P0, vec3 R, float maxT, float skin, float thickness, out ivec2 hitPixel, out float hitT) {
  hitPixel = ivec2(0);
  hitT = 0.0;
  // Not past the near plane.
  float len = R.z > 0.0 ? min(maxT, (-uNear * 1.001 - P0.z) / R.z) : maxT;
  if (len <= 0.0) return HIZ_UNSURE;
  vec3 P1 = P0 + R * len;
  vec4 H0 = uProj * vec4(P0, 1.0);
  vec4 H1 = uProj * vec4(P1, 1.0);
  float k0 = 1.0 / H0.w;
  float k1 = 1.0 / H1.w;
  // Linear on screen: Q = P / w and k = 1 / w (perspective-correct).
  float qz0 = P0.z * k0;
  float qz1 = P1.z * k1;
  vec2 S0 = (H0.xy * k0 * 0.5 + 0.5) * uResolution;
  vec2 S1 = (H1.xy * k1 * 0.5 + 0.5) * uResolution;
  vec2 D = S1 - S0;
  if (dot(D, D) < 1e-4) return HIZ_UNSURE; // along the line of sight: no pixels to cross
  // Where the line leaves the screen.
  vec2 edge = vec2(D.x > 0.0 ? (uResolution.x - S0.x) / D.x : D.x < 0.0 ? -S0.x / D.x : 1e9,
                   D.y > 0.0 ? (uResolution.y - S0.y) / D.y : D.y < 0.0 ? -S0.y / D.y : 1e9);
  float sEnd = min(1.0, min(edge.x, edge.y));
  vec2 inv = vec2(D.x != 0.0 ? 1.0 / D.x : 1e9, D.y != 0.0 ? 1.0 / D.y : 1e9);
  float nudge = 0.01 / length(D); // a hundredth of a pixel
  ivec2 top = textureSize(tHiZ, 0);

  // Out of the starting pixel first.
  vec2 cell = floor(S0);
  vec2 exitAt = vec2(D.x > 0.0 ? cell.x + 1.0 : cell.x, D.y > 0.0 ? cell.y + 1.0 : cell.y);
  vec2 sAxis = vec2(D.x != 0.0 ? (exitAt.x - S0.x) * inv.x : 1e9, D.y != 0.0 ? (exitAt.y - S0.y) * inv.y : 1e9);
  float s = min(sAxis.x, sAxis.y) + nudge;
  int level = 0;
  bool behind = false;
  for (int i = 0; i < HIZ_ITERATIONS; i++) {
    if (s >= sEnd) return behind || sEnd < 1.0 ? HIZ_UNSURE : HIZ_MISS;
    vec2 p = S0 + D * s;
    ivec2 dims = textureSize(tHiZ, level);
    float size = exp2(float(level));
    ivec2 c = min(ivec2(floor(p / size)), dims - 1);
    // The cell's bounds (the last cell in a row reaches the screen's edge).
    vec2 lo = vec2(c) * size;
    vec2 hi = vec2(c.x == dims.x - 1 ? float(top.x) : (float(c.x) + 1.0) * size,
                   c.y == dims.y - 1 ? float(top.y) : (float(c.y) + 1.0) * size);
    vec2 bound = vec2(D.x > 0.0 ? hi.x : lo.x, D.y > 0.0 ? hi.y : lo.y);
    vec2 sb = vec2(D.x != 0.0 ? (bound.x - S0.x) * inv.x : 1e9, D.y != 0.0 ? (bound.y - S0.y) * inv.y : 1e9);
    float sExit = min(min(sb.x, sb.y), sEnd);
    // The ray's distance in front of the camera where it enters and leaves the cell.
    float dIn = -(qz0 + (qz1 - qz0) * s) / (k0 + (k1 - k0) * s);
    float dOut = -(qz0 + (qz1 - qz0) * sExit) / (k0 + (k1 - k0) * sExit);
    float near = min(dIn, dOut);
    float far = max(dIn, dOut);
    float surface = texelFetch(tHiZ, c, level).r;
    if (far < surface) {
      // In front of everything in the cell: past it, and take bigger cells.
      s = sExit + nudge;
      level = min(level + 1, uHiZLevels - 1);
      continue;
    }
    if (level > 0) {
      level--;
      continue;
    }
    bool inside = near <= surface + skin;
    if (!inside && near <= surface + thickness) {
      float sMid = 0.5 * (s + sExit);
      inside = hiZSolid(mix(P0 * k0, P1 * k1, sMid) / (k0 + (k1 - k0) * sMid));
    }
    // Come in from the side, more than a slanted surface's depth changes over a few
    // pixels (4 pixels' width) behind it: past an edge, beneath it. Taken as a hit, the
    // rays off a face beside a thin curved part alternated, pixel by pixel, between
    // meeting it and not, in stripes.
    float pixel = (uProj[3][3] > 0.5 ? 1.0 : surface) * 2.0 / (uProj[1][1] * uResolution.y);
    if (inside && dIn > surface + 4.0 * pixel) inside = false;
    if (inside) {
      // Where along the ray it reaches the surface's depth (within this pixel).
      float sHit = (-qz0 - surface * k0) / ((qz1 - qz0) + surface * (k1 - k0));
      sHit = clamp(sHit, s, sExit);
      if (dIn >= surface) sHit = s;
      float k = k0 + (k1 - k0) * sHit;
      // t along the ray: from view-space z, or (side-on) from x and y.
      vec3 Q = mix(P0 * k0, P1 * k1, sHit);
      vec3 P = Q / k;
      hitPixel = c;
      hitT = length(P - P0);
      return HIZ_HIT;
    }
    // Behind the surface by more than its depth: it passes behind.
    behind = true;
    s = sExit + nudge;
  }
  return HIZ_UNSURE;
}`;
