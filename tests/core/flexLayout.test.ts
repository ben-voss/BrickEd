// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import type { Mat, ModelFile, PartRef } from "@core/document/Document";
import { PathCurve, frameMat } from "@core/flex/curve";
import { withPoint } from "@core/flex/generate";
import { analyseLinks, kindOfLayout, layoutLength, pathFileFromLayout } from "@core/flex/layout";
import { readPath } from "@core/flex/ldcadPath";
import { countedPart, flexStatus, reshape } from "@core/flex/pathFile";

// Layouts as the library draws these parts (positions and turns; not the library's files).
type Ref = Pick<PartRef, "file" | "color" | "m">;
const ref = (file: string, x: number, y: number, rot: number[]): Ref => ({ file, color: 16, m: [...rot, x, y, 0] });

/** A ribbed hose: links every 6.25 along X, an end piece a step beyond each end. */
function ribbedHose(links: number): Ref[] {
  const half = ((links - 1) * 6.25) / 2;
  const out = [ref("71944k01.dat", -half - 6.25, 0, [0, -1, 0, 1, 0, 0, 0, 0, 1])];
  for (let i = 0; i < links; i++) out.push(ref("71944k02.dat", -half + i * 6.25, 0, [0, 1, 0, 1, 0, 0, 0, 0, 1]));
  out.push(ref("71944k01.dat", half + 6.25, 0, [0, 1, 0, 1, 0, 0, 0, 0, 1]));
  return out;
}

/** A flexible axle: a stud and five tapering pieces at each end, a body of tiles 4 long between. */
function flexibleAxle(tiles: number): Ref[] {
  const body = tiles * 4;
  const a = -body / 2;
  const out: Ref[] = [ref("stud3a.dat", a - 20, 0, [0, 5, 0, -1, 0, 0, 0, 0, 1])];
  for (let i = 1; i <= 5; i++) out.push(ref(`s\\faxle${i}.dat`, a - 20 + 4 * i, 0, [-1, 0, 0, 0, 1, 0, 0, 0, -1]));
  for (let i = 0; i < tiles; i++) out.push(ref("axlehol8.dat", a + 4 * i, 0, [0, 4, 0, -1, 0, 0, 0, 0, 1]));
  for (let i = 5; i >= 1; i--) out.push(ref(`s\\faxle${i}.dat`, -a + 20 - 4 * i, 0, [1, 0, 0, 0, -1, 0, 0, 0, -1]));
  out.push(ref("stud3a.dat", -a + 20, 0, [0, -5, 0, 1, 0, 0, 0, 0, 1]));
  return out;
}

/** Braided string: an end stud at each end, braid links every 6 a little off its middle line. */
function braidedString(): Ref[] {
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const out = [ref("71149k01.dat", -100, 0, I)];
  for (let x = -90; x <= 90; x += 6) out.push(ref("71149k02.dat", x, 1.5, I));
  out.push(ref("71149k01.dat", 100, 0, I));
  return out;
}

/** A cable with bars: end pieces, bars 20 long every 40, cable (one LDU, stretched) filling the gaps. */
function cableWithBars(bars: number): Ref[] {
  const R = [0, 1, 0, 0, 0, 1, -1, 0, 0];
  const stretched = (k: number) => [0, k, 0, 0, 0, 1, -1, 0, 0];
  const half = ((bars - 1) * 40) / 2;
  const out: Ref[] = [ref("2630k01.dat", half + 40, 0, [0, -1, 0, 0, 0, 1, -1, 0, 0]), ref("2630k01.dat", -half - 40, 0, R)];
  out.push(ref("2630k03.dat", -half - 20, 0, stretched(10)));
  for (let i = 0; i < bars; i++) {
    const x = -half + i * 40;
    out.push(ref("2630k02.dat", x, 0, R));
    out.push(ref("2630k03.dat", x + 10, 0, stretched(i + 1 < bars ? 20 : 10)));
  }
  return out;
}

/** A plain cable: an end piece at each end, the cable one piece (one LDU, stretched 360) between. */
function plainCable(): Ref[] {
  return [
    ref("27965k01.dat", 210, 0, [0, -1, 0, 0, 0, 1, -1, 0, 0]),
    ref("27965k01.dat", -210, 0, [0, 1, 0, 0, 0, 1, -1, 0, 0]),
    ref("27965k02.dat", 180, 0, [0, -360, 0, 0, 0, 1, -1, 0, 0]),
  ];
}

/**
 * A run in two halves (as an 8.5L hose's tube): ribs every 2 along X, the
 * first half turned back, a centre piece in a gap `gap` steps wide, an end
 * section 3 past each end rib.
 */
function twoHalves(n: number, gap = 2): Ref[] {
  const back = [0, -1, 0, -1, 0, 0, 0, 0, -1];
  const on = [0, 1, 0, 1, 0, 0, 0, 0, 1];
  const out: Ref[] = [];
  const a = -(gap / 2) * 2 - (n - 1) * 2;
  for (let i = 0; i < n; i++) out.push(ref("rib.dat", a + 2 * i, 0, back));
  out.push(ref("centre.dat", 0.5, 0, on));
  for (let i = 0; i < n; i++) out.push(ref("rib.dat", -a - 2 * (n - 1) + 2 * i, 0, on));
  out.push(ref("endsec.dat", a - 3, 0, on), ref("endsec.dat", -a + 3, 0, back));
  return out;
}

const generated = (f: ModelFile) => f.lines.filter((l): l is PartRef => l.kind === "ref");
/** The pieces as placed, sorted, to compare with a library part's. */
const pieces = (refs: readonly Ref[]) =>
  refs.map((r) => `${r.file.toLowerCase()} ${r.m.map((v) => (Math.round(v * 1e4) / 1e4 || 0).toFixed(4)).join(" ")}`).sort();

describe("flexible parts made of links, read from the library part", () => {
  it("a ribbed hose: rigid links, its ends as caps; a straight path is the library part, piece for piece", () => {
    const base = ribbedHose(4);
    const l = analyseLinks("72504.dat", "Technic Ribbed Hose  2L", base)!;
    expect(l).toMatchObject({ link: "71944k02.dat", tile: false, spacing: 6.25, count: 4 });
    expect(l.caps.map((c) => c.group)).toEqual(["start", "end"]);
    expect(layoutLength(l)).toBe(25);
    const f = pathFileFromLayout(l, "72504-flex-1.ldr");
    expect(pieces(generated(f))).toEqual(pieces(base));
    expect(countedPart(f)).toBe("72504.dat");
    expect(readPath(f)!.family).toBe("links:71944k02.dat");
    expect(kindOfLayout(l)).toMatchObject({ family: "links:71944k02.dat", length: 25, freeLength: false });
  });

  it("a flexible axle: its body of tiles stretched over the path, its tapered ends as caps", () => {
    const base = flexibleAxle(15);
    const l = analyseLinks("32580.dat", "Technic Axle Flexible  7", base)!;
    expect(l).toMatchObject({ link: "axlehol8.dat", tile: true, spacing: 4, count: 15 });
    expect(l.caps).toHaveLength(12);
    expect(pieces(generated(pathFileFromLayout(l, "32580-flex-1.ldr")))).toEqual(pieces(base));
  });

  it("braided string: the path runs through the links, the end studs off it", () => {
    const base = braidedString();
    const l = analyseLinks("76384.dat", "String Braided 11L with End Studs", base)!;
    expect(l).toMatchObject({ link: "71149k02.dat", spacing: 6, count: 31 });
    expect([l.start[9], l.start[10]]).toEqual([-93, 1.5]);
    expect(pieces(generated(pathFileFromLayout(l, "76384-flex-1.ldr")))).toEqual(pieces(base));
  });

  it("a cable with bars: the bars are the links, the cable stretched over the gaps between them", () => {
    const base = cableWithBars(9);
    const l = analyseLinks("2630.dat", "Cable Flexible 20L with  2 Bar Connectors and Bar Segments", base)!;
    expect(l).toMatchObject({ link: "2630k02.dat", tile: false, spacing: 40, count: 9 });
    expect(l.fill).toMatchObject({ part: "2630k03.dat", linkLen: 20 });
    expect(l.caps.map((c) => c.part)).toEqual(["2630k01.dat", "2630k01.dat"]);
    const f = pathFileFromLayout(l, "2630-flex-1.ldr");
    expect(readPath(f)!.fill).not.toBeNull();
    expect(pieces(generated(f))).toEqual(pieces(base));

    // Bent: still 9 bars; the cable between them in short pieces, with no gaps: bars and cable make up the path.
    const points = readPath(f)!.points;
    const bent = { ...f, lines: reshape(f, withPoint(points, 1, frameMat([100, -150, 0], [0, -1, 0], [1, 0, 0]))) };
    const refs = generated(bent);
    expect(refs.filter((r) => r.file === "2630k02.dat")).toHaveLength(9);
    const cable = refs.filter((r) => r.file === "2630k03.dat");
    expect(cable.length).toBeGreaterThan(10);
    const cableLength = cable.reduce((sum, r) => sum + Math.hypot(r.m[1], r.m[4], r.m[7]), 0);
    expect(cableLength + 9 * 20).toBeCloseTo(new PathCurve(readPath(bent)!.points).length, 0);
  });

  it("a plain cable: its one stretched piece laid in short pieces that follow the path", () => {
    const l = analyseLinks("27965.dat", "Cable Flexible 22L with  2 Bar Connectors", plainCable())!;
    expect(l).toMatchObject({ link: "27965k02.dat", tile: true, spacing: 4, count: 90, fill: null });
    expect(layoutLength(l)).toBe(360);
    expect(l.caps).toHaveLength(2);
    const f = pathFileFromLayout(l, "27965-flex-1.ldr");
    const cable = generated(f).filter((r) => r.file === "27965k02.dat");
    expect(cable).toHaveLength(90);
    // End to end along the line the library part's cable runs, from x 180 to -180.
    const xs = cable.map((r) => r.m[9]).sort((a, b) => a - b);
    expect(xs[0]).toBeCloseTo(-176, 6);
    expect(xs[89]).toBeCloseTo(180, 6);
    expect(cable.every((r) => Math.abs(r.m[1] + 4) < 1e-9 && r.m[10] === 0)).toBe(true); // each 4 long, heading -X
  });

  it("a run in two halves turned apart, a centre piece between: end section to end section; bent, each piece in its place along it", () => {
    const base = twoHalves(6);
    const l = analyseLinks("h.dat", "Hose Flexible", base)!;
    expect([l.count, l.split?.count, l.split?.gap]).toEqual([6, 6, 2]);
    expect(l.split!.centre!.part).toBe("centre.dat");
    // From end section to end section: 2 past the end ribs' steps, 6 steps, the gap, 6 steps, 2.
    expect(layoutLength(l)).toBe(30);
    const f = pathFileFromLayout(l, "h-flex-1.ldr");
    expect(pieces(generated(f))).toEqual(pieces(base));

    // Bent in a quarter turn: the halves either side of the centre, each rib turned as its half is.
    const points = readPath(f)!.points;
    const bent = { ...f, lines: reshape(f, withPoint(points, 1, frameMat([-15 + 19.1, -19.1, 0], [0, -1, 0], [1, 0, 0]))) };
    const curve = new PathCurve(readPath(bent)!.points);
    expect(curve.length).toBeCloseTo(30, 0);
    const refs = generated(bent);
    const nearest = (r: PartRef) => {
      let best = 0;
      for (let s = 0; s <= curve.length; s += 0.05) {
        const p = curve.sample(s).p;
        const q = curve.sample(best).p;
        if (Math.hypot(p[0] - r.m[9], p[1] - r.m[10]) < Math.hypot(q[0] - r.m[9], q[1] - r.m[10])) best = s;
      }
      return best;
    };
    const centre = nearest(refs.find((r) => r.file === "centre.dat")!);
    const ribs = refs.filter((r) => r.file === "rib.dat");
    expect(ribs).toHaveLength(12);
    for (const r of ribs) {
      const s = nearest(r);
      // Its own Y as its half has it: back against the travel in the first half, on with it in the second.
      const t = curve.sample(s).t;
      const y = [r.m[1], r.m[4], r.m[7]];
      expect(Math.sign(y[0] * t[0] + y[1] * t[1] + y[2] * t[2])).toBe(s < centre ? -1 : 1);
    }
  });

  it("two runs of a link far apart aren't one in two halves", () => {
    const far = twoHalves(6, 10);
    const l = analyseLinks("h.dat", "Hose Flexible", far)!;
    expect(l.split).toBeNull();
    expect(l.count).toBe(6);
  });

  it("isn't fooled by parts that aren't a run of links", () => {
    const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    // Two of a kind; uneven; not in a line.
    expect(analyseLinks("a.dat", "", [ref("x.dat", 0, 0, I), ref("x.dat", 10, 0, I)])).toBeNull();
    expect(analyseLinks("b.dat", "", [ref("x.dat", 0, 0, I), ref("x.dat", 10, 0, I), ref("x.dat", 25, 0, I)])).toBeNull();
    expect(analyseLinks("c.dat", "", [ref("x.dat", 0, 0, I), ref("x.dat", 10, 5, I), ref("x.dat", 20, 0, I)])).toBeNull();
  });

  it("bent, it keeps its length (the links stay one step apart) and says when it is too short", () => {
    const l = analyseLinks("71944.dat", "Technic Ribbed Hose  6L", ribbedHose(17))!;
    const f = pathFileFromLayout(l, "71944-flex-1.ldr");
    const points = readPath(f)!.points;
    const end: Mat = frameMat([20, -40, 0], [0, -1, 0], [1, 0, 0]);
    const bent = { ...f, lines: reshape(f, withPoint(points, 1, end)) };
    expect(new PathCurve(readPath(bent)!.points).length).toBeCloseTo(106.25, 0);
    expect(generated(bent).filter((r) => r.file === "71944k02.dat")).toHaveLength(17);
    expect(flexStatus(bent)).toMatchObject({ target: 106.25, tooShort: false });

    const far = { ...f, lines: reshape(f, withPoint(points, 1, frameMat([200, 0, 0], [1, 0, 0], [0, 1, 0]))) };
    expect(flexStatus(far)!.tooShort).toBe(true);
  });
});
