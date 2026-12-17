// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel } from "./helpers.ts";

// Copy, cut and paste of parts: the real shortcuts (the page's clipboard events), the toolbar
// (the async clipboard API), where pasted parts land, and inside a submodel.

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const mod = process.platform === "darwin" ? "Meta" : "Control";

const info = (page: Page) =>
  page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s = (window as any).brickedStore;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const refs = s.editor.selectedRefs().map((r: any) => ({ id: r.id, m: r.m.slice(), file: r.file, color: r.color }));
    return {
      placements: s.editor.lastSync?.placements as number,
      refs,
      undoLabel: s.undoLabel as string | null,
      context: s.context as number[],
    };
  });

/** Clicks the middle of the main view until a part is selected. */
async function selectAPart(page: Page) {
  const b = (await page.locator('.viewport-host[data-view="viewport"] canvas').boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await expect.poll(async () => (await info(page)).refs.length).toBe(1);
  return b;
}

test("copy and paste with the keyboard lands the copy under the pointer", async ({ page }) => {
  expect(await openModel(page, "pyramid4")).toEqual([]);
  const b = await selectAPart(page);
  const original = (await info(page)).refs[0];
  const before = (await info(page)).placements;

  await page.keyboard.press(`${mod}+c`);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
    new RegExp(`^1 \\d+ .*${original.file.replace(".", "\\.")}\\n$`, "i"),
  );

  // Over empty ground near the bottom-left of the view: the copy goes there, on the ground plane.
  await page.mouse.move(b.x + b.width * 0.15, b.y + b.height * 0.85);
  await page.keyboard.press(`${mod}+v`);
  await expect.poll(async () => (await info(page)).placements).toBe(before + 1);
  const pasted = (await info(page)).refs;
  expect(pasted).toHaveLength(1); // the copy is selected
  expect(pasted[0].id).not.toBe(original.id);
  expect(pasted[0].file).toBe(original.file);
  expect(pasted[0].color).toBe(original.color);
  expect(pasted[0].m.slice(0, 9)).toEqual(original.m.slice(0, 9)); // same orientation
  expect(pasted[0].m.slice(9)).not.toEqual(original.m.slice(9)); // somewhere else
  expect((await info(page)).undoLabel).toBe("Paste Part");

  // Cut: gone, one undo step brings it back.
  await page.keyboard.press(`${mod}+x`);
  await expect.poll(async () => (await info(page)).placements).toBe(before);
  expect((await info(page)).undoLabel).toBe("Cut");
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(async () => (await info(page)).placements).toBe(before + 1);
});

test("toolbar paste stacks the copy on top of the original", async ({ page }) => {
  expect(await openModel(page, "pyramid4")).toEqual([]);
  await selectAPart(page);
  const original = (await info(page)).refs[0];
  await page.getByRole("button", { name: "Copy", exact: true }).click();
  await page.getByRole("button", { name: "Paste", exact: true }).click();
  await expect.poll(async () => (await info(page)).refs[0]?.id).not.toBe(original.id);
  const pasted = (await info(page)).refs[0];
  expect(pasted.m[9]).toBe(original.m[9]);
  expect(pasted.m[11]).toBe(original.m[11]);
  expect(pasted.m[10]).toBeLessThan(original.m[10]); // higher up (LDraw -Y is up)
});

test("text fields keep their own copy and paste", async ({ page }) => {
  expect(await openModel(page, "pyramid4")).toEqual([]);
  await selectAPart(page);
  const before = (await info(page)).placements;
  await page.evaluate(() => navigator.clipboard.writeText("3001"));
  const search = page.getByPlaceholder("Search parts");
  await search.click();
  await page.keyboard.press(`${mod}+v`);
  await expect(search).toHaveValue("3001");
  expect((await info(page)).placements).toBe(before);
});

test("pasting inside a submodel adds to its file, and never a submodel into itself", async ({ page }) => {
  expect(await openModel(page, "train")).toEqual([]);
  await page.getByRole("button", { name: "Unfold all steps", exact: true }).click();
  // Copy the engine (a submodel), then edit it and paste: it can't go inside itself.
  await page.locator(".tree li", { hasText: "Engine" }).first().click();
  await page.keyboard.press(`${mod}+c`);
  const engineLine = await page.evaluate(() => navigator.clipboard.readText());
  expect(engineLine).toMatch(/engine\.ldr/i);
  await page.locator(".tree li", { hasText: "Engine" }).first().dblclick();
  await expect.poll(async () => (await info(page)).context.length).toBe(1);
  await page.getByRole("button", { name: "Paste", exact: true }).click();
  await expect(page.locator(".viewport .error").first()).toContainText("Nothing to paste");

  // A part of the engine, copied and pasted: Engine.ldr gets one more line.
  const lines = () =>
    page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const doc = (window as any).brickedStore.editor.doc;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return doc.files.find((f: any) => f.key === "engine.ldr").lines.length as number;
    });
  const n = await lines();
  await page.locator(".tree li.part:not(.inner)").first().click();
  await page.keyboard.press(`${mod}+c`);
  await page.getByRole("button", { name: "Paste", exact: true }).click();
  await expect.poll(lines).toBe(n + 1);
});

test("a submodel pasted into another model brings its files, at every depth", async ({ page }) => {
  type Doc = { files: { key: string }[] };
  type Store = { editor: { doc: Doc; lastSync?: { placements: number; missing: string[] } } };
  const files = () =>
    page.evaluate(() => {
      const s = (window as unknown as { brickedStore: Store }).brickedStore;
      return {
        keys: s.editor.doc.files.map((f) => f.key),
        placements: s.editor.lastSync?.placements ?? 0,
        missing: s.editor.lastSync?.missing ?? [],
      };
    });
  // Copy the train's engine (Engine.ldr, with Train Roof.ldr and Train Wheels 2.ldr inside it).
  expect(await openModel(page, "train")).toEqual([]);
  await page.getByRole("button", { name: "Unfold all steps", exact: true }).click();
  await page.locator(".tree li", { hasText: "Engine" }).first().click();
  await page.keyboard.press(`${mod}+c`);
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toMatch(/^0 FILE engine\.ldr$/im);
  expect(text).toMatch(/^0 FILE train roof\.ldr$/im);
  // How many part copies one engine is.
  const enginePlacements = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ed = (window as any).brickedStore.editor;
    const id = [...ed.selection][0];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return ed.sync.placements.filter((p: any) => p.top === id).length as number;
  });

  // Into another model: the engine arrives whole, nothing missing.
  expect(await openModel(page, "pyramid4")).toEqual([]);
  const before = await files();
  await page.getByRole("button", { name: "Paste", exact: true }).click();
  await expect.poll(async () => (await files()).placements).toBe(before.placements + enginePlacements);
  const after = await files();
  expect(after.keys).toEqual(expect.arrayContaining(["engine.ldr", "train roof.ldr", "train wheels 2.ldr"]));
  expect(after.missing).toEqual(before.missing);

  // Again: the files are now this model's own, so no copies of them.
  await page.getByRole("button", { name: "Paste", exact: true }).click();
  await expect.poll(async () => (await files()).placements).toBe(before.placements + 2 * enginePlacements);
  expect((await files()).keys).toEqual(after.keys);

  // Undo both: back to the model as it was, files and all.
  await page.keyboard.press(`${mod}+z`);
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(async () => (await files()).keys).toEqual(before.keys);
  expect((await files()).placements).toBe(before.placements);
});
