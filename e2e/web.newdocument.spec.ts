// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel } from "./helpers.ts";

/** Evaluates `f` against the editor (as `e`). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const editor = (page: Page, f: string) => page.evaluate(`((e) => ${f})(window.brickedStore.editor)`) as Promise<any>;

/** What the viewer has fitted to the model: the sun's aim and stand-off, its shadows' width, the focus, how far reflections reach. */
const fitted = (page: Page) =>
  editor(
    page,
    `(() => { const v = e.viewer; const sc = v.sun.shadow.camera; const r = (a) => a.map((x) => Math.round(x * 100) / 100);
      return { aim: r(v.sunAim.centre.toArray()), distance: Math.round(v.sunAim.distance), shadow: Math.round(sc.right - sc.left),
        focus: r(v.focusPoint.toArray()), reach: Math.round(v.pipeline.maxDistance) }; })()`,
  ) as Promise<{ aim: number[]; distance: number; shadow: number; focus: number[]; reach: number }>;

test("a new document's first parts get the light, shadows and focus fitted to them, as an opened model does", async ({ page }) => {
  const errors = await openModel(page, "pyramid4", "realistic");
  await page.evaluate(() => (window as unknown as { brickedStore: { newDocument(): Promise<void> } }).brickedStore.newDocument());
  const canvas = page.locator(".viewport canvas >> visible=true");
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  await editor(page, `e.addPartAt("3001.dat", 4, ${box.x + box.width / 2}, ${box.y + box.height / 2})`);
  await editor(page, `e.addPartAt("3001.dat", 1, ${box.x + box.width / 2 + 60}, ${box.y + box.height / 2})`);
  const built = await fitted(page);
  // Not left as an empty document has them (the sun on its target, a 10 LDU shadow, focus at the origin).
  expect(built.distance).toBeGreaterThan(100);
  expect(built.shadow).toBeGreaterThan(100);
  // The same as framing the model (opening it) gives.
  await editor(page, `e.viewer.frameModel()`);
  expect(await fitted(page)).toEqual(built);
  expect(built.focus).toEqual(built.aim);
  expect(errors).toEqual([]);
});

test("a focus the user picked stays where it is as the model grows; framing puts it back on the model", async ({ page }) => {
  const errors = await openModel(page, "pyramid4", "realistic");
  const canvas = page.locator(".viewport canvas >> visible=true");
  const box = (await canvas.boundingBox())!;
  // Focus on a part by clicking it.
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const picked = (await fitted(page)).focus;
  // A part added far off: the model's middle moves, the focus doesn't.
  await editor(page, `e.paste("1 4 2000 0 0 1 0 0 0 1 0 0 0 1 3001.dat\\\\n", null)`);
  await expect.poll(async () => (await fitted(page)).aim).not.toEqual((await fitted(page)).focus);
  expect((await fitted(page)).focus).toEqual(picked);
  await editor(page, `e.viewer.frameModel()`);
  const framed = await fitted(page);
  expect(framed.focus).toEqual(framed.aim);
  expect(errors).toEqual([]);
});
