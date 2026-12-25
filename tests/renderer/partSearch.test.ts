// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { searchParts, searchWords, wordsMatched } from "../../src/renderer/partSearch";

const part = (f: string, d: string) => ({ f, d });
const BRACKETS = [
  part("99780", "Bracket  1 x  2 -  1 x  2 Up"),
  part("99781", "Bracket  1 x  2 -  1 x  2 Down"),
  part("44728", "Bracket  1 x  2 -  2 x  2"),
  part("2436a", "Bracket  1 x  2 -  1 x  4 Up"),
];

describe("searching the parts", () => {
  it("splits what is typed into words at white space, lower case", () => {
    expect(searchWords("  Up \t down\n")).toEqual(["up", "down"]);
    expect(searchWords("   ")).toEqual([]);
  });

  it("a part matches by any of the words, in its file name or description", () => {
    expect(searchParts(BRACKETS, "up down").map((p) => p.f)).toEqual(["99780", "99781", "2436a"]);
    expect(searchParts(BRACKETS, "4472").map((p) => p.f)).toEqual(["44728"]);
    expect(searchParts(BRACKETS, "sideways")).toEqual([]);
  });

  it("those with the most of the words first, else in the order they were", () => {
    expect(wordsMatched(["1", "4", "up"], BRACKETS[3])).toBe(3);
    // (44728 has a 4 in its number.)
    expect(searchParts(BRACKETS, "4 up").map((p) => p.f)).toEqual(["2436a", "99780", "44728"]);
  });

  it("no words: every part, as it was", () => {
    expect(searchParts(BRACKETS, " ")).toEqual(BRACKETS);
  });
});
