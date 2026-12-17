// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { parseDocument, writeDocument } from "@core/document/io";
import { History, InsertRefs, ReorderLines, UpdateRefs } from "@core/document/history";
import { refsOf, type DocLine } from "@core/document/Document";
import {
  stepEnd,
  stepsOf,
  withoutStep,
  withRefsAtStepEdge,
  withRefsInSteps,
  withRefsMovedTo,
  withStepAfter,
  withStepBefore,
} from "@core/document/steps";
import { translated } from "@core/ldraw/matrix";

const ref = (n: number, part = "3001.dat") => `1 ${n} 0 0 0 1 0 0 0 1 0 0 0 1 ${part}`;

/** A file's lines from text lines (the first is a header comment). */
function linesOf(...text: string[]) {
  const doc = parseDocument(["0 Test", ...text, ""].join("\n"), "t.ldr");
  return { doc, lines: doc.files[0].lines, refs: refsOf(doc.files[0]) };
}

/** The lines as a short picture: a colour number for each part, "|" for each STEP. */
const shape = (lines: readonly DocLine[]) =>
  lines
    .filter((l) => l.kind === "ref" || /STEP/.test(l.text))
    .map((l) => (l.kind === "ref" ? String(l.color) : "|"))
    .join(" ");

describe("steps", () => {
  it("counts steps: a STEP line ends one; a file ending with STEP has no empty step after it", () => {
    expect(stepsOf(linesOf(ref(1), ref(2)).lines).count).toBe(1);
    expect(stepsOf(linesOf(ref(1), "0 STEP", ref(2)).lines).count).toBe(2);
    expect(stepsOf(linesOf(ref(1), "0 STEP", ref(2), "0 STEP").lines).count).toBe(2);
    expect(stepsOf(linesOf(ref(1), "0 STEP", "0 STEP").lines).count).toBe(2); // an empty last step
    expect(stepsOf(linesOf("0 STEP", ref(1)).lines).count).toBe(2); // an empty first step
    expect(stepsOf(linesOf(ref(1), "0 ROTSTEP 0 90 0 ABS", ref(2)).lines).count).toBe(2);
    expect(stepsOf(linesOf().lines).count).toBe(1);
    const { lines, refs } = linesOf(ref(1), "0 STEP", ref(2), ref(3), "0 step");
    const { stepOf } = stepsOf(lines);
    expect(refs.map((r) => stepOf.get(r.id))).toEqual([1, 2, 2]);
  });

  it("finds where a part added to a step goes", () => {
    const { lines } = linesOf(ref(1), "0 STEP", ref(2), "0 STEP");
    expect(shape(lines.slice(0, stepEnd(lines, 1)))).toBe("1");
    expect(shape(lines.slice(0, stepEnd(lines, 2)))).toBe("1 | 2");
    const open = linesOf(ref(1), "0 STEP", ref(2)).lines;
    expect(stepEnd(open, 2)).toBe(open.length);
  });

  it("adds empty steps after and before a step", () => {
    const ended = linesOf(ref(1), "0 STEP", ref(2), "0 STEP").lines;
    expect(shape(withStepAfter(ended, 1))).toBe("1 | | 2 |");
    expect(shape(withStepAfter(ended, 2))).toBe("1 | 2 | |");
    expect(stepsOf(withStepAfter(ended, 2)).count).toBe(3);
    // A last step without a STEP line gets one, and an empty step after it.
    const open = linesOf(ref(1), "0 STEP", ref(2)).lines;
    expect(shape(withStepAfter(open, 2))).toBe("1 | 2 | |");
    expect(stepsOf(withStepAfter(open, 2)).count).toBe(3);
    expect(shape(withStepBefore(ended, 2))).toBe("1 | | 2 |");
    // Before step 1: after the header comment.
    const before = withStepBefore(ended, 1);
    expect(shape(before)).toBe("| 1 | 2 |");
    expect(before[0]).toBe(ended[0]);
  });

  it("removes a step: its parts join the step before (step 1's join step 2)", () => {
    const { lines } = linesOf(ref(1), "0 STEP", ref(2), "0 STEP", ref(3), "0 STEP");
    expect(shape(withoutStep(lines, 2))).toBe("1 2 | 3 |");
    expect(shape(withoutStep(lines, 3))).toBe("1 | 2 3 |");
    expect(shape(withoutStep(lines, 1))).toBe("1 2 | 3 |");
    const one = linesOf(ref(1)).lines;
    expect(shape(withoutStep(one, 1))).toBe("1");
  });

  it("moves parts to the end of other steps, keeping their order", () => {
    const { lines, refs } = linesOf(ref(1), ref(2), "0 STEP", ref(3), "0 STEP", ref(4));
    const moved = withRefsInSteps(
      lines,
      new Map([
        [refs[0].id, 3],
        [refs[1].id, 3],
        [refs[3].id, 2],
      ]),
    );
    expect(shape(moved)).toBe("| 3 4 | 1 2");
    expect(stepsOf(moved).count).toBe(3);
  });
});

describe("ReorderLines", () => {
  it("undoes and redoes exactly, finding references by id after earlier edits are redone", () => {
    const { doc, refs } = linesOf(ref(1), "0 STEP", ref(2), "0 STEP");
    const text = writeDocument(doc);
    const history = new History(() => doc);
    const file = doc.files[0];
    const insert = new InsertRefs("Add", file.key, [{ color: 4, m: refs[0].m, file: "3003.dat" }], stepEnd(file.lines, 1));
    history.apply(insert);
    const added = insert.refs[0].id;
    history.apply(new UpdateRefs("Move", doc, new Map([[added, { m: translated(refs[0].m, 20, 0, 0) }]])));
    const before = file.lines.slice();
    history.apply(new ReorderLines("Move to Step", file.key, before, withRefsInSteps(before, new Map([[added, 2]]))));
    const after = writeDocument(doc);
    expect(shape(doc.files[0].lines)).toBe("1 | 2 4 |");
    expect(after).toContain("1 4 20 0 0");

    history.undo();
    history.undo();
    history.undo();
    expect(writeDocument(doc)).toBe(text);
    history.redo();
    history.redo();
    history.redo();
    // The moved copy, not the stale one from before the redo.
    expect(writeDocument(doc)).toBe(after);
  });
});

describe("withRefsMovedTo", () => {
  it("moves references before or after another, or to the start of a step, keeping their order", () => {
    const { lines, refs } = linesOf(ref(1), ref(2), "0 STEP", ref(3), ref(4), "0 STEP", ref(5));
    const ids = (...i: number[]) => new Set(i.map((n) => refs[n - 1].id));
    expect(shape(withRefsMovedTo(lines, ids(1, 2), { after: refs[3].id }))).toBe("| 3 4 1 2 | 5");
    expect(shape(withRefsMovedTo(lines, ids(5), { before: refs[0].id }))).toBe("5 1 2 | 3 4 |");
    expect(shape(withRefsMovedTo(lines, ids(1), { stepStart: 3 }))).toBe("2 | 3 4 | 1 5");
    expect(shape(withRefsMovedTo(lines, ids(4), { stepStart: 1 }))).toBe("4 1 2 | 3 | 5");
    // Onto one of the moving references: no change.
    expect(shape(withRefsMovedTo(lines, ids(1, 2), { after: refs[1].id }))).toBe(shape(lines));
  });
});

describe("withRefsAtStepEdge", () => {
  it("moves references of one step to its top or bottom, keeping their order", () => {
    const { lines, refs } = linesOf(ref(1), ref(2), ref(3), "0 STEP", ref(4), ref(5), ref(6), ref(7), "0 STEP", ref(8), ref(9));
    const ids = (...i: number[]) => new Set(i.map((n) => refs[n - 1].id));
    expect(shape(withRefsAtStepEdge(lines, ids(3), "top"))).toBe("3 1 2 | 4 5 6 7 | 8 9");
    expect(shape(withRefsAtStepEdge(lines, ids(1), "bottom"))).toBe("2 3 1 | 4 5 6 7 | 8 9");
    expect(shape(withRefsAtStepEdge(lines, ids(7, 5), "top"))).toBe("1 2 3 | 5 7 4 6 | 8 9");
    expect(shape(withRefsAtStepEdge(lines, ids(4, 6), "bottom"))).toBe("1 2 3 | 5 7 4 6 | 8 9");
    // The last step, which no STEP line ends.
    expect(shape(withRefsAtStepEdge(lines, ids(8), "bottom"))).toBe("1 2 3 | 4 5 6 7 | 9 8");
    expect(shape(withRefsAtStepEdge(lines, ids(9), "top"))).toBe("1 2 3 | 4 5 6 7 | 9 8");
  });

  it("keeps a step where it is when all of it moves, and does nothing across steps", () => {
    const { lines, refs } = linesOf(ref(1), "0 STEP", ref(2), ref(3));
    const ids = (...i: number[]) => new Set(i.map((n) => refs[n - 1].id));
    expect(shape(withRefsAtStepEdge(lines, ids(2, 3), "top"))).toBe("1 | 2 3");
    expect(shape(withRefsAtStepEdge(lines, ids(2, 3), "bottom"))).toBe("1 | 2 3");
    expect(shape(withRefsAtStepEdge(lines, ids(1), "bottom"))).toBe("1 | 2 3");
    expect(shape(withRefsAtStepEdge(lines, ids(1, 2), "top"))).toBe(shape(lines));
  });
});
