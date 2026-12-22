// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { LibraryService } from "../../src/main/library/LibraryService";
import { parseDocument } from "@core/document/io";
import { refsOf, type PartRef } from "@core/document/Document";
import { normaliseName } from "@core/ldraw/parse";
import { analyseLinks, kindOfLayout, layoutLength, LINK_PART_NAMES, pathFileFromLayout } from "@core/flex/layout";
import { testLibraryDir } from "../../build/devPaths.ts";

type Ref = Pick<PartRef, "file" | "color" | "m">;

/** Library parts' text (the real library, read at test time), by name; null for any not found. */
async function partTexts(names: string[]): Promise<Map<string, string | null>> {
  const s = new LibraryService(testLibraryDir);
  const r = await s.handle("ldraw/batch", new URLSearchParams(), "POST", async () => JSON.stringify({ names }));
  const got = JSON.parse(r!.body).files as Record<string, { text: string } | null>;
  return new Map(names.map((n) => [n, got[n]?.text ?? null]));
}

/** A part's description: its first line's. */
const descriptionOf = (text: string) => text.split("\n")[0].replace(/^0\s+/, "").trim();

const pieces = (refs: readonly Ref[]) =>
  refs.map((r) => `${r.file.toLowerCase()} ${r.color} ${r.m.map((v) => (Math.round(v * 1e3) / 1e3 || 0).toFixed(3)).join(" ")}`).sort();

/** The cables, by the stretched piece they are made of, and their plugs or ends. */
const CABLES: [part: string, link: string, ends: string[]][] = [
  ["567c03.dat", "993.dat", ["567c02.dat"]],
  ["567c06.dat", "993.dat", ["567c05.dat"]],
  ["592c03.dat", "993.dat", ["592c02.dat"]],
  ["592c06.dat", "993.dat", ["592c05.dat"]],
  ["765c03.dat", "993.dat", ["765c02.dat"]],
  ["766bc03.dat", "993.dat", ["766bc02.dat"]],
  ["70423c02.dat", "993.dat", ["70423c01.dat"]],
  ["2775c03.dat", "993.dat", ["2775c02.dat", "766bc02.dat"]],
  ["933c02.dat", "932.dat", ["933c01.dat"]],
  ["119004.dat", "40002k02.dat", ["40002k01.dat"]],
  ["43629.dat", "40002k02.dat", ["40002k01.dat"]],
  ["40002.dat", "40002k02.dat", ["40002k01.dat"]],
  ["109497.dat", "40002k02.dat", ["40002k01.dat"]],
  ["t1059.dat", "t1059k02.dat", ["t1059k01.dat"]],
  ["t1092.dat", "t1059k02.dat", ["t1059k01.dat"]],
  ["23221.dat", "23221k01.dat", ["23221k02.dat"]],
];

describe("electric cables and the cables like them, read from the library part", () => {
  // Most are one long stretched piece between two ends (as 27965: see flexLayout.test.ts); 23221 a run of links.
  for (const [part, link, ends] of CABLES)
    it(`${part}: a cable between its ends; straight, the library part (its ends where it has them, its cable over the same stretch); its length fixed`, async () => {
      const text = (await partTexts([part])).get(part)!;
      expect(text).not.toBeNull();
      const description = descriptionOf(text);
      expect(LINK_PART_NAMES.test(description)).toBe(true);
      const refs = refsOf(parseDocument(text, part).files[0]);
      const l = analyseLinks(part, description, refs)!;
      expect(normaliseName(l.link)).toBe(link);
      expect([...new Set(l.caps.map((c) => normaliseName(c.part)))].sort()).toEqual(ends.slice().sort());
      expect(l.caps.filter((c) => c.group === "start")).toHaveLength(1);
      expect(l.caps.filter((c) => c.group === "end")).toHaveLength(1);
      expect(kindOfLayout(l)).toMatchObject({ freeLength: false, length: layoutLength(l), family: `links:${link}` });
      const f = pathFileFromLayout(l, `${part.replace(/\.dat$/, "")}-flex-1.ldr`);
      const made = f.lines.filter((x): x is PartRef => x.kind === "ref");
      const isLink = (r: Ref) => normaliseName(r.file) === link;
      // Its ends exactly where the library part has them.
      expect(pieces(made.filter((r) => !isLink(r)))).toEqual(pieces(refs.filter((r) => !isLink(r))));
      const own = refs.filter(isLink);
      if (own.length > 1) {
        // A run of links: piece for piece.
        expect(pieces(made.filter(isLink))).toEqual(pieces(own));
        return;
      }
      // One long stretched cable: laid in short pieces of it, end to end over the same stretch, turned as it is.
      const [cable] = own;
      const y = [cable.m[1], cable.m[4], cable.m[7]];
      const long = Math.hypot(...y);
      const u = y.map((v) => v / long);
      const tiles = made.filter(isLink);
      expect(tiles.length).toBeGreaterThan(10);
      const spans = tiles
        .map((t) => {
          const a = [0, 1, 2].reduce((sum, i) => sum + (t.m[9 + i] - cable.m[9 + i]) * u[i], 0);
          return [a, a + Math.hypot(t.m[1], t.m[4], t.m[7])];
        })
        .sort((p, q) => p[0] - q[0]);
      expect(spans[0][0]).toBeCloseTo(0, 3);
      expect(spans.at(-1)![1]).toBeCloseTo(long, 3);
      for (let i = 1; i < spans.length; i++) expect(spans[i][0]).toBeCloseTo(spans[i - 1][1], 3);
      for (const t of tiles) {
        // On its line; its X and Z (its cross-section) the cable's.
        const off = [0, 1, 2].map((i) => t.m[9 + i] - cable.m[9 + i]);
        const along = off.reduce((sum, v, i) => sum + v * u[i], 0);
        expect(Math.hypot(...off.map((v, i) => v - along * u[i]))).toBeLessThan(1e-3);
        for (const i of [0, 2, 3, 5, 6, 8]) expect(t.m[i]).toBeCloseTo(cable.m[i], 4);
        expect(t.color).toBe(cable.color);
      }
    });

  it("leaves out the cables drawn curved as plain shapes, and plugs on their own", async () => {
    const names = ["55804.dat", "55806.dat", "11145.dat", "6640a.dat", "6640b.dat", "567c02.dat", "765c02.dat", "933c01.dat", "54690.dat"];
    const texts = await partTexts(names);
    for (const n of names) {
      const t = texts.get(n);
      expect(t, n).not.toBeNull();
      expect(LINK_PART_NAMES.test(descriptionOf(t!)), n).toBe(false);
    }
  });
});
