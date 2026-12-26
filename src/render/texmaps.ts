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
import { TEXMAP_SIZE, TEXMAP_SIZES, type LodData, type PartGeometryData, type PartsResult } from "@core/types";

/**
 * The texmap images (LDraw's !TEXMAP) of every part drawn, as the layers of
 * array textures shared by every view and every brick material, one texture
 * for each of TEXMAP_SIZES: an image is one layer of the one for its size,
 * by name, whichever geometry worker met it (texmaps cover their image 0 to
 * 1, whatever its shape). A layer stays clear (transparent: the part's
 * colour shows) until its image comes, and if it never does.
 *
 * An image's layer is known by an id, as texture coordinates carry it (see
 * MeshData.texcoords): its texture's index times LAYERS_APART, plus its layer.
 *
 * Layers are counted: what keeps geometry that uses one (a Viewer, the part
 * preview's models) holds it while it does (holdLayers, releaseLayers). A
 * layer no one holds is cleared and freed for the next image, and once most
 * of a texture is free it shrinks. An image needed again after it was
 * freed is asked for again from the worker (see takeImages).
 */

/** Ids of two textures' layers are this far apart (more layers than a texture has). */
export const LAYERS_APART = 4096;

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

/** The images of one size: its texture, every layer's pixels, and each layer's image (null: free) and holds. */
interface Shelf {
  size: number;
  bytes: number;
  uniform: { value: DataArrayTexture };
  /** Every layer's pixels (the texture is made from them again when it grows or shrinks). */
  pixels: Uint8Array;
  names: (string | null)[];
  refs: number[];
  free: number[];
}

const shelves: Shelf[] = TEXMAP_SIZES.map((size) => ({
  size,
  bytes: size * size * 4,
  // Until there is an image, a single clear pixel.
  uniform: { value: makeTexture(new Uint8Array(4), 1, 1) },
  pixels: new Uint8Array(4),
  names: [],
  refs: [],
  free: [],
}));

/** Each image's id, by name. */
const ids = new Map<string, number>();

const shelfOf = (id: number) => shelves[Math.floor(id / LAYERS_APART)];

/** For the brick materials (see injectBrick): the images, one a layer, a texture for each size (smallest first). */
export const texmapUniforms = { uTexmaps: shelves[0].uniform, uTexmapsLarge: shelves[1].uniform };

/**
 * Fragment shader code for texmaps: the image over the part's colour, by its alpha
 * (premultiplied), where it covers the point (u and v 0 to 1). Sampled with
 * the gradients taken outside the branch, which a textured triangle beside an
 * untextured one would make undefined.
 */
export const TEXMAP_GLSL = /* glsl */ `
uniform highp sampler2DArray uTexmaps;
uniform highp sampler2DArray uTexmapsLarge;
varying vec3 vTex;
// How much of the point the image covers (its alpha): on transparent plastic, ink is opaque.
float texmapInk = 0.0;
vec3 texmapped(vec3 base) {
  vec2 dx = dFdx(vTex.xy), dy = dFdy(vTex.xy);
  float id = abs(vTex.z) - 1.0;
  if (id < -0.5) return base;
  // Negative: the image goes all the way round, and repeats across (u).
  vec2 uv = vec2(vTex.z < 0.0 ? fract(vTex.x) : vTex.x, vTex.y);
  vec2 inside = step(vec2(0.0), uv) * step(uv, vec2(1.0));
  // Which texture (its size), and its layer: see LAYERS_APART.
  float shelf = floor((id + 0.5) / ${LAYERS_APART.toFixed(1)});
  vec3 at = vec3(clamp(uv, 0.0, 1.0), floor(id - shelf * ${LAYERS_APART.toFixed(1)} + 0.5));
  vec4 t = (shelf < 0.5 ? textureGrad(uTexmaps, at, dx, dy) : textureGrad(uTexmapsLarge, at, dx, dy)) * (inside.x * inside.y);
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

/** A shelf's texture `depth` layers deep (0: the placeholder, a single clear pixel), keeping the images that fit. */
function resize(shelf: Shelf, depth: number) {
  const old = shelf.uniform.value;
  if (depth === 0) {
    shelf.pixels = new Uint8Array(4);
    shelf.uniform.value = makeTexture(shelf.pixels, 1, 1);
  } else {
    const sized = new Uint8Array(depth * shelf.bytes);
    if (old.image.width === shelf.size) sized.set(shelf.pixels.subarray(0, Math.min(shelf.pixels.length, sized.length)));
    shelf.pixels = sized;
    const t = makeTexture(sized, shelf.size, depth);
    // (Uploaded a layer at a time: those with images now, and each new one as it comes.)
    for (let l = 0; l < Math.min(shelf.names.length, depth); l++) if (shelf.names[l] !== null) t.addLayerUpdate(l);
    shelf.uniform.value = t;
  }
  old.dispose();
}

/** How many layers a shelf's texture has (0 for the placeholder). */
const depthOf = (shelf: Shelf) => {
  const t = shelf.uniform.value;
  return t.image.width === shelf.size ? t.image.depth : 0;
};

/**
 * The id of the layer an image goes in (see the top), on the shelf for its
 * `size` (one of TEXMAP_SIZES): its own while anything holds it (or until
 * takeImages' hold ends), else a free one.
 */
export function layerOf(name: string, size: number = TEXMAP_SIZE): number {
  const had = ids.get(name);
  if (had !== undefined) return had;
  const s = shelves.findIndex((sh) => size <= sh.size);
  const shelf = shelves[s < 0 ? shelves.length - 1 : s];
  shelf.free.sort((a, b) => b - a);
  const layer = shelf.free.length ? shelf.free.pop()! : shelf.names.length;
  shelf.names[layer] = name;
  shelf.refs[layer] = 0;
  const id = shelves.indexOf(shelf) * LAYERS_APART + layer;
  ids.set(name, id);
  if (layer >= depthOf(shelf)) {
    // Grow (doubling), keeping the images there are.
    let depth = Math.max(1, depthOf(shelf));
    while (depth <= layer) depth *= 2;
    resize(shelf, depth);
  }
  return id;
}

/** Layer ids used (once each) by a part's geometry, at every level of detail. */
export function layersOfPart(p: PartGeometryData): number[] {
  const out = new Set<number>();
  for (const l of [p, p.lod1, p.lod2, p.logo]) {
    const t = l?.texcoords;
    if (t) for (let i = 2; i < t.length; i += 3) if (t[i] !== 0) out.add(Math.abs(t[i]) - 1);
  }
  return [...out];
}

/** Holds layers (by id, see the top): each is kept for its image until released as many times. */
export function holdLayers(held: Iterable<number>) {
  for (const id of held) {
    const shelf = shelfOf(id);
    const l = id % LAYERS_APART;
    if (shelf?.names[l] != null) shelf.refs[l]++;
  }
}

/** Releases layers held (see holdLayers): one held no more is freed, and a texture shrinks once most is free. */
export function releaseLayers(held: Iterable<number>) {
  const changed = new Set<Shelf>();
  for (const id of held) {
    const shelf = shelfOf(id);
    const l = id % LAYERS_APART;
    if (!shelf || shelf.names[l] == null || --shelf.refs[l] > 0) continue;
    ids.delete(shelf.names[l]!);
    shelf.names[l] = null;
    shelf.free.push(l);
    changed.add(shelf);
    // (Cleared, so the next image to take it shows nothing of this one while it comes.)
    if (l < depthOf(shelf)) {
      shelf.pixels.fill(0, l * shelf.bytes, (l + 1) * shelf.bytes);
      const t = shelf.uniform.value;
      t.addLayerUpdate(l);
      t.needsUpdate = true;
    }
  }
  for (const shelf of changed) {
    const { names, refs } = shelf;
    while (names.length && names[names.length - 1] === null) {
      names.pop();
      refs.pop();
    }
    shelf.free = shelf.free.filter((l) => l < names.length);
    // Halved while a quarter or less is used (not at half, so a layer coming and going doesn't resize it each time).
    let depth = depthOf(shelf);
    if (names.length === 0) depth = 0;
    else while (depth > 1 && names.length <= depth / 4) depth /= 2;
    if (depth !== depthOf(shelf)) resize(shelf, depth);
  }
}

/** The layers in use, by id, with their size and how many hold each (for tests and diagnostics). */
export function texmapLayers(): { name: string; layer: number; size: number; refs: number }[] {
  return shelves.flatMap((shelf, s) =>
    shelf.names.flatMap((name, l) => (name === null ? [] : [{ name, layer: s * LAYERS_APART + l, size: shelf.size, refs: shelf.refs[l] }])),
  );
}

/** A layer's pixels (`size` square RGBA, as PartsResult.images has them), by id, or null for none. */
export function layerPixels(id: number): { pixels: Uint8Array; size: number } | null {
  const shelf = shelfOf(id);
  const l = id % LAYERS_APART;
  if (!shelf || id < 0 || shelf.names[l] == null || l >= depthOf(shelf)) return null;
  return { pixels: shelf.pixels.subarray(l * shelf.bytes, (l + 1) * shelf.bytes), size: shelf.size };
}

/** Puts an image (square RGBA, see PartsResult.images) in its layer, if it still has one (of its size). */
function setImage(name: string, data: Uint8Array) {
  const id = ids.get(name);
  if (id === undefined) return;
  const shelf = shelfOf(id);
  const l = id % LAYERS_APART;
  if (data.length !== shelf.bytes) return;
  shelf.pixels.set(data, l * shelf.bytes);
  const t = shelf.uniform.value;
  t.addLayerUpdate(l);
  t.needsUpdate = true;
}

/** Images asked for again (see takeImages), as they come: each into its layer, if it still has one. */
export function fillImages(images: PartsResult["images"]) {
  for (const im of images) if (im.data) setImage(im.name, im.data);
}

/** An image's size: as given, else from its pixels, else the largest. */
const sizeOf = (im: PartsResult["images"][number]) => im.size ?? (im.data ? Math.sqrt(im.data.length / 4) : TEXMAP_SIZE);

/**
 * Takes a geometry worker's result in: the images its geometry uses into
 * their layers, and its texture coordinates' image indices (the worker's)
 * turned into layer ids. Those layers are held until the caller has had the
 * result (a task later), so they last until whatever keeps the geometry holds
 * them. An image given without its pixels (the worker sent them before, and
 * its layer has been freed since) is asked for again: `refetch`.
 */
export function takeImages(result: PartsResult, refetch: (names: string[]) => void = () => {}) {
  if (!result.images.length) return;
  const all: PartGeometryData[] = [...result.parts, ...result.studKinds.map((k) => k.data)];
  // (The result lists every image its worker has met: only those its geometry uses are taken.)
  const used = new Set<number>();
  for (const p of all) for (const l of layersOfPart(p)) used.add(l);
  const toLayer = new Map<number, number>();
  const again: string[] = [];
  for (const k of used) {
    const im = result.images[k];
    if (!im) continue;
    const had = ids.has(im.name);
    toLayer.set(k, layerOf(im.name, sizeOf(im)));
    if (im.data) setImage(im.name, im.data);
    else if (im.data === undefined && !had) again.push(im.name);
  }
  const remap = (l: LodData | null) => {
    const t = l?.texcoords;
    if (!t) return;
    // (Negative for an image that repeats across: see MeshData.texcoords.)
    for (let i = 2; i < t.length; i += 3) if (t[i] !== 0) t[i] = Math.sign(t[i]) * ((toLayer.get(Math.abs(t[i]) - 1) ?? -1) + 1);
  };
  for (const p of all) for (const l of [p, p.lod1, p.lod2, p.logo]) remap(l);
  const held = [...toLayer.values()];
  holdLayers(held);
  setTimeout(() => releaseLayers(held), 0);
  if (again.length) refetch(again);
}
