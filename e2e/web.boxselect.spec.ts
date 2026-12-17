// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { command, openModel, state } from "./helpers.ts";

/** ⇧-drags (with another modifier too, if `alt`) from one point of the view to another, as fractions of its size. */
async function shiftDrag(
  page: Page,
  from: [number, number],
  to: [number, number],
  opts: { alt?: boolean | "Alt" | "Control" | "Meta"; release?: boolean } = {},
) {
  const extra = opts.alt === true ? "Alt" : opts.alt || null;
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  const at = ([fx, fy]: [number, number]) => [box.x + box.width * fx, box.y + box.height * fy] as const;
  await page.keyboard.down("Shift");
  if (extra) await page.keyboard.down(extra);
  await page.mouse.move(...at(from));
  await page.mouse.down();
  await page.mouse.move(...at(to), { steps: 6 });
  if (opts.release !== false) await page.mouse.up();
  if (extra) await page.keyboard.up(extra);
  await page.keyboard.up("Shift");
}

test("⇧-drag selects with a box: rightwards what's inside, leftwards what it touches, ⌥, Ctrl or ⌘ takes away", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const total = (await state(page)).placements;
  const camera = () =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    page.evaluate(() => (window as any).brickedStore.editor.viewer.camera.position.toArray() as number[]);
  const cameraBefore = await camera();

  // Rightwards around the whole model: everything, and the view doesn't pan.
  await shiftDrag(page, [0.01, 0.06], [0.99, 0.99]);
  await expect.poll(async () => (await state(page)).selection).toBe(total);
  expect(await camera()).toEqual(cameraBefore);

  // ⌥ too: rightwards around everything takes it all away again.
  await shiftDrag(page, [0.01, 0.06], [0.99, 0.99], { alt: true });
  await expect.poll(async () => (await state(page)).selection).toBe(0);

  // Ctrl or ⌘ takes away too (Linux window managers keep Alt-drag), with no pan and no menu.
  for (const key of ["Control", "Meta"] as const) {
    await shiftDrag(page, [0.01, 0.06], [0.99, 0.99]);
    await expect.poll(async () => (await state(page)).selection).toBe(total);
    await shiftDrag(page, [0.01, 0.06], [0.99, 0.99], { alt: key });
    await expect.poll(async () => (await state(page)).selection).toBe(0);
    await expect(page.getByRole("menu", { name: "Context menu" })).toHaveCount(0);
  }
  expect(await camera()).toEqual(cameraBefore);

  // Rightwards over a small patch in the middle: nothing is wholly inside it.
  await shiftDrag(page, [0.49, 0.49], [0.53, 0.53]);
  await page.waitForTimeout(200);
  expect((await state(page)).selection).toBe(0);

  // Leftwards over the same patch: what it touches (it's dashed while dragging).
  await shiftDrag(page, [0.53, 0.49], [0.49, 0.53], { release: false });
  await expect(page.locator(".selection-box")).toHaveAttribute("data-mode", "touching");
  await page.mouse.up();
  await expect(page.locator(".selection-box")).toHaveCount(0);
  await expect.poll(async () => (await state(page)).selection).toBeGreaterThan(0);
  const touched = (await state(page)).selection;
  expect(touched).toBeLessThan(total);

  // Esc while dragging: no change.
  await shiftDrag(page, [0.01, 0.06], [0.99, 0.99], { release: false });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect((await state(page)).selection).toBe(touched);

  // A ⇧-click is still a ⇧-click (adds or removes one part).
  await command(page, "select-none");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await page.keyboard.down("Shift");
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
  await page.keyboard.up("Shift");
  await expect.poll(async () => (await state(page)).selection).toBe(1);

  expect(errors).toEqual([]);
});

test("a box takes each submodel as one thing", async ({ page }) => {
  expect(await openModel(page, "train")).toEqual([]);
  await shiftDrag(page, [0.01, 0.06], [0.99, 0.99]);
  const counts = () =>
    page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const e = (window as any).brickedStore.editor;
      return {
        selected: e.selection.size as number,
        mainRefs: e.selectedRefs().length as number,
        placements: e.lastSync.placements as number,
      };
    });
  await expect.poll(async () => (await counts()).selected).toBeGreaterThan(0);
  const c = await counts();
  expect(c.selected).toBe(c.mainRefs); // references of the main model: the submodels
  expect(c.selected).toBeLessThan(c.placements);
});
