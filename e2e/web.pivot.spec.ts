// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { command, openModel, state } from "./helpers.ts";

/** The pivot setting and whether a point is picked, and where the active view orbits about (world space). */
const pivot = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s = (window as any).brickedStore;
    return {
      mode: s.pivotMode as string,
      picked: s.editor.pivotPoint ? (s.editor.pivotPoint.toArray() as number[]) : null,
      target: s.editor.viewer.activeView.controls.target.toArray() as number[],
    };
  });

test("the pivot: its setting, a picked point, and Frame Selection", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  const top = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.4 };
  await page.mouse.click(top.x, top.y);
  await expect.poll(async () => (await state(page)).selection).toBe(1);
  const picked = await state(page);

  // Automatic: one part tilts about its own origin, so its position stays.
  await page.keyboard.press("t");
  await expect.poll(async () => (await state(page)).undoLabel).toBe("Rotate");
  expect((await state(page)).position).toEqual(picked.position);
  await command(page, "undo");

  // Centre of the selection: even one part tilts about its middle, so its origin moves.
  await page.getByRole("button", { name: "Pivot", exact: true }).click();
  await page.getByRole("dialog", { name: "Pivot" }).getByLabel("Centre of the selection").check();
  await page.keyboard.press("Escape");
  expect((await pivot(page)).mode).toBe("centre");
  await expect.poll(async () => (await state(page)).selection).toBe(1); // Esc closed the menu, and kept the selection
  await page.keyboard.press("t");
  await expect.poll(async () => (await state(page)).position).not.toEqual(picked.position);
  await command(page, "undo");

  // A picked point: P, then a click on the model (on the bottom layer). The click selects nothing.
  // A spot on the model low down and to the left, away from the selected part.
  const spot = await page.evaluate(
    ([x0, y0, w, h]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const v = (window as any).brickedStore.editor.viewer;
      for (let fy = 0.9; fy > 0.5; fy -= 0.02)
        for (let fx = 0.1; fx < 0.5; fx += 0.02) if (v.pick(x0 + w * fx, y0 + h * fy)) return { x: x0 + w * fx, y: y0 + h * fy };
      return null;
    },
    [box.x, box.y, box.width, box.height],
  );
  expect(spot).not.toBeNull();
  await page.keyboard.press("p");
  await page.mouse.click(spot!.x, spot!.y);
  await expect.poll(async () => (await pivot(page)).picked).not.toBeNull();
  expect((await state(page)).selection).toBe(1);
  expect((await state(page)).position).toEqual(picked.position);
  // Turning goes about it: the part swings round, far from where it was.
  await page.keyboard.press("r");
  await expect.poll(async () => (await state(page)).undoLabel).toBe("Rotate");
  const swung = (await state(page)).position!;
  expect(Math.hypot(swung[0] - picked.position![0], swung[2] - picked.position![2])).toBeGreaterThan(20);
  await command(page, "undo");

  // It moves with the selection.
  const before = (await pivot(page)).picked!;
  await page.keyboard.press("PageUp");
  await expect.poll(async () => (await pivot(page)).picked![1]).toBe(before[1] - 24);
  await command(page, "undo");

  // ⇧P clears it; P then Esc picks nothing and keeps the selection.
  await page.keyboard.press("Shift+P");
  expect((await pivot(page)).picked).toBeNull();
  await page.keyboard.press("p");
  await page.keyboard.press("Escape");
  expect((await pivot(page)).picked).toBeNull();
  expect((await state(page)).selection).toBe(1);

  // ⇧F frames the selection: the view orbits about the part.
  const targetBefore = (await pivot(page)).target;
  await page.keyboard.press("Shift+F");
  await expect.poll(async () => (await pivot(page)).target).not.toEqual(targetBefore);
  const t = (await pivot(page)).target;
  const p = picked.position!; // the part's origin is on its top; LDraw to world flips Y and Z
  expect(Math.abs(t[0] - p[0])).toBeLessThan(1);
  expect(Math.abs(t[2] + p[2])).toBeLessThan(1);

  // The setting is kept for next time.
  await page.reload();
  await openModel(page, "pyramid4");
  expect((await pivot(page)).mode).toBe("centre");

  expect(errors).toEqual([]);
});
