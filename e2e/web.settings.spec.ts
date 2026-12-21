// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test } from "@playwright/test";
import { openModel } from "./helpers.ts";

// The Settings dialog in the browser. Changing the library is tested in Electron
// (electron.settings.spec.ts) with its own settings file: the dev server here may
// be the one you are using, and choosing a library saves it.

test("Settings: renderer and its parameters", async ({ page }) => {
  const errors = await openModel(page, "pyramid4", "realistic");
  const viewer = () =>
    page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const v = (window as any).brickedStore.editor.viewer;
      return { style: v.style as string };
    });

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.locator("dialog.settings[open]");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "Rendering" })).toHaveAttribute("aria-selected", "true");

  await dialog.getByRole("radio", { name: "Editor" }).click();
  expect((await viewer()).style).toBe("editor");
  // Parameters apply at once and show their values.
  const glow = dialog.locator("label", { hasText: "Glow" });
  await glow.locator("input[type=range]").fill("2");
  await expect(glow.locator("output")).toHaveText("2.00");
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem("bricked.view")))!).bloomStrength).toBe(2);
  // The sun's brightness scales the realistic sun (2.4 at 1).
  await dialog.getByRole("radio", { name: "Realistic" }).click();
  await dialog.getByRole("slider", { name: "Sun brightness" }).fill("2");
  await expect(dialog.locator("label", { hasText: "Sun" }).locator("output")).toHaveText("2.00");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  expect(await page.evaluate(() => (window as any).brickedStore.editor.viewer.sun.intensity)).toBeCloseTo(4.8);

  // Cloudiness of transparent plastic.
  await dialog.getByRole("slider", { name: "Cloudiness" }).fill("0.5");
  await expect(dialog.locator("label", { hasText: "Cloudiness" }).locator("output")).toHaveText("0.50");
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem("bricked.view")))!).cloudiness).toBe(0.5);

  // The Render panel shows the same settings.
  // Reset goes back to the defaults (settings.ts): the realistic style.
  await dialog.getByRole("button", { name: "Reset to defaults" }).click();
  expect((await viewer()).style).toBe("realistic");

  // Esc closes it, and doesn't reach the viewport (which would deselect).
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog.settings[open]")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Settings: library tab shows the library in use and refuses folders that aren't libraries", async ({ page }) => {
  await openModel(page, "pyramid4");
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Comma" : "Control+Comma");
  const dialog = page.locator("dialog.settings[open]");
  await dialog.getByRole("tab", { name: "Library" }).click();

  const status = await page.evaluate(() => fetch("/api/library").then((r) => r.json()));
  await expect(dialog.locator(".current .path")).toHaveText(status.path);
  await expect(dialog.locator(".current")).toContainText(/[\d,]+ parts · \d+ colours/);

  const input = dialog.getByLabel("Library folder");
  await input.fill("/no/such/folder");
  await dialog.getByRole("button", { name: "Use this library" }).click();
  await expect(dialog.locator("p.error")).toContainText("doesn't exist");
  // Nothing changed.
  expect(await page.evaluate(() => fetch("/api/library").then((r) => r.json()))).toEqual(status);
});

test("Settings: Rebrickable data shows what's in use and refuses a file that isn't Rebrickable's", async ({ page }) => {
  const errors = await openModel(page, "pyramid4", "editor");
  const before = await page.evaluate(() => fetch("/api/rebrickable").then((r) => r.json()));
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.locator("dialog.settings[open]");
  await dialog.getByRole("tab", { name: "Library" }).click();
  const current = dialog.locator(".current-data");
  await expect(current.locator(".path")).toHaveText(before.path);
  await expect(current).toContainText(/made .+ · [\d,]+ parts/);

  // A file that doesn't exist is refused, and nothing changes (nothing is saved either).
  const input = dialog.getByLabel("Rebrickable data file");
  await input.fill("/no/such/all_downloads.zip");
  await dialog.getByRole("button", { name: "Use this data" }).click();
  await expect(dialog.getByRole("status")).toContainText("doesn't exist");
  const after = await page.evaluate(() => fetch("/api/rebrickable").then((r) => r.json()));
  expect(after).toMatchObject({ path: before.path, saved: before.saved, generation: before.generation });
  await page.keyboard.press("Escape");
  expect(errors).toEqual([]);
});
