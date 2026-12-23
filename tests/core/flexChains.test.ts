// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { LibraryService } from "../../src/main/library/LibraryService";
import { parseDocument } from "@core/document/io";
import { refsOf, type PartRef } from "@core/document/Document";
import { normaliseName } from "@core/ldraw/parse";
import { analyseLinks, formedLike, kindOfLayout, layoutLength, LINK_PART_NAMES, pathFileFromLayout } from "@core/flex/layout";
import { readPath } from "@core/flex/ldcadPath";
import { generate } from "@core/flex/generate";
import { frameMat } from "@core/flex/curve";
import { testLibraryDir } from "../../build/devPaths.ts";

type Ref = Pick<PartRef, "file" | "color" | "m">;

/** Library parts' text (the real library, read at test time), by name; null for any not found. */
async function partTexts(names: string[]): Promise<Map<string, string | null>> {
  const s = new LibraryService(testLibraryDir);
  const r = await s.handle("ldraw/batch", new URLSearchParams(), "POST", async () => JSON.stringify({ names }));
  const got = JSON.parse(r!.body).files as Record<string, { text: string } | null>;
  return new Map(names.map((n) => [n, got[n]?.text ?? null]));
}

const descriptionOf = (text: string) => text.split("\n")[0].replace(/^0\s+/, "").trim();

/** Whether `made` are `want`, piece for piece: the same part, colour and turn, each within 0.02 LDU of where it is. */
function samePieces(made: readonly Ref[], want: readonly Ref[]) {
  expect(made).toHaveLength(want.length);
  const left = want.slice();
  for (const r of made) {
    const i = left.findIndex(
      (w) =>
        normaliseName(w.file) === normaliseName(r.file) &&
        w.color === r.color &&
        w.m.slice(0, 9).every((v, k) => Math.abs(v - r.m[k]) < 1e-4) &&
        Math.hypot(w.m[9] - r.m[9], w.m[10] - r.m[10], w.m[11] - r.m[11]) < 0.02,
    );
    expect(i, `${r.file} at ${r.m.slice(9).join(" ")}`).toBeGreaterThanOrEqual(0);
    left.splice(i, 1);
  }
}

/** The minifig chains: their links (turning in turn, how many turns), their ends. */
const CHAINS: [part: string, link: string, turns: number, end: string, links: number][] = [
  ["30104.dat", "30104k02.dat", 2, "30104k01.dat", 21],
  ["60169.dat", "60169k02.dat", 2, "60169k01.dat", 21],
  ["92338-f1.dat", "30104k02.dat", 4, "30104k01.dat", 5],
];

async function chain(part: string) {
  const text = (await partTexts([part])).get(part)!;
  expect(text).not.toBeNull();
  const description = descriptionOf(text);
  const refs = refsOf(parseDocument(text, part).files[0]);
  return { description, refs, layout: analyseLinks(part, description, refs) };
}

describe("minifig chains, read from the library part", () => {
  for (const [part, link, turns, end, links] of CHAINS)
    it(`${part}: one run of ${links} links turning in turn (${turns} turns); straight, the library part piece for piece`, async () => {
      const { description, refs, layout } = await chain(part);
      expect(LINK_PART_NAMES.test(description)).toBe(true);
      const l = layout!;
      expect(normaliseName(l.link)).toBe(link);
      expect(l.count).toBe(links);
      expect(l.turns).toHaveLength(turns);
      expect(l.caps.map((c) => normaliseName(c.part))).toEqual([end, end]);
      expect(kindOfLayout(l)).toMatchObject({ freeLength: false, length: layoutLength(l), family: `links:${link}` });
      const f = pathFileFromLayout(l, `${part.replace(/\.dat$/, "")}-flex-1.ldr`);
      expect(f.lines.some((x) => x.kind === "raw" && /^0 !BRICKED LINK_TURNS( \[ori=[^\]]+\]){2,4}$/.test(x.text))).toBe(true);
      const made = f.lines.filter((x): x is PartRef => x.kind === "ref");
      samePieces(made, refs);
    });

  it("bent, each link keeps its turn about the path: the turns still alternate a quarter turn", async () => {
    const { layout } = await chain("30104.dat");
    const f = pathFileFromLayout(layout!, "30104-flex-1.ldr");
    const path = readPath(f)!;
    // Its far end brought round a quarter circle.
    const [a, b] = path.points;
    const L = layoutLength(layout!);
    const r = (2 * L) / Math.PI;
    const start = a.m;
    const p0 = [start[9], start[10], start[11]];
    const t0 = [-start[1], -start[4], -start[7]];
    const x0 = [start[0], start[3], start[6]];
    const side = [t0[1] * x0[2] - t0[2] * x0[1], t0[2] * x0[0] - t0[0] * x0[2], t0[0] * x0[1] - t0[1] * x0[0]];
    const at = p0.map((v, i) => v + t0[i] * r + side[i] * r);
    const bent = {
      ...path,
      points: [a, { ...b, m: frameMat(at as [number, number, number], side as [number, number, number], x0 as [number, number, number]) }],
    };
    const links = generate(bent).refs.filter((x) => normaliseName(x.file) === "30104k02.dat");
    expect(links).toHaveLength(21);
    // Neighbours turned a quarter turn about the travel from each other: their X square to each other.
    for (let i = 1; i < links.length; i++) {
      const [m, n] = [links[i - 1].m, links[i].m];
      const dotX = m[0] * n[0] + m[3] * n[3] + m[6] * n[6];
      expect(Math.abs(dotX)).toBeLessThan(0.2);
    }
  });

  it("bent sharply, each link runs from joint to joint: its ends where its neighbours' are, the joints on the path", async () => {
    const { layout } = await chain("60169.dat");
    const f = pathFileFromLayout(layout!, "60169-flex-1.ldr");
    const path = readPath(f)!;
    // Its far end brought back beside its start, pointing back: a tight U, sharpest at its turn.
    const [a, b] = path.points;
    const s = a.m;
    const t0: [number, number, number] = [-s[1], -s[4], -s[7]];
    const x0: [number, number, number] = [s[0], s[3], s[6]];
    const at: [number, number, number] = [s[9] + x0[0] * 22, s[10] + x0[1] * 22, s[11] + x0[2] * 22];
    const back: [number, number, number] = [-t0[0], -t0[1], -t0[2]];
    const bent = { ...path, points: [a, { ...b, m: frameMat(at, back, x0) }] };
    const links = generate(bent).refs.filter((x) => normaliseName(x.file) === "60169k02.dat");
    expect(links.length).toBeGreaterThan(8);
    // Each link's far end (its centre less half a pitch along its Y, which points back) is its neighbour's near end.
    const half: number[] = [];
    for (let i = 1; i < links.length; i++) {
      const [m, n] = [links[i - 1].m, links[i].m];
      const d = [0, 1, 2].map((k) => m[9 + k] - n[9 + k]);
      const y = [0, 1, 2].map((k) => m[1 + 3 * k] + n[1 + 3 * k]);
      const q = (d[0] * y[0] + d[1] * y[1] + d[2] * y[2]) / (y[0] ** 2 + y[1] ** 2 + y[2] ** 2);
      expect(Math.hypot(...d.map((v, k) => v - q * y[k]))).toBeLessThan(1e-3);
      half.push(q);
    }
    // The same pitch all along.
    expect(Math.max(...half) - Math.min(...half)).toBeLessThan(1e-3);
  });

  it("isn't read from a chain drawn already bent (92338-f2), nor a plain run of links", async () => {
    const { layout } = await chain("92338-f2.dat");
    expect(layout).toBeNull();
  });

  it("92338-f2, the same chain drawn sagging: read as its -f1 (its ends where the -f1's are), as BrickEd makes chains", async () => {
    const f1 = (await chain("92338-f1.dat")).layout!;
    const { description, refs } = await chain("92338-f2.dat");
    const l = formedLike("92338-f2.dat", description, refs, f1)!;
    expect(l).not.toBeNull();
    expect(l.part).toBe("92338-f2.dat");
    expect(l.count).toBe(5);
    expect(l.turns).toHaveLength(4);
    expect(kindOfLayout(l)).toMatchObject({ family: "links:30104k02.dat", length: layoutLength(f1) });
    // Not if its ends aren't where the first shape's are.
    const moved = refs.map((r) => (normaliseName(r.file) === "30104k01.dat" ? { ...r, m: [...r.m.slice(0, 11), r.m[11] + 5] } : r));
    expect(formedLike("92338-f2.dat", description, moved, f1)).toBeNull();
  });
});
