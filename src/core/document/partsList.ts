// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { PartColourData } from "@shared/rebrickable";

/**
 * A parts list: how many of each part in each colour, from drawn copies
 * (flattened placements, so submodels count once per copy, and colour 16
 * is already the colour it inherits).
 */
export interface PartsListEntry {
  /** Normalised part file name ("3001.dat"). */
  part: string;
  color: number;
  count: number;
}

/** The part number without folders or extension: "s/3001s01.dat" -> "3001s01". */
export const partNumber = (part: string) => part.replace(/^.*[\\/]/, "").replace(/\.dat$/i, "");

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/**
 * Counts copies by part and colour, in part number order (3001 before 30010), then colour code.
 * The pieces of a flexible part (`counted`, see flatten) count once, as the part they make up.
 */
export function partsList(
  placements: Iterable<{ part: string; color: number; counted?: { key: string; part: string; color: number } }>,
): PartsListEntry[] {
  const counts = new Map<string, PartsListEntry>();
  const flexible = new Set<string>();
  for (const q of placements) {
    let p: { part: string; color: number } = q;
    if (q.counted) {
      if (flexible.has(q.counted.key)) continue;
      flexible.add(q.counted.key);
      p = q.counted;
    }
    const key = `${p.part} ${p.color}`;
    const e = counts.get(key);
    if (e) e.count++;
    else counts.set(key, { part: p.part, color: p.color, count: 1 });
  }
  return [...counts.values()].sort((a, b) => collator.compare(partNumber(a.part), partNumber(b.part)) || a.color - b.color);
}

/** A CSV field: quoted when it holds a comma, quote or line break. */
const csvField = (v: string | number) => {
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** The list as CSV: part, description, colour code, colour name, quantity. */
export function partsListCsv(
  entries: readonly PartsListEntry[],
  describe: (part: string) => string,
  colourName: (code: number) => string,
): string {
  const rows = [["Part", "Description", "Colour", "Colour name", "Quantity"]];
  for (const e of entries) rows.push([partNumber(e.part), describe(e.part), String(e.color), colourName(e.color), String(e.count)]);
  return rows.map((r) => r.map(csvField).join(",")).join("\r\n") + "\r\n";
}

const xmlText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** BrickLink's numbers for LDraw's colours and parts. */
export interface BrickLinkNumbers {
  /** BrickLink's colour id for an LDraw colour code, or undefined if it has none. */
  colour(code: number): number | undefined;
  /** BrickLink's item number for an LDraw part file. */
  part(part: string): string;
}

/**
 * BrickLink's numbers from Rebrickable's data (see src/main/rebrickable):
 * its colour matches, and its part numbers where they differ from LDraw's
 * (other parts keep their LDraw numbers, which match).
 */
export function brickLinkNumbers(data: Pick<PartColourData, "bricklinkColours" | "bricklinkParts">): BrickLinkNumbers {
  return {
    colour: (code) => data.bricklinkColours[code],
    part: (part) => data.bricklinkParts[partNumber(part).toLowerCase()] ?? partNumber(part),
  };
}

/**
 * The list as a BrickLink Wanted List (XML, for "Upload" on BrickLink):
 * one ITEM per part and colour. Colours without a BrickLink match are left out
 * of their items (BrickLink then asks which colour), and listed in `unmapped`.
 */
export function brickLinkXml(entries: readonly PartsListEntry[], numbers: BrickLinkNumbers): { xml: string; unmapped: number[] } {
  const unmapped = new Set<number>();
  const lines = ["<INVENTORY>"];
  for (const e of entries) {
    const colour = numbers.colour(e.color);
    if (colour === undefined) unmapped.add(e.color);
    lines.push(
      "  <ITEM>",
      "    <ITEMTYPE>P</ITEMTYPE>",
      `    <ITEMID>${xmlText(numbers.part(e.part))}</ITEMID>`,
      ...(colour === undefined ? [] : [`    <COLOR>${colour}</COLOR>`]),
      `    <MINQTY>${e.count}</MINQTY>`,
      "  </ITEM>",
    );
  }
  lines.push("</INVENTORY>");
  return { xml: lines.join("\n") + "\n", unmapped: [...unmapped].sort((a, b) => a - b) };
}
