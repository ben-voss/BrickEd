// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { command, openText } from "./helpers.ts";

// A submodel placed turned 45° about X, its one brick turned back 45° inside it (as Studio writes them): square in the model.
const S = 0.707107;
const MODEL = {
  name: "angled.ldr",
  text: [
    "0 FILE angled.ldr",
    `1 16 0 0 0 1 0 0 0 ${S} -${S} 0 ${S} ${S} panel.ldr`,
    "0 NOFILE",
    "0 FILE panel.ldr",
    `1 4 0 0 0 1 0 0 0 ${S} ${S} 0 -${S} ${S} 3001.dat`,
    "0 NOFILE",
    "",
  ].join("\n"),
};

const text = (page: Page) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  page.evaluate(() => (window as any).brickedStore.editor.text as string);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const undoLabel = (page: Page) => page.evaluate(() => (window as any).brickedStore.undoLabel as string);

test("a model with a submodel at an angle, its parts turned back, offers to straighten it: one undo step", async ({ page }) => {
  const errors = await openText(page, MODEL);
  const offer = page.getByRole("alertdialog", { name: "Straighten rotations" });

  // Offered; Not Now leaves it as it is.
  await expect(offer).toContainText("A submodel is placed at an angle");
  await expect(offer).toContainText("panel.ldr");
  await offer.getByRole("button", { name: "Not Now" }).click();
  await expect(offer).toBeHidden();
  expect(await text(page)).toBe(MODEL.text);

  // The Model menu's command straightens it: the copy and its brick square.
  await page.getByRole("menubar").getByRole("menuitem", { name: "Model", exact: true }).click();
  await page.getByRole("menu", { name: "Model" }).locator(".item", { hasText: "Straighten Rotations" }).click();
  await expect.poll(() => text(page)).toContain("1 16 0 0 0 1 0 0 0 1 0 0 0 1 panel.ldr");
  expect(await text(page)).toContain("1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat");
  await expect(page.locator(".notice")).toContainText("Straightened the rotations in 1 submodel");
  expect(await undoLabel(page)).toBe("Straighten Rotations");
  await command(page, "undo");
  await expect.poll(() => text(page)).toBe(MODEL.text);

  // Nothing left to straighten once it is: the command says so.
  await command(page, "redo");
  await command(page, "straighten-rotations");
  await expect(page.locator(".notice")).toContainText("as straight as they can be");

  // Opened again: the offer's Straighten does it.
  await page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (m) => (window as any).brickedStore.openFile({ path: null, name: "angled 2.ldr", text: m.text }),
    MODEL,
  );
  await offer.getByRole("button", { name: "Straighten" }).click();
  await expect(offer).toBeHidden();
  await expect.poll(() => text(page)).toContain("1 16 0 0 0 1 0 0 0 1 0 0 0 1 panel.ldr");

  // A model with nothing to straighten isn't offered.
  await page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => (window as any).brickedStore.openFile({ path: null, name: "plain.ldr", text: "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n" }),
  );
  await page.waitForTimeout(500);
  await expect(offer).toBeHidden();
  expect(errors).toEqual([]);
});
