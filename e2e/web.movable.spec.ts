// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel } from "./helpers.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const editor = (page: Page, f: string) => page.evaluate(`((e) => ${f})(window.brickedStore.editor)`) as Promise<any>;

/** What the selected part's reference is. */
const selectedFile = (page: Page) => editor(page, `e.selectedRefs()[0].file`);
/** The document's pose subfiles' names. */
const poseFiles = (page: Page) => editor(page, `e.doc.files.map((f) => f.name).filter((n) => n.includes("-pose-"))`);
/** The value the selected part's pose subfile's POSE line says, or null. */
const poseValue = (page: Page) =>
  editor(
    page,
    `(() => {
      const f = e.doc.files.find((f) => f.key === e.selectedRefs()[0].file.toLowerCase());
      const line = f && f.lines.find((l) => l.kind === "raw" && l.text.includes("!BRICKED POSE"));
      return line ? Number(/value=([^\\]]*)/.exec(line.text)[1]) : null;
    })()`,
  );
const undoLabel = (page: Page) =>
  page.evaluate(() => (window as unknown as { brickedStore: { undoLabel: string | null } }).brickedStore.undoLabel);

test("a pneumatic cylinder's rod moves from Properties: a pose subfile between its shapes, the library's part at them", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  // The "~Moved to" stub: it is the first shape.
  await editor(page, `e.addPartAt("2793c01.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  const panel = page.locator(".properties");
  await expect(panel.getByTestId("movement")).toBeVisible();
  // Described as the official library's file is (not an unofficial one of the same name: "Moved to 74721p01-f1").
  await expect(panel.locator(".what")).toContainText("Moved to 2793c01-f1");
  await expect(panel.getByTestId("movement-shape-0")).toHaveText("Retracted");
  await expect(panel.getByTestId("movement-shape-68")).toHaveText("Extended");
  await expect(panel.getByLabel("Movement", { exact: true }).last()).toHaveValue("0");

  // Half way out: a pose subfile, counted and shown as the part.
  const field = panel.getByTestId("movement-value");
  await field.fill("30");
  await field.press("Enter");
  await expect.poll(() => selectedFile(page)).toBe("2793c01-pose-1.ldr");
  expect(await poseValue(page)).toBe(30);
  expect(await undoLabel(page)).toBe("Move Pieces");
  expect(await editor(page, `e.selectionProperties().file`)).toBe("2793c01-f1.dat");
  await expect
    .poll(() => editor(page, `e.partsList("model").filter((p) => p.part.startsWith("2793")).map((p) => [p.part, p.count])`))
    .toEqual([["2793c01-f1.dat", 1]]);
  await expect(field).toHaveValue("30");

  // Further: the same subfile, posed again.
  await field.fill("50");
  await field.press("Enter");
  await expect.poll(() => poseValue(page)).toBe(50);
  expect(await poseFiles(page)).toEqual(["2793c01-pose-1.ldr"]);

  // All the way: the library's extended shape, and the subfile gone.
  await panel.getByTestId("movement-shape-68").click();
  await expect.poll(() => selectedFile(page)).toBe("2793c01-f2.dat");
  expect(await poseFiles(page)).toEqual([]);

  // Dragging the slider: shown as it goes, one undo step at the end.
  const slider = panel.getByTestId("movement-slider");
  await slider.evaluate((el: HTMLInputElement) => {
    for (const v of ["60", "40", "20"]) {
      el.value = v;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  await expect.poll(() => poseValue(page)).toBe(20);
  await slider.evaluate((el: HTMLInputElement) => el.dispatchEvent(new Event("change", { bubbles: true })));
  await expect.poll(() => undoLabel(page)).toBe("Move Pieces");

  // Undo: back through each step to the part as it was added.
  await editor(page, `e.undo()`);
  await expect.poll(() => selectedFile(page)).toBe("2793c01-f2.dat");
  expect(await poseFiles(page)).toEqual([]);
  await editor(page, `e.undo()`);
  await expect.poll(() => poseValue(page)).toBe(50);
  await editor(page, `e.undo()`);
  await expect.poll(() => poseValue(page)).toBe(30);
  await editor(page, `e.undo()`);
  await expect.poll(() => selectedFile(page)).toBe("2793c01.dat");
  expect(await poseFiles(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test("a pneumatic cylinder's rod is dragged by its handle along its way, one undo step each", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("2793c01.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  // (All of it on screen, its way out included.)
  await expect.poll(() => editor(page, `!!e.poseHandle`)).toBe(true);
  await editor(page, `e.viewer.frameModel()`);
  // One handle, on the rod; its way drawn from the rod in to the rod out.
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(0)`)).not.toBeNull();
  const way = (await editor(page, `e.poseHandle.joints[0].points.map((p) => [p.x, p.y, p.z])`)) as number[][];
  const onScreen = (p: number[]) =>
    editor(page, `e.viewer.modelPointOnScreen(${p.join(", ")})`) as Promise<{ clientX: number; clientY: number }>;
  const drag = async (to: { clientX: number; clientY: number }) => {
    const from = (await editor(page, `e.viewer.pathHandleOnScreen(0)`)) as { clientX: number; clientY: number };
    await page.mouse.move(from.clientX, from.clientY);
    await page.mouse.down();
    await page.mouse.move(to.clientX, to.clientY, { steps: 8 });
    await page.mouse.up();
  };

  // To the far end of its way: the library's extended shape.
  const end = await onScreen(way[way.length - 1]);
  await drag(end);
  await expect.poll(() => selectedFile(page)).toBe("2793c01-f2.dat");
  // (The handle goes there once it is drawn.)
  await expect.poll(async () => Math.round((await editor(page, `e.viewer.pathHandleOnScreen(0)`)).clientY)).toBe(Math.round(end.clientY));
  expect(await undoLabel(page)).toBe("Move Pieces");
  expect(await editor(page, `e.selection.size`)).toBe(1);

  // Half way back: a pose, in whole LDU, near the middle.
  await drag(await onScreen(way[Math.floor(way.length / 2)]));
  await expect.poll(() => poseValue(page)).not.toBeNull();
  const value = (await poseValue(page)) as number;
  expect(Math.abs(value - 34)).toBeLessThanOrEqual(2);
  expect(Number.isInteger(value)).toBe(true);

  // One step each.
  await editor(page, `e.undo()`);
  await expect.poll(() => selectedFile(page)).toBe("2793c01-f2.dat");
  await editor(page, `e.undo()`);
  await expect.poll(() => selectedFile(page)).toBe("2793c01.dat");
  expect(errors).toEqual([]);
});

test("a hinge turns from Properties, and Reset puts it back as the library has it", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("3937c01.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  const panel = page.locator(".properties");
  await expect(panel.getByTestId("movement")).toContainText("degrees");
  const field = panel.getByTestId("movement-value");
  await field.fill("45");
  await field.press("Enter");
  await expect.poll(() => selectedFile(page)).toBe("3937c01-pose-1.ldr");
  expect(await poseValue(page)).toBe(45);
  await expect
    .poll(() => editor(page, `e.partsList("model").filter((p) => p.part.startsWith("393")).map((p) => [p.part, p.count])`))
    .toEqual([["3937c01.dat", 1]]);
  await panel.getByTestId("movement-shape-0").click();
  await expect(panel.getByTestId("movement-shape-0")).toHaveText("Reset");
  await expect.poll(() => selectedFile(page)).toBe("3937c01.dat");
  expect(await poseFiles(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test("a swivel plate's 0 is at right angles (as drawn, -90); posed, selecting it picks it in the Parts panel", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("73983.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  const panel = page.locator(".properties");
  const field = panel.getByTestId("movement-value");
  await expect(field).toHaveValue("-90");
  await field.fill("0");
  await field.press("Enter");
  await expect.poll(() => selectedFile(page)).toBe("73983-pose-1.ldr");
  const posed = await editor(page, `e.selectedRefs()[0].id`);
  // Something else selected (a brick of the pyramid), then the posed plate again: the Parts panel picks 73983.
  const other = await editor(page, `e.doc.files[0].lines.find((l) => l.kind === "ref" && l.id !== ${posed}).id`);
  await editor(page, `e.select([${other}])`);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("bricked.library.picked"))).not.toBe("73983.dat");
  await editor(page, `e.select([${posed}])`);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("bricked.library.picked"))).toBe("73983.dat");
  expect(errors).toEqual([]);
});

test("a cupboard's two doors each open from Properties, into one pose subfile; Reset shuts both", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("2042c01.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  const panel = page.locator(".properties");
  await expect(panel.getByTestId("movement")).toContainText("Left Door");
  await expect(panel.getByTestId("movement")).toContainText("Right Door");
  const right = panel.getByTestId("movement-value-1");
  await right.fill("90");
  await right.press("Enter");
  await expect.poll(() => selectedFile(page)).toBe("2042c01-pose-1.ldr");
  const left = panel.getByTestId("movement-value");
  await left.fill("30");
  await left.press("Enter");
  await expect.poll(() => poseFiles(page)).toEqual(["2042c01-pose-1.ldr"]);
  await expect.poll(() => editor(page, `e.selectionProperties().movement.joints.map((j) => j.value)`)).toEqual([30, 90]);
  await panel.getByTestId("movement-shape-0_0").click();
  await expect.poll(() => selectedFile(page)).toBe("2042c01.dat");
  expect(await poseFiles(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test("a part that doesn't move shows no Movement", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("3001.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  await expect(page.locator(".properties")).toContainText("3001.dat");
  // (Given time to read the library.)
  await page.waitForTimeout(300);
  await expect(page.locator(".properties").getByTestId("movement")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a minifig torso with its arms and hands (a shortcut) poses in place: its arm raised, its hand goes too; the parts list keeps the shortcut", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("76382.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  const panel = page.locator(".properties");
  for (const name of ["Left Shoulder", "Left Wrist", "Right Shoulder", "Right Wrist"])
    await expect(panel.getByTestId("movement")).toContainText(name);
  const shoulder = panel.getByTestId("movement-value-2");
  await shoulder.fill("-135");
  await shoulder.press("Enter");
  await expect.poll(() => selectedFile(page)).toBe("76382-pose-1.ldr");
  await expect.poll(() => editor(page, `e.selectionProperties().movement.joints.map((j) => j.value)`)).toEqual([0, 0, -135, 0]);
  // The right hand (the third piece's wrist) went up with the arm: above the shoulder now.
  const ys = await editor(
    page,
    `e.doc.files.find((f) => f.name === "76382-pose-1.ldr").lines.filter((l) => l.kind === "ref").map((l) => l.m[10])`,
  );
  expect(ys.length).toBe(5);
  expect(Math.min(...ys)).toBeLessThan(0);
  await expect
    .poll(() => editor(page, `e.partsList("model").filter((p) => /^(76382|973|381|3820)/.test(p.part)).map((p) => [p.part, p.count])`))
    .toEqual([["76382.dat", 1]]);
  await panel.getByTestId("movement-shape-0_0_0_0").click();
  await expect.poll(() => selectedFile(page)).toBe("76382.dat");
  expect(await poseFiles(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test("a hinge opens one way, 0 to 90; a brick on its top goes with it (collision detection on)", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection(), e.grid = { ...e.grid, collide: true })`);
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("3937c01.dat", 4, ${box.x + box.width / 2}, ${box.y + box.height / 2})`);
  await editor(page, `e.viewer.frameModel()`);
  const hinge = (await editor(page, `e.selectedRefs()[0].m`)) as number[];
  // A 1 x 2 brick dropped on its top's studs.
  const at = await editor(page, `e.viewer.modelPointOnScreen(${hinge[9] + 10}, ${hinge[10] - 3}, ${hinge[11]})`);
  await editor(page, `e.addPartAt("3004.dat", 1, ${at.clientX}, ${at.clientY})`);
  const brick = (await editor(page, `e.selectedRefs()[0].m`)) as number[];
  expect(brick.slice(9)).toEqual([hinge[9], hinge[10] - 24, hinge[11]]);
  // The hinge, opened as far as it goes (-90 is kept to 0).
  await editor(page, `e.select([e.resolved().file.lines.filter((l) => l.kind === "ref")[0].id])`);
  const panel = page.locator(".properties");
  await expect(panel.getByTestId("movement")).toContainText("degrees");
  const field = panel.getByTestId("movement-value");
  await field.fill("-90");
  await field.press("Enter");
  await expect.poll(() => selectedFile(page)).toBe("3937c01.dat");
  await field.fill("90");
  await field.press("Enter");
  await expect.poll(() => selectedFile(page)).toBe("3937c01-pose-1.ldr");
  expect(await poseValue(page)).toBe(90);
  // The brick turned a quarter with the top: no longer upright, and moved.
  const now = (await editor(page, `e.resolved().file.lines.filter((l) => l.kind === "ref")[1].m`)) as number[];
  expect(Math.abs(now[4])).toBeLessThan(1e-6);
  expect(now.slice(9)).not.toEqual(brick.slice(9));
  expect(errors).toEqual([]);
});

test("a pose handle over the gizmo (a hinge's, on its up arrow) is the one a press takes", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("3937c01.dat", 4, ${box.x + box.width / 2}, ${box.y + box.height / 2})`);
  await editor(page, `e.viewer.frameModel()`);
  const panel = page.locator(".properties");
  await expect(panel.getByTestId("movement")).toContainText("degrees");
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(0)`)).not.toBeNull();
  const at = (await editor(page, `e.viewer.pathHandleOnScreen(0)`)) as { clientX: number; clientY: number };
  // (It is on the gizmo: without the handle, a press there would move the part up.)
  expect(await editor(page, `e.viewer.gizmoAt(e.viewer.active, ${at.clientX}, ${at.clientY})`)).not.toBeNull();
  const where = (await editor(page, `e.selectedRefs()[0].m.slice(9)`)) as number[];
  await page.mouse.move(at.clientX, at.clientY);
  await page.mouse.down();
  await page.mouse.move(at.clientX, at.clientY + 60, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => undoLabel(page)).toBe("Move Pieces");
  expect(await editor(page, `e.selectedRefs()[0].m.slice(9)`)).toEqual(where);
  expect(await poseValue(page)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
