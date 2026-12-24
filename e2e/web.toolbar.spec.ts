// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test } from "@playwright/test";
import { openModel, state } from "./helpers.ts";

test("File > Open Example opens a library model", async ({ page }) => {
  expect(await openModel(page, "pyramid4")).toEqual([]);
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open Example" }).hover();
  await page.getByRole("menu", { name: "Open Example" }).getByRole("menuitem", { name: "buildinginstructions.js" }).hover();
  await page.getByRole("menu", { name: "buildinginstructions.js" }).getByRole("menuitem", { name: "chrome.ldr" }).click();
  await expect(page.getByRole("menu")).toHaveCount(0); // closed
  // In a tab of its own: the open model has one.
  const tabs = page.getByRole("tablist", { name: "Documents" }).getByRole("tab");
  await expect(tabs).toHaveText(["pyramid4.ldr", "chrome.ldr"]);
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
});

test("toolbar buttons act on the selection, and are disabled without one", async ({ page }) => {
  expect(await openModel(page, "pyramid4")).toEqual([]);
  const turn = page.getByRole("button", { name: "Turn", exact: true });
  await expect(turn).toBeDisabled();
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();

  const c = (await page.locator('.viewport-host[data-view="viewport"] canvas').boundingBox())!;
  await page.mouse.click(c.x + c.width / 2, c.y + c.height / 2);
  await expect(turn).toBeEnabled();
  const before = await state(page);
  await turn.click();
  expect((await state(page)).matrix).not.toEqual(before.matrix);
  await page.getByRole("button", { name: "Raise" }).click();
  expect((await state(page)).position![1]).toBeLessThan(before.position![1]); // LDraw -Y is up

  // Undo twice from the keyboard (the browser build's ⌘Z / Ctrl+Z), back where it was.
  const mod = process.platform === "darwin" ? "Meta" : "Control";
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  const after = await state(page);
  expect(after.matrix).toEqual(before.matrix);
  expect(after.position).toEqual(before.position);

  await page.getByRole("radio", { name: "Plate" }).click();
  expect(await page.evaluate(() => (window as unknown as { brickedStore: { gridName: string } }).brickedStore.gridName)).toBe("medium");
  await page.getByRole("radio", { name: "Realistic" }).click();
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem("bricked.view")))!).style).toBe("realistic");
});
