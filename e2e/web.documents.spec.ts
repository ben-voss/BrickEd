// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel } from "./helpers.ts";

// Documents in tabs, each with its own 3D views, and moving views by their names.

const tabs = (page: Page) => page.getByRole("tablist", { name: "Documents" }).getByRole("tab");
/** The document in front's view slots. */
const shown = (page: Page) => page.locator(".documents .body:visible");
const slot = (page: Page, id: string) => shown(page).locator(`[data-slot="${id}"]`);

/** A part added through the store (as a paste would), so the document has unsaved changes. */
const addPart = (page: Page) =>
  page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).brickedStore.editor.paste("1 4 0 0 0 1 0 0 0 1 0 0 0 1 3005.dat\n", null),
  );

const title = (page: Page) => page.evaluate(() => (window as unknown as { brickedStore: { title: string } }).brickedStore.title);

test("each document has a tab, with its own views and layout", async ({ page }) => {
  expect(await openModel(page, "pyramid4")).toEqual([]);
  await expect(tabs(page)).toHaveText(["pyramid4.ldr"]);

  // A new document opens in a second tab, in front.
  await page.getByRole("button", { name: "New document" }).click();
  await expect(tabs(page)).toHaveText(["pyramid4.ldr", "untitled.ldr"]);
  await expect(tabs(page).nth(1)).toHaveAttribute("aria-selected", "true");
  expect(await title(page)).toBe("untitled.ldr");

  // Its layout is its own: Top + Side here leaves pyramid4 with one view.
  await page.getByRole("radio", { name: "Top and side views" }).click();
  await expect(shown(page).locator(".viewport-host")).toHaveCount(3);
  await tabs(page).nth(0).click();
  expect(await title(page)).toBe("pyramid4.ldr");
  await expect(shown(page).locator(".viewport-host")).toHaveCount(1);
  await expect(page.getByRole("radio", { name: "Single view" })).toHaveAttribute("aria-checked", "true");
  // pyramid4's view is drawn (it was hidden while the other tab was in front).
  const pic = await shown(page).locator("canvas").first().screenshot();
  expect(pic.length).toBeGreaterThan(5000);

  // Unsaved changes show on the tab; closing it asks first.
  await tabs(page).nth(1).click();
  await addPart(page);
  await expect(tabs(page).nth(1).locator(".dot")).toHaveCount(1);
  page.once("dialog", (d) => void d.dismiss());
  await page.getByRole("button", { name: "Close untitled.ldr" }).click();
  await expect(tabs(page)).toHaveCount(2); // kept
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Close untitled.ldr" }).click();
  await expect(tabs(page)).toHaveText(["pyramid4.ldr"]);
  expect(await title(page)).toBe("pyramid4.ldr");

  // Closing the last one leaves the Start page; closing that, a new, empty document.
  await page.getByRole("button", { name: "Close pyramid4.ldr" }).click();
  await expect(tabs(page)).toHaveText(["Start"]);
  await page.getByRole("button", { name: "Close Start" }).click();
  await expect(tabs(page)).toHaveText(["untitled.ldr"]);
});

test("opening a file replaces the Start page or an untouched new document, and otherwise gets a tab", async ({ page }) => {
  await page.goto("/");
  await expect(tabs(page)).toHaveText(["Start"]);
  const openExample = async (name: string) => {
    await page.getByRole("menuitem", { name: "File" }).click();
    await page.getByRole("menuitem", { name: "Open Example" }).hover();
    await page.getByRole("menu", { name: "Open Example" }).getByRole("menuitem", { name: "Library" }).hover();
    await page.getByRole("menu", { name: "Library" }).getByRole("menuitem", { name }).click();
  };
  await openExample("plate.ldr");
  await expect(tabs(page)).toHaveText(["plate.ldr"]);
  await openExample("duck.ldr");
  await expect(tabs(page)).toHaveText(["plate.ldr", "duck.ldr"]);
});

test("a view moves by dragging its name: beside another view, or swapping with it", async ({ page }) => {
  expect(await openModel(page, "pyramid4")).toEqual([]);
  // One view: its name is no handle, and it can't be closed.
  await slot(page, "viewport").getByRole("button", { name: "3D View options" }).click();
  await expect(page.getByRole("menuitem", { name: "Close view" })).toBeDisabled();
  await page.mouse.click(5, 5); // closes the menu

  await page.getByRole("radio", { name: "Top and side views" }).click();
  await expect(shown(page).locator(".viewport-host")).toHaveCount(3);
  const box = async (id: string) => (await slot(page, id).boundingBox())!;
  const drag = async (id: string, to: { x: number; y: number }) => {
    const name = (await slot(page, id).locator(".name").boundingBox())!;
    await page.mouse.move(name.x + name.width / 2, name.y + name.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x - 20, to.y - 20, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 4 });
    await expect(page.locator(".drop")).toBeVisible();
    await page.mouse.up();
    await expect(page.locator(".drop")).toHaveCount(0);
  };

  // Side, onto the 3D view's left edge: it goes to the left of the 3D view.
  let main = await box("viewport");
  await drag("view-side", { x: main.x + 15, y: main.y + main.height / 2 });
  main = await box("viewport");
  let side = await box("view-side");
  expect(side.x + side.width).toBeLessThanOrEqual(main.x + 2);
  expect(side.height).toBeGreaterThan(main.height * 0.9); // beside it, full height

  // Top, onto the middle of the 3D view: they swap places (and sizes).
  const top = await box("view-top");
  await drag("view-top", { x: main.x + main.width / 2, y: main.y + main.height / 2 });
  const swappedTop = await box("view-top");
  const swappedMain = await box("viewport");
  expect(swappedTop).toEqual(main);
  expect(swappedMain).toEqual(top);
  // The views kept their cameras: the top view still looks down.
  const dirs = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const views: Map<string, any> = (window as any).brickedStore.editor.viewer.views;
    return Object.fromEntries([...views].map(([id, v]) => [id, v.direction().toArray() as number[]]));
  });
  expect(dirs["view-top"][1]).toBeGreaterThan(0.99);

  // Esc while dragging leaves things as they were.
  side = await box("view-side");
  const name = (await slot(page, "view-side").locator(".name").boundingBox())!;
  await page.mouse.move(name.x + 5, name.y + 5);
  await page.mouse.down();
  await page.mouse.move(swappedTop.x + swappedTop.width / 2, swappedTop.y + 20, { steps: 5 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await box("view-side")).toEqual(side);

  // The arrangement is the preset's: switching away and back finds it so.
  await page.getByRole("radio", { name: "Single view" }).click();
  await expect(shown(page).locator(".viewport-host")).toHaveCount(1);
  await page.getByRole("radio", { name: "Top and side views" }).click();
  await expect(shown(page).locator(".viewport-host")).toHaveCount(3);
  expect(await box("view-top")).toEqual(swappedTop);
});

test("a view's menu splits it, turns it, and closes it", async ({ page }) => {
  expect(await openModel(page, "pyramid4")).toEqual([]);
  const main = slot(page, "viewport");
  await main.getByRole("button", { name: "3D View options" }).click();
  await page.getByRole("menuitem", { name: "Split below" }).click();
  await expect(shown(page).locator(".viewport-host")).toHaveCount(2);
  const a = (await main.boundingBox())!;
  const b = (await slot(page, "view-2").boundingBox())!;
  expect(b.y).toBeGreaterThanOrEqual(a.y + a.height - 2); // below it
  await expect(slot(page, "view-2").locator(".name")).toHaveText("3D View 2");

  await slot(page, "view-2").getByRole("button", { name: "3D View 2 options" }).click();
  await page.getByRole("menuitem", { name: "Front" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const v = (window as any).brickedStore.editor.viewer.views.get("view-2");
        return v.direction().z as number;
      }),
    )
    .toBeGreaterThan(0.99); // looking from the front (LDraw -Z is three.js +Z)

  await slot(page, "view-2").getByRole("button", { name: "3D View 2 options" }).click();
  await page.getByRole("menuitem", { name: "Close view" }).click();
  await expect(shown(page).locator(".viewport-host")).toHaveCount(1);
  expect(await page.evaluate(() => (window as unknown as { brickedStore: { viewCount: number } }).brickedStore.viewCount)).toBe(1);
});
