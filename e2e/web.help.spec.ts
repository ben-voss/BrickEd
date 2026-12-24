// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test } from "@playwright/test";
import { openModel } from "./helpers.ts";

const SHOTS = process.env.HELP_SHOTS; // a folder to save screenshots of each tab in, when set

test("Help: F1 opens it; its tabs, the keys for either platform, and About", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  // The favicon is the app icon.
  const icon = await page.locator('link[rel="icon"]').getAttribute("href");
  expect((await page.request.get(new URL(icon!, page.url()).href)).headers()["content-type"]).toContain("svg");

  await page.keyboard.press("F1");
  await expect(page.getByRole("dialog", { name: "BrickEd Help" })).toBeVisible();
  const dialog = page.locator("dialog.help"); // named after its tab: About BrickEd on About
  await expect(dialog.getByRole("tabpanel", { name: "Getting Started" })).toContainText("Open a model");
  if (SHOTS) await dialog.screenshot({ path: `${SHOTS}/help-start.png` });

  // Keyboard and Mouse: this platform's keys, the other's, and a filter.
  await dialog.getByRole("tab", { name: "Keyboard and Mouse" }).click();
  const keys = dialog.getByRole("tabpanel", { name: "Keyboard and Mouse" });
  await expect(keys.getByRole("row", { name: /Invert the selection/ })).toBeVisible();
  await keys.getByRole("button", { name: "Windows and Linux" }).click();
  await expect(keys.getByRole("row", { name: /Invert the selection/ }).locator("kbd")).toHaveText("Ctrl+I");
  await expect(keys.getByRole("row", { name: /take out of the selection/ }).locator("kbd")).toHaveText([
    "Shift+Alt-drag",
    "Ctrl+Shift-drag (Linux)",
  ]);
  await keys.getByRole("button", { name: "Mac" }).click();
  await expect(keys.getByRole("row", { name: /Invert the selection/ }).locator("kbd")).toHaveText("⌘I");
  if (SHOTS) await dialog.screenshot({ path: `${SHOTS}/help-keys.png` });
  await keys.getByRole("searchbox", { name: "Find a key or command" }).fill("orbit");
  await expect(keys.getByRole("row")).toHaveCount(2); // Drag; double-click a part
  await keys.getByRole("searchbox").fill("zzz");
  await expect(keys).toContainText("Nothing matches");

  // About: the version and the library.
  await dialog.getByRole("tab", { name: "About" }).click();
  await expect(page.getByRole("dialog", { name: "About BrickEd" })).toBeVisible();
  const about = dialog.getByRole("tabpanel", { name: "About" });
  await expect(about).toContainText(/Version \d+\.\d+\.\d+/);
  await expect(about).toContainText(/\d[\d,]* parts, \d+ colours/);
  await expect(about.getByRole("link", { name: "Claude" })).toHaveAttribute("href", "https://claude.com/claude-code");
  await expect(about.locator("img.icon")).toHaveJSProperty("complete", true);
  expect(await about.locator("img.icon").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  if (SHOTS) await dialog.screenshot({ path: `${SHOTS}/help-about.png` });
  if (SHOTS) {
    await about.evaluate((el) => el.scrollTo(0, el.scrollHeight)); // the end of the tab: the last credit and the notices
    await dialog.screenshot({ path: `${SHOTS}/help-about-end.png` });
  }

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // The menu bar's Help menu opens About straight away.
  await page.getByRole("menuitem", { name: "Help" }).click();
  await page.getByRole("menuitem", { name: "About BrickEd" }).click();
  await expect(page.getByRole("dialog", { name: "About BrickEd" })).toBeVisible();
  expect(errors).toEqual([]);
});
