// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { command, openModel, state } from "./helpers.ts";

/** Copies drawn, and how many things are hidden. */
const shown = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    return { drawn: e.viewer.stats().placements as number, hidden: e.hiddenCount as number };
  });

test("hide the selection, hide the others, show all, and the model tree's eye", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const total = (await shown(page)).drawn;
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  const middle = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.4 };
  await page.mouse.click(middle.x, middle.y);
  await expect.poll(async () => (await state(page)).selection).toBe(1);
  const picked = await state(page);

  // H: it disappears, is deselected, and clicking there now finds what was behind it.
  await page.keyboard.press("h");
  await expect.poll(async () => (await shown(page)).drawn).toBe(total - 1);
  expect((await state(page)).selection).toBe(0);
  await expect(page.locator(".viewport .hidden-note")).toContainText("1 hidden");
  await page.mouse.click(middle.x, middle.y);
  await expect.poll(async () => (await state(page)).selection).toBe(1);
  expect((await state(page)).position).not.toEqual(picked.position);
  // Hiding isn't an edit.
  expect((await state(page)).dirty).toBe(false);

  // ⇧H: everything else goes, but the selection.
  await page.keyboard.press("Shift+H");
  await expect.poll(async () => (await shown(page)).drawn).toBe(1);

  // ⌥H, or the note's Show all: everything back.
  await page.keyboard.press("Alt+KeyH");
  await expect.poll(async () => (await shown(page)).drawn).toBe(total);
  await expect(page.locator(".viewport .hidden-note")).toHaveCount(0);

  // The model tree's eye hides and shows one row; the menu's Show All too.
  // By its id: only the rows in sight are in the page, so "the first row" changes as the list scrolls.
  await page.locator(".tree .scroller").evaluate((el) => (el.scrollTop = 0));
  const id = await page.locator(".tree li.part").first().getAttribute("data-id");
  const row = page.locator(`.tree li.part[data-id="${id}"]`);
  await row.hover();
  await row.locator(".eye").click();
  await expect.poll(async () => (await shown(page)).drawn).toBe(total - 1);
  await expect(row).toHaveClass(/hidden/);
  await row.locator(".eye").click();
  await expect.poll(async () => (await shown(page)).drawn).toBe(total);
  await command(page, "select-all");
  await command(page, "hide-selected");
  await expect.poll(async () => (await shown(page)).drawn).toBe(0);
  await page.locator(".viewport .hidden-note").getByRole("button", { name: "Show all" }).click();
  await expect.poll(async () => (await shown(page)).drawn).toBe(total);

  expect(errors).toEqual([]);
});
