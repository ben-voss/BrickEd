// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";

vi.mock("@render/Viewer", () => import("./fakeRender"));
vi.mock("@render/GeometryClient", () => import("./fakeRender"));
import { at, ldr, open, type Harness } from "./harness";

// Three steps: A and B, then C, then D.
const STEPS = ldr(
  at(4, 0, 0, 0, "3001.dat"), // A
  at(1, 80, 0, 0, "3001.dat"), // B
  "0 STEP",
  at(14, 0, -24, 0, "3003.dat"), // C
  "0 STEP",
  at(2, 0, -48, 0, "3005.dat"), // D
);

/** Each reference's step in the main model, by its colour (A 4, B 1, C 14, D 2, new parts their own). */
const stepsByColour = (h: Harness) => Object.fromEntries(h.refs().map((r) => [r.color, h.ed.steps().stepOf.get(r.id)]));

describe("Editor steps", () => {
  it("shows the model up to a step, clamped to the steps there are", async () => {
    const h = await open(STEPS);
    const [, , c, d] = h.refs().map((r) => String(r.id));
    expect(h.ed.stepCount).toBe(3);
    expect(h.ed.currentStep).toBeNull();
    h.ed.setStep(2);
    await h.settle();
    expect(h.ed.currentStep).toBe(2);
    expect(h.ed.isShown(c)).toBe(true);
    expect(h.ed.isShown(d)).toBe(false);
    expect(h.ed.pastStep(d)).toBe(true);
    expect(h.ed.selectableCount).toBe(3);
    h.ed.setStep(99);
    expect(h.ed.currentStep).toBe(3);
    h.ed.setStep(0);
    expect(h.ed.currentStep).toBe(1);
    h.ed.setStep(null);
    expect(h.ed.currentStep).toBeNull();
  });

  it("steps back from all steps to the last but one, and on to the last", async () => {
    const h = await open(STEPS);
    h.ed.stepBy(-1);
    expect(h.ed.currentStep).toBe(2);
    h.ed.setStep(null);
    h.ed.stepBy(1);
    expect(h.ed.currentStep).toBe(3);
  });

  it("drops parts of later steps from the selection, and fades earlier ones", async () => {
    const h = await open(STEPS);
    h.ed.selectAll();
    h.ed.setStep(2);
    await h.settle();
    expect(h.ed.selection.size).toBe(3);
    const [a, , c] = h.refs().map((r) => String(r.id));
    expect(h.viewer.faded?.(a)).toBe(true);
    expect(h.viewer.faded?.(c)).toBe(false);
    h.ed.setFadeEarlierSteps(false);
    expect(h.viewer.faded).toBeNull();
  });

  it("inserts a step after the one shown, and shows it: new parts go into it", async () => {
    const h = await open(STEPS);
    h.ed.setStep(2);
    h.ed.insertStepAfter();
    await h.settle();
    expect(h.ed.stepCount).toBe(4);
    expect(h.ed.currentStep).toBe(3);
    await h.ed.addPartAt("3024.dat", 5, 0, 0);
    expect(stepsByColour(h)).toEqual({ 4: 1, 1: 1, 14: 2, 5: 3, 2: 4 });
  });

  it("inserts a step before the one shown", async () => {
    const h = await open(STEPS);
    h.ed.setStep(2);
    h.ed.insertStepBefore();
    await h.settle();
    expect(h.ed.stepCount).toBe(4);
    expect(h.ed.currentStep).toBe(2);
    expect(stepsByColour(h)).toEqual({ 4: 1, 1: 1, 14: 3, 2: 4 });
  });

  it("removes the step shown: its parts join the step before", async () => {
    const h = await open(STEPS);
    h.ed.setStep(2);
    h.ed.removeStep();
    await h.settle();
    expect(h.ed.stepCount).toBe(2);
    expect(h.ed.currentStep).toBe(1);
    expect(stepsByColour(h)).toEqual({ 4: 1, 1: 1, 14: 1, 2: 2 });
  });

  it("deletes a step with its parts, as one undo step", async () => {
    const h = await open(STEPS);
    h.ed.setStep(3);
    h.ed.deleteStep(2);
    await h.settle();
    expect(h.refs().map((r) => r.color)).toEqual([4, 1, 2]);
    expect(h.ed.stepCount).toBe(2);
    expect(h.ed.currentStep).toBe(2); // still showing D's step
    expect(h.ed.history.undoLabel).toBe("Delete Step");
    h.ed.undo();
    await h.settle();
    expect(h.ed.text).toBe(STEPS);
  });

  it("deletes a step of a submodel from the submodel's file", async () => {
    const h = await open(
      ldr(
        "0 FILE main.ldr",
        at(16, 0, 0, 0, "sub.ldr"),
        "0 STEP",
        at(4, 0, -24, 0, "3001.dat"),
        "0 NOFILE",
        "0 FILE sub.ldr",
        at(1, 0, 0, 0, "3005.dat"),
        "0 STEP",
        at(2, 20, 0, 0, "3005.dat"),
        "0 NOFILE",
      ),
    );
    // The submodel's two steps come first, then the main model's two.
    expect(h.ed.stepCount).toBe(4);
    expect(h.ed.stepInfo(2)).toMatchObject({ file: "sub.ldr", step: 2, count: 2, main: false });
    h.ed.deleteStep(2);
    await h.settle();
    expect(h.refs("sub.ldr").map((r) => r.color)).toEqual([1]);
    expect(h.ed.stepCount).toBe(3);
  });

  it("moves the selection to the next, previous, or shown step", async () => {
    const h = await open(STEPS);
    h.ed.select([h.id(0)]);
    h.ed.moveSelectionToStep("next");
    await h.settle();
    expect(stepsByColour(h)).toMatchObject({ 4: 2 });
    expect(h.ed.history.undoLabel).toBe("Move to Next Step");
    h.ed.moveSelectionToStep("previous");
    await h.settle();
    expect(stepsByColour(h)).toMatchObject({ 4: 1 });
    // Already in the first step: nothing to do.
    const version = h.ed.history.version;
    h.ed.moveSelectionToStep("previous");
    expect(h.ed.history.version).toBe(version);
    // "Shown" needs a step shown.
    h.ed.moveSelectionToStep("shown");
    expect(h.ed.history.version).toBe(version);
    h.ed.setStep(3);
    h.ed.moveSelectionToStep("shown");
    await h.settle();
    expect(stepsByColour(h)).toMatchObject({ 4: 3 });
  });

  it("moving parts past the step shown shows their step, so they stay in view", async () => {
    const h = await open(STEPS);
    h.ed.setStep(2);
    h.ed.select([h.refs().find((r) => r.color === 14)!.id]);
    h.ed.moveSelectionToStep("next");
    await h.settle();
    expect(h.ed.currentStep).toBe(3);
    expect(h.ed.selection.size).toBe(1);
  });

  it("knows the selection's step, and moves it to the top or bottom of it", async () => {
    const h = await open(STEPS);
    const [a, b, c] = [h.id(0), h.id(1), h.id(2)];
    h.ed.select([a, c]);
    expect(h.ed.selectionStep()).toBeNull();
    h.ed.select([b]);
    expect(h.ed.selectionStep()).toBe(1);
    h.ed.moveSelectionInStep("top");
    await h.settle();
    expect(h.refs().map((r) => r.id)).toEqual([b, a, c, h.id(3)]);
    expect(h.ed.history.undoLabel).toBe("Move to Top of Step");
    // Already at the top: no edit.
    const version = h.ed.history.version;
    h.ed.moveSelectionInStep("top");
    expect(h.ed.history.version).toBe(version);
  });

  it("numbers steps through the model, or in dot notation", async () => {
    const h = await open(
      ldr(
        "0 FILE main.ldr",
        at(16, 0, 0, 0, "sub.ldr"),
        "0 NOFILE",
        "0 FILE sub.ldr",
        at(1, 0, 0, 0, "3005.dat"),
        "0 STEP",
        at(2, 0, 0, 0, "3005.dat"),
        "0 NOFILE",
      ),
    );
    expect([1, 2, 3].map((k) => h.ed.stepLabel(k))).toEqual(["1", "2", "3"]);
    h.ed.nestedStepNumbers = true;
    expect([1, 2, 3].map((k) => h.ed.stepLabel(k))).toEqual(["1.1", "1.2", "1"]);
  });

  it("showing a submodel's step edits that submodel, in the copy being built", async () => {
    const h = await open(
      ldr(
        "0 FILE main.ldr",
        at(16, 0, 0, 0, "sub.ldr"),
        "0 NOFILE",
        "0 FILE sub.ldr",
        at(1, 0, 0, 0, "3005.dat"),
        "0 STEP",
        at(2, 0, 0, 0, "3005.dat"),
        "0 NOFILE",
      ),
    );
    h.ed.setStep(1);
    await h.settle();
    expect(h.ed.context).toEqual([h.id(0)]);
    expect(h.ed.contextFileKey).toBe("sub.ldr");
    h.ed.setStep(3);
    await h.settle();
    expect(h.ed.context).toEqual([]);
  });
});
