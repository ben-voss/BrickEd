// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { Box3, DoubleSide, type Mesh, type MeshStandardMaterial } from "three";
import { bakeTexmap, exportObj, exportScene, METRES_PER_LDU, type ExportSource } from "@render/modelExport";
import { assemblePart, type PartModel } from "@render/parts/PartModels";
import { TEXMAP_SIZE, type ColorDef, type PartGeometryData } from "@core/types";
import { baseName, fillName, NAME_TOKEN } from "@shared/exportName";

/** Two triangles: one in the copy's colour, one fixed white. */
function model(): PartModel {
  const own = -1;
  return {
    name: "test.dat",
    positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, -24, 0, 0, 0, 10, 10, 0, 10, 0, -24, 10]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    colours: new Float32Array([0, 0, 0, own, 0, 0, 0, own, 0, 0, 0, own, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]),
    indices: new Uint16Array([0, 1, 2, 3, 4, 5]),
    solid: 6,
    box: new Box3(),
    linePositions: new Float32Array(),
    lineColours: new Float32Array(),
    cond: { positions: new Float32Array(), control1: new Float32Array(), control2: new Float32Array(), colours: new Float32Array() },
  };
}

const RED: ColorDef = { code: 4, name: "Red", rgb: [0.6, 0, 0], edge: [0, 0, 0], alpha: 1, material: "plastic" };
const CLEAR: ColorDef = { code: 47, name: "Trans_Clear", rgb: [0.9, 0.9, 0.9], edge: [0, 0, 0], alpha: 0.5, material: "plastic" };
const CHROME: ColorDef = { code: 383, name: "Chrome_Silver", rgb: [0.8, 0.8, 0.8], edge: [0, 0, 0], alpha: 1, material: "chrome" };
const COLOURS = new Map([RED, CLEAR, CHROME].map((c) => [c.code, c]));

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
function source(placements: ExportSource["placements"]): ExportSource {
  const m = model();
  return { placements, model: () => m, label: () => "3001 Brick 2 x 4", colour: (c) => COLOURS.get(c) };
}

describe("3D export", () => {
  it("builds a scene sharing each part's geometry, with a material per colour", () => {
    const root = exportScene(
      source([
        { part: "3001.dat", color: 4, m: [...I, 0, 0, 0] },
        { part: "3001.dat", color: 4, m: [...I, 20, 0, 0] },
        { part: "3001.dat", color: 47, m: [...I, 40, 0, 0] },
        { part: "3001.dat", color: 383, m: [...I, 60, 0, 0] },
      ]),
      "train",
    );
    const meshes = root.children as Mesh[];
    expect(meshes).toHaveLength(4);
    expect(new Set(meshes.map((m) => m.geometry)).size).toBe(1);
    expect(meshes[0].geometry.groups).toHaveLength(2);
    const mats = meshes.map((m) => m.material as MeshStandardMaterial[]);
    expect(mats[0][0]).toBe(mats[1][0]); // same colour, same material
    expect(mats[0][1]).toBe(mats[2][1]); // the fixed white is shared
    expect(mats[0][0].name).toBe("Red");
    expect(mats[2][0].transparent).toBe(true);
    expect(mats[2][0].opacity).toBe(0.5);
    expect([mats[3][0].metalness, mats[3][0].roughness]).toEqual([1, 0.1]);
    expect(meshes[1].name).toBe("3001 Brick 2 x 4 (Red)");
    // Upright and in metres: LDraw's (20, -24, 0) is 24 LDU up.
    const p = meshes[1].geometry.getAttribute("position");
    const top = meshes[1].localToWorld(meshes[1].position.clone().set(p.getX(2), p.getY(2), p.getZ(2)));
    expect(top.x).toBeCloseTo(20 * METRES_PER_LDU);
    expect(top.y).toBeCloseTo(24 * METRES_PER_LDU);
    expect(top.z).toBeCloseTo(0);
  });

  it("bakes a texmap's image onto each colour it is on, its coordinates inside a border of the colour", () => {
    // The second triangle printed with layer 0's image (the first stays plain), in the copy's colour too.
    const m = model();
    m.colours.fill(-1);
    m.texcoords = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1]);
    // A clear image with one opaque white pixel, top left.
    const pixels = new Uint8Array(TEXMAP_SIZE * TEXMAP_SIZE * 4);
    pixels.fill(255, 0, 4);
    const img = { pixels, size: TEXMAP_SIZE };
    const src: ExportSource = { ...source([]), model: () => m, image: (l) => (l === 0 ? img : null) };
    const root = exportScene(
      {
        ...src,
        placements: [
          { part: "3001.dat", color: 4, m: [...I, 0, 0, 0] },
          { part: "3001.dat", color: 47, m: [...I, 0, 0, 0], drawn: "other.dat" },
        ],
      },
      "printed",
    );
    const [red, clear] = root.children as Mesh[];
    const mats = red.material as MeshStandardMaterial[];
    expect(mats.map((x) => !!x.map)).toEqual([false, true]);
    expect(mats[1].color.toArray()).toEqual([1, 1, 1]);
    expect((clear.material as MeshStandardMaterial[])[1].map).not.toBe(mats[1].map); // (another colour, another bake)
    expect((clear.material as MeshStandardMaterial[])[1].opacity).toBe(0.5);
    const uv = red.geometry.getAttribute("uv");
    const S = TEXMAP_SIZE / 2;
    expect(uv.getX(3)).toBeCloseTo(1 / (S + 2));
    expect(uv.getX(4)).toBeCloseTo((S + 1) / (S + 2));
    // The baked image: the colour in the border, the image over it inside (a quarter of the white pixel).
    const { data, width, height } = bakeTexmap(img, [1, 0, 0], false);
    expect([width, height]).toEqual([S + 2, S + 2]);
    expect([...data.subarray(0, 4)]).toEqual([255, 0, 0, 255]);
    const inside = data.subarray((width + 1) * 4, (width + 1) * 4 + 4);
    expect(inside[0]).toBe(255);
    expect(inside[1]).toBeGreaterThan(100);
    expect([...data.subarray((width * 2 + 2) * 4, (width * 2 + 2) * 4 + 4)]).toEqual([255, 0, 0, 255]);
    expect(bakeTexmap(img, [1, 0, 0], true).width).toBe(S);
    // From a smaller image (512: TEXMAP_SIZES), pixel for pixel: the white one whole.
    const small = new Uint8Array(512 * 512 * 4);
    small.fill(255, 0, 4);
    const baked = bakeTexmap({ pixels: small, size: 512 }, [1, 0, 0], false);
    expect([...baked.data.subarray((baked.width + 1) * 4, (baked.width + 1) * 4 + 4)]).toEqual([255, 255, 255, 255]);
  });

  it("writes OBJ with every copy, upright in metres, and its MTL", () => {
    const mirror = [-1, 0, 0, 0, 1, 0, 0, 0, 1];
    const { obj, mtl } = exportObj(
      source([
        { part: "3001.dat", color: 4, m: [...I, 0, 0, 0] },
        { part: "3001.dat", color: 47, m: [...mirror, 0, 0, 0] },
      ]),
      `${NAME_TOKEN}.mtl`,
    );
    const text = obj.join("");
    expect(text).toContain("mtllib {{name}}.mtl");
    const lines = text.split("\n");
    expect(lines.filter((l) => l.startsWith("o "))).toEqual(["o 1 3001 Brick 2 x 4 (Red)", "o 2 3001 Brick 2 x 4 (Trans Clear)"]);
    expect(lines.filter((l) => l.startsWith("v "))).toHaveLength(12);
    // Normals are shared: all twelve face the same way (towards -Z once upright).
    expect(lines.filter((l) => l.startsWith("vn "))).toEqual(["vn 0 0 -1"]);
    expect(lines).toContain("v 0 0.0096 0"); // 24 LDU up, in metres
    // Faces count across the file from 1; the mirrored copy's corners are swapped back.
    const faces = lines.filter((l) => l.startsWith("f "));
    expect(faces).toEqual(["f 1//1 2//1 3//1", "f 4//1 5//1 6//1", "f 7//1 9//1 8//1", "f 10//1 12//1 11//1"]);
    expect(lines.filter((l) => l.startsWith("usemtl "))).toEqual([
      "usemtl ldraw_4_Red",
      "usemtl fixed_1000_1000_1000_1000",
      "usemtl ldraw_47_Trans_Clear",
      "usemtl fixed_1000_1000_1000_1000",
    ]);
    expect(mtl.match(/^newmtl /gm)).toHaveLength(3);
    expect(mtl).toMatch(/newmtl ldraw_47_Trans_Clear\nKd [\d.]+ [\d.]+ [\d.]+\n[\s\S]*?d 0\.5\n/);
  });

  it("gives OBJ the prints: texture coordinates, a material per image and colour, and the baked images", () => {
    // As above: the second triangle printed with layer 0's image; layer 1's is missing.
    const m = model();
    m.colours.fill(-1);
    m.texcoords = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1]);
    const img = { pixels: new Uint8Array(512 * 512 * 4), size: 512 };
    const src: ExportSource = { ...source([]), model: () => m, image: (l) => (l === 0 ? img : null) };
    const { obj, mtl, images } = exportObj(
      {
        ...src,
        placements: [
          { part: "3001.dat", color: 4, m: [...I, 0, 0, 0] },
          { part: "3001.dat", color: 4, m: [...I, 0, 0, 0] },
          { part: "3001.dat", color: 47, m: [...I, 0, 0, 0] },
        ],
      },
      "m.mtl",
      (n) => `m-print-${n}.png`,
    );
    const lines = obj.join("").split("\n");
    // One coordinate per vertex of each copy; v up from the image's bottom.
    const vt = lines.filter((l) => l.startsWith("vt "));
    expect(vt).toHaveLength(18);
    const S = 512;
    expect(vt[3]).toBe(`vt ${(1 / (S + 2)).toFixed(6).replace(/0+$/, "")} ${(1 - 1 / (S + 2)).toFixed(6).replace(/0+$/, "")}`);
    // The plain triangle has no coordinates; the printed one has the copy's own.
    const faces = lines.filter((l) => l.startsWith("f "));
    expect(faces.slice(0, 2)).toEqual(["f 1//1 2//1 3//1", "f 4/4/1 5/5/1 6/6/1"]);
    expect(faces[3]).toBe("f 10/10/1 11/11/1 12/12/1");
    expect(lines.filter((l) => l.startsWith("usemtl "))).toEqual([
      "usemtl ldraw_4_Red",
      "usemtl ldraw_4_Red_print_1",
      "usemtl ldraw_4_Red",
      "usemtl ldraw_4_Red_print_1",
      "usemtl ldraw_47_Trans_Clear",
      "usemtl ldraw_47_Trans_Clear_print_2",
    ]);
    // Two bakes (red and clear), the clear one still see-through.
    expect(images.map((i) => [i.file, i.width, i.height])).toEqual([
      ["m-print-1.png", S + 2, S + 2],
      ["m-print-2.png", S + 2, S + 2],
    ]);
    expect(mtl).toMatch(/newmtl ldraw_4_Red_print_1\nKd 1 1 1\n[\s\S]*?map_Kd m-print-1\.png\n/);
    expect(mtl).toMatch(/newmtl ldraw_47_Trans_Clear_print_2\n[\s\S]*?d 0\.5\n[\s\S]*?map_Kd m-print-2\.png\n/);
    expect(mtl).not.toContain("-clamp");
    // Without images, no coordinates and nothing to write.
    const plain = exportObj({ ...src, image: undefined, placements: [{ part: "3001.dat", color: 4, m: [...I, 0, 0, 0] }] }, "m.mtl");
    expect(plain.obj.join("")).not.toContain("vt ");
    expect(plain.images).toEqual([]);
  });

  it("cuts OBJ's printed triangles where they leave the image, the part beyond in the plain colour", () => {
    // The printed triangle reaches from u 0 to 2: half of it is off the image.
    const m = model();
    m.colours.fill(-1);
    m.texcoords = new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 0, 1, 0, 1, 1]);
    const img = { pixels: new Uint8Array(512 * 512 * 4), size: 512 };
    const src: ExportSource = { ...source([{ part: "3001.dat", color: 4, m: [...I, 0, 0, 0] }]), model: () => m, image: () => img };
    const lines = exportObj(src, "m.mtl").obj.join("").split("\n");
    // Two new corners where its edges cross u = 1, at x 5 (halfway along the 10 LDU edge, in metres).
    const vs = lines.filter((l) => l.startsWith("v "));
    expect(vs).toHaveLength(8);
    expect(vs.slice(6).map((l) => Number(l.split(" ")[1]))).toEqual([0.002, 0.002]);
    expect(lines.filter((l) => l.startsWith("vt "))).toHaveLength(8);
    // On the image: a quad (two triangles), with its coordinates. Off it: the corner past u = 1, plain.
    const usemtl = lines.filter((l) => l.startsWith("usemtl "));
    expect(usemtl).toEqual(["usemtl ldraw_4_Red", "usemtl ldraw_4_Red_print_1", "usemtl ldraw_4_Red"]);
    const faces = lines.filter((l) => l.startsWith("f "));
    expect(faces).toHaveLength(4);
    for (const f of faces.slice(1, 3)) expect(f).toMatch(/^f \d+\/\d+\/1 \d+\/\d+\/1 \d+\/\d+\/1$/);
    expect(faces[3]).toBe("f 7//1 5//1 8//1");
  });

  it("knows which triangles may face either way, from the worker's bevel codes (+ 4: BFC-certified)", () => {
    const m = model();
    const bevel = new Float32Array(2 * 49);
    bevel[0] = 4.5; // the first's winding known; the second's not
    bevel[49] = 0.5;
    const part = {
      name: "test.dat",
      positions: m.positions,
      normals: m.normals,
      colors: m.colours,
      indices: m.indices,
      solidIndexCount: 6,
      bevel,
      studs: { kind: [], matrix: new Float32Array(), color: [] },
      linePositions: new Float32Array(),
      lineColors: new Float32Array(),
      condPositions: new Float32Array(),
      condControl1: new Float32Array(),
      condControl2: new Float32Array(),
      condColors: new Float32Array(),
    } as unknown as PartGeometryData;
    expect([...assemblePart(part, [], () => undefined).twoSided!]).toEqual([0, 1]);
    bevel[49] = -5; // (a concave edge's code is negative)
    expect(assemblePart(part, [], () => undefined).twoSided).toBeUndefined();
  });

  it("writes the backs of faces that may face either way: OBJ with a second face turned round, glTF two-sided", () => {
    const m = { ...model(), twoSided: new Uint8Array([0, 1]) };
    const src: ExportSource = { ...source([{ part: "3001.dat", color: 4, m: [...I, 0, 0, 0] }]), model: () => m };
    const lines = exportObj(src, "m.mtl").obj.join("").split("\n");
    expect(lines.filter((l) => l.startsWith("vn "))).toEqual(["vn 0 0 -1", "vn 0 0 1"]);
    expect(lines.filter((l) => l.startsWith("f "))).toEqual(["f 1//1 2//1 3//1", "f 4//1 5//1 6//1", "f 4//2 6//2 5//2"]);
    const mesh = exportScene(src, "m").children[0] as Mesh;
    for (const mat of [mesh.material].flat()) expect(mat.side).toBe(DoubleSide);
  });

  it("refuses an OBJ too big to write", () => {
    const many = Array.from({ length: 2_000_000 }, () => ({ part: "3001.dat", color: 4, m: [...I, 0, 0, 0] }));
    expect(() => exportObj(source(many), "m.mtl")).toThrow(/too big for OBJ \(12\.0 million vertices/);
  });

  it("fills in the chosen name, in text and in a binary file's head", () => {
    expect(baseName("/Users/x/train model.obj")).toBe("train model");
    expect(fillName(`mtllib ${NAME_TOKEN}.mtl\n`, "train")).toBe("mtllib train.mtl\n");
    const bytes = new TextEncoder().encode(`# é\nmtllib ${NAME_TOKEN}.mtl\nv 1 2 3\n`);
    expect(new TextDecoder().decode(fillName(bytes, "tråin") as Uint8Array)).toBe("# é\nmtllib tråin.mtl\nv 1 2 3\n");
  });
});
