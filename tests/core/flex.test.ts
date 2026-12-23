// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { parseDocument, writeDocument } from "@core/document/io";
import { flatten } from "@core/document/flatten";
import { partsList } from "@core/document/partsList";
import { History, ReplaceFileLines } from "@core/document/history";
import type { DocLine, ModelFile, PartRef } from "@core/document/Document";
import { PathCurve, frameMat, type V3 } from "@core/flex/curve";
import {
  attach,
  attachedRefs,
  attachedVias,
  attachmentsOf,
  followed,
  followedInside,
  shiftedAttachments,
  withoutViaAttachments,
} from "@core/flex/attach";
import { drooped, hang } from "@core/flex/hang";
import { boxesOf, groundBox, pushOut, pushedOut } from "@core/flex/avoid";
import { flipped, quickShape } from "@core/flex/shapes";
import { flexKindOf, type FlexKind } from "@core/flex/families";
import { regenerate, withPoint } from "@core/flex/generate";
import {
  circleParam,
  formatMeta,
  headerLines,
  isPathFile,
  parseMeta,
  readPath,
  unitParam,
  withTwist,
  type PathPoint,
} from "@core/flex/ldcadPath";
import {
  countedPart,
  countedTube,
  flexStatus,
  newPathFile,
  reshape,
  shortestReaching,
  twistOf,
  withKind,
  type Candidate,
} from "@core/flex/pathFile";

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

  it("runs straight for an end's lead (onto a nozzle) before it bends, its points where they are", () => {
    const start = frameMat([0, 0, 0], [0, -1, 0], [1, 0, 0]);
    const end = frameMat([100, -100, 0], [1, 0, 0], [0, 0, 1]);
    const points = (lead?: number) => [
      { m: start, prev: 40, next: 40, lead },
      { m: end, prev: 40, next: 40, lead },
    ];
    const led = new PathCurve(points(14));
    for (const s of [0, 5, 10, 14]) {
      expect(close(led.sample(s).p, [0, -s, 0], 1e-6)).toBe(true);
      expect(close(led.sample(s).t, [0, -1, 0], 1e-6)).toBe(true);
      // Arriving: the last 14 straight along the end's way.
      expect(close(led.sample(led.length - s).p, [100 - s, -100, 0], 1e-6)).toBe(true);
    }
    expect(led.pointAt).toEqual([0, led.length]);
    // Without: bending at once (off the line within those 14).
    expect(Math.abs(new PathCurve(points()).sample(14).p[0])).toBeGreaterThan(0.1);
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

  // The library's 76289-f1.dat (unofficial): ends at x = -30 and 30, legs of 22.876 going -Z, a half circle of radius 30
  // round (0, 0, -22.876) between: 140 LDU of the straight 7L hose, bent.
  it("a pre-curved Flex-System hose (Curved R30): laid out as the library part is, a U-turn, as long as the straight one", () => {
    const k = kind("76289-f1", "Technic Flex-System Hose  7L (140LDU) - Curved R30");
    expect(k).toMatchObject({ family: "flexSystem", length: 140, freeLength: false });
    const f = newPathFile(k, "hose-1.ldr");
    const ends = refs(f).filter((r) => r.file === "u9053.dat");
    expect(ends.map((r) => pos(r.m).map((v) => Math.round(v * 1000) / 1000 + 0))).toEqual([
      [-30, 0, 0],
      [30, 0, 0],
    ]);
    // Both pointing into the hose, -Z.
    expect(ends.every((r) => close(yAxis(r.m), [0, 0, -1]))).toBe(true);
    expect(new PathCurve(readPath(f)!.points).length).toBeCloseTo(140, 0);
    // Every piece of hose on the library part's shape: the legs, or the half circle.
    const onShape = (p: number[]) => {
      const [x, , z] = p;
      if (z >= -22.876 - 1e-3) return Math.abs(Math.abs(x) - 30) < 0.05;
      return Math.abs(Math.hypot(x, z + 22.876) - 30) < 0.05;
    };
    expect(
      refs(f)
        .filter((r) => r.file === "77.dat")
        .every((r) => onShape(pos(r.m)) && Math.abs(pos(r.m)[1]) < 1e-6),
    ).toBe(true);
    // Not offered for a hose that is too short: the straight 7L is.
    const hoses: Candidate[] = [
      { part: "76289-f1.dat", description: "Technic Flex-System Hose  7L (140LDU) - Curved R30" },
      { part: "76289.dat", description: "Technic Flex-System Hose  7L (140LDU)" },
    ];
    expect(shortestReaching(hoses, "flexSystem", 120)?.part).toBe("76289.dat");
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

describe("the automatic curve", () => {
  const hose4 = () => newPathFile(kind("76250", "Technic Flex-System Hose  4L (80LDU)"), "76250-flex-1.ldr");
  const pointsOf = (f: ModelFile) => readPath(f)!.points;
  const lengthOf = (f: ModelFile) => new PathCurve(pointsOf(f)).length;

  it("leaves a straight hose at its length as it is: handles a third each", () => {
    const f = hose4();
    const lines = reshape(f, pointsOf(f));
    const again = { ...f, lines };
    expect(pointsOf(again).map((p) => [p.prev, p.next])).toEqual(pointsOf(f).map((p) => [p.prev, p.next]));
    expect(flexStatus(again)).toMatchObject({ length: 80, target: 80, tooShort: false });
  });

  it("keeps a fixed-length hose its length when its ends come closer, bowing out", () => {
    const f = hose4();
    // The far end 50 along and 20 across, still heading the same way.
    const end = frameMat([20, 50, 0], [0, 1, 0], [1, 0, 0]);
    const bent = { ...f, lines: reshape(f, withPoint(pointsOf(f), 1, end)) };
    expect(lengthOf(bent)).toBeCloseTo(80, 0);
    expect(flexStatus(bent)!.tooShort).toBe(false);
  });

  it("says a hose is too short when its ends are too far apart, and offers the shortest that reaches", () => {
    const f = hose4();
    const end = frameMat([0, 190, 0], [0, 1, 0], [1, 0, 0]);
    const stretched = { ...f, lines: reshape(f, withPoint(pointsOf(f), 1, end)) };
    const status = flexStatus(stretched)!;
    expect(status.tooShort).toBe(true);
    expect(status.length).toBeCloseTo(190, 3); // as short as it goes: straight
    const hoses: Candidate[] = [4, 5, 9, 10, 11].map((n) => ({
      part: `hose${n}.dat`,
      description: `Technic Flex-System Hose ${n}L (${n * 20}LDU)`,
    }));
    hoses.push({ part: "curved.dat", description: "Technic Flex-System Hose 7L (140LDU) - Curved R30" });
    hoses.push({ part: "14653-f1.dat", description: "Technic Pneumatic Tube 5L" });
    const offer = shortestReaching(hoses, status.kind.family, status.length)!;
    expect(offer.part).toBe("hose10.dat");

    // Made into that one: its PATH_LENGTH and description say so, and the path is its length.
    const longer = { ...stretched, lines: withKind(stretched, flexKindOf(offer.part, offer.description)!)! };
    expect(countedPart(longer)).toBe("hose10.dat");
    expect(longer.lines[0]).toEqual({ kind: "raw", text: "0 Technic Flex-System Hose 10L (200LDU)" });
    expect(flexStatus(longer)).toMatchObject({ target: 200, tooShort: false });
    expect(lengthOf(longer)).toBeCloseTo(200, 0);
    // Not into another family.
    expect(withKind(longer, kind("14653-f1", "Pneumatic Tube 5L"))).toBeNull();
  });

  it("cut to length (pneumatic): the gentlest bend, about 0.39 of the chord for a quarter turn", () => {
    const f = newPathFile(kind("14653-f1", "Pneumatic Tube 5L"), "tube-1.ldr");
    // From (-50, 0, 0) heading +X, to (0, -50, 0) heading up (-Y): a quarter circle of radius 50.
    const end = frameMat([0, -50, 0], [0, -1, 0], [1, 0, 0]);
    const bent = { ...f, lines: reshape(f, withPoint(pointsOf(f), 1, end)) };
    const [a, b] = pointsOf(bent);
    const chord = Math.hypot(50, 50);
    expect(a.next / chord).toBeCloseTo(0.4, 1);
    expect(b.prev / chord).toBeCloseTo(0.4, 1);
    expect(flexStatus(bent)).toMatchObject({ target: null, tooShort: false });
    expect(lengthOf(bent)).toBeCloseTo((Math.PI / 2) * 50, 0);
  });

  it("leaves the handles of a path it wasn't made for (LDCad's) alone", () => {
    const doc = parseDocument(LDCAD, "m.mpd");
    const f = doc.files.find((x) => isPathFile(x))!;
    const before = pointsOf(f).map((p) => [p.prev, p.next]);
    const lines = reshape(f, pointsOf(f));
    expect(pointsOf({ ...f, lines }).map((p) => [p.prev, p.next])).toEqual(before);
  });
});

describe("pneumatic tubing counts as the shortest standard tube long enough", () => {
  const tubes: Candidate[] = [4, 5, 6, 7, 10].flatMap((n) => [
    { part: `plain${n}.dat`, description: `Technic Pneumatic Tube ${n}L` },
    { part: `bulged${n}.dat`, description: `Technic Pneumatic Tube ${n}L with End Bulges` },
  ]);
  tubes.push({ part: "76250.dat", description: "Technic Flex-System Hose 4L (80LDU)" });

  it("picks by family, ends and length; past the longest, the longest", () => {
    const plain = kind("14653-f1", "Pneumatic Tube 5L");
    const bulged = kind("14653-f2", "Pneumatic Tube 5L with End Bulges");
    expect(countedTube(tubes, plain, 100)?.part).toBe("plain5.dat");
    expect(countedTube(tubes, plain, 100.3)?.part).toBe("plain5.dat"); // measured to a fraction
    expect(countedTube(tubes, plain, 101)?.part).toBe("plain6.dat");
    expect(countedTube(tubes, bulged, 101)?.part).toBe("bulged6.dat");
    expect(countedTube(tubes, plain, 30)?.part).toBe("plain4.dat");
    expect(countedTube(tubes, plain, 500)?.part).toBe("plain10.dat");
    expect(countedTube([], plain, 100)).toBeNull();
  });

  it("follows the path's length as its ends move, in the file (PATH_LENGTH, description) and the parts list", () => {
    const f = newPathFile(kind("14653-f1", "Pneumatic Tube 5L"), "14653-f1-flex-1.ldr");
    const points = readPath(f)!.points;
    // The far end 30 further on: 130 long, so a 7L (140).
    const longer = { ...f, lines: reshape(f, withPoint(points, 1, frameMat([80, 0, 0], [1, 0, 0], [0, 1, 0])), {}, tubes) };
    expect(new PathCurve(readPath(longer)!.points).length).toBeCloseTo(130, 3);
    expect(countedPart(longer)).toBe("plain7.dat");
    expect(longer.lines[0]).toEqual({ kind: "raw", text: "0 Technic Pneumatic Tube 7L" });
    expect(flexStatus(longer)).toMatchObject({ length: expect.closeTo(130, 3), target: null, tooShort: false });
    const doc = parseDocument("0 FILE main.ldr\n1 4 0 0 0 1 0 0 0 1 0 0 0 1 14653-f1-flex-1.ldr\n0 NOFILE\n", "m.mpd");
    doc.files.push(longer);
    expect(partsList(flatten(doc).placements).map((e) => [e.part, e.count])).toEqual([["plain7.dat", 1]]);

    // Back where it was: a 5L again.
    const back = { ...longer, lines: reshape(longer, points, {}, tubes) };
    expect(countedPart(back)).toBe("plain5.dat");
    expect(back.lines[0]).toEqual({ kind: "raw", text: "0 Technic Pneumatic Tube 5L" });
  });

  it("leaves a fixed-length hose counted as itself", () => {
    const f = newPathFile(kind("76250", "Technic Flex-System Hose  4L (80LDU)"), "76250-flex-1.ldr");
    const lines = reshape(f, withPoint(readPath(f)!.points, 1, frameMat([0, 300, 0], [0, 1, 0], [1, 0, 0])), {}, tubes);
    expect(countedPart({ ...f, lines })).toBe("76250.dat");
  });
});

describe("twist", () => {
  const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const xAxis = (m: number[]): V3 => [m[0], m[3], m[6]];
  // Straight, 100 along +Y (heading +Y: its -Y is +Y), X across.
  const straight = [
    { m: frameMat([0, 0, 0], [0, 1, 0], [1, 0, 0]), prev: 0, next: 33 },
    { m: frameMat([0, 100, 0], [0, 1, 0], [1, 0, 0]), prev: 33, next: 0 },
  ];

  it("spreads a twist evenly along the path, whole turns and all", () => {
    const curve = new PathCurve(straight, Math.PI * 3); // 540°
    const start = curve.sample(0).x;
    const at = (f: number) => dot(curve.sample(curve.length * f).x, start);
    expect(at(1 / 6)).toBeCloseTo(0, 3); // 90°
    expect(at(1 / 3)).toBeCloseTo(-1, 3); // 180°
    expect(at(2 / 3)).toBeCloseTo(1, 3); // 360°
    expect(at(1)).toBeCloseTo(-1, 3); // 540°
    expect(curve.roll).toBe(Math.PI * 3);
    // Without one, the points' own rolls: none here.
    expect(new PathCurve(straight).roll).toBeCloseTo(0, 9);
  });

  const hose4 = () => newPathFile(kind("76250", "Technic Flex-System Hose  4L (80LDU)"), "76250-flex-1.ldr");
  const pointsOf = (f: ModelFile) => readPath(f)!.points;
  const middle = (f: ModelFile) => refs(f).map((r) => r.m.map((v) => Math.round(v * 1000) / 1000).join(" "));

  it("starts from the roll the points make, and writes it", () => {
    const f = hose4();
    const [a, b] = pointsOf(f);
    // The far end rolled a quarter turn about the way it goes.
    const y = yAxis(b.m);
    const rolled = frameMat(pos(b.m), [-y[0], -y[1], -y[2]], [a.m[2], a.m[5], a.m[8]]);
    const before = { ...f, lines: regenerate(f, withPoint(pointsOf(f), 1, rolled)) };
    expect(Math.abs(twistOf(readPath(before)!))).toBeCloseTo(90, 3);
    const after = { ...before, lines: reshape(before, pointsOf(before)) };
    expect(readPath(after)!.twist).toBeCloseTo(twistOf(readPath(before)!), 3);
    expect(close(pointsOf(after)[1].m, pointsOf(before)[1].m)).toBe(true);
    expect(flexStatus(after)!.twist).toBeCloseTo(twistOf(readPath(before)!), 3);
  });

  it("a whole turn more leaves the ends as they were and turns the middle", () => {
    const f = { ...hose4(), lines: reshape(hose4(), pointsOf(hose4())) };
    expect(readPath(f)!.twist).toBe(0);
    const turned = withTwist(f, 360);
    const g = { ...turned, lines: reshape(turned, pointsOf(turned)) };
    expect(readPath(g)!.twist).toBe(360);
    expect(close(pointsOf(g)[1].m, pointsOf(f)[1].m)).toBe(true);
    expect(middle(g)).not.toEqual(middle(f));
    // Half a turn: the far end rolled over.
    const half = withTwist(f, 180);
    const h = { ...half, lines: reshape(half, pointsOf(half)) };
    expect(dot(xAxis(pointsOf(h)[1].m), xAxis(pointsOf(f)[1].m))).toBeCloseTo(-1, 3);
    expect(pointsOf(h)[0].m).toEqual(pointsOf(f)[0].m);
  });

  it("is kept when an end moves: the end's roll follows it", () => {
    const f = { ...hose4(), lines: reshape(withTwist(hose4(), 450), pointsOf(hose4())) };
    const end = frameMat([20, 50, 0], [0, 1, 0], [0, 0, 1]);
    const bent = { ...f, lines: reshape(f, withPoint(pointsOf(f), 1, end)) };
    expect(readPath(bent)!.twist).toBe(450);
    const p = pointsOf(bent);
    // The end's frame is the twisted curve's there.
    const curve = new PathCurve(p, (450 * Math.PI) / 180);
    expect(dot(xAxis(p[1].m), curve.sample(curve.length).x)).toBeCloseTo(1, 4);
  });

  it("leaves a path it wasn't made for (LDCad's) without one", () => {
    const doc = parseDocument(LDCAD, "m.mpd");
    const f = doc.files.find((x) => isPathFile(x))!;
    const lines = reshape(f, pointsOf(f));
    expect(readPath({ ...f, lines })!.twist).toBeNull();
  });
});

describe("circle points", () => {
  const ID = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  // Heading +X: the point's -Y is +X.
  const heading = (p: V3) => ({ m: frameMat(p, [1, 0, 0], [0, 0, 1]), prev: 20, next: 20 });
  const circle = (p: V3, r: number, cw: boolean, plane: "xy" | "zy" = "xy") => ({
    m: [...ID, ...p],
    prev: 20,
    next: 20,
    circle: { r, plane, cw },
  });
  const samples = (c: PathCurve, n = 400) => Array.from({ length: n + 1 }, (_, k) => c.sample((c.length * k) / n));
  /** The sharpest turn between neighbouring samples (radians): small where the curve has no corner. */
  const sharpest = (c: PathCurve) => {
    const q = samples(c, 2000);
    let worst = 0;
    for (let k = 1; k < q.length; k++) {
      const d = q[k - 1].t[0] * q[k].t[0] + q[k - 1].t[1] * q[k].t[1] + q[k - 1].t[2] * q[k].t[2];
      worst = Math.max(worst, Math.acos(Math.min(1, d)));
    }
    return worst;
  };

  it("reads LDCad's circle point parameters, with its defaults", () => {
    const meta = (text: string) => parseMeta(text)!;
    expect(circleParam(meta("0 !LDCAD PATH_POINT [type=circle] [posOri=0 0 0 1 0 0 0 1 0 0 0 1] [cirR=12] [cirDir=zyCCW]"))).toEqual({
      r: 12,
      plane: "zy",
      cw: false,
    });
    expect(circleParam(meta("0 !LDCAD PATH_POINT [type=circle] [posOri=0 0 0 1 0 0 0 1 0 0 0 1]"))).toEqual({
      r: 25,
      plane: "xy",
      cw: true,
    });
    expect(circleParam(meta("0 !LDCAD PATH_POINT [type=bezier] [posOri=0 0 0 1 0 0 0 1 0 0 0 1] [cirR=12]"))).toBeNull();
  });

  it("passes a circle it only touches on its way (the way round it goes)", () => {
    // Along y = 20, over a circle of radius 20 at the origin: going +X there is left-handed about +Z, counter-clockwise.
    const c = new PathCurve([heading([-60, 20, 0]), circle([0, 0, 0], 20, false), heading([60, 20, 0])]);
    expect(c.length).toBeCloseTo(120, 3);
    for (const q of samples(c)) expect(q.p[1]).toBeCloseTo(20, 6);
  });

  it("goes round under a circle the other way round, on it from where it touches to where it leaves", () => {
    const c = new PathCurve([heading([-60, 20, 0]), circle([0, 0, 0], 20, true), heading([60, 20, 0])]);
    const q = samples(c);
    // Round under it: through (0, -20), not inside it, and on it for over half a turn.
    const dist = (p: V3) => Math.hypot(p[0], p[1]);
    expect(Math.min(...q.map((x) => Math.hypot(x.p[0], x.p[1] + 20)))).toBeLessThan(0.5);
    // (The curve in from the start, heading +X, bends onto the line touching it: it may graze it by a hair.)
    expect(Math.min(...q.map((x) => dist(x.p)))).toBeGreaterThan(20 - 0.05);
    // Onto it where the line from the start touches it, (-12, -16), and off it towards the end at (12, -16).
    const near = (p: V3) => Math.min(...q.map((x) => Math.hypot(x.p[0] - p[0], x.p[1] - p[1])));
    expect(near([-12, -16, 0])).toBeLessThan(0.5);
    expect(near([12, -16, 0])).toBeLessThan(0.5);
    for (const x of q) expect(x.p[2]).toBeCloseTo(0, 6);
    expect(sharpest(c)).toBeLessThan(0.05); // no corners where it joins the circle
  });

  it("runs straight from circle to circle, touching both (a belt round two pulleys)", () => {
    const c = new PathCurve([heading([-60, 20, 0]), circle([0, 0, 0], 20, false), circle([100, 0, 0], 10, false), heading([160, 20, 0])]);
    // Reaching the second circle: on it, going along it (square to its radius).
    const at = c.sample(c.pointAt[2]);
    const r: V3 = [at.p[0] - 100, at.p[1], at.p[2]];
    expect(Math.hypot(...r)).toBeCloseTo(10, 4);
    expect(r[0] * at.t[0] + r[1] * at.t[1] + r[2] * at.t[2]).toBeCloseTo(0, 4);
    // Leaving the first: the straight run from it is a line touching both.
    const before = c.sample(c.pointAt[2] - 30);
    const line: V3 = [at.p[0] - before.p[0], at.p[1] - before.p[1], at.p[2] - before.p[2]];
    const l = Math.hypot(...line);
    expect(line[0] / l).toBeCloseTo(at.t[0], 4);
    expect(line[1] / l).toBeCloseTo(at.t[1], 4);
    expect(sharpest(c)).toBeLessThan(0.05);
  });

  it("looped round two pulleys, is a belt: as long as one, and back where it started", () => {
    const c = new PathCurve([circle([0, 0, 0], 20, false), circle([100, 0, 0], 10, false)], undefined, true);
    // An open belt: two straight runs and the arcs round each pulley.
    const beta = Math.asin(10 / 100);
    const belt = 2 * Math.sqrt(100 * 100 - 10 * 10) + 20 * (Math.PI + 2 * beta) + 10 * (Math.PI - 2 * beta);
    expect(c.length).toBeCloseTo(belt, 0);
    const [a, b] = [c.sample(0), c.sample(c.length)];
    expect(close(a.p, b.p)).toBe(true);
    expect(close(a.t, b.t)).toBe(true);
    expect(sharpest(c)).toBeLessThan(0.06);
  });

  it("winds as LDCad does: a band crossed between two pulleys, clockwise round one and counter-clockwise round the other", () => {
    // A crossed rubber band as made in LDCad: two pulleys 140 apart (radius 30), xyCW round the first and xyCCW
    // round the second, and a bezier point either side of where it crosses, each heading (its -Y) the way it goes.
    const bezier = (p: V3, rot: number[], prev: number, next: number) => ({ m: [...rot, ...p], prev, next });
    const [c, s] = [0.469472, 0.882948];
    const c0 = new PathCurve(
      [
        circle([0, 0, 0], 30, true),
        bezier([70, 0, 2], [-c, -s, 0, s, -c, 0, 0, 0, 1], 16.5, 14.5),
        circle([140, 0, 0], 30, false),
        bezier([70, 0, -2], [-c, s, 0, -s, -c, 0, 0, 0, 1], 16, 16.5),
      ],
      undefined,
      true,
    );
    // As long as a crossed belt round the two, give or take (the bezier points are only near its runs).
    const phi = Math.asin(60 / 140);
    const crossed = 2 * Math.sqrt(140 * 140 - 60 * 60) + 2 * 30 * (Math.PI + 2 * phi);
    expect(Math.abs(c0.length - crossed) / crossed).toBeLessThan(0.005);
    // Between the pulleys, on the two lines crossing at (70, 0) that touch both (wound the other way, it wiggles).
    for (const x of samples(c0).filter((x) => x.p[0] > 30 && x.p[0] < 110)) {
      const off = Math.min(...[1, -1].map((k) => Math.abs(x.p[1] - k * (x.p[0] - 70) * Math.tan(phi))));
      expect(off).toBeLessThan(1.5);
    }
    // Smooth all the way round, and round each pulley more than half a turn, outside it.
    expect(sharpest(c0)).toBeLessThan(0.06);
    const q = samples(c0, 2000);
    for (const centre of [0, 140]) {
      const on = q.filter((x) => Math.abs(Math.hypot(x.p[0] - centre, x.p[1]) - 30) < 0.01);
      expect(on.length / q.length).toBeGreaterThan((30 * Math.PI) / c0.length);
      expect(Math.min(...q.map((x) => Math.hypot(x.p[0] - centre, x.p[1])))).toBeGreaterThan(30 - 0.05);
    }
  });

  it("goes round a circle in its ZY plane when it says so", () => {
    // The circle's plane is its local ZY: turned so that is the world's XY (local Z along world X, local X along -Z).
    const m = [0, 0, 1, 0, 1, 0, -1, 0, 0, 0, 0, 0];
    const c = new PathCurve([
      heading([-60, 20, 0]),
      { m, prev: 20, next: 20, circle: { r: 20, plane: "zy" as const, cw: true } },
      heading([60, 20, 0]),
    ]);
    for (const q of samples(c)) expect(q.p[2]).toBeCloseTo(0, 6);
    expect(c.length).toBeGreaterThan(120 + 20);
  });

  it("is kept through a file: read, reshaped, written", () => {
    const f = newPathFile(kind("14653-f1", "Pneumatic Tube 5L"), "tube-1.ldr");
    const [a, b] = readPath(f)!.points;
    const wheel = {
      meta: parseMeta("0 !LDCAD PATH_POINT [type=circle] [cirR=16] [cirDir=xyCCW] [prevYRoll=0]")!,
      m: [...ID, 0, 30, 0],
      prev: 20,
      next: 20,
      circle: { r: 16, plane: "xy" as const, cw: false },
    };
    const lines = regenerate(f, [a, wheel, b]);
    const again = readPath({ ...f, lines })!;
    expect(again.points[1].circle).toEqual({ r: 16, plane: "xy", cw: false });
    expect(lines.some((l) => l.kind === "raw" && /\[type=circle\] \[cirR=16\] \[cirDir=xyCCW\] \[prevYRoll=0\]/.test(l.text))).toBe(true);
    // Its generated tube goes round the circle: longer than straight past it.
    expect(new PathCurve(again.points).length).toBeGreaterThan(100);
    const reshaped = readPath({ ...f, lines: reshape({ ...f, lines }, again.points) })!;
    expect(reshaped.points[1].m).toEqual(wheel.m);
  });
});

describe("ends attached to parts", () => {
  const brick = (id: number, x: number): PartRef => ({
    kind: "ref",
    id,
    color: 4,
    m: [1, 0, 0, 0, 1, 0, 0, 0, 1, x, 0, 0],
    file: "3001.dat",
    raw: null,
  });
  const tubeAt = (x: number): PartRef => ({
    kind: "ref",
    id: 9,
    color: 4,
    m: [1, 0, 0, 0, 1, 0, 0, 0, 1, x, -40, 0],
    file: "tube-1.ldr",
    raw: null,
  });

  it("writes and reads its line, after the header's own (BrickEd) lines", () => {
    const f = { ...newPathFile(kind("14653-f1", "Pneumatic Tube 5L"), "tube-1.ldr") };
    const tube = tubeAt(0);
    // The end (50, 0, 0) of the tube, on a brick at x 40: 10 along it, 40 above.
    const on = attach(f, "end", tube.m, brick(1, 40));
    expect(attachmentsOf(on)).toEqual([{ end: "end", point: null, part: "3001.dat", at: [...pointsOf(on)[1].m.slice(0, 9), 10, -40, 0] }]);
    const contentAt = on.lines.findIndex((l) => l.kind === "raw" && /CONTENT/.test(l.text));
    const attachAt = on.lines.findIndex((l) => l.kind === "raw" && /PATH_ATTACH/.test(l.text));
    expect(attachAt).toBe(contentAt + 1);
    // Off again.
    expect(attachmentsOf(attach(on, "end", tube.m, null))).toEqual([]);
  });

  it("an end on a nozzle keeps its lead ([lead=…]): its point's, until it comes off", () => {
    const f = { ...newPathFile(kind("14653-f1", "Pneumatic Tube 5L"), "tube-1.ldr") };
    const tube = tubeAt(0);
    const on = attach(f, "end", tube.m, brick(1, 40), undefined, null, 14);
    expect(attachmentsOf(on)[0].lead).toBe(14);
    expect(on.lines.some((l) => l.kind === "raw" && /PATH_ATTACH \[end=end\].*\[lead=14\]$/.test(l.text))).toBe(true);
    expect(pointsOf(on).map((p) => p.lead)).toEqual([undefined, 14]);
    // Made again (bent) with the points as given: their leads, not the file's.
    const points = pointsOf(on);
    const bent = (lead?: number) => [points[0], { ...points[1], m: frameMat([40, -40, 0], [1, 0, 0], [0, 0, 1]), lead }];
    const placed = (file: ModelFile, lead?: number) => regenerate(file, bent(lead)).flatMap((l) => (l.kind === "ref" ? [l.m] : []));
    // Without a lead given: as a file with no lead (the file's [lead=14] not used).
    expect(placed(on)).toEqual(placed(f));
    expect(placed(f, 14)).toEqual(placed(on, 14));
    expect(placed(on, 14)).not.toEqual(placed(on));
    expect(attachmentsOf(attach(on, "end", tube.m, null))).toEqual([]);
  });

  it("finds the copy of the part the end is on, and follows it", () => {
    const f = newPathFile(kind("14653-f1", "Pneumatic Tube 5L"), "tube-1.ldr");
    const tube = tubeAt(0);
    const [a, b] = [brick(1, 40), brick(2, 400)];
    const on = attach(f, "end", tube.m, a);
    expect(attachedRefs(on, tube, [b, a, tube]).get("end")!.ref).toBe(a);
    // a moves 20 along Z: the end with it; b moving doesn't matter.
    const moved = new Map([[1, [1, 0, 0, 0, 1, 0, 0, 0, 1, 40, 0, 20]]]);
    const points = followed(on, tube, [a, b, tube], moved)!;
    expect(points[1].m.slice(9)).toEqual([50, 0, 20]);
    expect(followed(on, tube, [a, b, tube], new Map([[2, [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]]]))).toBeNull();
  });

  const pointsOf = (f: ModelFile) => readPath(f)!.points;

  /** A tube with a point put in at its middle (25, 0, 0), in the tube's space. */
  const withVia = () => {
    const f = newPathFile(kind("14653-f1", "Pneumatic Tube 5L"), "tube-1.ldr");
    const [a, b] = pointsOf(f);
    const via = { ...a, m: frameMat([25, 0, 0], [1, 0, 0], [0, 1, 0]) };
    return { ...f, lines: reshape(f, [a, via, b]) };
  };

  it("a point between attached by its index ([point=n]), and followed as the part it is on moves", () => {
    const f = withVia();
    const tube = tubeAt(0);
    const a = brick(1, 0);
    const on = attach(f, 1, tube.m, a);
    expect(attachmentsOf(on)).toEqual([{ end: null, point: 1, part: "3001.dat", at: [...pointsOf(on)[1].m.slice(0, 9), 25, -40, 0] }]);
    expect(on.lines.some((l) => l.kind === "raw" && /^0 !BRICKED PATH_ATTACH \[point=1\] \[part=3001\.dat\]/.test(l.text))).toBe(true);
    expect(attachedRefs(on, tube, [a, tube]).get(1)!.ref).toBe(a);
    expect(attachedVias(on)).toEqual(new Set([1]));
    // The brick moves 30 along Z: the point between with it, its ends where they were.
    const points = followed(on, tube, [a, tube], new Map([[1, [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 30]]]))!;
    expect(points[1].m.slice(9)).toEqual([25, 0, 30]);
    expect(points[0].m).toEqual(pointsOf(on)[0].m);
    // Points put in before it, or it taken out: its index kept right, or its attachment gone with it.
    expect(attachmentsOf(shiftedAttachments(on, 1, 1))[0].point).toBe(2);
    expect(attachmentsOf(shiftedAttachments(on, 2, 1))[0].point).toBe(1);
    expect(attachmentsOf(shiftedAttachments(on, 1, -1))).toEqual([]);
    // Laid out afresh (hung, shaped): its points between come off; its ends stay on.
    const both = attach(on, "end", tube.m, brick(2, 40));
    expect(attachmentsOf(withoutViaAttachments(both)).map((x) => x.end)).toEqual(["end"]);
  });

  it("on a part inside a submodel: moved inside it, the point outside follows it", () => {
    const f = withVia();
    const tube = tubeAt(0);
    // The submodel placed at (100, 0, 0); its brick (id 5) at (-75, 0, 0) in it: at the via point's x (25).
    const subRef: PartRef = { kind: "ref", id: 2, color: 16, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 100, 0, 0], file: "sub.ldr", raw: null };
    const inner: PartRef = { kind: "ref", id: 5, color: 4, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, -75, 0, 0], file: "3001.dat", raw: null };
    const on = attach(f, 1, tube.m, subRef, undefined, inner);
    const [att] = attachmentsOf(on);
    expect(att.part).toBe("sub.ldr");
    expect(att.inner).toEqual({ part: "3001.dat", at: [...att.at.slice(0, 9), 0, -40, 0] });
    // The brick moved 20 along Z inside the submodel: the point with it, the attachment's frame in the submodel too.
    const got = followedInside(on, tube, [subRef, tube], "sub.ldr", [inner], new Map([[5, [1, 0, 0, 0, 1, 0, 0, 0, 1, -75, 0, 20]]]))!;
    expect(got.points[1].m.slice(9)).toEqual([25, 0, 20]);
    expect(attachmentsOf(got.file)[0].at.slice(9)).toEqual([-75, -40, 20]);
    // Another part of it moving doesn't matter.
    expect(followedInside(on, tube, [subRef, tube], "sub.ldr", [inner], new Map([[6, [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]]]))).toBeNull();
  });
});

describe("hanging", () => {
  const end = (p: V3) => ({ meta: { cmd: "PATH_POINT", params: [] }, m: frameMat(p, [1, 0, 0], [0, 1, 0]), prev: 10, next: 10 });
  const DOWN: V3 = [0, 1, 0]; // LDraw's +Y

  it("sags as a catenary between ends level with each other, as long as it is", () => {
    const pts = hang([end([0, 0, 0]), end([100, 0, 0])], 150, DOWN)!;
    expect(pts.length).toBe(2 + 4); // about one point per 40 LDU between the ends
    // Below the ends (+Y), deepest in the middle, in the upright plane through them.
    const ys = pts.map((p) => p.m[10]);
    expect(Math.max(...ys.slice(1, -1))).toBeGreaterThan(0);
    for (const p of pts) expect(p.m[11]).toBeCloseTo(0, 6);
    // A catenary of span 100 and length 150: a from 150 = 2a sinh(50/a), sag a (cosh(50/a) - 1).
    let a = 30;
    for (let i = 0; i < 100; i++) a -= (2 * a * Math.sinh(50 / a) - 150) / (2 * Math.sinh(50 / a) - (100 / a) * Math.cosh(50 / a));
    const sag = a * (Math.cosh(50 / a) - 1);
    // Points at even spacing along it: none deeper than the sag, the middle ones near it.
    expect(Math.max(...ys)).toBeLessThanOrEqual(sag + 1e-3);
    expect(Math.max(...ys)).toBeGreaterThan(sag * 0.9);
  });

  it("is kept to the part's length once made a curve, ends staying as they were", () => {
    const f = newPathFile(kind("76250", "Technic Flex-System Hose  4L (80LDU)"), "76250-flex-1.ldr");
    const [a, b] = readPath(f)!.points;
    // Ends 60 apart, level: an 80 LDU hose sags.
    const near = withPoint([a, b], 1, frameMat([a.m[9] + 60, a.m[10], a.m[11]], [1, 0, 0], [0, 1, 0]));
    const hung = hang(near, 80, DOWN)!;
    const g = { ...f, lines: reshape(f, hung) };
    const p = readPath(g)!.points;
    expect(p.length).toBe(4);
    expect(p[0].m).toEqual(a.m);
    expect(new PathCurve(p).length).toBeCloseTo(80, 0);
    expect(Math.max(...p.map((x) => x.m[10]))).toBeGreaterThan(a.m[10] + 5);
  });

  it("droops between ends far apart that come up out of what they are on, rather than arching", () => {
    // Out of a stud (its −Y up: −Y in LDraw) and into another (arriving down), 200 apart.
    const up = { meta: { cmd: "PATH_POINT", params: [] }, m: frameMat([0, 0, 0], [0, -1, 0], [1, 0, 0]), prev: 10, next: 10 };
    const into = (x: number) => ({ ...up, m: frameMat([x, 0, 0], [0, 1, 0], [1, 0, 0]) });
    const d = drooped([up, into(200)], null, DOWN)!;
    expect(d.length).toBe(240); // tubing: 10% longer, or 40 LDU, whichever is more
    expect(d.points[0]).toBe(up);
    expect(Math.max(...d.points.map((p) => p.m[10]))).toBeGreaterThan(20);
    // A part of a length of its own keeps it; taut, it can't droop.
    expect(drooped([up, into(200)], 300, DOWN)!.length).toBe(300);
    expect(drooped([up, into(200)], 200, DOWN)).toBeNull();
    // Near (under 100 across), or both ends sideways (out of pin holes, say): it arches as it is.
    expect(drooped([up, into(80)], null, DOWN)).toBeNull();
    const side = { ...up, m: frameMat([0, 0, 0], [1, 0, 0], [0, 0, 1]) };
    expect(drooped([side, { ...side, m: frameMat([200, 0, 0], [1, 0, 0], [0, 0, 1]) }], null, DOWN)).toBeNull();
    // Only a path of its two ends: one shaped already is left as it is.
    expect(drooped([up, end([100, 0, 0]), into(200)], null, DOWN)).toBeNull();
  });

  it("a chain (always) droops however near its ends are and however they face, points between replaced; not taut", () => {
    const side = { meta: { cmd: "PATH_POINT", params: [] }, m: frameMat([0, 0, 0], [1, 0, 0], [0, 0, 1]), prev: 10, next: 10 };
    const at = (x: number) => ({ ...side, m: frameMat([x, 0, 0], [1, 0, 0], [0, 0, 1]) });
    const d = drooped([side, end([20, 0, 0]), at(60)], 120, DOWN, true)!;
    expect(d.length).toBe(120);
    expect(d.points[0]).toBe(side);
    expect(d.points.length).toBeGreaterThan(3);
    expect(Math.max(...d.points.map((p) => p.m[10]))).toBeGreaterThan(20);
    expect(drooped([side, at(120)], 120, DOWN, true)).toBeNull();
  });

  it("can't when its ends are as far apart as it is long", () => {
    expect(hang([end([0, 0, 0]), end([100, 0, 0])], 100, DOWN)).toBeNull();
  });

  it("hangs between ends one above the other too, and between ends at different heights", () => {
    const upright = hang([end([0, 0, 0]), end([0, -50, 0])], 100, DOWN)!;
    expect(Math.max(...upright.map((p) => p.m[10]))).toBeGreaterThan(0);
    const sloped = hang([end([0, 0, 0]), end([100, -60, 0])], 160, DOWN)!;
    expect(Math.max(...sloped.map((p) => p.m[10]))).toBeGreaterThan(0); // below the lower end
  });
});

describe("pushed out of parts", () => {
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
  const brick = (at: V3, half: V3) => ({
    body: { min: [-half[0], -half[1], -half[2]] as V3, max: half, boxes: [-half[0], -half[1], -half[2], ...half] },
    m: [...I.slice(0, 9), ...at],
  });

  it("finds boxes in the flexible part's own space, and the shortest way out of them", () => {
    // A brick at (100, 0, 0) seen from a part placed at (100, 0, 0): at its origin.
    const [b] = boxesOf([brick([100, 0, 0], [10, 5, 10])], [...I.slice(0, 9), -100, 0, 0]);
    expect(b.c).toEqual([0, 0, 0]);
    expect(b.e).toEqual([10, 5, 10]);
    expect(pushOut([20, 0, 0], [b], 2)).toBeNull();
    // Nearest face: up (−Y), by its depth (5 + 2 − 1) and a margin.
    const push = pushOut([0, -1, 3], [b], 2)!;
    expect(push[0]).toBeCloseTo(0, 9);
    expect(push[1]).toBeCloseTo(-6.5, 9);
  });

  it("goes round a brick in its way, its ends and length staying as they were", () => {
    const g = newPathFile(kind("76250", "Flex-System Hose 4L (80LDU)"), "hose-1.ldr");
    const [a, b] = readPath(g)!.points;
    // Its ends 60 apart: an 80 LDU hose bows, and can bow round something.
    const f = { ...g, lines: reshape(g, withPoint([a, b], 1, frameMat([a.m[9], a.m[10] + 60, a.m[11]], [1, 0, 0], [0, 1, 0]))) };
    const path = readPath(f)!;
    const shape = (pts: PathPoint[]) => reshape(f, pts);
    const before = new PathCurve(path.points);
    expect(before.length).toBeCloseTo(80, 0);
    // A brick across its bow, a little to one side of it.
    const mid = before.sample(before.length / 2).p;
    mid[0] -= 2;
    const boxes = boxesOf([brick(mid, [6, 6, 6])], I);
    expect(pushOut(mid, boxes, 1)).not.toBeNull();

    const { lines, clear } = pushedOut(f, path.points, boxes, 1, shape);
    expect(clear).toBe(true);
    const after = readPath({ ...f, lines })!;
    expect(after.points[0].m).toEqual(path.points[0].m);
    expect(after.points[after.points.length - 1].m).toEqual(path.points[path.points.length - 1].m);
    const curve = new PathCurve(after.points);
    expect(curve.length).toBeCloseTo(80, 0);
    for (let s = 0; s <= curve.length; s += 1) expect(pushOut(curve.sample(s).p, boxes, 0.9)).toBeNull();
  });

  it("hung with an end let go: that end moves with the rest, out of what it was in, onto what's under it", () => {
    const g = newPathFile(kind("76250", "Flex-System Hose 4L (80LDU)"), "hose-1.ldr");
    const [a, b] = readPath(g)!.points;
    // Level along X (its ends 60 apart), its far end in a brick; the ground 30 below. (4 thick.)
    const start = frameMat([0, 0, 0], [1, 0, 0], [0, 0, 1]);
    const end = frameMat([60, 0, 0], [1, 0, 0], [0, 0, 1]);
    const f = {
      ...g,
      lines: reshape(g, [
        { ...a, m: start },
        { ...b, m: end },
      ]),
    };
    const path = readPath(f)!;
    const shape = (pts: PathPoint[]) => reshape(f, pts, {}, [], 80);
    const boxes = [...boxesOf([brick([60, 0, 0], [12, 12, 12])], I), groundBox(30, I)];
    const down: V3 = [0, 1, 0];
    const options = { down, length: 80, from: new PathCurve(path.points) };
    // Both ends held: it can't come out.
    expect(pushedOut(f, path.points, boxes, 4, shape, options).clear).toBe(false);

    const { lines, clear } = pushedOut(f, path.points, boxes, 4, shape, { ...options, free: { end: true } });
    expect(clear).toBe(true);
    const after = readPath({ ...f, lines })!.points;
    expect(after[0].m).toEqual(path.points[0].m);
    const last = after.at(-1)!.m;
    const at: V3 = [last[9], last[10], last[11]];
    expect(pushOut(at, boxes, 3.9)).toBeNull();
    // Resting: on the brick's top or the ground, not above where it was.
    expect(at[1]).toBeGreaterThan(-14);
    expect(at[1]).toBeLessThan(30);
    const curve = new PathCurve(after);
    for (let s = 0; s <= curve.length; s += 1) expect(pushOut(curve.sample(s).p, boxes, 3.9)).toBeNull();
  });

  it("leaves a path that runs into nothing as it was", () => {
    const f = newPathFile(kind("76250", "Flex-System Hose 4L (80LDU)"), "hose-1.ldr");
    const path = readPath(f)!;
    const shape = (pts: PathPoint[]) => reshape(f, pts);
    const far = boxesOf([brick([500, 500, 500], [10, 10, 10])], I);
    const { lines, clear } = pushedOut(f, path.points, far, 1, shape);
    expect(clear).toBe(true);
    const text = (ls: DocLine[]) => writeDocument({ preamble: [], files: [{ ...f, lines: ls }] } as never);
    expect(text(lines)).toBe(text(shape(path.points.slice())));
  });
});

describe("quick shapes", () => {
  // A start at the origin going −Y (its X: +X), and some far end.
  const start = { meta: { cmd: "PATH_POINT", params: [] }, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], prev: 10, next: 10 };
  const far = { ...start, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 33, 44, 55] };
  const ends = (pts: PathPoint[]) => {
    const m = pts[pts.length - 1].m;
    return {
      p: [m[9], m[10], m[11]].map((v) => Math.round(v * 100) / 100 + 0),
      t: [-m[1], -m[4], -m[7]].map((v) => Math.round(v * 1e3) / 1e3 + 0),
    };
  };

  it("lays it out from its start, the way it goes: straight, an arc, a U-turn, an S-bend", () => {
    const straight = quickShape([start, far], "straight", 100, 0) as PathPoint[];
    expect(straight[0]).toBe(start);
    expect(ends(straight)).toEqual({ p: [0, -100, 0], t: [0, -1, 0] });
    // A quarter turn on 40, towards its X: ends facing +X.
    const arc = quickShape([start, far], "arc", 20 * Math.PI, 40) as PathPoint[];
    expect(ends(arc)).toEqual({ p: [40, -40, 0], t: [1, 0, 0] });
    // Half a turn on 20, straight runs of (100 − 20π) / 2 either side: back beside its start, 40 over.
    const u = quickShape([start, far], "u-turn", 100, 20) as PathPoint[];
    expect(ends(u)).toEqual({ p: [40, 0, 0], t: [0, 1, 0] });
    // A quarter turn each way on 20: on, 40 over, the way it started.
    const sb = quickShape([start, far, far], "s-bend", 100, 20) as PathPoint[];
    expect(ends(sb)).toEqual({ p: [40, -(100 - 20 * Math.PI) - 40, 0].map((v) => Math.round(v * 100) / 100 + 0), t: [0, -1, 0] });
    // A point where each piece ends, and none more than a quarter turn apart on an arc.
    expect(u.length).toBe(1 + 4); // run, two quarter turns, run
    expect(sb.length).toBe(1 + 4);
  });

  it("says why it can't: too short for the radius, or round more than once", () => {
    expect(quickShape([start, far], "u-turn", 50, 20)).toMatch(/^Too short for a U-turn of radius 20: it needs 62.8 LDU/);
    expect(quickShape([start, far], "s-bend", 50, 20)).toMatch(/^Too short for an S-bend/);
    expect(quickShape([start, far], "arc", 300, 40)).toMatch(/more than once/);
    expect(quickShape([start], "straight", 100, 0)).toMatch(/no two ends/);
  });

  it("is as long as the part once made a curve, and bends as it was told", () => {
    const f = newPathFile(kind("76250", "Flex-System Hose 4L (80LDU)"), "hose-1.ldr");
    const pts = quickShape(readPath(f)!.points, "arc", 80, 40) as PathPoint[];
    const p = readPath({ ...f, lines: reshape(f, pts) })!.points;
    const curve = new PathCurve(p);
    expect(curve.length).toBeCloseTo(80, 0);
    // Two radians round: the middle of it is r (1 − cos 1) off the chord.
    const a = curve.sample(0);
    const b = curve.sample(80);
    const turned = Math.acos(Math.max(-1, Math.min(1, a.t[0] * b.t[0] + a.t[1] * b.t[1] + a.t[2] * b.t[2])));
    expect(turned).toBeCloseTo(2, 1);
  });

  it("flipped: mirrored across its start, so it bends the other way; its start as it was", () => {
    const arc = quickShape([start, far], "arc", (Math.PI / 2) * 40, 40) as PathPoint[];
    expect(ends(arc)).toEqual({ p: [40, -40, 0], t: [1, 0, 0] });
    const flip = flipped(arc);
    expect(flip[0]).toBe(start);
    expect(ends(flip)).toEqual({ p: [-40, -40, 0], t: [-1, 0, 0] });
    // Flipped twice: as it was.
    flipped(flip).forEach((p, i) => expect(close(p.m, arc[i].m, 1e-3)).toBe(true));
  });

  for (const plane of ["xy", "zy"] as const)
    it(`flipped, a circle point (${plane}) is mirrored with the rest: the whole curve is the mirror of the old`, () => {
      // From the origin going −Y, round a circle point off to the side, on to an end.
      const centre = {
        meta: {
          cmd: "PATH_POINT",
          params: [
            ["type", "circle"],
            ["cirR", "20"],
            ["cirDir", `${plane}CW`],
          ] as [string, string][],
        },
        m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 30, -60, 10],
        prev: 0,
        next: 0,
        circle: { r: 20, plane, cw: true },
      };
      const end = { ...start, m: frameMat([0, -120, 0], [0, -1, 0], [1, 0, 0]), prev: 20 };
      const pts = [{ ...start, prev: 20, next: 20 }, centre, end];
      const a = new PathCurve(pts);
      const b = new PathCurve(flipped(pts));
      expect(b.length).toBeCloseTo(a.length, 3);
      for (let k = 0; k <= 20; k++) {
        const p = a.sample((a.length * k) / 20).p;
        const q = b.sample((b.length * k) / 20).p;
        expect(close(q, [-p[0], p[1], p[2]], 1e-2)).toBe(true);
      }
    });
});
