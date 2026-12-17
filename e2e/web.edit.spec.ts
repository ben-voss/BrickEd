// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test } from "@playwright/test";
import { command, openModel, state } from "./helpers.ts";

test("select, move, rotate, undo, delete, add and recolour in the viewport", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const canvas = page.locator(".viewport canvas");
  const box = (await canvas.boundingBox())!;
  const start = await state(page);
  expect(start.dirty).toBe(false);

  // Click a brick near the middle of the model.
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
  await expect.poll(async () => (await state(page)).selection).toBe(1);
  const picked = await state(page);

  await page.keyboard.press("ArrowRight");
  const moved = await state(page);
  expect(moved.dirty).toBe(true);
  expect(moved.position).not.toEqual(picked.position);

  await page.keyboard.press("PageUp");
  expect((await state(page)).position![1]).toBeLessThan(moved.position![1]); // up is -y in LDraw

  await page.keyboard.press("r");
  expect((await state(page)).matrix).not.toEqual(picked.matrix);

  // Undo all three: back where we started, and clean again.
  for (let i = 0; i < 3; i++) await command(page, "undo");
  const undone = await state(page);
  expect(undone.position).toEqual(picked.position);
  expect(undone.matrix).toEqual(picked.matrix);
  expect(undone.dirty).toBe(false);

  await page.keyboard.press("Delete");
  await expect.poll(async () => (await state(page)).placements).toBe(start.placements - 1);
  await command(page, "undo");
  await expect.poll(async () => (await state(page)).placements).toBe(start.placements);

  // Add a part on the ground, then recolour it from the Colours panel.
  await page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ([x, y]) => (window as any).brickedStore.editor.addPartAt("3001.dat", 1, x, y),
    [box.x + box.width * 0.2, box.y + box.height * 0.85],
  );
  await expect.poll(async () => (await state(page)).placements).toBe(start.placements + 1);
  await page.click(".chip[aria-label^='Lime']");
  await expect.poll(async () => (await state(page)).colour).toBe(27);

  expect(errors).toEqual([]);
});

test("adding copy after copy of a part draws every copy's studs", async ({ page }) => {
  // Each copy fits the part's batch (it grows with room to spare), but its studs once overflowed theirs.
  const errors = await openModel(page, "pyramid4");
  const counts = await page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const rect = (document.querySelector(".viewport canvas") as HTMLCanvasElement).getBoundingClientRect();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const studs = () => e.viewer.studs.batches.reduce((n: number, b: any) => n + b.placements.length, 0);
    const out = [studs()];
    for (let i = 0; i < 8; i++) {
      await e.addPartAt("3005.dat", 4, rect.x + rect.width * (0.1 + 0.05 * i), rect.y + rect.height * 0.9);
      out.push(studs());
    }
    return out;
  });
  // A 1 x 1 brick has one stud on top and none underneath.
  expect(counts.slice(1).map((n, i) => n - counts[i])).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
  expect(errors).toEqual([]);
});
