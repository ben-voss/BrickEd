// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Sub-categories for the Parts panel. LDraw's categories are flat (Brick,
 * Plate, Technic…), and big ones are long lists: most of Brick is printed
 * bricks. LDraw's description conventions split them well:
 *
 * - a description that starts with a word names a kind of part (Round,
 *   Beam, Torso, Hair…): a group of its own when at least MIN_GROUP parts
 *   share it, printed ones included (a printed torso is still a torso), for
 *   the MAX_KINDS biggest such groups; other kinds go in Other. A word most
 *   of the category starts with (Slope's "Brick") names nothing: those parts
 *   are split as below;
 * - the rest start with a size (1x2…): Printed if they mention a pattern or
 *   sticker, Modified if they are "with" something, else Plain.
 *
 * Only categories of at least MIN_SPLIT parts are split, and only into two
 * or more groups. Descriptions are the index's, without the category's name.
 */

/** A category, or a group of one: `value` is "Brick" or "Brick/Modified". */
export interface CategoryChoice {
  name: string;
  value: string;
  count: number;
}

export interface CategoryNode extends CategoryChoice {
  groups: CategoryChoice[];
}

const MIN_GROUP = 5;
const MAX_KINDS = 15;
/** A word starting more than this share of a category's descriptions is no kind of its own. */
const TOO_COMMON = 0.6;
const MIN_SPLIT = 40;

/** Words that start a description but don't name a kind of part. */
const NOT_KINDS = new Set(["with", "and", "for", "without", "w"]);

const PRINTED = /\b(pattern|patterns|sticker|stickers|print|printed)\b/i;
const MODIFIED = /\bwith\b|\bw\//i;

/** The word a description starts with, if it names a kind of part (capitalised: "Round"). */
function kindWord(d: string): string | null {
  const m = /^~?\s*([A-Za-z][A-Za-z-]*)/.exec(d);
  if (!m) return null;
  const w = m[1];
  if (NOT_KINDS.has(w.toLowerCase())) return null;
  return w[0].toUpperCase() + w.slice(1);
}

/** For size-led descriptions: Printed, Modified or Plain. */
function sizeGroup(d: string): string {
  if (PRINTED.test(d)) return "Printed";
  if (MODIFIED.test(d)) return "Modified";
  return "Plain";
}

/**
 * Each part's group within one category (in the same order), or null for
 * all of them when the category isn't split.
 */
export function groupsOf(parts: readonly { d: string }[]): string[] | null {
  if (parts.length < MIN_SPLIT) return null;
  const words = parts.map((p) => kindWord(p.d));
  const counts = new Map<string, number>();
  for (const w of words) if (w) counts.set(w, (counts.get(w) ?? 0) + 1);
  const kinds = new Set(
    [...counts]
      .filter(([, n]) => n >= MIN_GROUP && n <= parts.length * TOO_COMMON)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_KINDS)
      .map(([w]) => w),
  );
  const groups = parts.map((p, i) => {
    const w = words[i];
    if (w && kinds.has(w)) return w;
    if (w && counts.get(w)! <= parts.length * TOO_COMMON) return "Other";
    return sizeGroup(p.d);
  });
  return new Set(groups).size >= 2 ? groups : null;
}

/** Plain, Modified and Printed first, in that order; then the kinds of part by name; Other last. */
const ORDER = ["Plain", "Modified", "Printed"];
function compareGroups(a: string, b: string): number {
  const ia = ORDER.indexOf(a);
  const ib = ORDER.indexOf(b);
  if (ia !== -1 || ib !== -1) return (ia === -1 ? ORDER.length : ia) - (ib === -1 ? ORDER.length : ib);
  if (a === "Other" || b === "Other") return a === "Other" ? 1 : -1;
  return a.localeCompare(b);
}

/**
 * The categories, by name, each with its groups (if split), and a lookup of
 * each part's group.
 */
export function categoryTree<P extends { d: string }>(
  index: Readonly<Record<string, readonly P[]>>,
): { tree: CategoryNode[]; groupOf: Map<P, string> } {
  const groupOf = new Map<P, string>();
  const tree = Object.keys(index)
    .sort((a, b) => a.localeCompare(b))
    .map((name) => {
      const parts = index[name];
      const groups = groupsOf(parts);
      const node: CategoryNode = { name, value: name, count: parts.length, groups: [] };
      if (!groups) return node;
      const counts = new Map<string, number>();
      parts.forEach((p, i) => {
        groupOf.set(p, groups[i]);
        counts.set(groups[i], (counts.get(groups[i]) ?? 0) + 1);
      });
      node.groups = [...counts].sort((a, b) => compareGroups(a[0], b[0])).map(([g, count]) => ({ name: g, value: `${name}/${g}`, count }));
      return node;
    });
  return { tree, groupOf };
}
