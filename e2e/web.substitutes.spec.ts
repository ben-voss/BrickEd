// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { chooseCategory, command, openModel } from "./helpers.ts";

// Substitute parts: 3062.dat is "~Moved to 3062b", 31459.dat is "=Duplo Brick 2 x 4", an alias of 3011.
const MODEL = [
  "0 Substitutes",
  "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3062.dat",
  "1 1 60 0 0 1 0 0 0 1 0 0 0 1 31459.dat",
  "1 14 -60 0 0 1 0 0 0 1 0 0 0 1 3001.dat",
  "",
].join("\n");

/** Opens some LDraw text as a file, through File > Open. */
async function openText(page: Page, name: string, text: string) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  await (await chooser).setFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  await expect(
    page.getByRole("tablist", { name: "Documents" }).getByRole("tab", { name: new RegExp(name.replace(".", "\\.")) }),
  ).toBeVisible();
}

/** The open document's text. */
const text = (page: Page) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  page.evaluate(() => (window as any).brickedStore.editor.text as string);

test("a model with moved and alias parts offers to replace them; Model > Replace Substitute Parts does, as one undo step", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  const offer = page.getByRole("alertdialog", { name: "Substitute parts" });

  // Opening it offers; Not Now leaves it as it is.
  await openText(page, "subs.ldr", MODEL);
  await expect(offer).toContainText("This model uses 1 moved and 1 alias parts. Replace them with the parts they stand for?");
  await offer.getByRole("button", { name: "Not Now" }).click();
  await expect(offer).toBeHidden();
  expect(await text(page)).toContain("3062.dat");

  // The Model menu's command replaces them where they are, as drawn.
  await page.getByRole("menubar").getByRole("menuitem", { name: "Model", exact: true }).click();
  await page.getByRole("menu", { name: "Model" }).locator(".item", { hasText: "Replace Substitute Parts" }).click();
  await expect.poll(() => text(page)).toContain("1 4 0 0 0 1 0 0 0 1 0 0 0 1 3062b.dat");
  const replaced = await text(page);
  expect(replaced).toContain("1 1 60 0 0 1 0 0 0 1 0 0 0 1 3011.dat");
  expect(replaced).toContain("1 14 -60 0 0 1 0 0 0 1 0 0 0 1 3001.dat");
  await expect(page.locator(".notice")).toContainText("Replaced 2 moved or alias parts");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  expect(await page.evaluate(() => (window as any).brickedStore.undoLabel)).toBe("Replace Substitute Parts");
  await command(page, "undo");
  await expect.poll(() => text(page)).toBe(MODEL);

  // Opened again, in another tab: the offer's Replace does the same.
  await openText(page, "subs2.ldr", MODEL);
  await offer.getByRole("button", { name: "Replace" }).click();
  await expect(offer).toBeHidden();
  await expect.poll(() => text(page)).toContain("3062b.dat");
  expect(await text(page)).not.toMatch(/\b3062\.dat|31459\.dat/);

  // A model without any isn't offered, and the command says so.
  await openText(page, "plain.ldr", "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n");
  await page.waitForTimeout(500);
  await expect(offer).toBeHidden();
  await command(page, "replace-substitutes");
  await expect(page.locator(".notice")).toContainText("This model uses no moved or alias parts.");
  expect(errors).toEqual([]);
});

test("the Parts panel hides substitute parts until its Substitutes toggle shows them", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const library = page.locator(".library");
  await library.getByRole("radio", { name: "Text" }).click();
  // A moved part is in the Moved category: search them all.
  await chooseCategory(page, "All categories");
  const numbers = () => library.locator(".results .num").allTextContents();
  const toggle = library.getByRole("button", { name: "Substitutes" });

  // Hidden: the moved 3062 and the alias 31459; the parts they stand for show.
  await library.locator("input[type=search]").fill("3062");
  await expect.poll(numbers).toContain("3062b");
  expect(await numbers()).not.toContain("3062");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect.poll(numbers).toContain("3062");
  // Obsolete parts are a toggle of their own: a moved part isn't one of them.
  await toggle.click();
  await library.getByRole("button", { name: "Obsolete" }).click();
  await expect.poll(numbers).toContain("3062b");
  expect(await numbers()).not.toContain("3062");

  await library.locator("input[type=search]").fill("31459");
  await expect.poll(async () => (await numbers()).length).toBe(0);
  await toggle.click();
  await expect.poll(numbers).toContain("31459");
  expect(errors).toEqual([]);
});
