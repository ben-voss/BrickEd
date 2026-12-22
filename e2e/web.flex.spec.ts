// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel } from "./helpers.ts";

type Point = { clientX: number; clientY: number };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const editor = (page: Page, f: string) => page.evaluate(`((e) => ${f})(window.brickedStore.editor)`) as Promise<any>;

/** The flexible part's PATH_POINT lines. */
const pointLines = (page: Page) =>
  editor(
    page,
    `e.doc.files.find((f) => f.name.includes("-flex-")).lines.filter((l) => l.kind === "raw" && l.text.includes("PATH_POINT")).map((l) => l.text)`,
  );

async function drag(page: Page, from: Point, to: Point) {
  await page.mouse.move(from.clientX, from.clientY);
  await page.mouse.down();
  await page.mouse.move(to.clientX, to.clientY, { steps: 8 });
  await page.mouse.up();
}

test("a dropped pneumatic tube is one part; its path points move and turn with the gizmo, one undo step each", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("14653-f1.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);

  // A path subfile and a reference to it, counted and shown as the library part.
  expect(await editor(page, `e.doc.files.map((f) => f.name)`)).toContain("14653-f1-flex-1.ldr");
  expect(await editor(page, `e.selectionProperties().file`)).toBe("14653-f1.dat");
  const listed = await editor(page, `e.partsList("model").filter((p) => p.part.startsWith("14653") || p.part.startsWith("71533"))`);
  expect(listed.map((p: { part: string; count: number }) => [p.part, p.count])).toEqual([["14653-f1.dat", 1]]);

  // Selected, it shows a handle at each end. Clicking one puts the gizmo on it.
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(0)`)).not.toBeNull();
  const handle = (await editor(page, `e.viewer.pathHandleOnScreen(0)`)) as Point;
  await page.mouse.click(handle.clientX, handle.clientY);
  expect(await editor(page, `e.pathPoint && e.pathPoint.index`)).toBe(0);
  expect(await editor(page, `e.selection.size`)).toBe(1); // the click picked the point, not something else
  const before = await pointLines(page);

  // The x arrow moves the point; the far end stays.
  await drag(
    page,
    await editor(page, `e.viewer.gizmoPointOnScreen(1.2, 0, 0)`),
    await editor(page, `e.viewer.gizmoPointOnScreen(3.5, 0, 0)`),
  );
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  const moved = await pointLines(page);
  expect(moved[0]).not.toBe(before[0]);
  expect(moved[1]).toBe(before[1]);

  // A ring turns it.
  await drag(
    page,
    await editor(page, `e.viewer.gizmoPointOnScreen(0, 0.7071, 0.7071)`),
    await editor(page, `e.viewer.gizmoPointOnScreen(0, -0.7071, 0.7071)`),
  );
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Turn Point");
  expect((await pointLines(page))[0]).not.toBe(moved[0]);

  // Each was one step.
  await editor(page, `e.undo()`);
  expect(await pointLines(page)).toEqual(moved);
  await editor(page, `e.undo()`);
  expect(await pointLines(page)).toEqual(before);

  // Clicking the point again goes back to the whole part.
  await page.mouse.click(handle.clientX, handle.clientY);
  expect(await editor(page, `e.pathPoint`)).toBeNull();
  expect(errors).toEqual([]);
});

test("dragging a tube's end puts it onto the stud under the pointer, coming out of it", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("14653-f1.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  const before = await pointLines(page);

  // Onto the top brick (pyramid4's pink 2 x 2, upright).
  await drag(page, await editor(page, `e.viewer.pathHandleOnScreen(1)`), {
    clientX: box.x + box.width * 0.5,
    clientY: box.y + box.height * 0.33,
  });
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  const after = await pointLines(page);
  expect(after[0]).toBe(before[0]);
  // Arriving straight down into the stud: the point's -Y is down (+Y).
  expect(after[1]).toMatch(/posOri=\S+ \S+ \S+ 1 0 0 0 -1 0 0 0 -1\]/);
  expect(await editor(page, `e.pathPoint && e.pathPoint.index`)).toBe(1); // the gizmo is on it
  expect(errors).toEqual([]);
});
