// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * The Parts panel's search. What is typed is split into words at white
 * space, and a part matches if its file name or description has any of
 * them in it (case ignored): "up down" finds the Up brackets and the Down
 * ones. The parts with the most of the words come first, so "2 x 4" puts
 * the 2 x 4 parts above those with only a "2" or an "x"; parts with as many
 * keep the order they were in.
 */

/** The words of a search, lower case. */
export function searchWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w !== "");
}

/** How many of `words` a part's file name or description has in it. */
export function wordsMatched(words: readonly string[], part: { f: string; d: string }): number {
  const f = part.f.toLowerCase();
  const d = part.d.toLowerCase();
  return words.reduce((n, w) => n + (f.includes(w) || d.includes(w) ? 1 : 0), 0);
}

/** The parts a search finds, those with the most of its words first; all of them, as they are, if it has none. */
export function searchParts<P extends { f: string; d: string }>(parts: readonly P[], text: string): P[] {
  const words = searchWords(text);
  if (words.length === 0) return parts.slice();
  const scored: { p: P; n: number }[] = [];
  for (const p of parts) {
    const n = wordsMatched(words, p);
    if (n > 0) scored.push({ p, n });
  }
  // (Stable: equal ones keep their order.)
  return scored.sort((a, b) => b.n - a.n).map((s) => s.p);
}
