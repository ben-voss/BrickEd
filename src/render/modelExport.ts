// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import {
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  DataTexture,
  DoubleSide,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix3,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  Vector3,
  type Material,
} from "three";
import { finishOf } from "@core/ldraw/colors";
import { toColumnMajor } from "@core/ldraw/matrix";
import type { Mat } from "@core/document/Document";
import type { ColorDef } from "@core/types";
import type { PartModel } from "./parts/PartModels";

/**
 * 3D export: the model as drawn (each copy a part in its colour), for other
 * programs. glTF keeps each part's geometry once and places copies as
 * nodes; OBJ has no instancing, so every copy is written out.
 *
 * LDraw is -Y up in LDU (0.4 mm); glTF is +Y up in metres. Both formats get
 * the model turned upright (half a turn about X) and in metres, so it
 * arrives the right way up and at its real size.
 *
 * Both also get the texmaps' images. Neither format's material can lay an
 * image over its colour by the image's alpha, as the brick shader does, so
 * each image is baked onto each colour it is on (see bakeTexmap). glTF keeps
 * them inside; OBJ's go beside it as PNGs its MTL names.
 */

/** Metres per LDU. */
export const METRES_PER_LDU = 0.0004;

/** One copy to export: a library part (normalised name), its resolved colour and LDraw matrix. */
export interface ExportPlacement {
  part: string;
  color: number;
  m: Mat;
  /** The part it is drawn from, if not `part` (one with a model's texmap laid on it: see FlatPlacement.drawn). */
  drawn?: string;
}

/** What the export needs to know about parts and colours. */
export interface ExportSource {
  placements: readonly ExportPlacement[];
  /** The part's full model (mesh and studs, in part space); undefined if it has none. */
  model(part: string): PartModel | undefined;
  /** "3001 Brick  2 x  4": the name to give its meshes. */
  label(part: string): string;
  colour(code: number): ColorDef | undefined;
  /**
   * A texmap image's pixels, by its layer (see PartModel.texcoords): `size`
   * square RGBA, premultiplied by alpha in linear light and stored as sRGB
   * (see PartsResult.images). None: images left out.
   */
  image?(layer: number): { pixels: Uint8Array; size: number } | null;
}

/** LDraw space to the exported space: upright, in metres. */
export const ldrawToExport = () =>
  new Matrix4().makeRotationX(Math.PI).multiply(new Matrix4().makeScale(METRES_PER_LDU, METRES_PER_LDU, METRES_PER_LDU));

/**
 * A part's triangles grouped by colour: `null` is the copy's own colour
 * (LDraw 16), anything else a colour fixed in the part (rgba, linear). With
 * `images`, by texmap image too: `layer` its layer + 1 (negative for one that
 * repeats across), 0 for none.
 */
interface ColourGroups {
  /** Triangle indices, regrouped so each colour's triangles are contiguous. */
  indices: Uint32Array;
  /** Per regrouped triangle, 1 if it may face either way (see PartModel.twoSided). */
  twoSided: Uint8Array;
  groups: { start: number; count: number; colour: [number, number, number, number] | null; layer: number }[];
}

function colourGroups(model: PartModel, images = false): ColourGroups {
  const byKey = new Map<string, { colour: [number, number, number, number] | null; layer: number; tris: number[] }>();
  const c = model.colours;
  const ix = model.indices;
  const tex = images ? model.texcoords : undefined;
  for (let t = 0; t < ix.length; t += 3) {
    // A triangle's colour is its first vertex's (vertices aren't shared across colours), and so is its image.
    const v = ix[t] * 4;
    const own = c[v + 3] < 0;
    const layer = tex ? tex[ix[t] * 3 + 2] : 0;
    const key = `${own ? "own" : `${c[v]},${c[v + 1]},${c[v + 2]},${c[v + 3]}`} ${layer}`;
    let g = byKey.get(key);
    if (!g) byKey.set(key, (g = { colour: own ? null : [c[v], c[v + 1], c[v + 2], c[v + 3]], layer, tris: [] }));
    g.tris.push(t);
  }
  const indices = new Uint32Array(ix.length);
  const twoSided = new Uint8Array(ix.length / 3);
  const groups: ColourGroups["groups"] = [];
  let o = 0;
  for (const g of byKey.values()) {
    const start = o;
    for (const t of g.tris) {
      if (model.twoSided?.[t / 3]) twoSided[o / 3] = 1;
      indices[o++] = ix[t];
      indices[o++] = ix[t + 1];
      indices[o++] = ix[t + 2];
    }
    groups.push({ start, count: o - start, colour: g.colour, layer: g.layer });
  }
  return { indices, twoSided, groups };
}

/** An LDraw colour as a PBR material (linear colour, finish, transparency). */
function colourMaterial(name: string, rgb: readonly number[], alpha: number, finish: [number, number]): MeshStandardMaterial {
  // Two-sided, as drawn: not every part's winding is known (BFC), so some faces face inwards.
  const m = new MeshStandardMaterial({ name, metalness: finish[0], roughness: finish[1], side: DoubleSide });
  m.color.setRGB(rgb[0], rgb[1], rgb[2]); // linear, as glTF wants
  if (alpha < 1) {
    m.transparent = true;
    m.opacity = alpha;
    m.depthWrite = false;
  }
  return m;
}

/** The size a texmap's image is baked at for export (the smaller texmap size: plenty for a print). */
const BAKE_SIZE = 512;

const srgbToLinear = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

/** Image coordinates into a baked image's (see bakeTexmap): its inside, within the border. */
const toBaked = (t: number) => (t * BAKE_SIZE + 1) / (BAKE_SIZE + 2);

/**
 * A texmap's image over a colour (linear rgb), as one opaque sRGB image:
 * BAKE_SIZE square, inside a border of the colour one pixel wide, so beyond
 * the image (clamped to its edge) the colour shows, as it does drawn. One
 * that repeats across (`wraps`) has the border above and below only.
 */
export function bakeTexmap(
  image: { pixels: Uint8Array; size: number },
  rgb: readonly number[],
  wraps: boolean,
): { data: Uint8Array; width: number; height: number } {
  const { pixels, size } = image;
  const width = wraps ? BAKE_SIZE : BAKE_SIZE + 2;
  const height = BAKE_SIZE + 2;
  const data = new Uint8Array(width * height * 4);
  const ox = wraps ? 0 : 1;
  // (Images are at least BAKE_SIZE: each baked pixel is a k x k of the image's.)
  const k = Math.max(1, Math.round(size / BAKE_SIZE));
  const toSrgb8 = (l: number) => Math.round(255 * Math.min(1, toSrgb(l)));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const ix = x - ox,
        iy = y - 1;
      // (Each baked pixel the average of the k x k it covers, premultiplied and linear.)
      const sum = [0, 0, 0, 0];
      if (ix >= 0 && ix < BAKE_SIZE && iy >= 0 && iy < BAKE_SIZE)
        for (let dy = 0; dy < k; dy++)
          for (let dx = 0; dx < k; dx++) {
            const p = ((iy * k + dy) * size + ix * k + dx) * 4;
            for (let c = 0; c < 3; c++) sum[c] += srgbToLinear[pixels[p + c]];
            sum[3] += pixels[p + 3] / 255;
          }
      const a = sum[3] / (k * k);
      for (let c = 0; c < 3; c++) data[o + c] = toSrgb8(sum[c] / (k * k) + rgb[c] * (1 - a));
      data[o + 3] = 255;
    }
  return { data, width, height };
}

const colourName = (c: ColorDef) => c.name.replace(/_/g, " ");
const fixedKey = (rgba: readonly number[]) => rgba.map((v) => Math.round(v * 1000)).join("_");

/**
 * The model as a three.js scene for GLTFExporter: one geometry per part
 * (with a group per colour), one material per colour, and one mesh per copy
 * sharing them, under a root that turns LDraw space into glTF's.
 */
export function exportScene(source: ExportSource, name: string): Group {
  const root = new Group();
  root.name = name;
  root.matrixAutoUpdate = false;
  root.matrix.copy(ldrawToExport());

  const geometries = new Map<string, { geometry: BufferGeometry; groups: ColourGroups["groups"] } | null>();
  const materials = new Map<string, Material>();
  const ownMaterial = (code: number) => {
    const key = `ldraw ${code}`;
    let m = materials.get(key);
    if (!m) {
      const c = source.colour(code);
      m = c ? colourMaterial(colourName(c), c.rgb, c.alpha, finishOf(c)) : colourMaterial(`Colour ${code}`, [0.5, 0.5, 0.5], 1, [0, 0.28]);
      materials.set(key, m);
    }
    return m;
  };
  const fixedMaterial = (rgba: readonly number[]) => {
    const key = `fixed ${fixedKey(rgba)}`;
    let m = materials.get(key);
    if (!m) materials.set(key, (m = colourMaterial(`Fixed ${fixedKey(rgba)}`, rgba, rgba[3], rgba[3] < 1 ? [0, 0.06] : [0, 0.28])));
    return m;
  };

  // An image baked onto a colour: by the colour's material's key and the image's layer.
  const textured = (key: string, base: MeshStandardMaterial, rgb: readonly number[], layer: number) => {
    const name = `${key} image ${layer}`;
    let m = materials.get(name);
    if (m) return m;
    const pixels = source.image?.(Math.abs(layer) - 1);
    if (!pixels) return base;
    const wraps = layer < 0;
    const { data, width, height } = bakeTexmap(pixels, rgb, wraps);
    const map = new DataTexture(data, width, height);
    map.colorSpace = SRGBColorSpace;
    map.wrapS = wraps ? RepeatWrapping : ClampToEdgeWrapping;
    map.wrapT = ClampToEdgeWrapping;
    map.magFilter = LinearFilter;
    map.minFilter = LinearMipmapLinearFilter;
    map.needsUpdate = true;
    const t = base.clone();
    t.name = `${base.name} printed`;
    t.color.setRGB(1, 1, 1);
    t.map = map;
    materials.set(name, (m = t));
    return m;
  };

  const matrix = new Float32Array(16);
  for (const p of source.placements) {
    const drawn = p.drawn ?? p.part;
    let g = geometries.get(drawn);
    if (g === undefined) {
      const model = source.model(drawn);
      if (model && model.indices.length) {
        const { indices, groups } = colourGroups(model, !!source.image);
        const geometry = new BufferGeometry();
        geometry.name = source.label(p.part);
        geometry.setAttribute("position", new BufferAttribute(model.positions, 3));
        geometry.setAttribute("normal", new BufferAttribute(model.normals, 3));
        if (source.image && model.texcoords && groups.some((gr) => gr.layer !== 0)) {
          const t = model.texcoords;
          const uv = new Float32Array((t.length / 3) * 2);
          for (let v = 0; v < uv.length / 2; v++) {
            // (Into the baked image's inside; one that repeats across has no border there.)
            uv[v * 2] = t[v * 3 + 2] < 0 ? t[v * 3] : toBaked(t[v * 3]);
            uv[v * 2 + 1] = toBaked(t[v * 3 + 1]);
          }
          geometry.setAttribute("uv", new BufferAttribute(uv, 2));
        }
        geometry.setIndex(new BufferAttribute(indices, 1));
        for (const [i, gr] of groups.entries()) geometry.addGroup(gr.start, gr.count, i);
        g = { geometry, groups };
      } else g = null;
      geometries.set(drawn, g);
    }
    if (!g) continue;
    const c0 = source.colour(p.color);
    const mats = g.groups.map((gr) => {
      const base = (gr.colour ? fixedMaterial(gr.colour) : ownMaterial(p.color)) as MeshStandardMaterial;
      if (!gr.layer) return base;
      const rgb = gr.colour ?? c0?.rgb ?? [0.5, 0.5, 0.5];
      return textured(gr.colour ? `fixed ${fixedKey(gr.colour)}` : `ldraw ${p.color}`, base, rgb, gr.layer);
    });
    const mesh = new Mesh(g.geometry, mats.length === 1 ? mats[0] : mats);
    const c = source.colour(p.color);
    mesh.name = `${source.label(p.part)} (${c ? colourName(c) : p.color})`;
    mesh.matrixAutoUpdate = false;
    mesh.matrix.fromArray(toColumnMajor(p.m, matrix));
    root.add(mesh);
  }
  root.updateMatrixWorld(true);
  return root;
}

/** The model as glTF binary (.glb). */
export async function exportGlb(source: ExportSource, name: string): Promise<Uint8Array> {
  const { GLTFExporter } = await import("three/addons/exporters/GLTFExporter.js");
  const scene = exportScene(source, name);
  const result = await new GLTFExporter().parseAsync(scene, { binary: true, onlyVisible: false });
  for (const o of scene.children) {
    const mesh = o as Mesh;
    mesh.geometry.dispose();
    for (const m of [mesh.material].flat()) (m as MeshStandardMaterial).map?.dispose();
  }
  return new Uint8Array(result as ArrayBuffer);
}

/** A number for OBJ: up to 6 decimals (a micrometre), without trailing zeros. */
const num = (v: number) => {
  const s = (Math.round(v * 1e6) / 1e6).toString();
  return s === "-0" ? "0" : s;
};
const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

/** Vertices an OBJ export may have (about 60 bytes each: some 600 MB). Bigger models are better as glTF. */
export const OBJ_MAX_VERTICES = 10_000_000;

/** How many vertices the OBJ of `source` would have. */
export function objVertexCount(source: ExportSource): number {
  const counts = new Map<string, number>();
  let n = 0;
  for (const p of source.placements) {
    const drawn = p.drawn ?? p.part;
    let c = counts.get(drawn);
    if (c === undefined) counts.set(drawn, (c = (source.model(drawn)?.positions.length ?? 0) / 3));
    n += c;
  }
  return n;
}

/** A corner made where a printed triangle is cut at its image's edge: in part space, with its image coordinates. */
interface CutCorner {
  pos: number[];
  nor: number[];
  u: number;
  v: number;
  wraps: boolean;
}

/**
 * A printed group's triangles cut where they cross the image's edge: the
 * pieces on the image (`inside`) and off it (`outside`), as polygons of
 * vertex indices, those past the model's own vertices being `extra`'s.
 */
interface PrintCut {
  inside: CutPiece[];
  outside: CutPiece[];
}

/** A piece of a cut triangle: its corners, and whether the triangle may face either way. */
interface CutPiece {
  corners: number[];
  twoSided: boolean;
}

/**
 * Cuts each printed group's triangles at the edges of its image (only
 * above and below for one that repeats across). OBJ can't say an image
 * stops at its edge (MTL's `-clamp` is for both directions, and not every
 * program reads it), so the part beyond the image is written in the plain
 * colour, as it is drawn.
 */
function cutAtImages(model: PartModel, cg: ColourGroups): { cuts: (PrintCut | null)[]; extra: CutCorner[] } {
  const tex = model.texcoords;
  const extra: CutCorner[] = [];
  const nv = model.positions.length / 3;
  if (!tex) return { cuts: cg.groups.map(() => null), extra };
  const corner = (i: number): CutCorner =>
    i < nv
      ? {
          pos: [...model.positions.subarray(i * 3, i * 3 + 3)],
          nor: [...model.normals.subarray(i * 3, i * 3 + 3)],
          u: tex[i * 3],
          v: tex[i * 3 + 1],
          wraps: tex[i * 3 + 2] < 0,
        }
      : extra[i - nv];
  const EPS = 1e-7;
  const cuts = cg.groups.map((gr) => {
    if (!gr.layer) return null;
    const planes: ((c: CutCorner) => number)[] = [(c) => c.v, (c) => 1 - c.v];
    if (gr.layer > 0)
      planes.push(
        (c) => c.u,
        (c) => 1 - c.u,
      );
    const cut: PrintCut = { inside: [], outside: [] };
    for (let t = gr.start; t < gr.start + gr.count; t += 3) {
      const twoSided = cg.twoSided[t / 3] === 1;
      let poly = [cg.indices[t], cg.indices[t + 1], cg.indices[t + 2]];
      for (const f of planes) {
        const fs = poly.map((i) => {
          const d = f(corner(i));
          return Math.abs(d) < EPS ? 0 : d;
        });
        if (fs.every((d) => d >= 0)) continue;
        const inside: number[] = [],
          outside: number[] = [];
        for (let k = 0; k < poly.length; k++) {
          const a = poly[k],
            b = poly[(k + 1) % poly.length];
          const fa = fs[k],
            fb = fs[(k + 1) % poly.length];
          if (fa >= 0) inside.push(a);
          if (fa <= 0) outside.push(a);
          if ((fa > 0 && fb < 0) || (fa < 0 && fb > 0)) {
            // Where the edge crosses, everything in between.
            const s = fa / (fa - fb);
            const ca = corner(a),
              cb = corner(b);
            const mix = (x: number[], y: number[]) => x.map((xv, j) => xv + (y[j] - xv) * s);
            extra.push({
              pos: mix(ca.pos, cb.pos),
              nor: mix(ca.nor, cb.nor),
              u: ca.u + (cb.u - ca.u) * s,
              v: ca.v + (cb.v - ca.v) * s,
              wraps: ca.wraps,
            });
            const x = nv + extra.length - 1;
            inside.push(x);
            outside.push(x);
          }
        }
        if (outside.length >= 3) cut.outside.push({ corners: outside, twoSided });
        poly = inside;
        if (poly.length < 3) break;
      }
      if (poly.length >= 3) cut.inside.push({ corners: poly, twoSided });
    }
    return cut;
  });
  return { cuts, extra };
}

/** A baked texmap image for an OBJ: RGBA rows from the top, to save as `file` (a PNG) beside the MTL. */
export interface ObjImage {
  file: string;
  data: Uint8Array;
  width: number;
  height: number;
}

/**
 * The model as Wavefront OBJ and its MTL. `mtlFile` is the MTL's file name
 * as the OBJ refers to it. Each copy is an object ("o"), with a material per
 * colour; positions in metres, +Y up. MTL colours are sRGB (as LDraw's and
 * other LDraw tools' exports are), with the PBR extension's Pr and Pm.
 * Returned as chunks: a large model's OBJ can be bigger than one string.
 *
 * With `source.image`, printed triangles get texture coordinates and a
 * material of their own per image and colour, whose `map_Kd` is the image
 * baked onto the colour: `imageFile(n)` names the nth (from 1), as the MTL
 * refers to it, and `images` holds them to write.
 */
export function exportObj(
  source: ExportSource,
  mtlFile: string,
  imageFile: (n: number) => string = (n) => `print-${n}.png`,
): { obj: string[]; mtl: string; images: ObjImage[] } {
  const toExport = ldrawToExport();
  const obj: string[] = [`# BrickEd\nmtllib ${mtlFile}\n`];
  const mtl: string[] = ["# BrickEd\n"];
  const written = new Set<string>();
  const material = (name: string, rgb: readonly number[], alpha: number, finish: [number, number]) => {
    if (written.has(name)) return name;
    written.add(name);
    const kd = rgb.slice(0, 3).map((v) => num(toSrgb(v)));
    mtl.push(
      `\nnewmtl ${name}\nKd ${kd.join(" ")}\nKa 0 0 0\nKs 0.2 0.2 0.2\nNs ${num((1 - finish[1]) * 200)}\nd ${num(alpha)}\nillum 2\nPr ${num(finish[1])}\nPm ${num(finish[0])}\n`,
    );
    return name;
  };
  const ownMaterial = (code: number) => {
    const c = source.colour(code);
    return c
      ? material(`ldraw_${code}_${c.name.replace(/[^A-Za-z0-9]+/g, "_")}`, c.rgb, c.alpha, finishOf(c))
      : material(`ldraw_${code}`, [0.5, 0.5, 0.5], 1, [0, 0.28]);
  };
  const fixedMaterial = (rgba: readonly number[]) =>
    material(`fixed_${fixedKey(rgba)}`, rgba, rgba[3], rgba[3] < 1 ? [0, 0.06] : [0, 0.28]);

  // An image baked onto a colour: a material like the colour's, white, with the image as its map.
  const images: ObjImage[] = [];
  const printed = new Map<string, string | null>();
  const textured = (name: string, rgb: readonly number[], alpha: number, finish: [number, number], layer: number) => {
    const key = `${name} ${layer}`;
    let m = printed.get(key);
    if (m !== undefined) return m;
    const pixels = source.image?.(Math.abs(layer) - 1);
    if (!pixels) {
      printed.set(key, null);
      return null;
    }
    const wraps = layer < 0;
    const file = imageFile(images.length + 1);
    images.push({ file, ...bakeTexmap(pixels, rgb, wraps) });
    m = `${name}_print_${images.length}`;
    mtl.push(
      `\nnewmtl ${m}\nKd 1 1 1\nKa 0 0 0\nKs 0.2 0.2 0.2\nNs ${num((1 - finish[1]) * 200)}\nd ${num(alpha)}\nillum 2\nPr ${num(finish[1])}\nPm ${num(finish[0])}\nmap_Kd ${file}\n`,
    );
    printed.set(key, m);
    return m;
  };
  /** A group's material, and whether it is printed (a printed group whose image is missing is plain). */
  const groupMaterial = (gr: ColourGroups["groups"][number], code: number): { name: string; printed: boolean } => {
    const plain = gr.colour ? fixedMaterial(gr.colour) : ownMaterial(code);
    if (!gr.layer) return { name: plain, printed: false };
    const c = gr.colour ? null : source.colour(code);
    const rgb = gr.colour ?? c?.rgb ?? [0.5, 0.5, 0.5];
    const alpha = gr.colour ? gr.colour[3] : (c?.alpha ?? 1);
    const finish: [number, number] = gr.colour ? (gr.colour[3] < 1 ? [0, 0.06] : [0, 0.28]) : c ? finishOf(c) : [0, 0.28];
    const t = textured(plain, rgb, alpha, finish, gr.layer);
    return { name: t ?? plain, printed: t !== null };
  };

  const vertices = objVertexCount(source);
  if (vertices > OBJ_MAX_VERTICES)
    throw new Error(
      `The model is too big for OBJ (${(vertices / 1e6).toFixed(1)} million vertices; OBJ can't share a part's geometry between copies). Export it as glTF instead.`,
    );

  const groups = new Map<string, (ColourGroups & ReturnType<typeof cutAtImages>) | null>();
  // Normals are shared across the file: most are a handful of directions.
  const normalIndex = new Map<string, number>();
  const m = new Matrix4();
  const nm = new Matrix3();
  const v = new Vector3();
  const placement = new Float32Array(16);
  let base = 1; // OBJ indices count from 1, across the whole file
  let vtBase = 1; // and so do texture coordinates, written only for printed parts
  let n = 0;
  for (const p of source.placements) {
    const drawn = p.drawn ?? p.part;
    const model = source.model(drawn);
    if (!model || !model.indices.length) continue;
    let g = groups.get(drawn);
    if (g === undefined) {
      const cg = colourGroups(model, !!source.image);
      groups.set(drawn, (g = { ...cg, ...cutAtImages(model, cg) }));
    }
    if (!g) continue;
    m.fromArray(toColumnMajor(p.m, placement)).premultiply(toExport);
    nm.getNormalMatrix(m);
    // A mirrored copy turns its triangles inside out: swap two corners back.
    const flip = m.determinant() < 0;
    const c = source.colour(p.color);
    const lines: string[] = [`o ${++n} ${source.label(p.part)} (${c ? colourName(c) : p.color})\n`];
    const pos = model.positions;
    const nor = model.normals;
    const { extra } = g;
    for (let i = 0; i < pos.length; i += 3) {
      v.fromArray(pos, i).applyMatrix4(m);
      lines.push(`v ${num(v.x)} ${num(v.y)} ${num(v.z)}\n`);
    }
    for (const x of extra) {
      v.fromArray(x.pos).applyMatrix4(m);
      lines.push(`v ${num(v.x)} ${num(v.y)} ${num(v.z)}\n`);
    }
    // Each vertex's normal, as an index into the file's normals (written as they first appear).
    const vn = new Uint32Array(nor.length / 3 + extra.length);
    const normalIndexOf = (d: Vector3) => {
      d.applyMatrix3(nm).normalize();
      const key = `${num(Math.round(d.x * 1e4) / 1e4)} ${num(Math.round(d.y * 1e4) / 1e4)} ${num(Math.round(d.z * 1e4) / 1e4)}`;
      let k = normalIndex.get(key);
      if (k === undefined) {
        normalIndex.set(key, (k = normalIndex.size + 1));
        lines.push(`vn ${key}\n`);
      }
      return k;
    };
    const nv = nor.length / 3;
    const normalOf = (i: number) => (i < nv ? v.fromArray(nor, i * 3) : v.fromArray(extra[i - nv].nor));
    for (let i = 0; i < vn.length; i++) vn[i] = normalIndexOf(normalOf(i));
    // Normals turned round, for the backs of faces that may face either way (written as needed).
    const back = new Uint32Array(vn.length);
    const backOf = (i: number) => back[i] || (back[i] = normalIndexOf(normalOf(i).negate()));
    // Texture coordinates, one per vertex, if any triangle is printed: into the baked image's
    // inside (one that repeats across has no border there), and v up from the image's bottom.
    const tex = model.texcoords;
    const hasVt = !!tex && g.groups.some((gr) => gr.layer !== 0);
    const vt = (u: number, tv: number, wraps: boolean) => `vt ${num(wraps ? u : toBaked(u))} ${num(1 - toBaked(tv))}\n`;
    if (hasVt) {
      for (let i = 0; i < tex.length; i += 3) lines.push(vt(tex[i], tex[i + 1], tex[i + 2] < 0));
      for (const x of extra) lines.push(vt(x.u, x.v, x.wraps));
    }
    // As triangles (a fan: the pieces are convex), turned back if mirrored. One that may face
    // either way (not BFC-certified) also gets its back, as drawn: OBJ has no two-sided faces.
    const face = (poly: readonly number[], uv: boolean, twoSided: boolean) => {
      const corner = (i: number, n: number) => `${i + base}/${uv ? i + vtBase : ""}/${n}`;
      for (let k = 1; k + 1 < poly.length; k++) {
        const a = poly[0],
          b = poly[flip ? k + 1 : k],
          d = poly[flip ? k : k + 1];
        lines.push(`f ${corner(a, vn[a])} ${corner(b, vn[b])} ${corner(d, vn[d])}\n`);
        if (twoSided) lines.push(`f ${corner(a, backOf(a))} ${corner(d, backOf(d))} ${corner(b, backOf(b))}\n`);
      }
    };
    for (const [gi, gr] of g.groups.entries()) {
      const { name, printed } = groupMaterial(gr, p.color);
      lines.push(`usemtl ${name}\n`);
      const cut = printed ? g.cuts[gi] : null;
      if (cut) {
        for (const piece of cut.inside) face(piece.corners, true, piece.twoSided);
        if (cut.outside.length) {
          lines.push(`usemtl ${gr.colour ? fixedMaterial(gr.colour) : ownMaterial(p.color)}\n`);
          for (const piece of cut.outside) face(piece.corners, false, piece.twoSided);
        }
        continue;
      }
      for (let t = gr.start; t < gr.start + gr.count; t += 3)
        face([g.indices[t], g.indices[t + 1], g.indices[t + 2]], false, g.twoSided[t / 3] === 1);
    }
    base += pos.length / 3 + extra.length;
    if (hasVt) vtBase += tex.length / 3 + extra.length;
    obj.push(lines.join(""));
  }
  return { obj, mtl: mtl.join(""), images };
}
