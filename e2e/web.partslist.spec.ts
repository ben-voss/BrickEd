// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { command, openText, state } from "./helpers.ts";
import { STEPPED } from "./models.ts";

/** Counts of drawn copies by "part colour", from the scene itself. */
const counted = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const n: Record<string, number> = {};
    for (const p of e.sync.placements as { part: string; color: number }[])
      n[`${p.part} ${p.color}`] = (n[`${p.part} ${p.color}`] ?? 0) + 1;
    return n;
  });

const rows = (page: Page) => page.getByRole("list", { name: "Parts list" }).getByRole("button");

async function download(page: Page, button: string) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: button }).click()]);
  return { name: file.suggestedFilename(), text: await readFile((await file.path())!, "utf8") };
}

test("the parts list counts the model, the selection and the step, selects, and exports", async ({ page }) => {
  const errors = await openText(page, STEPPED);
  await page.getByRole("tab", { name: "Parts List" }).click();

  // Whole model: one row per part and colour, matching what is drawn.
  const expected = await counted(page);
  const total = Object.values(expected).reduce((a, b) => a + b, 0);
  await expect(rows(page)).toHaveCount(Object.keys(expected).length);
  await expect(page.getByTestId("parts-total")).toContainText(`${total.toLocaleString("en-US")} parts`);
  const listed = await rows(page).evaluateAll((bs) =>
    Object.fromEntries(bs.map((b) => [`${b.dataset.part} ${b.dataset.color}`, Number(b.querySelector(".count")!.textContent!.slice(1))])),
  );
  expect(listed).toEqual(expected);

  // Clicking a row selects those parts in the model being edited (rows only in submodels select nothing).
  let selected = 0;
  for (let i = 0; selected === 0; i++) {
    await rows(page).nth(i).click();
    selected = (await state(page)).selection;
  }

  // Selection scope: only what's selected (submodel copies count all their parts).
  const scope = page.getByRole("combobox", { name: "Parts list scope" });
  await scope.selectOption("selection");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first().locator(".count")).toHaveText(`×${selected}`);
  await command(page, "select-none");
  await expect(page.getByText("Nothing selected.")).toBeVisible();

  // Step scope: empty with all steps shown, then the first step's parts.
  await scope.selectOption("step");
  await expect(page.getByText(/All steps are shown/)).toBeVisible();
  await command(page, "step-first");
  await expect.poll(async () => rows(page).count()).toBeGreaterThan(0);
  const stepTotal = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    return e.partsList("step").reduce((n: number, x: { count: number }) => n + x.count, 0);
  });
  expect(stepTotal).toBeLessThan(total);

  // Exports: CSV and a BrickLink Wanted List of the whole model.
  await scope.selectOption("model");
  const csv = await download(page, "Export CSV…");
  expect(csv.name).toBe("stepped parts.csv");
  const lines = csv.text.trimEnd().split("\r\n");
  expect(lines[0]).toBe("Part,Description,Colour,Colour name,Quantity");
  expect(lines).toHaveLength(Object.keys(expected).length + 1);
  expect(lines.slice(1).reduce((n, l) => n + Number(l.split(",").at(-1)), 0)).toBe(total);

  const xml = await download(page, "BrickLink Wanted List…");
  expect(xml.name).toBe("stepped wanted list.xml");
  expect(xml.text).toMatch(/^<INVENTORY>/);
  expect(xml.text.match(/<ITEM>/g)).toHaveLength(Object.keys(expected).length);
  const quantities = [...xml.text.matchAll(/<MINQTY>(\d+)<\/MINQTY>/g)].reduce((n, m) => n + Number(m[1]), 0);
  expect(quantities).toBe(total);

  expect(errors).toEqual([]);
});
