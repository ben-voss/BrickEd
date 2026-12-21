// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * A part's own occlusion: how much of the light a point on the part's
 * surface would get is kept off by the part itself (a stud beside it, the
 * wall of a slope, the inside of a tube). It depends only on the part's
 * shape, so it is worked out once for each part, on its fine grid (FINE LDU
 * cells, studs included: see partGrid), and looked up while shading with
 * the part-space position. The sky probes (SkyProbes) see the model at
 * brick-grid cells, ten times coarser; this is the detail below them.
 *
 * For each fine cell, for each of the six axis directions (as the probes'
 * ambient cube), the cosine-weighted share of that side's hemisphere not
 * blocked within REACH LDU, each blocked ray counting by how near its hit
 * is (obscurance: Zhukov et al., "An ambient light illumination model",
 * 1998), so the occlusion fades out at REACH, where the probes take over.
 * Rays are walked through the grid's cells (fixed directions, fixed steps:
 * the same part always gives the same field); a cell inside the plastic
 * starts each ray where it leaves the plastic, so it reads as the surface
 * next to it, and blending it with the cells outside (trilinear, at the
 * surface) gives the surface's own value.
 *
 * It takes the place of screen-space ambient occlusion, which jitters
 * from frame to frame (and so has to settle) and, measured against the
 * path-traced reference, darkened far more than light really is kept out.
 */

import {
  ClampToEdgeWrapping,
  Data3DTexture,
  GLSL3,
  LinearFilter,
  Mesh,
  NearestFilter,
  OrthographicCamera,
  PlaneGeometry,
  RedFormat,
  RGBAFormat,
  ShaderMaterial,
  UnsignedByteType,
  Vector3,
  WebGL3DRenderTarget,
  type Texture,
  type WebGLRenderer,
} from "three";
import { coneDirections } from "./SkyProbes";
import { FINE, type PartGrid } from "./partGrid";

/** How far a part's own plastic keeps light off, LDU. */
export const REACH = 12;
/** Rays from each cell, spread evenly over the sphere. */
const RAYS = 48;

/** A part's occlusion field on the GPU. */
export interface PartOcclusion {
  /** Where the field is (its two textures). */
  target: WebGL3DRenderTarget;
  /** The six sides: +x, +y, +z in one texture, -x, -y, -z in the other. */
  positive: Texture;
  negative: Texture;
  /** Part-space corner of the grid, and 1 / its size (LDU). */
  origin: Vector3;
  invSize: Vector3;
  dispose(): void;
}

/** Works out parts' occlusion fields (one pass on the GPU each). */
export class PartOcclusionBaker {
  private readonly material: ShaderMaterial;
  private readonly quad: Mesh;
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  constructor() {
    this.material = new ShaderMaterial({
      glslVersion: GLSL3,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        tSolid: { value: null },
        uDims: { value: new Vector3() },
        uLayer: { value: 0 },
        uDirections: { value: coneDirections(RAYS) },
      },
      vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: BAKE,
    });
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
  }

  /** The field for a part's grid; null for a part with no plastic. */
  bake(renderer: WebGLRenderer, grid: PartGrid): PartOcclusion | null {
    const [nx, ny, nz] = grid.dims;
    if (grid.count === 0 || nx * ny * nz === 0) return null;
    const solid = new Data3DTexture(grid.solid, nx, ny, nz);
    solid.format = RedFormat;
    solid.type = UnsignedByteType;
    solid.minFilter = solid.magFilter = NearestFilter;
    solid.unpackAlignment = 1;
    solid.needsUpdate = true;
    const target = new WebGL3DRenderTarget(nx, ny, nz, {
      count: 2,
      type: UnsignedByteType,
      format: RGBAFormat,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthBuffer: false,
    });
    // Only a 3D target's first texture is made as a 3D texture: give the other its third wrap.
    for (const t of target.textures) (t as Texture & { wrapR: number }).wrapR = ClampToEdgeWrapping;

    const u = this.material.uniforms;
    u.tSolid.value = solid;
    u.uDims.value.set(nx, ny, nz);
    const previous = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      for (let z = 0; z < nz; z++) {
        u.uLayer.value = z;
        renderer.setRenderTarget(target, z);
        renderer.render(this.quad, this.camera);
      }
    } finally {
      renderer.setRenderTarget(previous);
      renderer.autoClear = autoClear;
    }
    solid.dispose();
    return {
      target,
      positive: target.textures[0],
      negative: target.textures[1],
      origin: new Vector3(...grid.origin),
      invSize: new Vector3(1 / (nx * FINE), 1 / (ny * FINE), 1 / (nz * FINE)),
      dispose: () => target.dispose(),
    };
  }

  dispose() {
    this.material.dispose();
    this.quad.geometry.dispose();
  }
}

export type PartOcclusionUniforms = ReturnType<typeof partOcclusionUniforms>;

/**
 * The uniforms of a material drawing one part with its field (none: a
 * material for everything without one: studs, transparent parts). Each part
 * has a material of its own (sharing one shader): three.js sends a
 * material's uniforms when the material changes from one draw to the next.
 */
export function partOcclusionUniforms(field: PartOcclusion | null = null) {
  return {
    tPartOccPos: { value: field?.positive ?? null },
    tPartOccNeg: { value: field?.negative ?? null },
    uPartOccOrigin: { value: field?.origin.clone() ?? new Vector3() },
    uPartOccInvSize: { value: field?.invSize.clone() ?? new Vector3(1, 1, 1) },
    uPartOcc: { value: field ? 1 : 0 },
  };
}

/**
 * partOcclusion(n): the share of light the part's own plastic lets reach
 * this point (vPartPos, part space) on a surface facing n (part space).
 */
export const PART_OCCLUSION_GLSL = /* glsl */ `
uniform highp sampler3D tPartOccPos;
uniform highp sampler3D tPartOccNeg;
uniform vec3 uPartOccOrigin;
uniform vec3 uPartOccInvSize;
uniform float uPartOcc;
float partOcclusion(vec3 n) {
  if (uPartOcc < 0.5) return 1.0;
  // Half a fine cell out: the middle of the cell next to the surface.
  vec3 uvw = (vPartPos + n * ${(FINE / 2).toFixed(1)} - uPartOccOrigin) * uPartOccInvSize;
  vec3 p = textureLod(tPartOccPos, uvw, 0.0).rgb;
  vec3 m = textureLod(tPartOccNeg, uvw, 0.0).rgb;
  vec3 side = mix(m, p, step(0.0, n));
  return dot(n * n, side);
}`;

// One fine cell (x, y, uLayer) a fragment: its six sides' open shares.
const BAKE = /* glsl */ `
precision highp float;
precision highp sampler3D;
layout(location = 0) out highp vec4 outPositive;
layout(location = 1) out highp vec4 outNegative;
uniform sampler3D tSolid;
uniform vec3 uDims;
uniform float uLayer;
uniform vec3 uDirections[${RAYS}];

bool solidAt(vec3 c) {
  if (any(lessThan(c, vec3(0.0))) || any(greaterThanEqual(c, uDims))) return false;
  // The grid holds 0 or 1: as a normalised byte, 1 / 255.
  return texelFetch(tSolid, ivec3(c), 0).r > 0.0;
}

void main() {
  vec3 p = vec3(gl_FragCoord.xy, uLayer + 0.5);  // cells
  bool inside = solidAt(p);
  const float reach = ${(REACH / FINE).toFixed(1)};  // cells
  const float stepLen = 0.5;
  vec3 side[6];
  float weight[6];
  for (int k = 0; k < 6; k++) { side[k] = vec3(0.0); weight[k] = 0.0; }
  for (int i = 0; i < ${RAYS}; i++) {
    vec3 d = uDirections[i];
    float t = stepLen;
    if (inside) {
      for (int s = 0; s < 8; s++) {
        if (!solidAt(p + d * t)) break;
        t += stepLen;
      }
    }
    float start = t;
    float open = 1.0;
    for (int s = 0; s < ${Math.ceil(REACH / FINE / 0.5)}; s++) {
      if (t - start > reach) break;
      if (solidAt(p + d * t)) {
        open = (t - start) / reach;
        break;
      }
      t += stepLen;
    }
    ivec3 k = ivec3(0, 2, 4) + ivec3(lessThan(d, vec3(0.0)));
    vec3 c = abs(d);
    for (int a = 0; a < 3; a++) {
      side[k[a]].x += open * c[a];
      weight[k[a]] += c[a];
    }
  }
  float o[6];
  for (int k = 0; k < 6; k++) o[k] = side[k].x / max(weight[k], 1e-6);
  outPositive = vec4(o[0], o[2], o[4], 1.0);
  outNegative = vec4(o[1], o[3], o[5], 1.0);
}`;
