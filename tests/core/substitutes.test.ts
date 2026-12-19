// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { parseDocument, writeDocument } from "@core/document/io";
import { History } from "@core/document/history";
import {
  countByKind,
  findSubstitutes,
  ReplaceRefs,
  substituteChanges,
  substituteIn,
  substituteKind,
  substituteUses,
} from "@core/document/substitutes";

const MOVED = ["0 ~Moved to 10a", "0 Name: 10.dat", "0 BFC CERTIFY CCW", "1 16 0 0 0 1 0 0 0 1 0 0 0 1 10a.dat", ""].join("\r\n");
const ALIAS = ["0 =Brick 2 x 4 Alias", "0 Name: 9999.dat", "1 16 0 -24 0 -1 0 0 0 1 0 0 0 -1 3001.dat", ""].join("\n");
const COLOURED = ["0 =Tyre Black", "1 0 0 0 0 1 0 0 0 1 0 0 0 1 tyre.dat", ""].join("\n");
const PART = ["0 Brick 2 x 4", "0 Name: 3001.dat", "4 16 0 0 0 1 0 0 1 1 0 0 1 0", ""].join("\n");
/** A moved part that draws something of its own: not replaced. */
const DRAWS = ["0 ~Moved to 3002", "1 16 0 0 0 1 0 0 0 1 0 0 0 1 3002.dat", "3 16 0 0 0 1 0 0 0 1 0", ""].join("\n");
/** Moved twice: 11 to 10, which moved to 10a. */
const CHAIN = ["0 ~Moved to 10", "1 16 10 0 0 1 0 0 0 1 0 0 0 1 10.dat", ""].join("\n");

const LIBRARY = new Map([
  ["10.dat", MOVED],
  ["9999.dat", ALIAS],
  ["tyre-alias.dat", COLOURED],
  ["3001.dat", PART],
  ["3003.dat", DRAWS],
  ["11.dat", CHAIN],
]);
const read = async (names: string[]) => new Map(names.map((n) => [n, LIBRARY.get(n) ?? null]));
const CANDIDATES = new Set(["10.dat", "9999.dat", "tyre-alias.dat", "3003.dat", "11.dat"]);

const MODEL = [
  "0 FILE main.ldr",
  "1 4 100 0 0 1 0 0 0 1 0 0 0 1 10.dat",
  "1 2 0 0 0 0 0 1 0 1 0 -1 0 0 9999.DAT",
  "1 1 0 0 50 1 0 0 0 1 0 0 0 1 3001.dat",
  "1 14 0 0 0 1 0 0 0 1 0 0 0 1 Sub.ldr",
  "0 NOFILE",
  "0 FILE Sub.ldr",
  "1 15 0 8 0 1 0 0 0 1 0 0 0 1 tyre-alias.dat",
  "1 15 0 0 0 1 0 0 0 1 0 0 0 1 3003.dat",
  "1 3 0 0 0 1 0 0 0 1 0 0 0 1 11.dat",
  "0 NOFILE",
  "",
].join("\n");

describe("substitute parts", () => {
  it("tells moved parts and aliases by their first line", () => {
    expect(substituteKind(MOVED)).toBe("moved");
    expect(substituteKind(ALIAS)).toBe("alias");
    expect(substituteKind(PART)).toBeNull();
  });

  it("reads what a substitute stands for, only when it draws nothing else", () => {
    expect(substituteIn(MOVED)).toEqual({ kind: "moved", file: "10a.dat", color: 16, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] });
    expect(substituteIn(ALIAS)).toMatchObject({ kind: "alias", file: "3001.dat", m: [-1, 0, 0, 0, 1, 0, 0, 0, -1, 0, -24, 0] });
    expect(substituteIn(DRAWS)).toBeNull();
    expect(substituteIn(PART)).toBeNull();
  });

  it("finds the substitutes a model uses, through chains of moves, reading only candidates", async () => {
    const doc = parseDocument(MODEL, "main.ldr");
    const asked: string[] = [];
    const subs = await findSubstitutes(doc, CANDIDATES, async (names) => (asked.push(...names), read(names)));
    expect([...subs.keys()].sort()).toEqual(["10.dat", "11.dat", "9999.dat", "tyre-alias.dat"]);
    expect(asked).not.toContain("3001.dat");
    // 11 -> 10 -> 10a, with 11's offset kept.
    expect(subs.get("11.dat")).toMatchObject({ file: "10a.dat", m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 10, 0, 0] });
    expect(countByKind(doc, subs)).toEqual({ moved: 2, alias: 2 });
  });

  it("replaces them where they are, keeping the model as drawn, as one undo step", async () => {
    const doc = parseDocument(MODEL, "main.ldr");
    const subs = await findSubstitutes(doc, CANDIDATES, read);
    const history = new History(() => doc);
    history.apply(new ReplaceRefs("Replace Substitute Parts", substituteChanges(doc, subs)));
    const text = writeDocument(doc);
    // Moved: the colour and place of the reference.
    expect(text).toContain("1 4 100 0 0 1 0 0 0 1 0 0 0 1 10a.dat");
    // Alias: its turn and offset composed with the reference's.
    expect(text).toContain("1 2 0 -24 0 0 0 -1 0 1 0 1 0 0 3001.dat");
    // An alias with its own colour keeps it.
    expect(text).toContain("1 0 0 8 0 1 0 0 0 1 0 0 0 1 tyre.dat");
    expect(text).toContain("1 3 10 0 0 1 0 0 0 1 0 0 0 1 10a.dat");
    // Left as they were: a real part, a substitute that draws, a submodel.
    expect(text).toContain("1 1 0 0 50 1 0 0 0 1 0 0 0 1 3001.dat");
    expect(text).toContain("1 15 0 0 0 1 0 0 0 1 0 0 0 1 3003.dat");
    expect(text).toContain("Sub.ldr");
    history.undo();
    expect(writeDocument(doc)).toBe(MODEL);
  });

  it("lists each substitute once, with what it becomes and how often it is used; replaces only the chosen ones", async () => {
    const doc = parseDocument(MODEL + MODEL.replace(/main\.ldr/g, "more.ldr").replace(/Sub\.ldr/g, "Sub2.ldr"), "main.ldr");
    const subs = await findSubstitutes(doc, CANDIDATES, read);
    const uses = substituteUses(doc, subs);
    expect(uses.map((u) => [u.name, u.kind, u.to, u.count, u.color])).toEqual([
      ["10.dat", "moved", "10a.dat", 2, 4],
      ["9999.DAT", "alias", "3001.dat", 2, 2],
      ["tyre-alias.dat", "alias", "tyre.dat", 2, 0],
      ["11.dat", "moved", "10a.dat", 2, 3],
    ]);
    const changes = substituteChanges(doc, subs, new Set(["9999.dat"]));
    expect(changes.size).toBe(2);
    expect([...changes.values()].every((c) => c.file === "3001.dat")).toBe(true);
  });
});
