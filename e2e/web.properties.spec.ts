// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { command, openModel, state } from "./helpers.ts";

const field = (page: Page, name: string) => page.locator(".properties").getByLabel(name, { exact: true });

/** Every selected part's position (LDraw x, y, z). */
const positions = (page: Page) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  page.evaluate(() => (window as any).brickedStore.editor.selectedRefs().map((r: { m: number[] }) => r.m.slice(9)) as number[][]);

test("the Properties panel shows and sets the selection's position, rotation and colour", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await expect(page.locator(".properties")).toContainText("Select parts");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
  await expect.poll(async () => (await state(page)).selection).toBe(1);
  const picked = await state(page);
  const [x, y, z] = picked.position!;

  // It shows the part and where it is.
  await expect(page.locator(".properties")).toContainText("3003.dat");
  await expect(field(page, "Position X")).toHaveValue(String(x));
  await expect(field(page, "Position Y")).toHaveValue(String(y));
  await expect(field(page, "Rotation Y")).toHaveValue("0");

  // Type an X and press Enter: it moves there (one undo step), and leaving the field doesn't apply it again.
  await field(page, "Position X").fill(String(x + 30));
  await field(page, "Position X").press("Enter");
  await expect.poll(async () => (await state(page)).position).toEqual([x + 30, y, z]);
  await field(page, "Position X").blur();
  expect((await state(page)).position).toEqual([x + 30, y, z]);
  expect((await state(page)).undoLabel).toBe("Move");

  // ↑ in Y steps by the grid (a brick, 24 LDU), at once, and twice quickly is two steps.
  await field(page, "Position Y").press("ArrowUp");
  await field(page, "Position Y").press("ArrowUp");
  await expect.poll(async () => (await state(page)).position).toEqual([x + 30, y + 48, z]);

  // Esc puts back what was typed.
  await field(page, "Position Z").fill("999");
  await field(page, "Position Z").press("Escape");
  await expect(field(page, "Position Z")).toHaveValue(String(z));
  expect((await state(page)).position).toEqual([x + 30, y + 48, z]);

  // Rotation: 90° about Y, keeping the position.
  await field(page, "Rotation Y").fill("90");
  await field(page, "Rotation Y").press("Enter");
  await expect.poll(async () => (await state(page)).undoLabel).toBe("Rotate");
  const turned = await state(page);
  expect(Math.abs(turned.matrix![0])).toBeLessThan(1e-9);
  expect(turned.matrix![4]).toBe(1);
  expect(turned.position).toEqual([x + 30, y + 48, z]);
  await expect(field(page, "Rotation Y")).toHaveValue("90");

  // Colour.
  await page.locator(".properties").getByLabel("Colour").selectOption("1");
  await expect.poll(async () => (await state(page)).colour).toBe(1);

  // Each change was one step: undo them all, and it's as it was. (Out of the fields: in one, undo is the text's.)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (let i = 0; i < 5; i++) await command(page, "undo");
  const undone = await state(page);
  expect(undone.position).toEqual(picked.position);
  expect(undone.matrix).toEqual(picked.matrix);
  expect(undone.colour).toBe(picked.colour);
  expect(undone.dirty).toBe(false);

  // Several parts: the centre moves them all together, and "Turn by" turns them about it.
  await command(page, "select-all");
  await expect(page.locator(".properties")).toContainText("parts");
  const before = await positions(page);
  await field(page, "Position X").press("ArrowUp");
  await expect.poll(async () => (await positions(page))[0][0]).toBe(before[0][0] + 20);
  expect((await positions(page)).every((p, i) => p[0] === before[i][0] + 20 && p[1] === before[i][1])).toBe(true);
  await field(page, "Turn about Y").fill("90");
  await field(page, "Turn about Y").press("Enter");
  await expect.poll(async () => (await state(page)).undoLabel).toBe("Rotate");
  await expect(field(page, "Turn about Y")).toHaveValue("");

  expect(errors).toEqual([]);
});
