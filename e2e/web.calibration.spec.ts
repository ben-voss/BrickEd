// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel } from "./helpers.ts";

// Choose Settings for This Computer (calibration/), its first-run offer, and the Resolution setting.

const saved = (page: Page, key: string) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null"), key);

async function openRendering(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.locator("dialog.settings[open]");
  await dialog.getByRole("tab", { name: "Rendering" }).click();
  await expect(dialog.getByRole("tab", { name: "Rendering" })).toHaveAttribute("aria-selected", "true");
  return dialog;
}

test("Choose Settings for This Computer times a test scene, puts in what it chose, and Undo puts them back", async ({ page }) => {
  test.setTimeout(240_000);
  // 4× multisampling with FXAA: no rung of the ladder has both, so something changes.
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("seeded")) {
      localStorage.setItem("bricked.view", JSON.stringify({ gbufferSamples: 4, fxaa: true }));
      sessionStorage.setItem("seeded", "1");
    }
  });
  const errors = await openModel(page, "pyramid4", "realistic");
  const before = await saved(page, "bricked.view");
  expect(before.gbufferSamples).toBe(4);
  const settings = await openRendering(page);
  await settings.getByRole("button", { name: "Choose Settings for This Computer…" }).click();

  const dialog = page.locator("dialog.calibration[open]");
  await expect(dialog.getByRole("heading", { name: "Choosing Render Settings…" })).toBeVisible();
  // The test scene is drawn in a view of its own while it is timed.
  await expect(dialog.locator(".stage .viewport-host")).toHaveCount(1, { timeout: 60_000 });
  await expect(dialog.getByRole("progressbar")).toBeVisible();

  await expect(dialog.getByRole("heading", { name: "Render Settings Chosen" })).toBeVisible({ timeout: 200_000 });
  const changes = dialog.getByRole("list", { name: "Changes" }).getByRole("listitem");
  expect(await changes.count()).toBeGreaterThan(0);
  await expect(dialog).toContainText(/about \d+ frames a second/);
  const after = await saved(page, "bricked.view");
  expect(after.gbufferSamples === 4 && after.fxaa).toBe(false);
  // The style and the look are as they were.
  expect(after).toMatchObject({ style: "realistic", cloudiness: 0.2, sunBrightness: 1.5, ground: null, depthOfField: true });
  const record = await saved(page, "bricked.render.calibration");
  expect(record.asked).toBe(true);
  expect(Number.isNaN(Date.parse(record.at))).toBe(false);
  // The test scene's view is gone, and the window draws at the chosen resolution.
  await expect(page.locator(".stage")).toHaveCount(0);
  const ratio = await page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => (window as any).brickedStore.editor.viewer.renderer.getPixelRatio() as number,
  );
  expect(ratio).toBe(Math.min(await page.evaluate(() => devicePixelRatio), after.maxPixelRatio));

  await dialog.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator("dialog.calibration[open]")).toHaveCount(0);
  // As they were (the settings it chose, back), the rest as they are.
  const undone = await saved(page, "bricked.view");
  expect(undone).toMatchObject({ gbufferSamples: 4, fxaa: true, maxPixelRatio: 2, style: "realistic", cloudiness: 0.2 });
  // The Settings dialog says when it last chose.
  await expect(settings).toContainText("Last chosen");
  expect(errors).toEqual([]);
});

test("Choosing settings can be cancelled: nothing changes", async ({ page }) => {
  const errors = await openModel(page, "pyramid4", "editor");
  const before = await saved(page, "bricked.view");
  const settings = await openRendering(page);
  await settings.getByRole("button", { name: "Choose Settings for This Computer…" }).click();
  const dialog = page.locator("dialog.calibration[open]");
  await expect(dialog.locator(".stage .viewport-host")).toHaveCount(1, { timeout: 60_000 });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator("dialog.calibration[open]")).toHaveCount(0, { timeout: 60_000 });
  expect(await saved(page, "bricked.view")).toEqual(before);
  await expect(page.locator(".stage")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("the first time, it offers to choose settings, and asks only once", async ({ page }) => {
  // (Under test automation it is only offered when asked for: ?calibrate=offer.)
  await page.goto("/?calibrate=offer");
  const dialog = page.locator("dialog.calibration[open]");
  await expect(dialog.getByRole("heading", { name: "Choose Render Settings?" })).toBeVisible({ timeout: 60_000 });
  await dialog.getByRole("button", { name: "Not Now" }).click();
  await expect(page.locator("dialog.calibration[open]")).toHaveCount(0);
  expect((await saved(page, "bricked.render.calibration")).asked).toBe(true);

  await page.reload();
  await expect(page.getByTestId("start-page")).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(2000);
  await expect(page.locator("dialog.calibration[open]")).toHaveCount(0);
});

test.describe("on a 2× display", () => {
  test.use({ deviceScaleFactor: 2 });

  test("Resolution caps the pixels drawn", async ({ page }) => {
    const errors = await openModel(page, "pyramid4", "editor");
    const sizes = () =>
      page.evaluate(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const v = (window as any).brickedStore.editor.viewer;
        const view = v.activeView;
        return { ratio: v.renderer.getPixelRatio() as number, width: view.width as number, pixelWidth: view.pixelWidth as number };
      });
    expect((await sizes()).ratio).toBe(2);
    const settings = await openRendering(page);
    await settings.getByRole("combobox", { name: "Resolution" }).selectOption("1");
    await expect.poll(async () => (await sizes()).ratio).toBe(1);
    const s = await sizes();
    expect(s.pixelWidth).toBe(s.width);
    expect((await saved(page, "bricked.view")).maxPixelRatio).toBe(1);
    await settings.getByRole("combobox", { name: "Resolution" }).selectOption("1.5");
    await expect.poll(async () => (await sizes()).ratio).toBe(1.5);
    expect((await sizes()).pixelWidth).toBe(Math.round(s.width * 1.5));
    expect(errors).toEqual([]);
  });
});
