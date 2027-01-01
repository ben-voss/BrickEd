// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openText } from "./helpers.ts";
import { NESTED } from "./models.ts";

// Editing inside submodels: double-click to enter (recursively), edit, double-click outside to leave.
// NESTED (models.ts): the main model -> Sub A.ldr -> Sub B.ldr (twice).

/** Ids of interest in the open document. */
function ids(page: Page) {
  return page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const doc = (window as any).brickedStore.editor.doc;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const refs = (f: any) => f.lines.filter((l: any) => l.kind === "ref");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const file = (name: string) => doc.files.find((f: any) => f.key === name);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const subA = refs(doc.files[0]).find((r: any) => /sub a/i.test(r.file)).id as number;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const subB = refs(file("sub a.ldr")).find((r: any) => /sub b/i.test(r.file)).id as number;
    return { subA, subB };
  });
}

/**
 * A point on screen (in the main view) where a click picks a copy whose key starts with `prefix`
 * (reference ids joined by "/"), or null.
 */
function pointOn(page: Page, prefix: string) {
  return page.evaluate((prefix) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ed = (window as any).brickedStore.editor;
    const v = ed.viewer;
    const canvas = document.querySelector('.viewport-host[data-view="viewport"] canvas') as HTMLCanvasElement;
    const r = canvas.getBoundingClientRect();
    for (const p of ed.sync.placements) {
      if (!(p.key === prefix || p.key.startsWith(`${prefix}/`))) continue;
      const c = v.boundsOf([p.key]).getCenter(v.camera.position.clone());
      const s = c.set(c.x, -c.y, -c.z).project(v.camera);
      const x = r.left + ((s.x + 1) / 2) * r.width;
      const y = r.top + ((1 - s.y) / 2) * r.height;
      if (x < r.left + 4 || x > r.right - 120 || y < r.top + 40 || y > r.bottom - 4) continue;
      const hit = v.pick(x, y);
      if (hit && (hit.key === prefix || hit.key.startsWith(`${prefix}/`))) return { x, y };
    }
    return null;
  }, prefix);
}

const editorState = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s = (window as any).brickedStore;
    return { context: s.context as number[], selection: s.selection as number[], text: s.editor.text as string };
  });

test("double-click enters submodels, recursively, and edits happen inside them", async ({ page }) => {
  expect(await openText(page, NESTED)).toEqual([]);
  const { subA, subB } = await ids(page);
  const before = (await editorState(page)).text;

  // Into Sub A...
  let at = (await pointOn(page, String(subA)))!;
  expect(at).not.toBeNull();
  await page.mouse.dblclick(at.x, at.y);
  await expect.poll(async () => (await editorState(page)).context).toEqual([subA]);
  await expect(page.locator(".viewport .context").first()).toContainText("Sub A");

  // ...and into one of its Sub B copies.
  at = (await pointOn(page, `${subA}/${subB}`))!;
  expect(at).not.toBeNull();
  await page.mouse.dblclick(at.x, at.y);
  await expect.poll(async () => (await editorState(page)).context).toEqual([subA, subB]);
  await expect(page.locator(".viewport .context").first()).toContainText("Sub B");

  // Select a part of Sub B and raise it: only Sub B.ldr changes.
  await page.mouse.click(at.x, at.y);
  await expect.poll(async () => (await editorState(page)).selection.length).toBe(1);
  await page.keyboard.press("PageUp");
  await expect.poll(async () => (await editorState(page)).text).not.toBe(before);
  const after = (await editorState(page)).text;
  const section = (t: string, name: string) => t.split(/^0 FILE /im).find((s) => s.toLowerCase().startsWith(name)) ?? "";
  expect(section(after, "sub b.ldr")).not.toBe(section(before, "sub b.ldr"));
  for (const other of ["top.ldr", "sub a.ldr", "sub d.ldr"]) expect(section(after, other)).toBe(section(before, other));

  // Double-click outside Sub B (empty space): back to Sub A, with Sub B selected.
  const box = (await page.locator('.viewport-host[data-view="viewport"] canvas').boundingBox())!;
  await page.mouse.dblclick(box.x + 30, box.y + box.height - 30);
  await expect.poll(async () => (await editorState(page)).context).toEqual([subA]);
  expect((await editorState(page)).selection).toEqual([subB]);

  // Esc: nothing selected, then out to the whole model.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await editorState(page)).context).toEqual([]);
  await expect(page.locator(".viewport .context")).toHaveCount(0);

  // Undo works from the main model too: Sub B goes back.
  await page.keyboard.press(process.platform === "darwin" ? "Meta+z" : "Control+z");
  await expect.poll(async () => (await editorState(page)).text).toBe(before);
});

test("the model tree enters submodels too, and the breadcrumb leaves them", async ({ page }) => {
  expect(await openText(page, NESTED)).toEqual([]);
  const { subA } = await ids(page);
  await page.getByRole("button", { name: "Unfold all steps", exact: true }).click();
  await page.locator(".tree li", { hasText: "Sub A" }).first().dblclick();
  await expect.poll(async () => (await editorState(page)).context).toEqual([subA]);
  // Sub A's rows are now the selectable ones, scrolled into view (only the rows in sight are drawn).
  const firstTop = page.locator(".tree li.part:not(.inner)").first();
  await expect(firstTop).toBeInViewport();
  const inSubA = await page.evaluate(
    (id) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const e = (window as any).brickedStore.editor;
      const file = e.doc.files.find((f: { key: string }) => f.key === e.contextFileKey);
      return file.lines.some((l: { kind: string; id: number }) => l.kind === "ref" && l.id === Number(id));
    },
    await firstTop.getAttribute("data-id"),
  );
  expect(inSubA).toBe(true);
  await page.locator(".viewport .context").first().getByRole("button", { name: "Done" }).click();
  await expect.poll(async () => (await editorState(page)).context).toEqual([]);
  expect((await editorState(page)).selection).toEqual([subA]);
});
