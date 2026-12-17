// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { command, openModel, state } from "./helpers.ts";

/** The model's references: colour and part, and which are selected. */
const refs = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    return (e.doc.files[0].lines as { kind: string; id: number; color: number; file: string }[])
      .filter((l) => l.kind === "ref")
      .map((r) => ({ color: r.color, file: r.file.toLowerCase(), selected: e.selection.has(r.id) as boolean }));
  });

test("Select Same Colour, Part, and both, from the menu and the Properties panel", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
  await expect.poll(async () => (await state(page)).selection).toBe(1);
  const all = await refs(page);
  const picked = all.find((r) => r.selected)!;

  // Same colour: exactly the parts in the picked part's colour.
  await command(page, "select-same-colour");
  const sameColour = all.filter((r) => r.color === picked.color).length;
  await expect.poll(async () => (await state(page)).selection).toBe(sameColour);
  expect((await refs(page)).every((r) => r.selected === (r.color === picked.color))).toBe(true);

  // Same part, from the Properties panel: every copy of it, whatever its colour.
  await page.locator(".properties").getByRole("button", { name: "part", exact: true }).click();
  const samePart = all.filter((r) => r.file === picked.file).length;
  await expect.poll(async () => (await state(page)).selection).toBe(samePart);
  expect(samePart).toBeGreaterThan(sameColour);

  // Both, with several colours selected: copies of the part in any of those colours.
  await page.locator(".viewport canvas").click({ position: { x: box.width * 0.5, y: box.height * 0.4 } });
  await command(page, "select-same-both");
  await expect.poll(async () => (await state(page)).selection).toBe(sameColour);

  // Nothing selected: nothing to match, and the menu items are greyed out.
  await command(page, "select-none");
  await command(page, "select-same-colour");
  expect((await state(page)).selection).toBe(0);
  await page.locator(".menubar").getByRole("menuitem", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Select Same Colour" })).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");

  expect(errors).toEqual([]);
});

test("Invert Selection (⌘I) swaps what is selected, leaving hidden parts out", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const total = (await refs(page)).length;
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
  await expect.poll(async () => (await state(page)).selection).toBe(1);
  const picked = (await refs(page)).findIndex((r) => r.selected);

  await command(page, "select-invert");
  await expect.poll(async () => (await state(page)).selection).toBe(total - 1);
  expect((await refs(page))[picked].selected).toBe(false);

  // ⌘I (Ctrl+I) again: back to the one part.
  await page.keyboard.press("ControlOrMeta+i");
  await expect.poll(async () => (await state(page)).selection).toBe(1);
  expect((await refs(page))[picked].selected).toBe(true);

  // Hidden parts are left out, of Invert and of Select All.
  await page.keyboard.press("h");
  await expect.poll(async () => (await state(page)).selection).toBe(0);
  await command(page, "select-invert");
  await expect.poll(async () => (await state(page)).selection).toBe(total - 1);
  expect((await refs(page))[picked].selected).toBe(false);
  await command(page, "select-none");
  await command(page, "select-all");
  await expect.poll(async () => (await state(page)).selection).toBe(total - 1);

  expect(errors).toEqual([]);
});
