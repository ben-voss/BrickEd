// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { parseDocument, writeDocument } from "@core/document/io";
import { flatten } from "@core/document/flatten";
import { partsList } from "@core/document/partsList";
import { History, ReplaceFileLines } from "@core/document/history";
import type { ModelFile, PartRef } from "@core/document/Document";
import { PathCurve, frameMat, type V3 } from "@core/flex/curve";
import { flexKindOf, type FlexKind } from "@core/flex/families";
import { regenerate, withPoint } from "@core/flex/generate";
import { formatMeta, headerLines, isPathFile, parseMeta, readPath, unitParam } from "@core/flex/ldcadPath";
import { countedPart, newPathFile } from "@core/flex/pathFile";

const refs = (f: ModelFile) => f.lines.filter((l): l is PartRef => l.kind === "ref");
const pos = (m: number[]): V3 => [m[9], m[10], m[11]];
const yAxis = (m: number[]): V3 => [m[1], m[4], m[7]];
const close = (a: readonly number[], b: readonly number[], eps = 1e-3) => a.every((v, i) => Math.abs(v - b[i]) < eps);
const kind = (part: string, description: string): FlexKind => flexKindOf(part, description)!;

/** A path file in LDCad 1.6's layout (as its files are written), with a key this code doesn't know. */
const LDCAD = [
  "0 FILE main.ldr",
  "1 4 0 32 -60 1 0 0 0 1 0 0 0 1 hose-1.ldr",
  "0 NOFILE",
  "0 FILE hose-1.ldr",
  "0 Author: LDCad",
  "0 !CATEGORY technic",
  "0 !LDCAD CONTENT [type=path] [addFallBack=default] [looped=false] [displayKind=mm] [curveStep=0] [displayLenCor=0]",
  "",
  "0 !LDCAD PATH_POINT [type=bezier] [posOri=0 0 0 1 0 0 0 1 0 0 0 1] [prevCPDist=25] [nextCPDist=25] [cirR=20] [cirDir=xyCW] [prevYRoll=0] [nextYRoll=0]",
  "0 !LDCAD PATH_POINT [type=bezier] [posOri=0 -140 0 1 0 0 0 1 0 0 0 1] [prevCPDist=25] [nextCPDist=25] [cirR=20] [cirDir=xyCW] [prevYRoll=0] [nextYRoll=0]",
  "",
  "0 !LDCAD PATH_SKIN [donCol=16] [donOri=1 0 0 0 -1 0 0 0 -1] [donPart=77.dat] [donYSize=0.4mm] [donCen=partCen] [donFinScale=fitDon2Seg] [donPlace=refsStat] [segSize=2mm] [segsCnt=0] [someFutureKey=7]",
  "0 !LDCAD PATH_LENGTH [lenTarget=56mm] [lenMargin=2%] [partName=76289.dat] [partDescr=Flex-System Hose 7L]",
  "0 !LDCAD GENERATED [generator=LDCad 1.6b]",
  "0 // fallback",
  "1 16 0 -1 0 1 0 0 0 1 0 0 0 1 77.dat",
  "0 NOFILE",
  "",
].join("\r\n");

describe("LDCad path lines", () => {
  it("reads both spellings, and keeps the order and unknown keys of the parameters", () => {
    const meta = parseMeta("0 !LDCAD PATH_LENGTH [lenTarget=50mm] [lenMargin=2%] [x y=a b]")!;
    expect(meta.cmd).toBe("PATH_LENGTH");
    expect(meta.params).toEqual([
      ["lenTarget", "50mm"],
      ["lenMargin", "2%"],
      ["x y", "a b"],
    ]);
    expect(parseMeta("0 !PATH_POINT [type=bezier]")?.cmd).toBe("PATH_POINT");
    expect(parseMeta("0 CONTENT of the box")).toBeNull();
    expect(formatMeta(meta)).toBe("0 !LDCAD PATH_LENGTH [lenTarget=50mm] [lenMargin=2%] [x y=a b]");
    expect(unitParam(meta, "lenTarget", 0)).toBeCloseTo(125);
    expect(unitParam(meta, "lenMargin", 0, 200)).toBeCloseTo(4);
  });

  it("reads LDCad's layout, and a file left alone saves as it was", () => {
    const doc = parseDocument(LDCAD, "test.mpd");
    const file = doc.files[1];
    expect(isPathFile(file)).toBe(true);
    expect(isPathFile(doc.files[0])).toBe(false);
    const path = readPath(file)!;
    expect(path.points.map((p) => pos(p.m))).toEqual([
      [0, 0, 0],
      [0, -140, 0],
    ]);
    expect(path.skins).toHaveLength(1);
    expect(path.generated).toBeGreaterThan(0);
    expect(writeDocument(doc)).toBe(LDCAD);
  });

  it("writing the points back changes only the point lines, keeping other keys", () => {
    const file = parseDocument(LDCAD, "test.mpd").files[1];
    const path = readPath(file)!;
    const moved = withPoint(path.points, 1, [1, 0, 0, 0, 1, 0, 0, 0, 1, 10, -140, 0]);
    const header = headerLines(file, moved);
    const texts = header.map((l) => (l.kind === "raw" ? l.text : ""));
    expect(texts.filter((t) => t.includes("PATH_POINT"))[1]).toBe(
      "0 !LDCAD PATH_POINT [type=bezier] [posOri=10 -140 0 1 0 0 0 1 0 0 0 1] [prevCPDist=25] [nextCPDist=25] [cirR=20] [cirDir=xyCW] [prevYRoll=0] [nextYRoll=0]",
    );
    expect(texts.some((t) => t.includes("[someFutureKey=7]"))).toBe(true);
    // The points are where they were, and nothing generated is kept.
    expect(texts.findIndex((t) => t.includes("PATH_POINT"))).toBe(4);
    expect(texts.some((t) => t.includes("GENERATED"))).toBe(false);
  });
});

describe("path curve", () => {
  it("runs along each point's -Y, and measures a straight run exactly", () => {
    const curve = new PathCurve([
      { m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], prev: 25, next: 25 },
      { m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -140, 0], prev: 25, next: 25 },
    ]);
    expect(curve.length).toBeCloseTo(140, 6);
    expect(close(curve.sample(70).p, [0, -70, 0])).toBe(true);
    expect(close(curve.sample(70).t, [0, -1, 0])).toBe(true);
  });

  it("measures a quarter circle, and its frames end as the last point's", () => {
    const r = 100;
    const k = r * 0.5522847498; // the Bézier quarter circle
    // From the origin heading -Y, to (r, -r) heading +X.
    const start = frameMat([0, 0, 0], [0, -1, 0], [1, 0, 0]);
    const end = frameMat([r, -r, 0], [1, 0, 0], [0, 0, 1]);
    const curve = new PathCurve([
      { m: start, prev: k, next: k },
      { m: end, prev: k, next: k },
    ]);
    expect(curve.length / ((Math.PI * r) / 2)).toBeCloseTo(1, 3);
    expect(close(curve.frame(0), start)).toBe(true);
    expect(close(curve.frame(curve.length), end, 1e-6)).toBe(true);
  });
});

describe("flexible parts made straight, as the library's own", () => {
  it("knows its kinds from their descriptions", () => {
    expect(flexKindOf("14653-f1", "Pneumatic Tube 5L")).toMatchObject({ family: "pneumatic", length: 100, freeLength: true });
    expect(flexKindOf("14653-f2", "Pneumatic Tube 5L with End Bulges")?.end.part).toBe("71533k01.dat");
    expect(flexKindOf("76250", "Flex-System Hose 4L (80LDU)")).toMatchObject({ family: "flexSystem", length: 80, freeLength: false });
    expect(flexKindOf("3001", "Brick 2 x 4")).toBeNull();
  });

  // The library's 14653-f1.dat: ends 71533k02 at x = -50 (pointing +X) and 50 (pointing -X), 71533k03 x 100 from -50.
  it("pneumatic tube 5L: the plain ends where the library has them, the tube between", () => {
    const f = newPathFile(kind("14653-f1", "Pneumatic Tube 5L"), "tube-1.ldr");
    const ends = refs(f).filter((r) => r.file === "71533k02.dat");
    expect(ends.map((r) => pos(r.m))).toEqual([
      [-50, 0, 0],
      [50, 0, 0],
    ]);
    expect(close(yAxis(ends[0].m), [1, 0, 0])).toBe(true);
    expect(close(yAxis(ends[1].m), [-1, 0, 0])).toBe(true);
    const tube = refs(f).filter((r) => r.file === "71533k03.dat");
    expect(tube).toHaveLength(25);
    // Each a 4 LDU piece along +X, end to end from -50 to 50.
    tube.forEach((r, i) => {
      expect(close(pos(r.m), [-50 + 4 * i, 0, 0])).toBe(true);
      expect(close(yAxis(r.m), [4, 0, 0])).toBe(true);
    });
  });

  // The library's 14653-f2.dat: the tube from -30 to 30, bulged ends 71533k01 at -30 (pointing -X) and 30 (pointing +X).
  it("pneumatic tube with end bulges: the bulged ends 20 in, pointing out", () => {
    const f = newPathFile(kind("14653-f2", "Pneumatic Tube 5L with End Bulges"), "tube-2.ldr");
    const ends = refs(f).filter((r) => r.file === "71533k01.dat");
    expect(ends.map((r) => pos(r.m))).toEqual([
      [-30, 0, 0],
      [30, 0, 0],
    ]);
    expect(close(yAxis(ends[0].m), [-1, 0, 0])).toBe(true);
    expect(close(yAxis(ends[1].m), [1, 0, 0])).toBe(true);
    const tube = refs(f).filter((r) => r.file === "71533k03.dat");
    expect(close(pos(tube[0].m), [-30, 0, 0])).toBe(true);
    const last = tube[tube.length - 1];
    expect(
      close(
        pos(last.m).map((v, i) => v + yAxis(last.m)[i]),
        [30, 0, 0],
      ),
    ).toBe(true);
  });

  // The library's 76250.dat: ends u9053 at y = 0 and 80, 77 x 78 from y = 1.
  it("Flex-System hose 4L: ends at 0 and 80, the hose from 1 to 79", () => {
    const f = newPathFile(kind("76250", "Flex-System Hose 4L (80LDU)"), "hose-1.ldr");
    const ends = refs(f).filter((r) => r.file === "u9053.dat");
    expect(ends.map((r) => pos(r.m))).toEqual([
      [0, 0, 0],
      [0, 80, 0],
    ]);
    const hose = refs(f).filter((r) => r.file === "77.dat");
    expect(close(pos(hose[0].m), [0, 1, 0])).toBe(true);
    const last = hose[hose.length - 1];
    expect(
      close(
        pos(last.m).map((v, i) => v + yAxis(last.m)[i]),
        [0, 79, 0],
      ),
    ).toBe(true);
  });

  it("bends: moving an end regenerates the tube along the curve, still joined end to end", () => {
    const f = newPathFile(kind("14653-f1", "Pneumatic Tube 5L"), "tube-1.ldr");
    const path = readPath(f)!;
    // The far end moved up and turned to head up (-Y): the tube curves.
    const end = frameMat([20, -60, 0], [0, -1, 0], [1, 0, 0]);
    const lines = regenerate(f, withPoint(path.points, 1, end));
    const bent = { ...f, lines };
    const tube = refs(bent).filter((r) => r.file === "71533k03.dat");
    for (let i = 0; i + 1 < tube.length; i++) {
      const tip = pos(tube[i].m).map((v, k) => v + yAxis(tube[i].m)[k]);
      expect(close(tip, pos(tube[i + 1].m), 1e-6)).toBe(true);
    }
    const last = tube[tube.length - 1];
    expect(
      close(
        pos(last.m).map((v, k) => v + yAxis(last.m)[k]),
        [20, -60, 0],
        1e-6,
      ),
    ).toBe(true);
    // The end piece went with the end, pointing back along the tube (+Y); the other stayed.
    const ends = refs(bent).filter((r) => r.file === "71533k02.dat");
    expect(readPath(bent)!.points).toHaveLength(2);
    expect(pos(ends[0].m)).toEqual([-50, 0, 0]);
    expect(close(pos(ends[1].m), [20, -60, 0])).toBe(true);
    expect(close(yAxis(ends[1].m), [0, 1, 0])).toBe(true);
  });

  it("a tight bend keeps the tube round: each piece's X and Z square to its Y and to each other", () => {
    const f = newPathFile(kind("14653-f1", "Pneumatic Tube 5L"), "tube-1.ldr");
    const path = readPath(f)!;
    // The start turned to head across the tube (-Z) and moved down: an S bend.
    const start = frameMat([-50, 48, 0], [0, 0, -1], [0, 1, 0]);
    const bent = { ...f, lines: regenerate(f, withPoint(path.points, 0, start)) };
    const tube = refs(bent).filter((r) => r.file === "71533k03.dat");
    expect(tube.length).toBeGreaterThan(10);
    const col = (m: number[], i: number): V3 => [m[i], m[3 + i], m[6 + i]];
    const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    for (const r of tube) {
      const [x, y, z] = [col(r.m, 0), col(r.m, 1), col(r.m, 2)];
      expect(Math.abs(dot(x, y))).toBeLessThan(1e-9);
      expect(Math.abs(dot(z, y))).toBeLessThan(1e-9);
      expect(Math.abs(dot(x, z))).toBeLessThan(1e-9);
      expect(Math.hypot(...x)).toBeCloseTo(1, 9);
      expect(Math.hypot(...z)).toBeCloseTo(1, 9);
    }
  });
});

describe("flexible parts in a model", () => {
  const model = (file: ModelFile) => {
    const text = [
      "0 FILE main.ldr",
      "1 4 0 0 0 1 0 0 0 1 0 0 0 1 tube-1.ldr",
      "1 1 0 -50 0 1 0 0 0 1 0 0 0 1 tube-1.ldr",
      "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat",
      "0 NOFILE",
    ].join("\n");
    const doc = parseDocument(text, "m.mpd");
    doc.files.push(file);
    return doc;
  };

  it("counts each copy once, as the library part it is, in the colour it is placed in", () => {
    const doc = model(newPathFile(kind("14653-f1", "Pneumatic Tube 5L"), "tube-1.ldr"));
    expect(countedPart(doc.files[1])).toBe("14653-f1.dat");
    const list = partsList(flatten(doc).placements);
    expect(list).toEqual([
      { part: "3001.dat", color: 4, count: 1 },
      { part: "14653-f1.dat", color: 1, count: 1 },
      { part: "14653-f1.dat", color: 4, count: 1 },
    ]);
  });

  it("an LDCad path without a part name counts its pieces", () => {
    const doc = parseDocument(LDCAD.replace(" [partName=76289.dat]", ""), "t.mpd");
    expect(countedPart(doc.files[1])).toBeNull();
    expect(partsList(flatten(doc).placements)).toEqual([{ part: "77.dat", color: 4, count: 1 }]);
  });

  it("regenerating is one undoable step", () => {
    const doc = model(newPathFile(kind("14653-f1", "Pneumatic Tube 5L"), "tube-1.ldr"));
    const file = doc.files[1];
    const before = writeDocument(doc);
    const history = new History(() => doc);
    const path = readPath(file)!;
    history.apply(
      new ReplaceFileLines("Bend", file.key, regenerate(file, withPoint(path.points, 1, frameMat([20, -60, 0], [0, -1, 0], [1, 0, 0])))),
    );
    const bent = writeDocument(doc);
    expect(bent).not.toBe(before);
    history.undo();
    expect(writeDocument(doc)).toBe(before);
    history.redo();
    expect(writeDocument(doc)).toBe(bent);
  });
});
