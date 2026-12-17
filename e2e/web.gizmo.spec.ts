// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { command, openModel, state } from "./helpers.ts";

/** Where a point of the gizmo (in its own units: the rings have radius 1, x along the model's +X) is on screen. */
async function at(page: Page, x: number, y: number, z: number) {
  const p = await page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ([x, y, z]) => (window as any).brickedStore.editor.viewer.gizmoPointOnScreen(x, y, z),
    [x, y, z],
  );
  expect(p).not.toBeNull();
  return p as { clientX: number; clientY: number };
}

/** Presses at the first point, moves through the rest, and (unless told not to) releases. */
async function drag(page: Page, points: { clientX: number; clientY: number }[], release = true) {
  await page.mouse.move(points[0].clientX, points[0].clientY);
  await page.mouse.down();
  for (const p of points.slice(1)) await page.mouse.move(p.clientX, p.clientY, { steps: 4 });
  if (release) await page.mouse.up();
}

test("the transform gizmo moves and turns the selection in grid steps, one undo step each", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
  await expect.poll(async () => (await state(page)).selection).toBe(1);
  const picked = await state(page);

  // Drag the X arrow outwards: the part moves along +X by whole studs (20 LDU), and stays selected.
  await drag(page, [await at(page, 1.2, 0, 0), await at(page, 3.5, 0, 0)]);
  await expect.poll(async () => (await state(page)).position![0]).toBeGreaterThan(picked.position![0]);
  const moved = await state(page);
  expect((moved.position![0] - picked.position![0]) % 20).toBe(0);
  expect(moved.position!.slice(1)).toEqual(picked.position!.slice(1));
  expect(moved.selection).toBe(1);
  expect(moved.undoLabel).toBe("Move");

  // Turn the Y ring (about the vertical) a quarter turn: 90°, the large grid's angle.
  const ring = [];
  for (let a = 45; a <= 135; a += 15) ring.push(await at(page, Math.cos((a * Math.PI) / 180), 0, Math.sin((a * Math.PI) / 180)));
  await drag(page, ring);
  await expect.poll(async () => (await state(page)).undoLabel).toBe("Rotate");
  const turned = await state(page);
  expect(Math.abs(turned.matrix![0])).toBeLessThan(1e-9); // x no longer along x
  expect(turned.matrix![4]).toBe(1); // still upright
  expect(turned.position).toEqual(moved.position); // turned about its own position

  // Esc during a drag puts it back, and doesn't deselect.
  await drag(page, [await at(page, 0, -1.2, 0), await at(page, 0, -3.5, 0)], false); // the up arrow (LDraw -Y)
  await expect.poll(async () => (await state(page)).position![1]).toBeLessThan(turned.position![1]);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  const cancelled = await state(page);
  expect(cancelled.position).toEqual(turned.position);
  expect(cancelled.selection).toBe(1);
  expect(cancelled.undoLabel).toBe("Rotate");

  // One undo per drag.
  await command(page, "undo");
  expect((await state(page)).matrix).toEqual(picked.matrix);
  await command(page, "undo");
  const undone = await state(page);
  expect(undone.position).toEqual(picked.position);
  expect(undone.dirty).toBe(false);

  // Nothing selected: no gizmo.
  await command(page, "select-none");
  expect(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await page.evaluate(() => (window as any).brickedStore.editor.viewer.gizmoPointOnScreen(0, 0, 0)),
  ).toBeNull();
  expect(errors).toEqual([]);
});

test("with snapping, a gizmo move puts a part that is off the grid onto it, then goes in whole steps", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
  await expect.poll(async () => (await state(page)).selection).toBe(1);
  // 3 LDU off the half-stud lattice along X (and 2 along Z).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate(() => ((e) => (e.moveSelectionBy(0, 3), e.moveSelectionBy(2, 2)))((window as any).brickedStore.editor));
  const off = (await state(page)).position!;
  expect(((off[0] % 10) + 10) % 10).not.toBe(0); // (pyramid4's bricks start on it)

  // Drag the X arrow out: X lands on the lattice (half a stud), Y and Z don't change.
  await drag(page, [await at(page, 1.2, 0, 0), await at(page, 3.5, 0, 0)]);
  await expect.poll(async () => (await state(page)).position![0]).toBeGreaterThan(off[0]);
  const moved = (await state(page)).position!;
  expect(((moved[0] % 10) + 10) % 10).toBe(0);
  expect(moved.slice(1)).toEqual(off.slice(1));
  expect(errors).toEqual([]);
});
