// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel, state } from "./helpers.ts";

const inModel = (page: Page) => page.getByRole("group", { name: "Colours in this model" });

/** Selects the main model's first reference in each of these colours (by code); their ids. */
const selectColours = (page: Page, codes: number[]) =>
  page.evaluate((codes) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const refs = e.doc.files[0].lines.filter((l: { kind: string }) => l.kind === "ref") as { id: number; color: number }[];
    const ids = codes.map((c) => refs.find((r) => r.color === c)!.id);
    e.select(ids);
    return ids;
  }, codes);

test("the Colours panel lists the model's colours, follows the selection's colour, and recolours", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  // The model's colours, most used first, each with how many parts have it.
  const counts = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const m = new Map<number, number>();
    for (const x of e.partsList("model") as { color: number; count: number }[]) m.set(x.color, (m.get(x.color) ?? 0) + x.count);
    return [...m].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  });
  expect(counts.length).toBeGreaterThan(1);
  const chips = inModel(page).locator("button");
  await expect(chips).toHaveCount(counts.length);
  await expect(chips.first()).toHaveAttribute("data-code", String(counts[0][0]));
  await expect(chips.first()).toHaveAttribute("aria-label", new RegExp(`: ${counts[0][1]} parts?`));
  // Hovering a square names its colour in a tooltip at once.
  await chips.first().hover();
  await expect(page.getByRole("tooltip")).toHaveText(new RegExp(`\\(${counts[0][0]}\\): ${counts[0][1]} parts?`));
  await page.mouse.move(0, 0);
  await expect(page.getByRole("tooltip")).toHaveCount(0);

  // Selecting a part makes its colour the current one.
  const [a, b] = [counts[0][0], counts[1][0]];
  await selectColours(page, [b]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await expect.poll(() => page.evaluate(() => (window as any).brickedStore.currentColor)).toBe(b);
  await expect(inModel(page).locator(`[data-code="${b}"]`)).toHaveClass(/active/);
  await expect(inModel(page).locator(`[data-code="${b}"]`)).toHaveClass(/selected/);

  // Parts of two colours: both are marked, and the current colour stays.
  await selectColours(page, [a, b]);
  await expect(inModel(page).locator(`[data-code="${a}"]`)).toHaveClass(/selected/);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  expect(await page.evaluate(() => (window as any).brickedStore.currentColor)).toBe(b);

  // Clicking a model colour recolours the selection (one undo step).
  await inModel(page).locator(`[data-code="${a}"]`).click();
  expect((await state(page)).undoLabel).toBe("Change Colour");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await expect.poll(() => page.evaluate(() => (window as any).brickedStore.selectionColors)).toEqual([a]);
  expect(errors).toEqual([]);
});

test("colour chips are whole pixels, so their edges are sharp", async ({ page }) => {
  await openModel(page, "pyramid4");
  const boxes = await page.locator(".chip").evaluateAll((chips) =>
    chips
      .slice(0, 40)
      .map((c) => c.getBoundingClientRect())
      .map((r) => [r.left, r.top, r.width, r.height]),
  );
  expect(boxes.length).toBeGreaterThan(20);
  for (const b of boxes) expect(b.every(Number.isInteger), `chip at ${b}`).toBe(true);
});

test("colours a selected part was never made in are marked, from Rebrickable's data", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  // Select every copy of the first part; its colours by Rebrickable's data, as served.
  const file = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const refs = e.doc.files[0].lines.filter((l: { kind: string }) => l.kind === "ref") as { id: number; file: string }[];
    e.select(refs.filter((r) => r.file === refs[0].file).map((r) => r.id));
    return refs[0].file as string;
  });
  const key = file.replace(/\.dat$/i, "").toLowerCase();
  const made: number[] = (await (await page.request.get("/api/rebrickable/data")).json()).partColours[key];
  expect(made?.length, `Rebrickable knows ${key}`).toBeGreaterThan(0);

  const note = page.getByRole("note");
  await expect(note).toContainText(`Never made in the marked colours: ${key}`);
  const chips = page.locator(".panel .grid .chip");
  await expect(chips.first()).toBeVisible();
  const marks = await chips.evaluateAll((cs) =>
    cs.map((c) => [Number(c.getAttribute("data-code")), c.classList.contains("unmade")] as const),
  );
  for (const [code, unmade] of marks) expect(unmade, `colour ${code}`).toBe(!made.includes(code));
  expect(marks.some(([, u]) => u)).toBe(true);
  // The tooltip says so.
  const unmadeChip = page.locator(".chip.unmade").first();
  await unmadeChip.hover();
  await expect(page.getByRole("tooltip")).toContainText("never made in this colour");

  // Two different parts selected: no marks (whose colours would they be?).
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const refs = e.doc.files[0].lines.filter((l: { kind: string }) => l.kind === "ref") as { id: number; file: string }[];
    const other = refs.find((r) => r.file !== refs[0].file);
    if (other) e.select([refs[0].id, other.id]);
  });
  const twoParts = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    return new Set(e.selectedRefs().map((r: { file: string }) => r.file)).size === 2;
  });
  if (twoParts) {
    await expect(note).toHaveCount(0);
    await expect(page.locator(".chip.unmade")).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});
