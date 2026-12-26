// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { imageHash, parseLDraw, type LDrawFile, type TexmapCmd } from "../../src/core/ldraw/parse";
import { projectionOf, texCoordOf, triangleTexCoords } from "../../src/core/ldraw/texmap";
import { buildPartGeometry, IDENTITY as ID, texmappedPartOf, withTexmap } from "../../src/worker/geometry";
import { LibraryService } from "../../src/main/library/LibraryService";
import { testLibraryDir } from "../../build/devPaths.ts";
import type { ColorDef, LodData } from "../../src/core/types";
import { libraryFiles } from "./libraryPorts";
import { embeddedImages, isDataFile, isEmbeddedPart } from "../../src/core/document/Document";
import { parseDocument, writeDocument } from "../../src/core/document/io";
import { submodelFiles } from "../../src/core/document/submodels";

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const texmap = (method: TexmapCmd["method"], p: number[], a: number[] = []): TexmapCmd => ({
  t: "texmap",
  next: false,
  method,
  p,
  a,
  image: "x.png",
});
const close = (got: number[], want: number[]) => got.forEach((g, i) => expect(g).toBeCloseTo(want[i], 5));

describe("texmap parsing", () => {
  const part = (lines: string[]) => parseLDraw(["0 A part", "0 !LDRAW_ORG Part", ...lines].join("\n"), "p.dat")[0];

  it("reads START with its points and image, and marks the !: lines and the fallback's", () => {
    const f = part([
      "0 !TEXMAP START PLANAR -10 0 -10 10 0 -10 -10 0 10 Pic.PNG",
      "0 !: 4 16 -10 0 -10 10 0 -10 10 0 10 -10 0 10",
      "0 !: 1 16 0 0 0 1 0 0 0 1 0 0 0 1 s\\in.dat",
      "0 !TEXMAP FALLBACK",
      "4 16 -10 0 -10 10 0 -10 10 0 10 -10 0 10",
      "1 16 0 0 0 1 0 0 0 1 0 0 0 1 s\\fallback.dat",
      "0 !TEXMAP END",
      "3 16 0 0 0 1 0 0 0 0 1",
    ]);
    expect(f.commands.map((c) => [c.t, "only" in c ? c.only : undefined])).toEqual([
      ["texmap", undefined],
      [4, "tex"],
      [1, "tex"],
      [4, "plain"],
      [1, "plain"],
      ["texend", undefined],
      [3, undefined],
    ]);
    const t = f.commands[0] as TexmapCmd;
    expect(t).toMatchObject({ next: false, method: "planar", image: "pic.png", a: [] });
    expect(t.p).toEqual([-10, 0, -10, 10, 0, -10, -10, 0, 10]);
    expect(f.refs).toEqual(["s/in.dat", "s/fallback.dat"]);
    expect(f.images).toEqual(["pic.png"]);
  });

  it("ends every texmap in force at a STEP, fallback and all", () => {
    const f = part([
      "0 !TEXMAP START PLANAR 0 0 0 1 0 0 0 1 0 a.png",
      "0 !TEXMAP START PLANAR 0 0 0 1 0 0 0 1 0 b.png",
      "0 !TEXMAP FALLBACK",
      "3 16 0 0 0 1 0 0 0 0 1",
      "0 STEP",
      "3 16 0 0 0 1 0 0 0 0 1",
      "0 !TEXMAP END",
    ]);
    expect(f.commands.map((c) => [c.t, "only" in c ? c.only : undefined])).toEqual([
      ["texmap", undefined],
      ["texmap", undefined],
      [3, "plain"],
      ["texend", undefined],
      ["texend", undefined],
      [3, undefined],
    ]);
  });

  it("reads NEXT, the angles of the curved methods, quoted names and a glossmap after the image", () => {
    const f = part([
      '0 !TEXMAP NEXT CYLINDRICAL 0 0 0 0 -10 0 10 0 0 90 "my pics\\\\a \\"b\\".png" GLOSSMAP g.png',
      "3 16 0 0 0 1 0 0 0 0 1",
      "0 !TEXMAP START SPHERICAL 0 0 0 0 0 -10 10 0 0 180 90 s/ball.png",
      "0 !TEXMAP END",
    ]);
    const [c, , s] = f.commands as TexmapCmd[];
    expect(c).toMatchObject({ next: true, method: "cylindrical", a: [90], image: 'my pics/a "b".png' });
    expect(s).toMatchObject({ next: false, method: "spherical", a: [180, 90], image: "s/ball.png" });
  });

  it("keeps a START it can't read paired with its END, and ignores texmaps (and !: lines) inside a fallback", () => {
    const f = part([
      "0 !TEXMAP START PLANAR 1 2 nope.png",
      "0 !TEXMAP END",
      "0 !TEXMAP START PLANAR 0 0 0 1 0 0 0 1 0 a.png",
      "0 !TEXMAP FALLBACK",
      "0 !TEXMAP START PLANAR 0 0 0 1 0 0 0 1 0 b.png",
      "0 !: 3 16 0 0 0 1 0 0 0 0 1",
      "0 !TEXMAP END",
      "3 16 0 0 0 1 0 0 0 0 1",
      "0 !TEXMAP END",
    ]);
    expect(f.commands.map((c) => c.t)).toEqual(["texmap", "texend", "texmap", 3, "texend"]);
    expect((f.commands[0] as TexmapCmd).image).toBe("");
    expect(f.images).toEqual(["a.png"]);
  });
});

describe("texmap projections", () => {
  it("planar: P1 the image's top-left, P2 its top-right, P3 its bottom-left", () => {
    const p = projectionOf(texmap("planar", [-10, 0, -20, 10, 0, -20, -10, 0, 20]), IDENTITY)!;
    close(texCoordOf(p, -10, 0, -20), [0, 0]);
    close(texCoordOf(p, 10, 0, -20), [1, 0]);
    close(texCoordOf(p, -10, 0, 20), [0, 1]);
    close(texCoordOf(p, 0, -7, 0), [0.5, 0.5]); // (straight through the plane)
    close(texCoordOf(p, 30, 0, 60), [2, 2]); // outside: past 1
  });

  it("takes its points through the matrix of the file it is in", () => {
    // A quarter turn about Y and moved: the image goes with the geometry.
    const m = [0, 0, 1, 0, 1, 0, -1, 0, 0, 100, 0, 0];
    const p = projectionOf(texmap("planar", [0, 0, 0, 10, 0, 0, 0, 10, 0]), m)!;
    close(texCoordOf(p, 100, 0, -10), [1, 0]);
    close(texCoordOf(p, 100, 10, 0), [0, 1]);
  });

  it("cylindrical: P3's side the image's middle, left to right seen from outside, from the top (P2) down", () => {
    // Bottom at the origin, top 10 up (LDraw -Y), the image's middle facing -Z (the front), a quarter of the way round.
    const p = projectionOf(texmap("cylindrical", [0, 0, 0, 0, -10, 0, 0, 0, -5], [90]), IDENTITY)!;
    close(texCoordOf(p, 0, 0, -5), [0.5, 1]);
    close(texCoordOf(p, 0, -10, -5), [0.5, 0]);
    // Seen from the front (from -Z, with +X to the right), 45° to the right is the image's right edge.
    const r = Math.SQRT1_2 * 5;
    close(texCoordOf(p, r, -5, -r), [1, 0.5]);
    close(texCoordOf(p, -r, -5, -r), [0, 0.5]);
  });

  it("spherical: P2 the image's middle, up (P2 - P1) x (P3 - P1), left to right seen from outside", () => {
    // As 61287p01 (a ball's face): centre, the middle facing -X, P3 making the plane level.
    const p = projectionOf(texmap("spherical", [0, -20, 0, -26, -20, 0, 0, -20, -26], [180, 90]), IDENTITY)!;
    close(texCoordOf(p, -26, -20, 0), [0.5, 0.5]);
    // Up (LDraw -Y) 45°: a quarter of the way up the image's 90°, from its middle.
    close(texCoordOf(p, -13, -33, 0), [0.5, 0]);
    // Seen from -X, with up -Y, the right is -Z (P3's side): 90° there is the image's right edge (it covers 180°).
    close(texCoordOf(p, 0, -20, -26), [1, 0.5]);
    close(texCoordOf(p, 0, -20, 26), [0, 0.5]);
    // Off the middle, v is the latitude: 45° up, 45° round to the right, is still a quarter of the way up.
    close(texCoordOf(p, -13, -20 - 26 * Math.SQRT1_2, -13), [0.75, 0]);
  });

  it("all the way round: a triangle across the seam behind covers the seam's strip, not the image backwards", () => {
    const p = projectionOf(texmap("cylindrical", [0, 0, 0, 0, -10, 0, 0, 0, -5], [360]), IDENTITY)!;
    expect(p.wraps).toBe(true);
    // Behind (+Z), a little either side of the seam: -X just past it (u just over 0), +X just before (u just under 1).
    const [x, z] = [Math.sin(0.1) * 5, Math.cos(0.1) * 5];
    const uv = triangleTexCoords(p, [-x, 0, z, x, 0, z, x, -10, z]);
    expect(uv[0]).toBeCloseTo(1 + 0.1 / (2 * Math.PI), 5); // (taken on past 1: the shader repeats it)
    expect(uv[2]).toBeCloseTo(1 - 0.1 / (2 * Math.PI), 5);
    expect(uv[4]).toBeCloseTo(uv[2], 5);
    // Less than all the way round, the same triangle is outside the image at both ends.
    const half = projectionOf(texmap("cylindrical", [0, 0, 0, 0, -10, 0, 0, 0, -5], [180]), IDENTITY)!;
    expect(half.wraps).toBe(false);
    const h = triangleTexCoords(half, [-x, 0, z, x, 0, z, x, -10, z]);
    for (const u of [h[0], h[2], h[4]]) expect(u > 1).toBe(true);
  });

  it("a corner on the axis (or a pole) takes the others' u", () => {
    const p = projectionOf(texmap("cylindrical", [0, 0, 0, 0, -10, 0, 0, 0, -5], [90]), IDENTITY)!;
    const r = Math.SQRT1_2 * 5;
    const uv = triangleTexCoords(p, [0, -10, 0, r, -10, -r, 0, -10, -5]);
    expect(uv[0]).toBeCloseTo((uv[2] + uv[4]) / 2, 5);
  });

  it("none for degenerate points", () => {
    expect(projectionOf(texmap("planar", [0, 0, 0, 0, 0, 0, 0, 1, 0]), IDENTITY)).toBeNull();
    expect(projectionOf(texmap("cylindrical", [0, 0, 0, 0, -1, 0, 0, -3, 0], [90]), IDENTITY)).toBeNull();
  });
});

describe("texmapped geometry", () => {
  const colors = new Map<number, ColorDef>();
  const files = new Map<string, LDrawFile>();
  const add = (name: string, lines: string[]) => {
    const f = parseLDraw(lines.join("\n"), name)[0];
    f.name = name;
    files.set(name, f);
    return f;
  };
  // A square in the subfile; the texmap, in the part, covers its left half (and a triangle after the texmap, none).
  add("s/sq.dat", ["0 Square", "0 !LDRAW_ORG Subpart", "4 16 -10 0 -10 10 0 -10 10 0 10 -10 0 10"]);
  const part = add("p.dat", [
    "0 Part",
    "0 !LDRAW_ORG Part",
    "0 !TEXMAP START PLANAR -10 0 -10 0 0 -10 -10 0 10 pic.png",
    "1 16 0 -8 0 1 0 0 0 1 0 0 0 1 s/sq.dat",
    "0 !TEXMAP END",
    "0 !TEXMAP NEXT PLANAR 0 0 0 1 0 0 0 0 1 other.png",
    "3 16 0 -20 0 5 -20 0 0 -20 5",
    "3 16 0 -30 0 5 -30 0 0 -30 5",
  ]);
  const images: string[] = [];
  const g = buildPartGeometry(
    part,
    (n) => files.get(n),
    colors,
    new Set(),
    () => 0,
    (n) => {
      if (!images.includes(n)) images.push(n);
      return images.indexOf(n);
    },
  );

  it("each vertex: where on its image, and which image (+ 1), or 0 untextured", () => {
    expect(images).toEqual(["pic.png", "other.png"]);
    const t = g.texcoords!;
    expect(t.length).toBe((g.positions.length / 3) * 3);
    const at = (x: number, y: number, z: number) => {
      for (let v = 0; v < g.positions.length / 3; v++) {
        const p = g.positions.subarray(v * 3, v * 3 + 3);
        if (Math.abs(p[0] - x) + Math.abs(p[1] - y) + Math.abs(p[2] - z) < 1e-4) return [...t.subarray(v * 3, v * 3 + 3)];
      }
      return null;
    };
    close(at(-10, -8, -10)!, [0, 0, 1]);
    close(at(10, -8, -10)!, [2, 0, 1]); // (beyond the image: it covers the left half)
    close(at(10, -8, 10)!, [2, 1, 1]);
    close(at(5, -20, 0)!, [5, 0, 2]); // NEXT: the next line only
    close(at(5, -30, 0)!, [0, 0, 0]);
  });

  it("without its image, a texmap's fallback in place of its !: lines, the rest plain", () => {
    const printed = add("printed.dat", [
      "0 Printed",
      "0 !LDRAW_ORG Part",
      "0 !TEXMAP START PLANAR 0 0 0 1 0 0 0 0 1 gone.png",
      "3 16 0 -1 0 1 -1 0 0 -1 1",
      "0 !: 3 16 0 -2 0 1 -2 0 0 -2 1",
      "0 !TEXMAP FALLBACK",
      "3 16 0 -3 0 1 -3 0 0 -3 1",
      "0 !TEXMAP END",
    ]);
    const heights = (has: boolean) => {
      const g = buildPartGeometry(
        printed,
        (n) => files.get(n),
        colors,
        new Set(),
        () => 0,
        () => (has ? 0 : -1),
      );
      const ys = new Set<number>();
      for (let v = 1; v < g.positions.length; v += 3) ys.add(g.positions[v]);
      return { ys: [...ys].sort((a, b) => a - b), textured: !!g.texcoords };
    };
    expect(heights(true)).toEqual({ ys: [-2, -1], textured: true });
    expect(heights(false)).toEqual({ ys: [-3, -1], textured: false });
  });

  it("none without an image index, or in a part without texmaps", () => {
    expect(
      buildPartGeometry(
        part,
        (n) => files.get(n),
        colors,
        new Set(),
        () => 0,
      ).texcoords,
    ).toBeUndefined();
    expect(
      buildPartGeometry(
        files.get("s/sq.dat")!,
        (n) => files.get(n),
        colors,
        new Set(),
        () => 0,
        () => 0,
      ).texcoords,
    ).toBeUndefined();
  });
});

describe.runIf(LibraryService.isLibrary(testLibraryDir))("texmap images from the library", () => {
  it("looks under textures/ first, then as named; null for none", async () => {
    const s = new LibraryService(testLibraryDir);
    const r = await s.handle("ldraw/images", new URLSearchParams(), "POST", async () =>
      JSON.stringify({ names: ["87079PXF.png", "textures/87079pxf.png", "nope.png"] }),
    );
    const { files } = JSON.parse(r!.body) as { files: Record<string, string | null> };
    const png = Buffer.from(files["87079PXF.png"]!, "base64");
    expect([...png.subarray(1, 4)].map((c) => String.fromCharCode(c)).join("")).toBe("PNG");
    expect(files["textures/87079pxf.png"]).toBe(files["87079PXF.png"]);
    expect(files["nope.png"]).toBeNull();
  });
});

/** A mesh's triangles, each its corners' place and image coordinates (rounded), in a canonical order. */
function texturedTriangles(l: LodData): string[] {
  const corner = (v: number) =>
    [...l.positions.subarray(v * 3, v * 3 + 3), ...(l.texcoords?.subarray(v * 3, v * 3 + 3) ?? [0, 0, 0])]
      .map((x) => (Math.round(x * 1e4) / 1e4).toString())
      .join(",");
  const out: string[] = [];
  for (let t = 0; t < l.indices.length; t += 3) {
    const c = [0, 1, 2].map((k) => corner(l.indices[t + k]));
    const first = c.indexOf([...c].sort()[0]);
    out.push([0, 1, 2].map((k) => c[(first + k) % 3]).join(" "));
  }
  return out.sort();
}

describe.runIf(LibraryService.isLibrary(testLibraryDir))("a model's texmap laid on a part's geometry (withTexmap)", () => {
  // Each laid on a part as flatten writes it (see texmappedPart), and as the part's own geometry with it laid on.
  const cases: [string, string][] = [
    ["3068b.dat", "PLANAR -20 -8 -20 20 -8 -20 -20 -8 20"],
    ["3062b.dat", "CYLINDRICAL 0 -24 0 0 0 0 0 -24 -10 360"], // all the way round: a seam
    ["3626c.dat", "SPHERICAL 0 -12 0 0 -12 -10 0 -24 0 360 180"],
    ["87079pxf.dat", "PLANAR -40 -8 -20 40 -8 -20 -40 -8 20"], // printed itself: its print wins where it has one
  ];
  it("draws as building the generated part does: the same triangles, each corner in the same place on the same image", async () => {
    const { files, colors } = await libraryFiles(cases.map(([n]) => n));
    const images: string[] = [];
    const image = (n: string) => (images.includes(n) ? images.indexOf(n) : images.push(n) - 1);
    const resolve = (n: string) => files.get(n);
    for (const [name, tex] of cases) {
      const text = [`0 !TEXMAP START ${tex} model.png`, `1 16 0 0 0 1 0 0 0 1 0 0 0 1 ${name}`, "0 !TEXMAP END", ""].join("\n");
      const wrapper = parseLDraw(text, "bricked-texmap/x.dat")[0];
      wrapper.kind = "part";
      const t = texmappedPartOf(wrapper)!;
      expect(t.part).toBe(name);
      const built = buildPartGeometry(wrapper, resolve, colors, new Set(), () => 0, image);
      const base = buildPartGeometry(files.get(name)!, resolve, colors, new Set(), () => 0, image);
      const laid = withTexmap(base, projectionOf(t.texmap, ID)!, image("model.png"));
      expect(texturedTriangles(laid), name).toEqual(texturedTriangles(built));
      const model = Math.abs(image("model.png") + 1);
      expect([...laid.texcoords!].filter((v, i) => i % 3 === 2 && Math.abs(v) === model).length, name).toBeGreaterThan(9);
      if (built.lod1) expect(texturedTriangles(laid.lod1!), `${name} lod1`).toEqual(texturedTriangles(built.lod1));
      // The part's own geometry is left as it was, and its winding with it (BFC: the generated part has none).
      expect(laid.bevel).toEqual(base.bevel);
      expect(base.texcoords === undefined || !base.texcoords.some((v, i) => i % 3 === 2 && v === image("model.png") + 1)).toBe(true);
    }
    // (The printed tile keeps its own print: some triangles on another image than the model's.)
    const printed = withTexmap(
      buildPartGeometry(files.get("87079pxf.dat")!, resolve, colors, new Set(), () => 0, image),
      projectionOf(
        texmappedPartOf(
          parseLDraw(`0 !TEXMAP START ${cases[3][1]} model.png\n1 16 0 0 0 1 0 0 0 1 0 0 0 1 87079pxf.dat\n0 !TEXMAP END\n`, "x.dat")[0],
        )!.texmap,
        ID,
      )!,
      image("model.png"),
    );
    const layers = new Set([...printed.texcoords!].filter((_, i) => i % 3 === 2));
    expect(layers.size).toBe(2);
  });

  it("knows only the generated form: a texmap, the part once as it is, END", () => {
    const file = (lines: string[]) => parseLDraw(lines.join("\n"), "x.dat")[0];
    const start = "0 !TEXMAP START PLANAR 0 0 0 1 0 0 0 0 1 a.png";
    expect(texmappedPartOf(file([start, "1 16 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat", "0 !TEXMAP END"]))?.part).toBe("3001.dat");
    expect(texmappedPartOf(file([start, "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat", "0 !TEXMAP END"]))).toBeNull();
    expect(texmappedPartOf(file([start, "1 16 0 -8 0 1 0 0 0 1 0 0 0 1 3001.dat", "0 !TEXMAP END"]))).toBeNull();
    expect(texmappedPartOf(file([start, "1 16 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat", "3 16 0 0 0 1 0 0 0 0 1", "0 !TEXMAP END"]))).toBeNull();
  });
});

describe("images embedded in a model (0 !DATA)", () => {
  // A 1 x 1 PNG, base64 (made here, not taken from anywhere), split over two lines as files carry it.
  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4/5/hPwAHAQL/lG4ldwAAAABJRU5ErkJggg==";
  const text = [
    "0 FILE main.ldr",
    "1 16 0 0 0 1 0 0 0 1 0 0 0 1 printed.dat",
    "0 NOFILE",
    "0 FILE printed.dat",
    "0 !LDRAW_ORG Unofficial_Part",
    "0 !TEXMAP START PLANAR -10 0 -10 10 0 -10 -10 0 10 Pic.png",
    "0 !: 4 16 -10 0 -10 10 0 -10 10 0 10 -10 0 10",
    "0 !TEXMAP END",
    "0 NOFILE",
    "0 !DATA Pic.png",
    `0 !: ${PNG.slice(0, 40)}`,
    `0 !: ${PNG.slice(40)}`,
    "",
  ].join("\r\n");

  it("is a data file of its own: written back as it was, neither a submodel nor a part", () => {
    const doc = parseDocument(text, "m.mpd");
    expect(doc.files.map((f) => f.key)).toEqual(["main.ldr", "printed.dat", "pic.png"]);
    const data = doc.files[2];
    expect(isDataFile(data)).toBe(true);
    expect(isDataFile(doc.files[1])).toBe(false);
    expect(isEmbeddedPart(data)).toBe(false);
    expect(submodelFiles(doc)).toEqual([]);
    expect(writeDocument(doc)).toBe(text);
  });

  it("gives its image, base64, by its normalised name", () => {
    expect(embeddedImages(parseDocument(text, "m.mpd"))).toEqual([{ name: "pic.png", data: PNG }]);
  });

  it("isn't geometry to the library parser", () => {
    const files = parseLDraw(text, "m.mpd");
    expect(files.map((f) => f.name)).toEqual(["main.ldr", "printed.dat"]);
    expect(files[1].commands.map((c) => c.t)).toEqual(["texmap", 4, "texend"]);
  });
});

describe("images embedded in a model the older way (0 FILE, then 0 !DATA START)", () => {
  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
  const text = [
    "0 FILE main.ldr",
    "1 16 0 0 0 1 0 0 0 1 0 0 0 1 printed.dat",
    "0 FILE printed.dat",
    "0 !LDRAW_ORG Unofficial_Part",
    "0 !TEXMAP START PLANAR -10 0 -10 10 0 -10 -10 0 10 pic.png",
    "4 16 -10 0 -10 10 0 -10 10 0 10 -10 0 10",
    "0 !TEXMAP END",
    "",
    "0 FILE pic.png",
    "0 !DATA START",
    `0 !:${PNG.slice(0, 40)}`,
    `0 !:${PNG.slice(40)}`,
    "0 !DATA END",
    "",
  ].join("\n");

  it("is a data file, written back as it was, and gives its image", () => {
    const doc = parseDocument(text, "m.mpd");
    expect(doc.files.map((f) => [f.key, isDataFile(f)])).toEqual([
      ["main.ldr", false],
      ["printed.dat", false],
      ["pic.png", true],
    ]);
    expect(isEmbeddedPart(doc.files[2])).toBe(false);
    expect(submodelFiles(doc)).toEqual([]);
    expect(embeddedImages(doc)).toEqual([{ name: "pic.png", data: PNG }]);
    expect(writeDocument(doc)).toBe(text);
  });

  it("isn't a file to the library parser", () => {
    expect(parseLDraw(text, "m.mpd").map((f) => f.name)).toEqual(["main.ldr", "printed.dat"]);
  });
});

describe("Studio's textures (PE_TEX_INFO)", () => {
  const text = [
    "0 FILE custom.dat",
    "0 Custom brick",
    "0 PE_TEX_PATH -1",
    "0 PE_TEX_INFO aGVsbG8=",
    "1 16 0 0 0 1 0 0 0 1 0 0 0 1 s/inner.dat",
    // The front face, its top corners at the image's top (Studio's v runs from the bottom).
    "3 16 -10 0 -10 -10 24 -10 10 24 -10 0 1 0 0 1 0",
    "3 16 -10 0 -10 10 24 -10 10 0 -10 0 1 1 0 1 1",
    "3 16 0 -5 0 1 -5 0 0 -5 1",
    "0 NOFILE",
    "0 FILE s/inner.dat",
    "0 Inner",
    "3 16 -10 30 -10 10 30 -10 10 30 10 0.25 0.25 0.75 0.25 0.75 0.75",
    "0 NOFILE",
  ].join("\n");
  const [custom, inner] = parseLDraw(text, "custom.dat");

  it("reads the image (by a key from its content) and each triangle's own coordinates", () => {
    const key = imageHash("aGVsbG8=");
    expect(key).toMatch(/^data:/);
    expect(custom.ownImages).toEqual(new Map([[key, "aGVsbG8="]]));
    expect(custom.commands.map((c) => c.t)).toEqual(["studiotex", 1, 3, 3, 3]);
    expect(custom.commands[0]).toEqual({ t: "studiotex", image: key, path: [] });
    expect((custom.commands[2] as { uv?: number[] }).uv).toEqual([0, 1, 0, 0, 1, 0]);
    expect((custom.commands[4] as { uv?: number[] }).uv).toBeUndefined();
    expect(imageHash("aGVsbG8x")).not.toBe(key);
  });

  it("lays it on the triangles with coordinates, in the file and the files it draws, v from the top", () => {
    const files = new Map([
      ["custom.dat", custom],
      ["s/inner.dat", inner],
    ]);
    const images: string[] = [];
    const g = buildPartGeometry(
      custom,
      (n) => files.get(n),
      new Map(),
      new Set(),
      () => 0,
      (n) => {
        if (!images.includes(n)) images.push(n);
        return images.indexOf(n);
      },
    );
    expect(images).toEqual([imageHash("aGVsbG8=")]);
    const t = g.texcoords!;
    const at = (x: number, y: number, z: number) => {
      const out: number[][] = [];
      for (let v = 0; v < g.positions.length / 3; v++) {
        const p = g.positions.subarray(v * 3, v * 3 + 3);
        if (Math.abs(p[0] - x) + Math.abs(p[1] - y) + Math.abs(p[2] - z) < 1e-4) out.push([...t.subarray(v * 3, v * 3 + 3)]);
      }
      return out;
    };
    expect(at(-10, 0, -10)).toEqual([[0, 0, 1]]);
    expect(at(10, 24, -10)).toEqual([[1, 1, 1]]);
    expect(at(10, 0, -10)).toEqual([[1, 0, 1]]);
    expect(at(10, 30, 10)).toEqual([[0.75, 0.25, 1]]);
    expect(at(1, -5, 0)).toEqual([[0, 0, 0]]); // (no coordinates: not textured)
  });

  it("with PE_TEX_PATH, only on the lines it picks: by index among the file's type 1, 3 and 4 lines, down through files", () => {
    // Two images: A on the second line of what the first line draws, B on the whole of what the third draws.
    const text = [
      "0 FILE c.dat",
      "0 PE_TEX_PATH 0 1",
      "0 PE_TEX_INFO QUFBQQ==",
      "0 PE_TEX_PATH 2",
      "0 PE_TEX_INFO QkJCQg==",
      "1 16 0 0 0 1 0 0 0 1 0 0 0 1 s/two.dat",
      "2 16 0 0 0 1 1 1",
      "3 16 0 9 0 1 9 0 0 9 1 0 0 1 0 0 1",
      "1 16 0 100 0 1 0 0 0 1 0 0 0 1 s/two.dat",
      "0 NOFILE",
      "0 FILE s/two.dat",
      "3 16 0 1 0 1 1 0 0 1 1 0 0 1 0 0 1",
      "3 16 0 2 0 1 2 0 0 2 1 0 0 1 0 0 1",
      "0 NOFILE",
    ].join("\n");
    const parsed = parseLDraw(text, "c.dat");
    expect(parsed[0].commands.filter((c) => c.t === "studiotex").map((c) => (c as { path: number[] }).path)).toEqual([[0, 1], [2]]);
    const files = new Map(parsed.map((f) => [f.name, f]));
    const images: string[] = [];
    const g = buildPartGeometry(
      parsed[0],
      (n) => files.get(n),
      new Map(),
      new Set(),
      () => 0,
      (n) => {
        if (!images.includes(n)) images.push(n);
        return images.indexOf(n);
      },
    );
    const layerAt = (y: number) => {
      const out = new Set<number>();
      for (let v = 0; v < g.positions.length / 3; v++) if (Math.abs(g.positions[v * 3 + 1] - y) < 1e-4) out.add(g.texcoords![v * 3 + 2]);
      return [...out];
    };
    const [a, b] = [imageHash("QUFBQQ=="), imageHash("QkJCQg==")].map((k) => images.indexOf(k) + 1);
    expect(layerAt(1)).toEqual([0]); // (the first line's file, its first line)
    expect(layerAt(2)).toEqual([a]);
    expect(layerAt(9)).toEqual([0]); // (this file's own triangle: neither path picks it)
    expect(layerAt(101)).toEqual([b]);
    expect(layerAt(102)).toEqual([b]);
  });

  it("leaves out a PE_TEX_INFO that gives a box to project through (not drawn yet), and reads no image from its numbers", () => {
    const [f] = parseLDraw(
      ["0 FILE c.dat", "0 PE_TEX_PATH 5 0", "0 PE_TEX_INFO 1 0 0 0 1 0 0 0 1 0 0 0 -1 -1 1 1 QUFBQQ==", "3 16 0 0 0 1 0 0 0 0 1"].join(
        "\n",
      ),
      "c.dat",
    );
    expect(f.commands.map((c) => c.t)).toEqual([3]);
    expect(f.ownImages).toBeUndefined();
  });
});
