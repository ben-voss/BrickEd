// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { command, openText, state } from "./helpers.ts";
import { STEPPED } from "./models.ts";

// STEPPED (models.ts): the main model's steps 1-8 come first in build order.

/** The active view's direction (orbit centre to camera) and up, world space. */
const camera = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (window as any).brickedStore.editor.viewer.activeView;
    return { back: v.direction().toArray() as number[], up: v.camera.up.toArray() as number[] };
  });

/** Waits for the camera to stop moving (a turn eases out). */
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

/** The document's ROTSTEP lines. */
const rotsteps = (page: Page) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  page.evaluate(() => ((window as any).brickedStore.editor.text as string).split(/\r?\n/).filter((l) => /^0 ROTSTEP/.test(l)));

const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Orbits the view by dragging across it. */
async function orbit(page: Page, dx: number, dy: number) {
  const box = (await page.locator(".viewport canvas").first().boundingBox())!;
  const x = box.x + box.width * 0.2,
    y = box.y + box.height * 0.7;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 15; i++) await page.mouse.move(x + (dx * i) / 15, y + (dy * i) / 15);
  await page.mouse.up();
  await settled(page);
}

test("a step's view: use the view for it, move the view freely, and look from it again", async ({ page }) => {
  const errors = await openText(page, STEPPED);
  const panel = page.getByTestId("step-view");
  // With every step shown, there is no step to set.
  await expect(panel).toHaveCount(0);
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).brickedStore.editor.setStep(3);
  });
  await expect(panel).toContainText("Step 3 view");
  await expect(page.getByTestId("step-view-kind")).toHaveValue("before");
  expect(await rotsteps(page)).toEqual([]);

  // Turn the view somewhere, and use it: an ABS ROTSTEP ends step 3.
  await orbit(page, 160, -60);
  const used = await camera(page);
  await page.getByTestId("step-view-use").click();
  await expect.poll(() => rotsteps(page)).toHaveLength(1);
  expect((await rotsteps(page))[0]).toMatch(/^0 ROTSTEP -?\d+ -?\d+ -?\d+ ABS$/);
  expect((await state(page)).undoLabel).toBe("Step View");
  await expect(page.getByTestId("step-view-kind")).toHaveValue("turn");
  await expect(page.getByTestId("step-turn-mode")).toHaveValue("ABS");
  const line = (await rotsteps(page))[0];

  // Moving the view doesn't change it.
  await orbit(page, -260, 80);
  const moved = await camera(page);
  expect(dot(moved.back, used.back)).toBeLessThan(0.95);
  expect(await rotsteps(page)).toEqual([line]);

  // Look From It turns the view back (to the degree it was written).
  await page.getByTestId("step-view-look").click();
  await settled(page);
  const back = await camera(page);
  expect(dot(back.back, used.back)).toBeGreaterThan(0.999);
  expect(dot(back.up, used.up)).toBeGreaterThan(0.999);

  // Typing an angle rewrites it.
  const x = page.getByTestId("step-turn-x");
  await x.fill("15");
  await x.press("Enter");
  await expect.poll(async () => (await rotsteps(page))[0]).toMatch(/^0 ROTSTEP 15 -?\d+ -?\d+ ABS$/);

  // Step 4 keeps step 3's turn; ending it there turns it back.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).brickedStore.editor.setStep(4);
  });
  await expect(page.getByTestId("step-view-kept")).toHaveText("Turned, as step 3 sets it.");
  await page.getByTestId("step-view-kind").selectOption("end");
  await expect.poll(() => rotsteps(page)).toEqual([expect.stringMatching(/^0 ROTSTEP 15 /), "0 ROTSTEP END"]);
  // With no turn, Look From It shows the default view.
  await page.getByTestId("step-view-look").click();
  await settled(page);
  const plain = await camera(page);
  expect(
    dot(
      plain.back,
      [0.9, 0.65, 1.1].map((c) => c / Math.hypot(0.9, 0.65, 1.1)),
    ),
  ).toBeGreaterThan(0.9999);

  // Undo puts the lines back, one step at a time.
  await command(page, "undo");
  await expect.poll(() => rotsteps(page)).toHaveLength(1);
  await command(page, "undo");
  await command(page, "undo");
  await expect.poll(() => rotsteps(page)).toEqual([]);
  expect(errors).toEqual([]);
});
