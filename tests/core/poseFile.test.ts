// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { parseDocument, writeDocument } from "@core/document/io";
import { actsAsPart, findFile, mainFile, refsOf, type LdrDocument, type Mat, type ModelFile } from "@core/document/Document";
import { flatten } from "@core/document/flatten";
import { partsList } from "@core/document/partsList";
import { clipboardText, planPaste, readClipboard } from "@core/document/clipboard";
import { submodelFiles } from "@core/document/submodels";
import { shownPart } from "@core/flex/pathFile";
import { movementOf, type ShapePieces } from "@core/move/joints";
import { singleJoint, type Mechanism } from "@core/move/mechanism";
import { freePoseName, isPoseFile, newPoseFile, posedPart, readPose, reposed } from "@core/move/poseFile";
import { formatPose, parsePose } from "@core/move/poseLine";

const I: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const at = (y: number): Mat => [...I.slice(0, 9), 0, y, 0];

/** A made-up cylinder: a body, and a rod that slides 68 up (−Y) from the first shape (retracted) to the second. */
const SHAPES: ShapePieces[] = [
  {
    part: "x-f1.dat",
    refs: [
      { file: "body.dat", color: 16, m: I },
      { file: "rod.dat", color: 0, m: at(-120) },
    ],
  },
  {
    part: "x-f2.dat",
    refs: [
      { file: "body.dat", color: 16, m: I },
      { file: "rod.dat", color: 0, m: at(-188) },
    ],
  },
];
const MOVEMENT: Mechanism = singleJoint(movementOf(SHAPES)!);
const DESCRIPTION = "Made-up Cylinder (Retracted)";

/** A document whose main model holds a reference to a pose subfile of the cylinder at `value`, in red. */
function posedDoc(value: number): { doc: LdrDocument; pose: ModelFile } {
  const doc = parseDocument(
    ["0 FILE main.ldr", "1 4 0 0 0 1 0 0 0 1 0 0 0 1 x-pose-1.ldr", "1 1 40 0 0 1 0 0 0 1 0 0 0 1 3001.dat", ""].join("\n"),
    "main.ldr",
  );
  const pose = newPoseFile(MOVEMENT, "x-pose-1.ldr", [value], DESCRIPTION);
  doc.files.push(pose);
  return { doc, pose };
}

describe("the POSE line", () => {
  it("written and read back", () => {
    const text = formatPose({ part: "x-f1.dat", values: [34.5] });
    expect(text).toBe("0 !BRICKED POSE [part=x-f1.dat] [value=34.5]");
    expect(parsePose(text)).toEqual({ part: "x-f1.dat", values: [34.5] });
  });

  it("not a pose without its part or a value", () => {
    expect(parsePose("0 !BRICKED POSE [value=3]")).toBeNull();
    expect(parsePose("0 !BRICKED POSE [part=x-f1.dat]")).toBeNull();
    expect(parsePose("0 !BRICKED POSE [part=x-f1.dat] [value=]")).toBeNull();
    expect(parsePose("0 !BRICKED POSE [part=x-f1.dat] [value=far]")).toBeNull();
    expect(parsePose("0 // !BRICKED POSE [part=x-f1.dat] [value=3]")).toBeNull();
    expect(parsePose("0 !BRICKED POSE [part=x-f1.dat] [value=3 far]")).toBeNull();
  });

  it("a value for each joint, space between", () => {
    const text = formatPose({ part: "y-f1.dat", values: [34, -90.5] });
    expect(text).toBe("0 !BRICKED POSE [part=y-f1.dat] [value=34 -90.5]");
    expect(parsePose(text)).toEqual({ part: "y-f1.dat", values: [34, -90.5] });
  });
});

describe("a pose subfile", () => {
  it("has the part's header, its POSE line and the pieces posed", () => {
    const f = newPoseFile(MOVEMENT, "x-pose-1.ldr", [34], DESCRIPTION);
    const raw = f.lines.filter((l) => l.kind === "raw").map((l) => (l.kind === "raw" ? l.text : ""));
    expect(raw.slice(0, 5)).toEqual([
      `0 ${DESCRIPTION}`,
      "0 Name: x-pose-1.ldr",
      "0 Author: BrickEd",
      "0 !KEYWORDS movable",
      "0 !BRICKED POSE [part=x-f1.dat] [value=34]",
    ]);
    expect(isPoseFile(f)).toBe(true);
    expect(readPose(f)).toEqual({ part: "x-f1.dat", values: [34] });
    const refs = refsOf(f);
    expect(refs.map((r) => [r.file, r.color])).toEqual([
      ["body.dat", 16],
      ["rod.dat", 0],
    ]);
    expect(refs[0].m).toEqual(I);
    expect(refs[1].m).toEqual(at(-154)); // half way: 34 of 68
  });

  it("posed again: the header kept, its value and pieces new, the comments not repeated", () => {
    const f = newPoseFile(MOVEMENT, "x-pose-1.ldr", [34], DESCRIPTION);
    const again = { ...f, lines: reposed(f, MOVEMENT, [10]) };
    expect(readPose(again)).toEqual({ part: "x-f1.dat", values: [10] });
    expect(refsOf(again)[1].m).toEqual(at(-130));
    expect(again.lines).toHaveLength(f.lines.length);
    // Twice over: the same lines (but the pieces' ids).
    const twice = { ...again, lines: reposed(again, MOVEMENT, [10]) };
    const text = (file: ModelFile) => file.lines.map((l) => (l.kind === "raw" ? l.text : `${l.file} ${l.m.join(" ")}`));
    expect(text(twice)).toEqual(text(again));
  });

  it("kept within the movement's range", () => {
    const f = newPoseFile(MOVEMENT, "x-pose-1.ldr", [500], DESCRIPTION);
    expect(readPose({ ...f, lines: reposed(f, MOVEMENT, [500]) })!.values).toEqual([68]);
    expect(refsOf({ ...f, lines: reposed(f, MOVEMENT, [-9]) })[1].m).toEqual(at(-120));
  });

  it("not a file without a POSE line: posing again leaves it as it is", () => {
    const plain: ModelFile = parseDocument("0 FILE sub.ldr\n1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n", "sub.ldr").files[0];
    expect(isPoseFile(plain)).toBe(false);
    expect(reposed(plain, MOVEMENT, [30])).toEqual(plain.lines);
  });

  it("saved and opened again: the same pose", () => {
    const { doc } = posedDoc(34);
    const back = parseDocument(writeDocument(doc), "main.ldr");
    const f = findFile(back, "x-pose-1.ldr")!;
    expect(readPose(f)).toEqual({ part: "x-f1.dat", values: [34] });
    expect(refsOf(f)[1].m).toEqual(at(-154));
  });
});

describe("the part a pose stands for", () => {
  it("a shape's value is the library's shape; any other needs a subfile", () => {
    expect(posedPart(MOVEMENT, [0])).toEqual({ shape: "x-f1.dat", values: [0] });
    expect(posedPart(MOVEMENT, [68])).toEqual({ shape: "x-f2.dat", values: [68] });
    expect(posedPart(MOVEMENT, [90])).toEqual({ shape: "x-f2.dat", values: [68] }); // kept within its range
    expect(posedPart(MOVEMENT, [30])).toEqual({ shape: null, values: [30] });
  });

  it("named after the part, the first number free", () => {
    const taken = new Set(["x-pose-1.ldr"]);
    expect(freePoseName("x-f1.dat", new Set())).toBe("x-pose-1.ldr");
    expect(freePoseName("X-F2.dat", taken)).toBe("x-pose-2.ldr");
    expect(freePoseName("x-pose-1.ldr", taken)).toBe("x-pose-2.ldr"); // a copy
    expect(freePoseName("2793c01.dat", new Set())).toBe("2793c01-pose-1.ldr");
  });
});

describe("a posed part in a document", () => {
  it("is one part: not a submodel, shown and counted as its part, in its reference's colour", () => {
    const { doc, pose } = posedDoc(34);
    expect(actsAsPart(pose)).toBe(true);
    expect(submodelFiles(doc).map((f) => f.key)).toEqual([]);
    expect(shownPart(doc, "x-pose-1.ldr")).toBe("x-f1.dat");
    const { placements } = flatten(doc);
    // Drawn as its pieces (the body in the reference's colour)...
    expect(placements.map((p) => [p.part, p.color])).toEqual([
      ["body.dat", 4],
      ["rod.dat", 0],
      ["3001.dat", 1],
    ]);
    // ... counted as the part.
    expect(partsList(placements)).toEqual([
      { part: "3001.dat", color: 1, count: 1 },
      { part: "x-f1.dat", color: 4, count: 1 },
    ]);
  });

  it("two references to it count twice", () => {
    const { doc } = posedDoc(34);
    mainFile(doc).lines.push({ ...refsOf(mainFile(doc))[0], id: 9999 });
    expect(partsList(flatten(doc).placements).find((e) => e.part === "x-f1.dat")!.count).toBe(2);
  });

  it("pasted: gets a pose subfile of its own, a copy", () => {
    const { doc } = posedDoc(34);
    const ref = refsOf(mainFile(doc))[0];
    const plan = planPaste(doc, readClipboard(clipboardText(doc, [ref], "doc-a")), "doc-a");
    expect(plan.refs.map((r) => r.file)).toEqual(["x-pose-2.ldr"]);
    expect(plan.files.map((f) => f.name)).toEqual(["x-pose-2.ldr"]);
    const copy = plan.files[0];
    expect(readPose(copy)).toEqual({ part: "x-f1.dat", values: [34] });
    expect(copy.lines.some((l) => l.kind === "raw" && l.text === "0 Name: x-pose-2.ldr")).toBe(true);
    // Its pieces its own.
    const ids = new Set(refsOf(findFile(doc, "x-pose-1.ldr")!).map((r) => r.id));
    expect(refsOf(copy).some((r) => ids.has(r.id))).toBe(false);
  });
});
