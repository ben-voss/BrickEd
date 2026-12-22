// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { openModel } from "./helpers.ts";

type Point = { clientX: number; clientY: number };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const editor = (page: Page, f: string) => page.evaluate(`((e) => ${f})(window.brickedStore.editor)`) as Promise<any>;

/** The flexible part's PATH_POINT lines. */
/** Where a PATH_POINT line puts its point (its posOri), without the handle lengths the automatic curve sets. */
const placeOf = (line: string) => /posOri=([^\]]*)/.exec(line)![1];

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
  expect(placeOf(moved[0])).not.toBe(placeOf(before[0]));
  expect(placeOf(moved[1])).toBe(placeOf(before[1]));

  // A ring turns it.
  await drag(
    page,
    await editor(page, `e.viewer.gizmoPointOnScreen(0, 0.7071, 0.7071)`),
    await editor(page, `e.viewer.gizmoPointOnScreen(0, -0.7071, 0.7071)`),
  );
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Turn Point");
  expect(placeOf((await pointLines(page))[0])).not.toBe(placeOf(moved[0]));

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
  expect(placeOf(after[0])).toBe(placeOf(before[0]));
  // Arriving straight down into the stud: the point's -Y is down (+Y).
  expect(after[1]).toMatch(/posOri=\S+ \S+ \S+ 1 0 0 0 -1 0 0 0 -1\]/);
  expect(await editor(page, `e.pathPoint && e.pathPoint.index`)).toBe(1); // the gizmo is on it
  expect(errors).toEqual([]);
});

test("a hose dragged too far is too short: Properties offers the next length that reaches, one undo step", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("76250.dat", 1, ${box.x + box.width * 0.7}, ${box.y + box.height * 0.75})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  await expect(page.getByTestId("flex-status")).toContainText("Path 80 LDU long; the part is 80 LDU.");
  await expect(page.getByTestId("flex-too-short")).toHaveCount(0);

  await drag(page, await editor(page, `e.viewer.pathHandleOnScreen(1)`), {
    clientX: box.x + box.width * 0.5,
    clientY: box.y + box.height * 0.33,
  });
  await expect(page.getByTestId("flex-too-short")).toBeVisible();
  const use = page.getByTestId("flex-use-longer");
  await expect(use).toHaveText("Use Technic Flex-System Hose 5L (100LDU)");
  await use.click();
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Change Length");
  await expect(page.getByTestId("flex-too-short")).toHaveCount(0);
  await expect(page.getByTestId("flex-status")).toContainText("Path 100 LDU long; the part is 100 LDU.");
  expect(await editor(page, `e.selectionProperties().file`)).toBe("76307.dat");

  await editor(page, `e.undo()`);
  await expect(page.getByTestId("flex-too-short")).toBeVisible();
  expect(await editor(page, `e.selectionProperties().file`)).toBe("76250.dat");
  expect(errors).toEqual([]);
});

test("double-click a selected tube to add a point; Delete takes it away", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("14653-f1.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  const a = (await editor(page, `e.viewer.pathHandleOnScreen(0)`)) as Point;
  const b = (await editor(page, `e.viewer.pathHandleOnScreen(1)`)) as Point;

  // Between its ends (where the straight tube is).
  await page.mouse.dblclick((a.clientX * 2 + b.clientX) / 3, (a.clientY * 2 + b.clientY) / 3);
  await expect.poll(async () => (await pointLines(page)).length).toBe(3);
  expect(await editor(page, `window.brickedStore.undoLabel`)).toBe("Add Point");
  expect(await editor(page, `e.pathPoint && e.pathPoint.index`)).toBe(1);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(2)`)).not.toBeNull();

  // The gizmo is on it: move it (its x arrow, across the tube), and the tube bends through it.
  const middle = placeOf((await pointLines(page))[1]);
  await drag(
    page,
    await editor(page, `e.viewer.gizmoPointOnScreen(1.2, 0, 0)`),
    await editor(page, `e.viewer.gizmoPointOnScreen(3.5, 0, 0)`),
  );
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  expect(placeOf((await pointLines(page))[1])).not.toBe(middle);

  await page.keyboard.press("Delete");
  await expect.poll(async () => (await pointLines(page)).length).toBe(2);
  expect(await editor(page, `window.brickedStore.undoLabel`)).toBe("Delete Point");
  expect(await editor(page, `e.selection.size`)).toBe(1); // the tube is still there, selected
  expect(errors).toEqual([]);
});

test("a pneumatic tube stretched further counts as the shortest standard tube that long", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("14653-f1.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  await expect(page.getByTestId("flex-status")).toContainText(
    "Path 100 LDU long, cut to length: counted as the shortest tube that long (100 LDU).",
  );

  await drag(page, await editor(page, `e.viewer.pathHandleOnScreen(1)`), {
    clientX: box.x + box.width * 0.5,
    clientY: box.y + box.height * 0.33,
  });
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  const { length, part } = await editor(page, `({ length: e.selectionProperties().flex.length, part: e.selectionProperties().file })`);
  expect(length).toBeGreaterThan(100);
  // The shortest standard plain tube (studs long) at least that long, in Properties and the parts list.
  const studs = Math.ceil((length - 0.5) / 20);
  const named = await editor(page, `e.doc.files.find((f) => f.name.includes("-flex-")).lines[0].text`);
  expect(named).toMatch(new RegExp(`Pneumatic Tube\\s+${studs}L$`));
  const listed = await editor(
    page,
    `e.partsList("model").filter((p) => /pneumatic|71533|14653/i.test(p.part) || p.part === ${JSON.stringify(part)})`,
  );
  expect(listed.map((p: { part: string; count: number }) => [p.part, p.count])).toEqual([[part, 1]]);

  // Undone: a 5L again.
  await editor(page, `e.undo()`);
  expect(await editor(page, `e.selectionProperties().file`)).toBe("14653-f1.dat");
  expect(errors).toEqual([]);
});
