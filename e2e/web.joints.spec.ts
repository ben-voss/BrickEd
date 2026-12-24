// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel } from "./helpers.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const editor = (page: Page, f: string) => page.evaluate(`((e) => ${f})(window.brickedStore.editor)`) as Promise<any>;
/** Where a point of the model is on screen. */
const onScreen = (page: Page, p: number[]) =>
  editor(page, `e.viewer.modelPointOnScreen(${p.join(", ")})`) as Promise<{ clientX: number; clientY: number }>;
/** The selected part's placement. */
const selected = (page: Page) => editor(page, `e.selectedRefs()[0].m`) as Promise<number[]>;

test("a minifig's parts dropped by its joints go into them: arm, hand, head, hair, hips and legs", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("973.dat", 4, ${box.x + box.width / 2}, ${box.y + box.height / 2})`);
  await editor(page, `e.viewer.frameModel()`);
  const [tx, ty, tz] = (await selected(page)).slice(9);
  /** Drops `part` with the pointer at a point of the model; its placement, relative to the torso. */
  const drop = async (part: string, p: number[]) => {
    const at = await onScreen(page, p);
    await editor(page, `e.addPartAt("${part}", 1, ${at.clientX}, ${at.clientY})`);
    const m = await selected(page);
    return [...m.slice(0, 9), m[9] - tx, m[10] - ty, m[11] - tz].map((v) => Math.round(v * 100) / 100);
  };
  // By the right shoulder: in it, tilted to the torso's slope.
  const arm = await drop("3818.dat", [tx - 18, ty + 9, tz]);
  expect(arm.slice(9)).toEqual([-15.55, 9, 0]);
  expect(arm.slice(0, 2)).toEqual([0.99, -0.17]);
  // By its wrist: on it, as the library's torso with arms and hands (76382) has it.
  const wrist = [tx - 23.69, ty + 26.77, tz - 9.9];
  expect((await drop("3820.dat", wrist)).slice(9)).toEqual([-23.69, 26.77, -9.9]);
  expect((await drop("3626c.dat", [tx, ty - 1, tz])).slice(9)).toEqual([0, -24, 0]);
  expect((await drop("3901.dat", [tx, ty - 23, tz - 4])).slice(9)).toEqual([0, -24, 0]);
  expect((await drop("3815b.dat", [tx, ty + 30, tz - 10])).slice(9)).toEqual([0, 32, 0]);
  expect((await drop("3817c.dat", [tx + 10, ty + 46, tz - 10])).slice(9)).toEqual([0, 44, 0]);
  expect(errors).toEqual([]);
});

test("an arm's shoulder turns from Properties, its hand with it, in one undo step; a pose sets the figure's joints", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await editor(page, `(e.selectAll(), e.deleteSelection())`);
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("973.dat", 4, ${box.x + box.width / 2}, ${box.y + box.height / 2})`);
  await editor(page, `e.viewer.frameModel()`);
  const [tx, ty, tz] = (await selected(page)).slice(9);
  for (const [part, p] of [
    ["3818.dat", [tx - 18, ty + 9, tz]],
    ["3820.dat", [tx - 23.69, ty + 26.77, tz - 9.9]],
  ] as const) {
    const at = await onScreen(page, [...p]);
    await editor(page, `e.addPartAt("${part}", 1, ${at.clientX}, ${at.clientY})`);
  }
  const refs = (await editor(page, `e.doc.files[0].lines.filter((l) => l.kind === "ref").map((r) => r.id)`)) as number[];
  const hand = () => editor(page, `e.doc.files[0].lines.filter((l) => l.kind === "ref")[2].m.slice(9)`) as Promise<number[]>;
  const before = await hand();
  await editor(page, `e.select([${refs[1]}])`);
  const panel = page.locator(".properties");
  await expect(panel.getByTestId("joints")).toContainText("Right Shoulder");
  await expect(panel.getByTestId("joints")).toContainText("Right Wrist");
  const field = panel.getByTestId("joint-value-0");
  await field.fill("-90");
  await field.press("Enter");
  await expect(field).toHaveValue("-90");
  // The hand went round with the arm: up, level with the shoulder.
  const after = await hand();
  expect(after[1]).toBeLessThan(before[1] - 20);
  expect(await page.evaluate(() => (window as unknown as { brickedStore: { undoLabel: string } }).brickedStore.undoLabel)).toBe(
    "Turn Joint",
  );
  await editor(page, `e.undo()`);
  await expect.poll(hand).toEqual(before);

  // The whole figure posed from any part of it: the torso selected, Arms Forward.
  await editor(page, `e.select([${refs[0]}])`);
  await panel.getByTestId("pose-Arms-Forward").click();
  await expect.poll(() => editor(page, `e.history.undoLabel`)).toBe("Pose Minifig");
  await editor(page, `e.select([${refs[1]}])`);
  await expect(panel.getByTestId("joint-value-0")).toHaveValue("-45");
  expect((await hand())[2]).toBeLessThan(before[2] - 5); // out in front
  expect(errors).toEqual([]);
});
