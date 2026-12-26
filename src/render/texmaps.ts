// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import {
  DataArrayTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
  type MeshStandardMaterial,
} from "three";
import { TEXMAP_SIZE, type LodData, type PartGeometryData, type PartsResult } from "@core/types";

/**
 * The texmap images (LDraw's !TEXMAP) of every part drawn, as the layers of
 * one array texture shared by every view and every brick material: an image
 * is one layer, by name, whichever geometry worker met it, stretched to
 * TEXMAP_SIZE square (texmaps cover their image 0 to 1, whatever its shape).
 * A layer stays clear (transparent: the part's colour shows) until its image
 * comes, and if it never does.
 */

const LAYER_BYTES = TEXMAP_SIZE * TEXMAP_SIZE * 4;

const layers = new Map<string, number>();
/** Every layer's pixels (the texture is made from them again when it grows). */
let pixels = new Uint8Array(4);

function makeTexture(data: Uint8Array, size: number, depth: number): DataArrayTexture {
  const t = new DataArrayTexture(data, size, size, depth);
  t.format = RGBAFormat;
  t.type = UnsignedByteType;
  t.colorSpace = SRGBColorSpace;
  t.minFilter = size > 1 ? LinearMipmapLinearFilter : LinearFilter;
  t.magFilter = LinearFilter;
  t.generateMipmaps = size > 1;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** For the brick materials (see injectBrick): the images, one a layer. Until there is one, a single clear pixel. */
export const texmapUniforms = { uTexmaps: { value: makeTexture(pixels, 1, 1) } };

/**
 * Fragment shader code for texmaps: the image over the part's colour, by its alpha
 * (premultiplied), where it covers the point (u and v 0 to 1). Sampled with
 * the gradients taken outside the branch, which a textured triangle beside an
 * untextured one would make undefined.
 */
export const TEXMAP_GLSL = /* glsl */ `
uniform highp sampler2DArray uTexmaps;
varying vec3 vTex;
// How much of the point the image covers (its alpha): on transparent plastic, ink is opaque.
float texmapInk = 0.0;
vec3 texmapped(vec3 base) {
  vec2 dx = dFdx(vTex.xy), dy = dFdy(vTex.xy);
  float layer = abs(vTex.z);
  if (layer < 0.5) return base;
  // Negative: the image goes all the way round, and repeats across (u).
  vec2 uv = vec2(vTex.z < 0.0 ? fract(vTex.x) : vTex.x, vTex.y);
  vec2 inside = step(vec2(0.0), uv) * step(uv, vec2(1.0));
  vec4 t = textureGrad(uTexmaps, vec3(clamp(uv, 0.0, 1.0), floor(layer - 0.5)), dx, dy) * (inside.x * inside.y);
  texmapInk = t.a;
  return base * (1.0 - t.a) + t.rgb;
}`;

/**
 * Texmaps on a plain material with vertex colours (a part's preview, see
 * PartStage): the geometry's vtex (see MeshData.texcoords) laid over its
 * colour. (The brick materials do it themselves: see injectBrick.)
 */
export function withTexmaps<T extends MeshStandardMaterial>(material: T): T {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, texmapUniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 vtex;\nvarying vec3 vTex;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvTex = vtex;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${TEXMAP_GLSL}`)
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb = texmapped(diffuseColor.rgb);");
  };
  (material as unknown as { defaultAttributeValues: Record<string, number[]> }).defaultAttributeValues = { vtex: [0, 0, 0] };
  material.customProgramCacheKey = () => "texmapped";
  return material;
}

/** The layer an image goes in, kept for it from the first time it is asked for. */
export function layerOf(name: string): number {
  let layer = layers.get(name);
  if (layer !== undefined) return layer;
  layer = layers.size;
  layers.set(name, layer);
  const old = texmapUniforms.uTexmaps.value;
  if (old.image.width !== TEXMAP_SIZE || layer >= old.image.depth) {
    // Grow (doubling), keeping the images there are.
    const depth = old.image.width !== TEXMAP_SIZE ? 1 : old.image.depth * 2;
    const grown = new Uint8Array(depth * LAYER_BYTES);
    if (old.image.width === TEXMAP_SIZE) grown.set(pixels);
    pixels = grown;
    const t = makeTexture(pixels, TEXMAP_SIZE, depth);
    // (Uploaded a layer at a time from now on: those with images now, and each new one as it comes.)
    for (let l = 0; l < layer; l++) t.addLayerUpdate(l);
    texmapUniforms.uTexmaps.value = t;
    old.dispose();
  }
  return layer;
}

/** A layer's pixels (TEXMAP_SIZE square RGBA, as PartsResult.images has them), or null for none. */
export function layerPixels(layer: number): Uint8Array | null {
  if (layer < 0 || layer >= layers.size || pixels.length < (layer + 1) * LAYER_BYTES) return null;
  return pixels.subarray(layer * LAYER_BYTES, (layer + 1) * LAYER_BYTES);
}

/** Puts an image (TEXMAP_SIZE square RGBA, see PartsResult.images) in its layer. */
function setImage(name: string, data: Uint8Array) {
  const layer = layerOf(name);
  if (data.length !== LAYER_BYTES) return;
  pixels.set(data, layer * LAYER_BYTES);
  const t = texmapUniforms.uTexmaps.value;
  t.addLayerUpdate(layer);
  t.needsUpdate = true;
}

/**
 * Takes a geometry worker's result in: its images into their layers, and
 * its texture coordinates' image indices (the worker's) turned into layers.
 */
export function takeImages(result: PartsResult) {
  if (!result.images.length) return;
  const toLayer = result.images.map((im) => {
    if (im.data) setImage(im.name, im.data);
    return layerOf(im.name);
  });
  const remap = (l: LodData | null) => {
    const t = l?.texcoords;
    if (!t) return;
    // (Negative for an image that repeats across: see MeshData.texcoords.)
    for (let i = 2; i < t.length; i += 3) if (t[i] !== 0) t[i] = Math.sign(t[i]) * ((toLayer[Math.abs(t[i]) - 1] ?? -1) + 1);
  };
  const all: PartGeometryData[] = [...result.parts, ...result.studKinds.map((k) => k.data)];
  for (const p of all) for (const l of [p, p.lod1, p.lod2, p.logo]) remap(l);
}
