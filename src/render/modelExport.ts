// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { BufferAttribute, BufferGeometry, Group, Matrix3, Matrix4, Mesh, MeshStandardMaterial, Vector3, type Material } from "three";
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
 */

/** Metres per LDU. */
export const METRES_PER_LDU = 0.0004;

/** One copy to export: a library part (normalised name), its resolved colour and LDraw matrix. */
export interface ExportPlacement {
  part: string;
  color: number;
  m: Mat;
}

/** What the export needs to know about parts and colours. */
export interface ExportSource {
  placements: readonly ExportPlacement[];
  /** The part's full model (mesh and studs, in part space); undefined if it has none. */
  model(part: string): PartModel | undefined;
  /** "3001 Brick  2 x  4": the name to give its meshes. */
  label(part: string): string;
  colour(code: number): ColorDef | undefined;
}

/** LDraw space to the exported space: upright, in metres. */
export const ldrawToExport = () =>
  new Matrix4().makeRotationX(Math.PI).multiply(new Matrix4().makeScale(METRES_PER_LDU, METRES_PER_LDU, METRES_PER_LDU));

/**
 * A part's triangles grouped by colour: `null` is the copy's own colour
 * (LDraw 16), anything else a colour fixed in the part (rgba, linear).
 */
interface ColourGroups {
  /** Triangle indices, regrouped so each colour's triangles are contiguous. */
  indices: Uint32Array;
  groups: { start: number; count: number; colour: [number, number, number, number] | null }[];
}

function colourGroups(model: PartModel): ColourGroups {
  const byKey = new Map<string, { colour: [number, number, number, number] | null; tris: number[] }>();
  const c = model.colours;
  const ix = model.indices;
  for (let t = 0; t < ix.length; t += 3) {
    // A triangle's colour is its first vertex's (vertices aren't shared across colours).
    const v = ix[t] * 4;
    const own = c[v + 3] < 0;
    const key = own ? "own" : `${c[v]},${c[v + 1]},${c[v + 2]},${c[v + 3]}`;
    let g = byKey.get(key);
    if (!g) byKey.set(key, (g = { colour: own ? null : [c[v], c[v + 1], c[v + 2], c[v + 3]], tris: [] }));
    g.tris.push(t);
  }
  const indices = new Uint32Array(ix.length);
  const groups: ColourGroups["groups"] = [];
  let o = 0;
  for (const g of byKey.values()) {
    const start = o;
    for (const t of g.tris) {
      indices[o++] = ix[t];
      indices[o++] = ix[t + 1];
      indices[o++] = ix[t + 2];
    }
    groups.push({ start, count: o - start, colour: g.colour });
  }
  return { indices, groups };
}

/** An LDraw colour as a PBR material (linear colour, finish, transparency). */
function colourMaterial(name: string, rgb: readonly number[], alpha: number, finish: [number, number]): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ name, metalness: finish[0], roughness: finish[1] });
  m.color.setRGB(rgb[0], rgb[1], rgb[2]); // linear, as glTF wants
  if (alpha < 1) {
    m.transparent = true;
    m.opacity = alpha;
    m.depthWrite = false;
  }
  return m;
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

  const matrix = new Float32Array(16);
  for (const p of source.placements) {
    let g = geometries.get(p.part);
    if (g === undefined) {
      const model = source.model(p.part);
      if (model && model.indices.length) {
        const { indices, groups } = colourGroups(model);
        const geometry = new BufferGeometry();
        geometry.name = source.label(p.part);
        geometry.setAttribute("position", new BufferAttribute(model.positions, 3));
        geometry.setAttribute("normal", new BufferAttribute(model.normals, 3));
        geometry.setIndex(new BufferAttribute(indices, 1));
        for (const [i, gr] of groups.entries()) geometry.addGroup(gr.start, gr.count, i);
        g = { geometry, groups };
      } else g = null;
      geometries.set(p.part, g);
    }
    if (!g) continue;
    const mats = g.groups.map((gr) => (gr.colour ? fixedMaterial(gr.colour) : ownMaterial(p.color)));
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
  for (const o of scene.children) (o as Mesh).geometry.dispose();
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
    let c = counts.get(p.part);
    if (c === undefined) counts.set(p.part, (c = (source.model(p.part)?.positions.length ?? 0) / 3));
    n += c;
  }
  return n;
}

/**
 * The model as Wavefront OBJ and its MTL. `mtlFile` is the MTL's file name
 * as the OBJ refers to it. Each copy is an object ("o"), with a material per
 * colour; positions in metres, +Y up. MTL colours are sRGB (as LDraw's and
 * other LDraw tools' exports are), with the PBR extension's Pr and Pm.
 * Returned as chunks: a large model's OBJ can be bigger than one string.
 */
export function exportObj(source: ExportSource, mtlFile: string): { obj: string[]; mtl: string } {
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

  const vertices = objVertexCount(source);
  if (vertices > OBJ_MAX_VERTICES)
    throw new Error(
      `The model is too big for OBJ (${(vertices / 1e6).toFixed(1)} million vertices; OBJ can't share a part's geometry between copies). Export it as glTF instead.`,
    );

  const groups = new Map<string, ColourGroups | null>();
  // Normals are shared across the file: most are a handful of directions.
  const normalIndex = new Map<string, number>();
  const m = new Matrix4();
  const nm = new Matrix3();
  const v = new Vector3();
  const placement = new Float32Array(16);
  let base = 1; // OBJ indices count from 1, across the whole file
  let n = 0;
  for (const p of source.placements) {
    const model = source.model(p.part);
    if (!model || !model.indices.length) continue;
    let g = groups.get(p.part);
    if (g === undefined) groups.set(p.part, (g = colourGroups(model)));
    if (!g) continue;
    m.fromArray(toColumnMajor(p.m, placement)).premultiply(toExport);
    nm.getNormalMatrix(m);
    // A mirrored copy turns its triangles inside out: swap two corners back.
    const flip = m.determinant() < 0;
    const c = source.colour(p.color);
    const lines: string[] = [`o ${++n} ${source.label(p.part)} (${c ? colourName(c) : p.color})\n`];
    const pos = model.positions;
    const nor = model.normals;
    for (let i = 0; i < pos.length; i += 3) {
      v.fromArray(pos, i).applyMatrix4(m);
      lines.push(`v ${num(v.x)} ${num(v.y)} ${num(v.z)}\n`);
    }
    // Each vertex's normal, as an index into the file's normals (written as they first appear).
    const vn = new Uint32Array(nor.length / 3);
    for (let i = 0; i < nor.length; i += 3) {
      v.fromArray(nor, i).applyMatrix3(nm).normalize();
      const key = `${num(Math.round(v.x * 1e4) / 1e4)} ${num(Math.round(v.y * 1e4) / 1e4)} ${num(Math.round(v.z * 1e4) / 1e4)}`;
      let k = normalIndex.get(key);
      if (k === undefined) {
        normalIndex.set(key, (k = normalIndex.size + 1));
        lines.push(`vn ${key}\n`);
      }
      vn[i / 3] = k;
    }
    for (const gr of g.groups) {
      lines.push(`usemtl ${gr.colour ? fixedMaterial(gr.colour) : ownMaterial(p.color)}\n`);
      for (let t = gr.start; t < gr.start + gr.count; t += 3) {
        const a = g.indices[t],
          b = g.indices[t + (flip ? 2 : 1)],
          d = g.indices[t + (flip ? 1 : 2)];
        lines.push(`f ${a + base}//${vn[a]} ${b + base}//${vn[b]} ${d + base}//${vn[d]}\n`);
      }
    }
    base += pos.length / 3;
    obj.push(lines.join(""));
  }
  return { obj, mtl: mtl.join("") };
}
