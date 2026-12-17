// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel, state } from "./helpers.ts";

type Grid = { across: number; vertical: number; angle: number; snap: boolean };
const grid = (page: Page) => page.evaluate(() => ({ ...(window as unknown as { brickedStore: { grid: Grid } }).brickedStore.grid }));

test("grid settings: separate steps, snapping off, presets, and kept for next time", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
  await expect.poll(async () => (await state(page)).selection).toBe(1);

  // Two studs across and 30° turns: no preset is lit.
  await page.getByRole("button", { name: "Grid settings" }).click();
  const menu = page.getByRole("dialog", { name: "Grid settings" });
  await menu.getByLabel("Move across").selectOption("40");
  await menu.getByLabel("Turn").selectOption("30");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole("radiogroup", { name: "Grid" }).getByRole("radio", { checked: true })).toHaveCount(0);

  const before = await state(page);
  await page.locator(".viewport canvas").focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await state(page)).undoLabel).toBe("Move");
  const moved = await state(page);
  const d = moved.position!.map((v, i) => Math.abs(v - before.position![i]));
  expect(d[0] + d[1] + d[2]).toBe(40);

  await page.keyboard.press("r");
  await expect.poll(async () => (await state(page)).undoLabel).toBe("Rotate");
  expect(Math.abs((await state(page)).matrix![0] - Math.cos(Math.PI / 6))).toBeLessThan(1e-6);

  // Snapping off: the gizmo moves freely (not in whole steps).
  await page.getByRole("button", { name: "Snapping" }).click();
  expect((await grid(page)).snap).toBe(false);
  const at = (x: number) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    page.evaluate((x) => (window as any).brickedStore.editor.viewer.gizmoPointOnScreen(x, 0, 0), x) as Promise<{
      clientX: number;
      clientY: number;
    }>;
  const turned = await state(page);
  const a = await at(1.2);
  const b = await at(2.37);
  await page.mouse.move(a.clientX, a.clientY);
  await page.mouse.down();
  await page.mouse.move(b.clientX, b.clientY, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).position).not.toEqual(turned.position);
  const free = await state(page);
  const moves = free.position!.map((v, i) => v - turned.position![i]);
  expect(moves.some((m) => Math.abs(m) > 0 && Math.abs(m) % 5 !== 0)).toBe(true);

  // A preset sets all three steps, and leaves snapping as it was.
  await page.keyboard.press("2");
  expect(await grid(page)).toEqual({ across: 10, vertical: 8, angle: 45, snap: false, studs: true, collide: false });
  await expect(page.getByRole("radio", { name: "Plate" })).toHaveAttribute("aria-checked", "true");

  // Kept for next time.
  await page.reload();
  await openModel(page, "pyramid4");
  expect(await grid(page)).toEqual({ across: 10, vertical: 8, angle: 45, snap: false, studs: true, collide: false });
  await expect(page.getByRole("button", { name: "Snapping" })).toHaveAttribute("aria-pressed", "false");

  expect(errors).toEqual([]);
});
