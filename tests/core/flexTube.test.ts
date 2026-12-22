// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { LibraryService } from "../../src/main/library/LibraryService";
import { parseDocument } from "@core/document/io";
import { refsOf, type PartRef } from "@core/document/Document";
import { compose } from "@core/ldraw/matrix";
import { normaliseName } from "@core/ldraw/parse";
import { analyseLinks, kindOfLayout, layoutLength, pathFileFromLayout, withTubeExpanded } from "@core/flex/layout";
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

  it("the 8.5L hoses are not read so (yet): their tube's links are two mirrored halves", async () => {
    const { refs, sub } = await oneLevelDown("73590a.dat");
    expect(withTubeExpanded(refs, sub)).toBeNull();
  });
});
