// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel } from "./helpers.ts";

// The menu bar greys out the commands that have nothing to act on (Electron's native menu follows the same
// state: see electron.menu.spec.ts).

/** Opens a menu of the menu bar; its items by label. */
async function openMenu(page: Page, name: string) {
  // Clicking a title opens its menu; with one open, hovering another switches to it (a click would then close
  // it again). Not Escape between menus: that would clear the selection.
  const bar = page.getByRole("menubar");
  const title = bar.getByRole("menuitem", { name, exact: true });
  if (await bar.locator('[aria-expanded="true"]').count()) await title.hover();
  else await title.click();
  await expect(title).toHaveAttribute("aria-expanded", "true");
  const menu = page.getByRole("menu", { name, exact: true });
  return (label: string) => menu.locator(".item").filter({ has: page.locator(".label", { hasText: new RegExp(`^${label}$`) }) });
}
const enabled = async (item: ReturnType<Awaited<ReturnType<typeof openMenu>>>) => (await item.getAttribute("aria-disabled")) !== "true";

test("menu items with nothing to act on are disabled", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");

  // Nothing selected, nothing to undo: those wait for a selection.
  let edit = await openMenu(page, "Edit");
  for (const label of ["Undo", "Cut", "Copy", "Delete", "Select None", "Select Same Colour", "Clear Pivot Point"])
    expect(await enabled(edit(label)), label).toBe(false);
  for (const label of ["Paste", "Select All", "Invert Selection"]) expect(await enabled(edit(label)), label).toBe(true);
  let view = await openMenu(page, "View");
  for (const label of ["Frame Selection", "Hide Selected", "Hide Others", "Show All"])
    expect(await enabled(view(label)), label).toBe(false);
  expect(await enabled(view("Frame Model"))).toBe(true);
  const model = await openMenu(page, "Model");
  expect(await enabled(model("Move Selection to New Submodel"))).toBe(false);
  expect(await enabled(model("Inline Submodel"))).toBe(false);

  // Select All: now the selection's commands can act, and Select All has nothing left to add.
  edit = await openMenu(page, "Edit");
  await edit("Select All").click();
  edit = await openMenu(page, "Edit");
  for (const label of ["Cut", "Copy", "Delete", "Select None", "Select Same Colour"]) expect(await enabled(edit(label)), label).toBe(true);
  expect(await enabled(edit("Select All"))).toBe(false);

  // Hide them: Show All has something to show.
  view = await openMenu(page, "View");
  await view("Hide Selected").click();
  view = await openMenu(page, "View");
  expect(await enabled(view("Show All"))).toBe(true);
  expect(errors).toEqual([]);
});
