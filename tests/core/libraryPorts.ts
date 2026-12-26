// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { LibraryService } from "../../src/main/library/LibraryService";
import { normaliseName, parseLDraw, type LDrawFile } from "../../src/core/ldraw/parse";
import { parseLDConfig } from "../../src/core/ldraw/colors";
import { buildPartGeometry, hiResName, lowResName } from "../../src/worker/geometry";
import { unpackPorts, type Port } from "../../src/core/ldraw/ports";
import { testLibraryDir } from "../../build/devPaths.ts";
import { compose, transformPoint } from "../../src/core/ldraw/matrix";
import { refsOf } from "../../src/core/document/Document";
import { parseDocument } from "../../src/core/document/io";
import type { PartReader } from "../../src/core/connect/connectors";
import type { PartGeometryData } from "../../src/core/types";

/** The ports of library parts, found as the geometry worker finds them. */
export async function portsOf(names: string[]): Promise<Map<string, Port[]>> {
  const geometry = await geometriesOf(names);
  return new Map(names.map((n) => [n, unpackPorts(geometry.get(n)!.ports)]));
}

/** Library parts' geometry, as the geometry worker builds it (with a primitive's Fast-Draw and 48-segment versions, as it fetches them). */
export async function geometriesOf(names: string[]): Promise<Map<string, PartGeometryData>> {
  const { files, colors } = await libraryFiles(names);
  const out = new Map<string, PartGeometryData>();
  for (const n of names)
    out.set(
      n,
      buildPartGeometry(
        files.get(n)!,
        (x) => files.get(x),
        colors,
        new Set(),
        () => 0,
      ),
    );
  return out;
}

/** Library parts and every file they draw, parsed, as the geometry worker fetches them; and LDConfig's colours. */
export async function libraryFiles(names: string[]) {
  const s = new LibraryService(testLibraryDir);
  const files = new Map<string, LDrawFile | null>();
  let pending = new Set(names);
  while (pending.size) {
    const batch = [...pending];
    pending = new Set();
    const r = await s.handle("ldraw/batch", new URLSearchParams(), "POST", async () => JSON.stringify({ names: batch }));
    const got = JSON.parse(r!.body).files as Record<string, { kind: string; text: string } | null>;
    for (const n of batch) {
      const e = got[n];
      const f = e ? parseLDraw(e.text, n)[0] : undefined;
      if (f) {
        f.name = n;
        if (f.kind === "unknown") f.kind = "part";
      }
      files.set(n, f ?? null);
      f?.refs.forEach((x) => files.has(x) || pending.add(x));
      if (e?.kind === "primitive") for (const alt of [lowResName(n), hiResName(n)]) if (alt && !files.has(alt)) pending.add(alt);
    }
  }
  const colors = parseLDConfig((await s.ldconfig()) ?? "");
  return { files, colors };
}

/** The texts of library files and all they use (by normalised name; null: not in the library). */
export async function libraryTexts(names: string[]): Promise<Map<string, string | null>> {
  const s = new LibraryService(testLibraryDir);
  const out = new Map<string, string | null>();
  let pending = new Set(names.map(normaliseName));
  while (pending.size) {
    const batch = [...pending];
    pending = new Set();
    const r = await s.handle("ldraw/batch", new URLSearchParams(), "POST", async () => JSON.stringify({ names: batch }));
    const got = JSON.parse(r!.body).files as Record<string, { kind: string; text: string } | null>;
    for (const n of batch) {
      const text = got[n]?.text ?? null;
      out.set(n, text);
      for (const line of text?.split(/\r?\n/) ?? []) {
        const t = line.trim().split(/\s+/);
        if (t[0] !== "1" || t.length < 15) continue;
        const k = normaliseName(t.slice(14).join(" "));
        if (!out.has(k) && !batch.includes(k)) pending.add(k);
      }
    }
  }
  return out;
}

/** A part reader (core/connect/connectors.ts) over library texts read (libraryTexts). */
export function readerOf(texts: Map<string, string | null>): PartReader {
  return (name) => {
    const text = texts.get(normaliseName(name));
    if (!text) return null;
    const refs = refsOf(parseDocument(text, name).files[0]).map((r) => ({ file: r.file, m: r.m }));
    return { description: text.split(/\r?\n/)[0].replace(/^0\s*/, "").trim(), refs };
  };
}

/** Every point a library file draws (lines and faces), in its own space, from texts read (libraryTexts). */
/** A part's faces (its type 3 and 4 lines, each 4 split in two), placed in its own space, through its sub-parts. */
export function trianglesOf(texts: Map<string, string | null>, name: string): [number, number, number][][] {
  const out: [number, number, number][][] = [];
  const walk = (n: string, m: number[]) => {
    for (const line of texts.get(normaliseName(n))?.split(/\r?\n/) ?? []) {
      const t = line.trim().split(/\s+/);
      if (t[0] === "1" && t.length >= 15) walk(t.slice(14).join(" "), compose(m, [...t.slice(5, 14), ...t.slice(2, 5)].map(Number)));
      else if (t[0] === "3" || t[0] === "4") {
        const v = Array.from({ length: Number(t[0]) }, (_, i) => transformPoint(m, t.slice(2 + 3 * i, 5 + 3 * i).map(Number)));
        out.push([v[0], v[1], v[2]]);
        if (v.length === 4) out.push([v[0], v[2], v[3]]);
      }
    }
  };
  walk(name, [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
  return out;
}

/** The lowest point (greatest Y: LDraw's Y is down) of `triangles` straight above or below (x, z); null if none is there. */
export function lowestAt(triangles: [number, number, number][][], x: number, z: number): number | null {
  let best: number | null = null;
  for (const [a, b, c] of triangles) {
    // Barycentric coordinates of (x, z) in the triangle seen from above.
    const d = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]);
    if (Math.abs(d) < 1e-9) continue;
    const u = ((x - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (z - a[2])) / d;
    const v = ((b[0] - a[0]) * (z - a[2]) - (x - a[0]) * (b[2] - a[2])) / d;
    if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
    const y = a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]);
    if (best === null || y > best) best = y;
  }
  return best;
}

export function pointsOf(texts: Map<string, string | null>, name: string): [number, number, number][] {
  const out: [number, number, number][] = [];
  const walk = (n: string, m: number[]) => {
    for (const line of texts.get(normaliseName(n))?.split(/\r?\n/) ?? []) {
      const t = line.trim().split(/\s+/);
      if (t[0] === "1" && t.length >= 15) walk(t.slice(14).join(" "), compose(m, [...t.slice(5, 14), ...t.slice(2, 5)].map(Number)));
      else if (t[0] === "2" || t[0] === "3" || t[0] === "4")
        for (let i = 0; i < Number(t[0]); i++) out.push(transformPoint(m, t.slice(2 + 3 * i, 5 + 3 * i).map(Number)));
    }
  };
  walk(name, [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
  return out;
}
