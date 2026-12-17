// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel } from "./helpers.ts";

// A tool panel closed from its tab (the ×) comes back from View > Panels, which ticks the open ones.

/** View > Panels, opened: its items by label. */
async function panelsMenu(page: Page) {
  await page.getByRole("menubar").getByRole("menuitem", { name: "View", exact: true }).click();
  const view = page.getByRole("menu", { name: "View", exact: true });
  await view
    .locator(".item")
    .filter({ has: page.locator(".label", { hasText: /^Panels$/ }) })
    .hover();
  const panels = page.getByRole("menu", { name: "Panels", exact: true });
  await expect(panels).toBeVisible();
  return (label: string) => panels.locator(".item").filter({ has: page.locator(".label", { hasText: new RegExp(`^${label}$`) }) });
}
const ticked = async (item: ReturnType<Awaited<ReturnType<typeof panelsMenu>>>) => (await item.locator(".check svg").count()) > 0;
const tab = (page: Page, title: string) => page.locator(".dv-tab").filter({ hasText: new RegExp(`^${title}$`) });

test("a panel closed from its tab comes back from View > Panels", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await expect(tab(page, "Colours")).toHaveCount(1);

  // Every tool panel starts open, so all are ticked.
  let item = await panelsMenu(page);
  for (const label of ["Parts", "Part", "Colours", "Model Tree", "Properties", "Info", "Render", "Parts List"])
    expect(await ticked(item(label)), label).toBe(true);
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);

  // Close Colours from its tab: gone, and no longer ticked.
  await tab(page, "Colours").hover();
  await tab(page, "Colours").locator(".dv-default-tab-action").click();
  await expect(tab(page, "Colours")).toHaveCount(0);
  item = await panelsMenu(page);
  expect(await ticked(item("Colours"))).toBe(false);

  // Put it back: it shows again, under the part preview where it started, and is ticked.
  await item("Colours").click();
  await expect(tab(page, "Colours")).toHaveCount(1);
  await expect(page.getByRole("menu", { name: "View", exact: true })).toHaveCount(0); // choosing closes the menu
  const colours = await tab(page, "Colours").boundingBox();
  const preview = await tab(page, "Part").boundingBox();
  expect(colours!.y).toBeGreaterThan(preview!.y);
  expect(Math.abs(colours!.x - preview!.x)).toBeLessThan(5);
  item = await panelsMenu(page);
  expect(await ticked(item("Colours"))).toBe(true);

  // Choosing a ticked panel closes it.
  await item("Render").click();
  await expect(tab(page, "Render")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("with its neighbours gone too, a panel comes back beside the documents", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  // The whole right-hand column, closed from the tabs.
  for (const title of ["Model Tree", "Properties", "Info", "Render", "Parts List"]) {
    await tab(page, title).hover();
    await tab(page, title).locator(".dv-default-tab-action").click();
    await expect(tab(page, title)).toHaveCount(0);
  }
  const item = await panelsMenu(page);
  await item("Info").click();
  await expect(tab(page, "Info")).toHaveCount(1);
  // At the right of the window, where the column was.
  const info = await tab(page, "Info").boundingBox();
  expect(info!.x).toBeGreaterThan(page.viewportSize()!.width * 0.6);
  expect(errors).toEqual([]);
});
