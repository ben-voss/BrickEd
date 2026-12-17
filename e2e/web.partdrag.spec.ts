// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { command, openModel, state } from "./helpers.ts";

/** The active view's camera position (to tell an orbit from a part drag). */
const cameraAt = (page: Page) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  page.evaluate(() => (window as any).brickedStore.editor.viewer.camera.position.toArray() as number[]);

/** Presses at `from`, moves to `to` in steps, and (unless told not to) releases. */
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, release = true) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  if (release) await page.mouse.up();
}

test("dragging a selected part moves the selection in grid steps; elsewhere the view orbits", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  const part = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.4 };
  await page.mouse.click(part.x, part.y);
  await expect.poll(async () => (await state(page)).selection).toBe(1);
  const picked = await state(page);
  const camera = await cameraAt(page);

  // Drag it: it slides level (same height), by whole studs, one undo step, still selected; the view stays put.
  await drag(page, part, { x: part.x + 160, y: part.y + 40 });
  await expect.poll(async () => (await state(page)).undoLabel).toBe("Move");
  const moved = await state(page);
  expect(moved.position).not.toEqual(picked.position);
  expect(moved.position![1]).toBe(picked.position![1]);
  expect((moved.position![0] - picked.position![0]) % 20).toBe(0);
  expect((moved.position![2] - picked.position![2]) % 20).toBe(0);
  expect(moved.selection).toBe(1);
  expect(await cameraAt(page)).toEqual(camera);
  await command(page, "undo");
  await expect.poll(async () => (await state(page)).position).toEqual(picked.position);

  // Esc during a drag puts it back and keeps the selection.
  await drag(page, part, { x: part.x + 160, y: part.y + 40 }, false);
  await expect.poll(async () => (await state(page)).position).not.toEqual(picked.position);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).position).toEqual(picked.position);
  expect((await state(page)).selection).toBe(1);
  expect((await state(page)).undoLabel).toBe(picked.undoLabel);

  // A press that doesn't move is still a click (here: on the selected part, so it stays selected).
  await page.mouse.click(part.x, part.y);
  expect((await state(page)).selection).toBe(1);

  // Dragging a part that isn't selected orbits the view, and edits nothing.
  const other = await page.evaluate(
    ([x0, y0, w, h, sx, sy]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const s = (window as any).brickedStore;
      const at = s.editor.viewer.pick(sx, sy)?.key;
      for (let fy = 0.9; fy > 0.3; fy -= 0.03)
        for (let fx = 0.1; fx < 0.9; fx += 0.03) {
          const hit = s.editor.viewer.pick(x0 + w * fx, y0 + h * fy);
          if (hit && hit.key !== at) return { x: x0 + w * fx, y: y0 + h * fy };
        }
      return null;
    },
    [box.x, box.y, box.width, box.height, part.x, part.y],
  );
  expect(other).not.toBeNull();
  await drag(page, other!, { x: other!.x + 120, y: other!.y });
  await expect.poll(async () => cameraAt(page)).not.toEqual(camera);
  expect((await state(page)).position).toEqual(picked.position);
  expect((await state(page)).undoLabel).toBe(picked.undoLabel);
  expect(errors).toEqual([]);
});

test("in a view that looks level, dragging moves up and down", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const canvas = page.locator(".viewport canvas");
  const box = (await canvas.boundingBox())!;
  // Look from the front.
  await page.getByRole("button", { name: "3D View options" }).click();
  await page.getByRole("menuitem", { name: "Front" }).click();
  await page.waitForTimeout(600);
  const part = await page.evaluate(
    ([x0, y0, w, h]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const v = (window as any).brickedStore.editor.viewer;
      for (let fy = 0.3; fy < 0.7; fy += 0.02) if (v.pick(x0 + w * 0.5, y0 + h * fy)) return { x: x0 + w * 0.5, y: y0 + h * fy };
      return null;
    },
    [box.x, box.y, box.width, box.height],
  );
  expect(part).not.toBeNull();
  await page.mouse.click(part!.x, part!.y);
  await expect.poll(async () => (await state(page)).selection).toBe(1);
  const picked = await state(page);
  // The gizmo's front-to-back arrow points at the view: it is hidden, so it can't be grabbed by mistake.
  const off = await page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => [...(window as any).brickedStore.editor.viewer.gizmo.offHandles].sort(),
  );
  expect(off).toEqual(["move2", "rotate0", "rotate1"]);

  // Straight up the screen: the part rises (LDraw -Y) by whole plates, and doesn't move towards or away from the view.
  await drag(page, part!, { x: part!.x, y: part!.y - 120 });
  await expect.poll(async () => (await state(page)).undoLabel).toBe("Move");
  const moved = await state(page);
  expect(moved.position![1]).toBeLessThan(picked.position![1]);
  expect(Math.abs((moved.position![1] - picked.position![1]) % 8)).toBe(0);
  expect(moved.position![2]).toBe(picked.position![2]);
  expect(errors).toEqual([]);
});
