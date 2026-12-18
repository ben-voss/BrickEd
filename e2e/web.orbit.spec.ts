// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel } from "./helpers.ts";

/** The active view's camera: its up and right (world space), its distance from the orbit centre, and its view's id. */
const camera = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (window as any).brickedStore.editor.viewer.activeView;
    return {
      id: v.id as string,
      up: v.camera.up.toArray() as number[],
      right: v.camera.getWorldDirection(v.camera.up.clone()).cross(v.camera.up).toArray() as number[],
      distance: v.camera.position.distanceTo(v.controls.target) as number,
    };
  });

/** Waits for the camera to stop moving (the turn eases out). */
async function settled(page: Page) {
  let last = "";
  await expect
    .poll(async () => {
      const now = JSON.stringify(await camera(page));
      const same = now === last;
      last = now;
      return same;
    })
    .toBe(true);
}

test("dragging turns the model over the top and upside down, never leaning; a standard view puts it right way up", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const canvas = page.locator(".viewport canvas").first();
  const box = (await canvas.boundingBox())!;
  const before = await camera(page);
  expect(before.up[1]).toBeCloseTo(1, 5);

  // A drag down half the view's height is half a turn about the screen's horizontal: over the top, upside down.
  // (From the corner, away from the model, so it doesn't pick up a part.)
  const x = box.x + box.width * 0.05;
  const y = box.y + box.height * 0.1;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) await page.mouse.move(x, y + (box.height * 0.5 * i) / 20);
  await page.mouse.up();
  await settled(page);
  const turned = await camera(page);
  expect(turned.up[1]).toBeLessThan(-0.5);
  expect(turned.distance).toBeCloseTo(before.distance, 0);

  // Across, upside down, it turns about the world's vertical: it doesn't lean, and it stays upside down.
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) await page.mouse.move(x + (box.width * 0.3 * i) / 20, y);
  await page.mouse.up();
  await settled(page);
  const across = await camera(page);
  expect(across.right[1]).toBeCloseTo(0, 3);
  expect(across.up[1]).toBeCloseTo(turned.up[1], 3);
  expect(across.right[0]).not.toBeCloseTo(turned.right[0], 1);

  // Its camera, with which way up, is kept with the view state.
  const saved = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (window as any).brickedStore.editor.viewer.cameraStates();
  });

  // The front view turns back the right way up.
  await page.evaluate((id) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).brickedStore.editor.viewer.lookFrom(id, "front");
  }, turned.id);
  await settled(page);
  const front = await camera(page);
  expect(front.up[0]).toBeCloseTo(0, 5);
  expect(front.up[1]).toBeCloseTo(1, 5);

  // Putting the saved camera back puts it upside down again.
  await page.evaluate((s) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).brickedStore.editor.viewer.restoreCameras(s);
  }, saved);
  await settled(page);
  expect((await camera(page)).up).toEqual(across.up.map((n) => expect.closeTo(n, 3)));
  expect(errors).toEqual([]);
});
