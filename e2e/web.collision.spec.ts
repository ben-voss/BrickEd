// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel, state } from "./helpers.ts";

/** Turns collision detection on or off in the grid settings. */
async function setCollisions(page: Page, on: boolean) {
  await page.getByRole("button", { name: "Grid settings" }).click();
  const box = page.getByRole("checkbox", { name: /Collision detection/ });
  if (on) await box.check();
  else await box.uncheck();
  await page.keyboard.press("Escape");
}

/** Whether the selection is in another part now (overlaps it was in already count too). */
const selectionCollides = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const was = e.grid.collide;
    e.grid.collide = true;
    const all = e.placedSolids();
    const moving = all.filter((p: { key: string }) => e.inSelection(p.key)).map((p: { solid: unknown }) => p.solid);
    const blocked = e.blocker(moving, (k: string) => e.inSelection(k), false, all);
    e.grid.collide = was;
    return blocked([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]) as boolean;
  });

test("collision detection stops moves into other parts, and can be turned off", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await setCollisions(page, true);
  await expect.poll(() => page.evaluate(() => (window as any).brickedStore.grid.collide)).toBe(true); // eslint-disable-line @typescript-eslint/no-explicit-any

  // The top brick: the one highest up (smallest Y), standing on the layer below.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const refs = e.doc.files[0].lines.filter((l: { kind: string }) => l.kind === "ref");
    const top = refs.reduce((a: { m: number[] }, b: { m: number[] }) => (b.m[10] < a.m[10] ? b : a));
    e.select([top.id]);
  });
  await page.locator(".viewport canvas").hover();
  const start = await state(page);
  expect(await selectionCollides(page)).toBe(false);

  // Down into the bricks under it: refused, with a notice; up is free.
  await page.keyboard.press("PageDown");
  await expect(page.locator(".notice")).toContainText("would go into another part");
  expect((await state(page)).position).toEqual(start.position);
  await page.keyboard.press("PageUp");
  await expect.poll(async () => (await state(page)).position![1]).toBeLessThan(start.position![1]);
  await page.keyboard.press("PageDown"); // back onto them: touching is fine
  await expect.poll(async () => (await state(page)).position).toEqual(start.position);

  // A drag across the model ends somewhere it fits (on studs, or where it last fitted).
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  const grab = await page.evaluate(
    ([x0, y0, w, h]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const e = (window as any).brickedStore.editor;
      const id = String(e.selectedRefs()[0].id);
      for (let fy = 0.2; fy < 0.8; fy += 0.01)
        for (let fx = 0.2; fx < 0.8; fx += 0.01) {
          const x = x0 + w * fx,
            y = y0 + h * fy;
          if (e.viewer.pick(x, y)?.key === id && !e.viewer.gizmoAt(e.viewer.activeView, x, y)) return { x, y };
        }
      return null;
    },
    [box.x, box.y, box.width, box.height],
  );
  expect(grab).not.toBeNull();
  await page.mouse.move(grab!.x, grab!.y);
  await page.mouse.down();
  await page.mouse.move(grab!.x + 150, grab!.y + 120, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).undoLabel).toBe("Move");
  expect(await selectionCollides(page)).toBe(false);
  await page.keyboard.press("Meta+z");
  await expect.poll(async () => (await state(page)).position).toEqual(start.position);

  // A new part dropped on the model lands where it fits.
  const at = await page.evaluate(
    ([x0, y0, w, h]) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const v = (window as any).brickedStore.editor.viewer;
      for (let fy = 0.3; fy < 0.8; fy += 0.02)
        for (let fx = 0.3; fx < 0.7; fx += 0.02) if (v.pick(x0 + w * fx, y0 + h * fy)) return [x0 + w * fx, y0 + h * fy];
      return null;
    },
    [box.x, box.y, box.width, box.height],
  );
  expect(at).not.toBeNull();
  await page.evaluate(([x, y]) => (window as any).brickedStore.editor.addPartAt("3001.dat", 4, x, y), at!); // eslint-disable-line @typescript-eslint/no-explicit-any
  await expect.poll(async () => (await state(page)).undoLabel).toBe("Add Part");
  expect(await selectionCollides(page)).toBe(false);

  // Turned off: the same move down goes through.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const refs = e.doc.files[0].lines.filter((l: { kind: string }) => l.kind === "ref");
    e.select([refs.reduce((a: { m: number[] }, b: { m: number[] }) => (b.m[10] < a.m[10] ? b : a)).id]);
  });
  await setCollisions(page, false);
  await page.locator(".viewport canvas").hover();
  const before = await state(page);
  await page.keyboard.press("PageDown");
  await expect.poll(async () => (await state(page)).position![1]).toBeGreaterThan(before.position![1]);
  expect(await selectionCollides(page)).toBe(true);
  expect(errors).toEqual([]);
});
