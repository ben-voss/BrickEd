// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";

// The Start page: shown before any document is opened, with recent files and the release notes.

const tabs = (page: Page) => page.getByRole("tablist", { name: "Documents" }).getByRole("tab");
const start = (page: Page) => page.getByTestId("start-page");
const recent = (page: Page) => start(page).getByRole("list", { name: "Recent" });
const notes = (page: Page) => start(page).getByRole("region", { name: /What's new/ });

async function openExample(page: Page, name: string) {
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open Example" }).hover();
  await page.getByRole("menu", { name: "Open Example" }).getByRole("menuitem", { name: "buildinginstructions.js" }).hover();
  await page.getByRole("menu", { name: "buildinginstructions.js" }).getByRole("menuitem", { name }).click();
}

const loaded = (page: Page) =>
  page.waitForFunction(() => {
    const w = window as unknown as { brickedStore?: { editor?: { lastSync?: unknown } } };
    return !document.querySelector(".overlay") && !!w.brickedStore?.editor?.lastSync;
  });

test("the Start page shows first, makes a new model, and comes back from the Help menu", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(tabs(page)).toHaveText(["Start"]);
  await expect(start(page)).toBeVisible();
  await expect(start(page).getByText("The models you open and save will be listed here.")).toBeVisible();
  // The panels that show a model say there is none, and parts can't be dragged out to add.
  await expect(page.locator(".tree")).toContainText("No model is open.");
  await expect(page.locator(".properties")).toContainText("No model is open.");
  for (const panel of ["Info", "Render", "Parts List"]) {
    await page.locator(".dv-tab", { hasText: new RegExp(`^${panel}$`) }).click();
    // The Model Tree's, Properties' and this one's.
    await expect(page.locator("p", { hasText: "No model is open." }).filter({ visible: true })).toHaveCount(3);
  }
  await expect(page.locator(".library .results li").first()).toHaveAttribute("draggable", "false");
  // The toolbar has only New, Open and Settings to offer.
  const enabledTools = page.locator("header.toolbar").locator("button.tool:enabled, .segmented button:enabled");
  await expect(enabledTools).toHaveCount(3);
  for (const name of ["New", "Open", "Settings"]) await expect(page.getByRole("button", { name, exact: true })).toBeEnabled();

  // Nothing to save or edit while it's in front.
  await page.getByRole("menuitem", { name: "File" }).click();
  const item = (label: string) =>
    page
      .getByRole("menu", { name: "File" })
      .locator(".item")
      .filter({ has: page.locator(".label", { hasText: new RegExp(`^${label}$`) }) });
  await expect(item("Save")).toHaveAttribute("aria-disabled", "true");
  await expect(item("Export Image…")).toHaveAttribute("aria-disabled", "true");
  await expect(item("New")).not.toHaveAttribute("aria-disabled", "true");
  await page.getByRole("menuitem", { name: "File" }).click();

  // New Model takes its place.
  await start(page).getByRole("button", { name: "New Model" }).click();
  await expect(tabs(page)).toHaveText(["untitled.ldr"]);
  await expect(start(page)).toHaveCount(0);
  // With a model, they're back.
  await expect(page.locator(".properties")).not.toContainText("No model is open.");
  await expect(page.locator(".library .results li").first()).toHaveAttribute("draggable", "true");
  for (const name of ["Save", "Frame model", "Add 3D view", "Snapping", "Pivot"])
    await expect(page.getByRole("button", { name, exact: true })).toBeEnabled();

  // Help > Start Page opens it again, beside the document; closing it goes back to the document.
  await page.getByRole("menuitem", { name: "Help" }).click();
  await page.getByRole("menuitem", { name: "Start Page" }).click();
  await expect(tabs(page)).toHaveText(["Start", "untitled.ldr"]);
  await expect(tabs(page).nth(0)).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Close Start" }).click();
  await expect(tabs(page)).toHaveText(["untitled.ldr"]);
  await expect(tabs(page).nth(0)).toHaveAttribute("aria-selected", "true");
  expect(errors).toEqual([]);
});

test("recent files are listed, open again, and can be taken off the list", async ({ page }) => {
  await page.goto("/");
  await openExample(page, "pyramid4.ldr");
  await expect(tabs(page)).toHaveText(["pyramid4.ldr"]);
  await loaded(page);

  // A file of the user's own: the browser keeps its contents to open it again.
  const text = "0 Mine\n0 Name: mine.ldr\n1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n1 1 0 -24 0 1 0 0 0 1 0 0 0 1 3001.dat\n";
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  await (await chooser).setFiles({ name: "mine.ldr", mimeType: "text/plain", buffer: Buffer.from(text) });
  await expect(tabs(page)).toHaveText(["pyramid4.ldr", "mine.ldr"]);
  // A file is listed once it has opened: closed while still loading, it wouldn't be.
  await loaded(page);

  // Closing both leaves the Start page, listing them newest first.
  await page.getByRole("button", { name: "Close mine.ldr" }).click();
  await page.getByRole("button", { name: "Close pyramid4.ldr" }).click();
  await expect(tabs(page)).toHaveText(["Start"]);
  await expect(recent(page).getByRole("listitem")).toHaveCount(2);
  await expect(recent(page).getByRole("listitem").nth(0)).toContainText("mine.ldr");
  await expect(recent(page).getByRole("listitem").nth(0)).toContainText("Kept by the browser");
  await expect(recent(page).getByRole("listitem").nth(1)).toContainText("pyramid4.ldr");
  await expect(recent(page).getByRole("listitem").nth(1)).toContainText("Library example");
  // Each with a picture of its main 3D view.
  await expect(recent(page).locator(".thumb img")).toHaveCount(2);

  // The list lasts: after a reload, open the user's file again from it, in place of the Start page.
  await page.reload();
  await recent(page)
    .getByRole("button", { name: /^mine\.ldr/ })
    .click();
  await expect(tabs(page)).toHaveText(["mine.ldr"]);
  await loaded(page);
  expect(await page.evaluate(() => (window as unknown as { brickedStore: { partCount: number } }).brickedStore.partCount)).toBe(2);

  // And the example, from the Start page brought back.
  await page.getByRole("menuitem", { name: "Help" }).click();
  await page.getByRole("menuitem", { name: "Start Page" }).click();
  await recent(page)
    .getByRole("button", { name: /^pyramid4\.ldr/ })
    .click();
  await expect(tabs(page)).toHaveText(["mine.ldr", "pyramid4.ldr"]);
  await loaded(page);

  // Taking them off the list: one, then the rest.
  await page.getByRole("menuitem", { name: "Help" }).click();
  await page.getByRole("menuitem", { name: "Start Page" }).click();
  await expect(recent(page).getByRole("listitem").nth(0)).toContainText("pyramid4.ldr");
  await recent(page).getByRole("button", { name: "Remove pyramid4.ldr from the list" }).click();
  await expect(recent(page).getByRole("listitem")).toHaveCount(1);
  await start(page).getByRole("button", { name: "Clear" }).click();
  await expect(start(page).getByText("The models you open and save will be listed here.")).toBeVisible();
  await page.reload();
  await expect(start(page).getByText("The models you open and save will be listed here.")).toBeVisible();
});

test("the release notes show until told not to, and again for a new version", async ({ page }) => {
  await page.goto("/");
  await expect(notes(page)).toBeVisible();
  await expect(notes(page).getByRole("heading", { level: 2 })).toContainText("What's new in");

  // Ticked, they stay while being read, and are gone next time.
  await notes(page).getByLabel("Don't show these notes again").check();
  await expect(notes(page)).toBeVisible();
  await page.reload();
  await expect(start(page)).toBeVisible();
  await expect(notes(page)).toHaveCount(0);
  // They can still be read.
  await start(page)
    .getByRole("button", { name: /What's new in/ })
    .click();
  await expect(notes(page)).toBeVisible();
  await expect(notes(page).getByLabel("Don't show these notes again")).toBeChecked();

  // Hidden for an older version: this one's show.
  await page.evaluate(() => localStorage.setItem("bricked.start.notesHidden", JSON.stringify("0.0.1")));
  await page.reload();
  await expect(notes(page)).toBeVisible();
  await expect(notes(page).getByLabel("Don't show these notes again")).not.toBeChecked();
});
