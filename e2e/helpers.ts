// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { Page } from "@playwright/test";

/** Opens the web app on a model and waits until it has loaded and drawn. */
export async function openModel(page: Page, model: string, style: "editor" | "realistic" = "editor") {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`/?model=${model}&style=${style}`);
  await page.waitForFunction(
    () => {
      const w = window as unknown as { brickedStore?: { editor?: { lastSync?: unknown } } };
      return !document.querySelector(".overlay") && !!w.brickedStore?.editor?.lastSync;
    },
    null,
    { timeout: 120_000 },
  );
  await page.waitForTimeout(500);
  return errors;
}

/** Opens the web app on a model's text (see models.ts) and waits until it has loaded and drawn. */
export async function openText(page: Page, model: { name: string; text: string }, style: "editor" | "realistic" = "editor") {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`/?style=${style}`);
  await page.waitForFunction(() => !!(window as unknown as { brickedStore?: unknown }).brickedStore);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await page.evaluate((m) => (window as any).brickedStore.openFile({ path: null, name: m.name, text: m.text }), model);
  await page.waitForFunction(
    (name) => {
      const w = window as unknown as { brickedStore?: { editor?: { name?: string; loading?: boolean; lastSync?: unknown } } };
      const e = w.brickedStore?.editor;
      return !document.querySelector(".overlay") && e?.name === name && !e.loading && !!e.lastSync;
    },
    model.name,
    { timeout: 120_000 },
  );
  await page.waitForTimeout(500);
  return errors;
}

/** A snapshot of the editor state, read through the dev-only store handle. */
export function state(page: Page) {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s = (window as any).brickedStore;
    const first = s.editor.selectedRefs()[0];
    return {
      selection: s.selection.length as number,
      dirty: s.dirty as boolean,
      undoLabel: s.undoLabel as string | null,
      placements: s.editor.lastSync?.placements as number,
      position: first ? (first.m.slice(9) as number[]) : null,
      matrix: first ? (first.m.slice(0, 9) as number[]) : null,
      colour: first ? (first.color as number) : null,
    };
  });
}

/** Mean absolute difference (0–255) and count of pixels differing by more than `tolerance`, for two PNGs. */
export async function compareImages(page: Page, a: Buffer, b: Buffer, tolerance = 24) {
  return page.evaluate(
    async ([a64, b64, tol]) => {
      const load = async (s: string) => {
        const img = new Image();
        img.src = `data:image/png;base64,${s}`;
        await img.decode();
        const c = new OffscreenCanvas(img.width, img.height);
        const g = c.getContext("2d")!;
        g.drawImage(img, 0, 0);
        return g.getImageData(0, 0, img.width, img.height).data;
      };
      const [x, y] = await Promise.all([load(a64 as string), load(b64 as string)]);
      let sum = 0,
        over = 0;
      for (let i = 0; i < x.length; i += 4) {
        const d = Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2]));
        sum += d;
        if (d > (tol as number)) over++;
      }
      return { mean: sum / (x.length / 4), over };
    },
    [a.toString("base64"), b.toString("base64"), tolerance] as const,
  );
}

/** Runs a menu command, as the native menu or toolbar would. */
export function command(page: Page, name: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return page.evaluate((c) => (window as any).brickedStore.command(c), name);
}

/** Chooses a category (or "Category/group") in the part library's category dropdown. */
export async function chooseCategory(page: Page, value: string) {
  await page.locator(".library").getByRole("combobox", { name: "Category" }).click();
  await page.getByRole("listbox", { name: "Category" }).locator(`[data-value="${value}"]`).click();
}

/** Shows the parts panel's parts as a grid, a list or text: from its view menu. */
export async function showPartsAs(page: Page, view: "Grid" | "List" | "Text") {
  const library = page.locator(".library");
  await library.getByRole("button", { name: /^Show parts as/ }).click();
  await library.getByRole("radio", { name: view }).click();
}
