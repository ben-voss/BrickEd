// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel } from "./helpers.ts";

// Layout presets, extra 3D views, and the axis indicator. Each test starts with
// fresh localStorage (a new browser context), so presets start as built.

/** Where each view looks from (camera minus orbit centre, normalised, three.js world space). */
function directions(page: Page) {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const views: Map<string, any> = (window as any).brickedStore.editor.viewer.views;
    return Object.fromEntries([...views].map(([id, v]) => [id, v.direction().toArray() as number[]]));
  });
}

const viewIds = (page: Page) => page.locator(".viewport-host").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.view));

test("Top + Side adds rotatable views that start from the top and the side", async ({ page }) => {
  expect(await openModel(page, "pyramid4")).toEqual([]);
  expect(await viewIds(page)).toEqual(["viewport"]);

  await page.getByRole("radio", { name: "Top and side views" }).click();
  await expect(page.locator(".viewport-host")).toHaveCount(3);
  expect((await viewIds(page)).sort()).toEqual(["view-side", "view-top", "viewport"]);
  await page.waitForTimeout(500);
  let dirs = await directions(page);
  expect(dirs["view-top"][1]).toBeGreaterThan(0.99); // looking down
  expect(dirs["view-side"][0]).toBeGreaterThan(0.99); // from the right (+X)
  expect(dirs.viewport[0]).toBeGreaterThan(0.3); // the three-quarter view
  expect(dirs.viewport[1]).toBeGreaterThan(0.3);

  // The top view is a 3D view: dragging turns it (upwards: down is already at the pole).
  const top = (await page.locator('.viewport-host[data-view="view-top"] canvas').boundingBox())!;
  await page.mouse.move(top.x + top.width / 2, top.y + top.height / 2);
  await page.mouse.down();
  await page.mouse.move(top.x + top.width / 2 + 60, top.y + top.height / 2 - 80, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  dirs = await directions(page);
  expect(dirs["view-top"][1]).toBeLessThan(0.95);
  expect(await page.evaluate(() => (window as unknown as { brickedStore: { activeView: string } }).brickedStore.activeView)).toBe(
    "view-top",
  );

  // Back to one view; the Top + Side arrangement is kept for next time.
  await page.getByRole("radio", { name: "Single view" }).click();
  await expect(page.locator(".viewport-host")).toHaveCount(1);
  await page.getByRole("radio", { name: "Top and side views" }).click();
  await expect(page.locator(".viewport-host")).toHaveCount(3);

  // + View adds another.
  await page.getByRole("button", { name: "Add 3D view" }).click();
  await expect(page.locator(".viewport-host")).toHaveCount(4);
});

test("the axis indicator turns its view, and can show axes or be hidden", async ({ page }) => {
  expect(await openModel(page, "pyramid4")).toEqual([]);
  const indicator = page.locator('.viewport-host[data-view="viewport"] .axis-indicator');
  await expect(indicator).toBeVisible();
  // The three-quarter view sees the top, front and right.
  for (const side of ["top", "front", "right"]) await expect(indicator.locator(`[data-side="${side}"]`)).toHaveCount(1);

  await indicator.locator('[data-side="front"]').click();
  await page.waitForTimeout(800);
  const front = (await directions(page)).viewport;
  expect(front[2]).toBeGreaterThan(0.99); // LDraw -Z (the front) is three.js +Z
  // Looking straight at the front: it is the caption, and the back (behind) is left out.
  await expect(indicator.locator('[data-side="back"]')).toHaveCount(0);

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  // (Settings opens on its Library tab.)
  await page.locator("dialog.settings[open]").getByRole("tab", { name: "Rendering" }).click();
  const select = page.getByRole("dialog").getByLabel("Axis indicator");
  await select.selectOption("axes");
  await expect(indicator.locator("text", { hasText: /^X$/ })).toHaveCount(1);
  await select.selectOption("off");
  await expect(indicator).toBeHidden();
  await select.selectOption("sides");
  await page.keyboard.press("Escape");
  await expect(indicator).toBeVisible();
});

test("views draw only when something changes", async ({ page }) => {
  expect(await openModel(page, "pyramid4")).toEqual([]);
  await page.getByRole("radio", { name: "Top and side views" }).click();
  const drawing = () =>
    page.evaluate(
      () => (window as unknown as { brickedStore: { editor: { viewer: { drawing: boolean } } } }).brickedStore.editor.viewer.drawing,
    );
  const drawn = () =>
    page.evaluate(
      () => (window as unknown as { brickedStore: { editor: { viewer: { framesDrawn: number } } } }).brickedStore.editor.viewer.framesDrawn,
    );
  const picture = () => page.locator('.viewport-host[data-view="view-side"]').screenshot();
  await expect.poll(drawing, { timeout: 5000 }).toBe(false); // settled: nothing draws
  const before = await picture();
  await page.waitForTimeout(300);
  expect((await picture()).equals(before)).toBe(true); // and the picture stays

  // A change to the model redraws every view, then they settle again.
  const main = (await page.locator('.viewport-host[data-view="viewport"] canvas').boundingBox())!;
  await page.mouse.click(main.x + main.width / 2, main.y + main.height / 2);
  const frames = await drawn();
  await page.keyboard.press("ArrowUp");
  await expect.poll(drawn, { timeout: 2000, intervals: [10] }).toBeGreaterThan(frames);
  await expect.poll(drawing, { timeout: 5000 }).toBe(false);
  expect((await picture()).equals(before)).toBe(false);
});

test("resizing a view doesn't flash it black", async ({ page }) => {
  expect(await openModel(page, "pyramid4")).toEqual([]);
  await page.getByRole("radio", { name: "Top and side views" }).click();
  await page.waitForTimeout(1000);
  // A second resize observer runs after the view's own, before the browser paints: what it
  // sees is what's shown. A canvas that was resized but not redrawn is black all over.
  await page.evaluate(() => {
    const probe = { samples: 0, black: 0 };
    (window as unknown as { probe: typeof probe }).probe = probe;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        const c = e.target.querySelector("canvas")!;
        const g = c.getContext("2d")!;
        const points = [
          [0.1, 0.1],
          [0.5, 0.9],
          [0.9, 0.5],
        ];
        const black = points.every(([fx, fy]) => {
          const d = g.getImageData(Math.floor(c.width * fx), Math.floor(c.height * fy), 1, 1).data;
          return d[0] + d[1] + d[2] <= 30;
        });
        probe.samples++;
        if (black) probe.black++;
      }
    });
    document.querySelectorAll(".viewport-host").forEach((h) => ro.observe(h));
  });
  // Drag the divider between the 3D view and the Top/Side column.
  const m = (await page.locator('.viewport-host[data-view="viewport"]').boundingBox())!;
  const x = m.x + m.width + 1;
  const y = m.y + 200;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) await page.mouse.move(x - i * 8, y);
  await page.mouse.up();
  await page.waitForTimeout(200);
  const probe = await page.evaluate(() => (window as unknown as { probe: { samples: number; black: number } }).probe);
  expect(probe.samples).toBeGreaterThan(20);
  expect(probe.black).toBe(0);
});
