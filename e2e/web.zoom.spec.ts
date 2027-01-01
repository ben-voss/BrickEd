// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel } from "./helpers.ts";

/**
 * Where a point (model space) is on the main view's screen, as a share of its width and height; with `at`,
 * the point first found there (at the orbit centre's depth).
 */
const onScreen = (page: Page, at: { x: number; y: number } | { point: number[] }) =>
  page.evaluate((at) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const view = [...(window as any).brickedStore.editor.viewer.views.values()][0] as any;
    const cam = view.camera;
    cam.updateMatrixWorld();
    const p = view.controls.target.clone();
    if ("x" in at) {
      const depth = p.clone().project(cam).z;
      p.set(at.x * 2 - 1, 1 - at.y * 2, depth).unproject(cam);
    } else p.set(at.point[0], at.point[1], at.point[2]);
    const s = p.clone().project(cam);
    return {
      point: [p.x, p.y, p.z],
      x: (s.x + 1) / 2,
      y: (1 - s.y) / 2,
      zoom: cam.zoom as number,
      distance: cam.position.distanceTo(view.controls.target) as number,
    };
  }, at);

for (const ortho of [false, true])
  test(`the wheel zooms toward the pointer, not the middle of the view (${ortho ? "orthographic" : "perspective"})`, async ({ page }) => {
    const errors = await openModel(page, "pyramid4");
    const canvas = page.locator(".viewport canvas").first();
    const box = (await canvas.boundingBox())!;
    // Off to one side and up: the point there, as far away as the orbit centre.
    const at = { x: 0.25, y: 0.3 };
    await page.mouse.move(box.x + box.width * at.x, box.y + box.height * at.y);
    if (ortho) {
      await page.keyboard.press("o");
      await page.waitForTimeout(300);
    }
    const before = await onScreen(page, at);
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(300);
    const after = await onScreen(page, { point: before.point });
    // Nearer (or bigger): and the point is still under the pointer.
    if (ortho) expect(after.zoom).toBeGreaterThan(before.zoom * 1.1);
    else expect(after.distance).toBeLessThan(before.distance * 0.9);
    expect(Math.abs(after.x - at.x)).toBeLessThan(0.01);
    expect(Math.abs(after.y - at.y)).toBeLessThan(0.01);
    expect(errors).toEqual([]);
  });
