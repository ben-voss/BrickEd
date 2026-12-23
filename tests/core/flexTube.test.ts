// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { LibraryService } from "../../src/main/library/LibraryService";
import { parseDocument } from "@core/document/io";
import { refsOf, type PartRef } from "@core/document/Document";
import { compose } from "@core/ldraw/matrix";
import { normaliseName } from "@core/ldraw/parse";
import { analyseLinks, centreline, drawnLayout, kindOfLayout, layoutLength, pathFileFromLayout, withTubeExpanded } from "@core/flex/layout";
import type { V3 } from "@core/flex/curve";
import { testLibraryDir } from "../../build/devPaths.ts";

type Ref = Pick<PartRef, "file" | "color" | "m">;

/** Library parts' own references (their type-1 lines), by name; null for any not found. */
async function refsOfParts(names: string[]): Promise<Map<string, Ref[] | null>> {
  const s = new LibraryService(testLibraryDir);
  const r = await s.handle("ldraw/batch", new URLSearchParams(), "POST", async () => JSON.stringify({ names }));
  const got = JSON.parse(r!.body).files as Record<string, { text: string } | null>;
  return new Map(names.map((n) => [n, got[n] ? refsOf(parseDocument(got[n]!.text, n).files[0]) : null]));
}

/** A part's references with each of its subparts' put in its place (one level): every piece as the library part places it. */
async function oneLevelDown(part: string): Promise<{ refs: Ref[]; sub: Map<string, Ref[]> }> {
  const refs = (await refsOfParts([part])).get(part)!;
  const names = [...new Set(refs.map((r) => normaliseName(r.file)))];
  const sub = new Map<string, Ref[]>();
  for (const [n, rs] of await refsOfParts(names)) if (rs) sub.set(n, rs);
  return { refs, sub };
}

const pieces = (refs: readonly Ref[]) =>
  refs.map((r) => `${r.file.toLowerCase()} ${r.color} ${r.m.map((v) => (Math.round(v * 1e3) / 1e3 || 0).toFixed(3)).join(" ")}`).sort();

describe("flexible parts whose run of links is one level down (a tube between separate end pieces)", () => {
  for (const part of ["30527c01.dat", "30527c02.dat", "30527c03.dat"])
    it(`${part} (12L hose): read through its tube 30527; a straight path is the library part, piece for piece`, async () => {
      const { refs, sub } = await oneLevelDown(part);
      // Nothing to repeat among its own references: its ends and its tube.
      expect(analyseLinks(part, "Hose Flexible 12L", refs)).toBeNull();
      const expanded = withTubeExpanded(refs, sub)!;
      const l = analyseLinks(part, "Hose Flexible 12L", expanded)!;
      expect(l.link.toLowerCase()).toBe("30527k02.dat");
      expect(l.count).toBe(33);
      expect(l.spacing).toBeCloseTo(5.161, 3);
      expect(kindOfLayout(l).length).toBe(layoutLength(l));
      // Its end pieces and the tube's end segments are its caps, the ends' colour kept.
      expect(l.caps.map((c) => normaliseName(c.part)).sort()).toEqual(["30527k01.dat", "30527k01.dat", "757.dat", "760.dat"]);
      const own = new Map(refs.map((r) => [normaliseName(r.file), r.color]));
      for (const c of l.caps) if (own.has(normaliseName(c.part))) expect(c.color).toBe(own.get(normaliseName(c.part)));
      // Straight: every piece where the library part (one level down) has it.
      const tube = refs.find((r) => normaliseName(r.file) === "30527.dat")!;
      const want = refs.flatMap((r) =>
        r === tube ? sub.get("30527.dat")!.map((x) => ({ ...x, color: x.color === 16 ? r.color : x.color, m: compose(r.m, x.m) })) : [r],
      );
      const f = pathFileFromLayout(l, "30527c01-flex-1.ldr");
      expect(pieces(f.lines.filter((x): x is PartRef => x.kind === "ref"))).toEqual(pieces(want));
    });

  for (const part of ["73590a.dat", "73590ap01.dat", "73590b.dat", "73590bp01.dat"])
    it(`${part} (8.5L hose): its tube 751's ribs two mirrored halves with a centre piece; 140 LDU end to end; straight, the library part`, async () => {
      const { refs, sub } = await oneLevelDown(part);
      const l = analyseLinks(part, "Hose Flexible 8.5L", withTubeExpanded(refs, sub)!)!;
      expect(l.link.toLowerCase()).toBe("754.dat");
      expect([l.count, l.split?.count]).toEqual([25, 25]);
      expect(l.spacing).toBeCloseTo(2.56, 6);
      expect(normaliseName(l.split!.centre!.part)).toBe("756.dat");
      expect(l.split!.gap).toBeCloseTo(4.56, 6);
      // From end section to end section (755s, 140 apart), not just the ribs.
      expect(layoutLength(l)).toBe(140);
      expect([l.startExtra, l.endExtra].map((e) => Math.round(e * 1e6) / 1e6)).toEqual([3.72, 3.72]);
      const tube = refs.find((r) => normaliseName(r.file) === "751.dat")!;
      const want = refs.flatMap((r) =>
        r === tube ? sub.get("751.dat")!.map((x) => ({ ...x, color: x.color === 16 ? r.color : x.color, m: compose(r.m, x.m) })) : [r],
      );
      const f = pathFileFromLayout(l, "73590a-flex-1.ldr");
      expect(pieces(f.lines.filter((x): x is PartRef => x.kind === "ref"))).toEqual(pieces(want));
    });

  it("72892 (flexible axle 26): read through u9012, one long cylinder; 360 LDU; straight, its middle where the library's is", async () => {
    const { refs, sub } = await oneLevelDown("72892.dat");
    const d = "Technic Axle Flexible 26 with Axle 4.8L and Axle 2L on Ends";
    expect(analyseLinks("72892.dat", d, refs)).toBeNull();
    const l = analyseLinks("72892.dat", d, withTubeExpanded(refs, sub)!)!;
    expect(l.link.toLowerCase()).toBe("4-4cyli.dat");
    expect(l.tile).toBe(true);
    expect(layoutLength(l)).toBe(360);
    // Its axle ends (as the library places them, their colour kept) and u9012's end edges and discs are its caps.
    expect(l.caps.map((c) => normaliseName(c.part)).sort()).toEqual([
      "4-4disc.dat",
      "4-4disc.dat",
      "4-4edge.dat",
      "4-4edge.dat",
      "u9010.dat",
      "u9011.dat",
    ]);
    const f = pathFileFromLayout(l, "72892-flex-1.ldr");
    const own = f.lines.filter((x): x is PartRef => x.kind === "ref");
    for (const r of refs.filter((r) => normaliseName(r.file) !== "u9012.dat")) expect(pieces(own)).toContain(pieces([r])[0]);
    // The middle: u9012's colour (493), radius 3.5, along X from -205 to 155, end to end.
    const middle = own.filter((r) => r.file === "4-4cyli.dat");
    expect(new Set(middle.map((r) => r.color))).toEqual(new Set([493]));
    expect(
      middle.every(
        (r) => Math.abs(Math.hypot(r.m[0], r.m[3], r.m[6]) - 3.5) < 1e-3 && Math.abs(r.m[10]) < 1e-6 && Math.abs(r.m[11]) < 1e-6,
      ),
    ).toBe(true);
    const xs = middle.flatMap((r) => [r.m[9], r.m[9] + r.m[1]]).sort((a, b) => a - b);
    expect([xs[0], xs[xs.length - 1]].map((v) => Math.round(v * 1e3) / 1e3)).toEqual([-205, 155]);
  });
});

describe("a part whose middle is drawn plainly (6955)", () => {
  it("a tube of quads, ring after ring: its centreline, end to end", () => {
    // A square tube along Z from 0 to 30, a ring every 10, its sides 2 across, round (5, 1, z).
    const ring = (z: number): V3[] => [
      [4, 0, z],
      [6, 0, z],
      [6, 2, z],
      [4, 2, z],
    ];
    const quads: V3[][] = [];
    for (let z = 0; z < 30; z += 10)
      for (let i = 0; i < 4; i++) {
        const [a, b] = [ring(z)[i], ring(z)[(i + 1) % 4]];
        const [c, d] = [ring(z + 10)[(i + 1) % 4], ring(z + 10)[i]];
        quads.push([a, b, c, d]);
      }
    expect(centreline(quads)!.map((p) => p.map((v) => v + 0))).toEqual([
      [5, 1, 0],
      [5, 1, 10],
      [5, 1, 20],
      [5, 1, 30],
    ]);
    // Two tubes, not one: none.
    expect(centreline([...quads, ...quads.map((q) => q.map((v) => [v[0] + 50, v[1], v[2]] as V3))])).toBeNull();
  });

  it("6955: its end pieces as caps, 6955k02 laid along its drawn tube's centreline, as long as it is", async () => {
    const s = new LibraryService(testLibraryDir);
    const r = await s.handle("ldraw/batch", new URLSearchParams(), "POST", async () => JSON.stringify({ names: ["6955.dat"] }));
    const text = (JSON.parse(r!.body).files["6955.dat"] as { text: string }).text;
    const quads = text
      .split(/\r?\n/)
      .filter((l) => l.startsWith("4 "))
      .map((l) => {
        const n = l.trim().split(/\s+/).slice(2).map(Number);
        return [0, 1, 2, 3].map((i) => n.slice(3 * i, 3 * i + 3) as V3);
      });
    const refs = (await refsOfParts(["6955.dat"])).get("6955.dat")!;
    const line = centreline(quads)!;
    expect(line.length).toBe(23);
    const l = drawnLayout("6955.dat", "Cable 8L Curved Flexible with Bars", refs, quads, "6955k02.dat")!;
    // From where the first end piece's collar ends to where the other's does.
    expect(l.start.slice(9).map((v) => Math.round(v * 100) / 100 + 0)).toEqual([0, 0, -14]);
    expect(l.end.slice(9).map((v) => Math.round(v * 100) / 100 + 0)).toEqual([5.66, 0, -140.34]);
    expect(layoutLength(l)).toBeGreaterThan(143);
    expect(layoutLength(l)).toBeLessThan(144.5);
    expect(l.caps.map((c) => [c.group, normaliseName(c.part)])).toEqual([
      ["start", "6955k01.dat"],
      ["end", "6955k01.dat"],
    ]);
    const f = pathFileFromLayout(l, "6955-flex-1.ldr");
    const own = f.lines.filter((x): x is PartRef => x.kind === "ref");
    for (const e of refs) expect(pieces(own)).toContain(pieces([e])[0]);
    // Every piece of the middle on the drawn tube (within 1 LDU of its centreline).
    const off = (p: V3) =>
      Math.min(
        ...line.slice(1).map((b, i) => {
          const a = line[i];
          const ab = b.map((v, k) => v - a[k]);
          const ap = p.map((v, k) => v - a[k]);
          const t = Math.max(0, Math.min(1, (ab[0] * ap[0] + ab[1] * ap[1] + ab[2] * ap[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2)));
          return Math.hypot(...ap.map((v, k) => v - ab[k] * t));
        }),
      );
    const middle = own.filter((x) => x.file === "6955k02.dat");
    expect(middle.length).toBe(36);
    expect(Math.max(...middle.map((x) => off([x.m[9] + x.m[1] / 2, x.m[10] + x.m[4] / 2, x.m[11] + x.m[7] / 2])))).toBeLessThan(1);
    expect(kindOfLayout(l).family).toBe("links:6955k02.dat");
  });
});
