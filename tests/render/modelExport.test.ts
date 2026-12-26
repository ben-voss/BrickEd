// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { Box3, type Mesh, type MeshStandardMaterial } from "three";
import { bakeTexmap, exportObj, exportScene, METRES_PER_LDU, type ExportSource } from "@render/modelExport";
import type { PartModel } from "@render/parts/PartModels";
import { TEXMAP_SIZE, type ColorDef } from "@core/types";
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
