// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { chooseCategory, openModel } from "./helpers.ts";

type Point = { clientX: number; clientY: number };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const editor = (page: Page, f: string) => page.evaluate(`((e) => ${f})(window.brickedStore.editor)`) as Promise<any>;

/** Where a PATH_POINT line puts its point (its posOri), without the handle lengths the automatic curve sets. */
const placeOf = (line: string) => /posOri=([^\]]*)/.exec(line)![1];

/** The flexible part's PATH_POINT lines. */
const pointLines = (page: Page) =>
  editor(
    page,
    `e.doc.files.find((f) => f.name.includes("-flex-")).lines.filter((l) => l.kind === "raw" && l.text.includes("PATH_POINT")).map((l) => l.text)`,
  );

/** Whether the page has opened what it was given (its overlay gone) and drawn it. (A function, not a string: the page's CSP refuses eval.) */
const synced = () => {
  const w = window as unknown as { brickedStore?: { editor?: { lastSync?: unknown } } };
  return !document.querySelector(".overlay") && !!w.brickedStore?.editor?.lastSync;
};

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
  // Arriving straight down into the stud: the point's -Y is down (+Y). (Its roll is the twist's: a stud is round.)
  expect(after[1]).toMatch(/posOri=\S+ \S+ \S+ \S+ 0 \S+ 0 -1 0 \S+ 0 \S+\]/);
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

test("a pre-curved Flex-System hose (Curved R30) is flexible, laid out as the library part is; its end dragged on, still 140 LDU (within its margin)", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("76289-f1.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.75})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  expect(await editor(page, `e.selectionProperties().flex.kind.family`)).toBe("flexSystem");
  await expect(page.getByTestId("flex-status")).toContainText("Path 140 LDU long; the part is 140 LDU.");
  // Its ends where the library part has them: 60 LDU apart along X, side by side.
  const ends = (await editor(
    page,
    `e.doc.files.find((f) => f.name === "76289-f1-flex-1.ldr").lines.filter((l) => l.kind === "ref" && l.file === "u9053.dat").map((l) => [l.m[9], l.m[10], l.m[11]])`,
  )) as number[][];
  expect(ends.map((p) => p.map((v) => Math.round(v * 1000) / 1000 + 0))).toEqual([
    [-30, 0, 0],
    [30, 0, 0],
  ]);
  await drag(page, await editor(page, `e.viewer.pathHandleOnScreen(1)`), {
    clientX: box.x + box.width * 0.35,
    clientY: box.y + box.height * 0.65,
  });
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  // (Within its length's margin, 2%: as a straight hose.)
  await expect(page.getByTestId("flex-status")).toContainText("the part is 140 LDU.");
  await expect(page.getByTestId("flex-too-short")).toHaveCount(0);
  const length = (await editor(page, `e.selectionProperties().flex.length`)) as number;
  expect(Math.abs(length - 140)).toBeLessThanOrEqual(140 * 0.02);
  expect(await editor(page, `e.selectionProperties().file`)).toBe("76289-f1.dat");
  expect(errors).toEqual([]);
});

for (const [part, what, length, middle] of [
  ["72892.dat", "the flexible axle 26 (its middle one long cylinder in a subpart)", 360, "4-4cyli.dat"],
  ["6955.dat", "the wavy cable with bars (its middle drawn plainly)", 144, "6955k02.dat"],
] as const)
  test(`${what} is flexible when dropped, as long as the library part's middle`, async ({ page }) => {
    const errors = await openModel(page, "pyramid4");
    const box = (await page.locator(".viewport canvas").boundingBox())!;
    await editor(page, `e.addPartAt("${part}", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.75})`);
    await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
    expect(await editor(page, `e.selectionProperties().flex.kind.family`)).toBe(`links:${middle}`);
    expect(await editor(page, `e.selectionProperties().file`)).toBe(part);
    expect(Math.round((await editor(page, `e.selectionProperties().flex.length`)) as number)).toBe(length);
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

test("a tube dragged in from the Parts panel and shaped survives undo, redo, saving and opening again", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;

  // From the Parts panel, as the user does it.
  await chooseCategory(page, "All categories");
  await page.locator(".library input[type=search]").fill("14653-f1");
  const item = page.locator(".results li", { has: page.locator(".num", { hasText: /^14653-f1$/i }) });
  await expect(item).toBeVisible();
  await item.dragTo(page.locator(".viewport canvas").first(), { targetPosition: { x: box.width * 0.3, y: box.height * 0.6 } });
  await expect.poll(() => editor(page, `e.doc.files.map((f) => f.name)`)).toContain("14653-f1-flex-1.ldr");
  expect(await editor(page, `window.brickedStore.undoLabel`)).toBe("Add Part");
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();

  // Its end onto the top brick's stud.
  await drag(page, await editor(page, `e.viewer.pathHandleOnScreen(1)`), {
    clientX: box.x + box.width * 0.5,
    clientY: box.y + box.height * 0.33,
  });
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  const shaped = await pointLines(page);
  const counted = await editor(page, `e.selectionProperties().file`);

  // Undo and redo.
  await editor(page, `e.undo()`);
  expect(await pointLines(page)).not.toEqual(shaped);
  await editor(page, `e.redo()`);
  expect(await pointLines(page)).toEqual(shaped);
  expect(await editor(page, `e.selectionProperties().file`)).toBe(counted);

  // Saved: the path subfile in LDCad's layout, then its generated parts; the model refers to it.
  const text: string = await editor(page, `e.text`);
  expect(text).toContain("0 FILE 14653-f1-flex-1.ldr");
  expect(text).toMatch(/^1 4 .* 14653-f1-flex-1\.ldr\s*$/m);
  expect(text).toMatch(/0 !LDCAD CONTENT \[type=path\]/);
  for (const line of shaped) expect(text).toContain(line);
  expect(text).toMatch(/0 !LDCAD PATH_LENGTH .*\[partName=/);
  expect(text).toMatch(/0 !LDCAD GENERATED \[generator=BrickEd\]/);
  expect(text).toMatch(/^1 16 .* 71533k03\.dat\s*$/m);

  // Opened again (File > Open): the same text, the same shape, counted once as the same tube.
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  await (await chooser).setFiles({ name: "flex.mpd", mimeType: "text/plain", buffer: Buffer.from(text) });
  await expect(page.getByRole("tablist", { name: "Documents" }).getByRole("tab", { name: /flex\.mpd/ })).toBeVisible();
  await expect.poll(() => editor(page, `e.name`)).toBe("flex.mpd");
  expect(await editor(page, `e.text`)).toBe(text);
  expect(await pointLines(page)).toEqual(shaped);
  // (Counted from what is drawn: once it has loaded.)
  await expect
    .poll(async () =>
      (await editor(page, `e.partsList("model").filter((p) => /14653|71533|-f1|-f2/i.test(p.part))`)).map(
        (p: { part: string; count: number }) => [p.part, p.count],
      ),
    )
    .toEqual([[counted, 1]]);

  // Still a flexible part: select it, and its handles and status are back.
  await editor(page, `e.select([e.doc.files[0].lines.find((l) => l.kind === "ref" && l.file.includes("-flex-")).id])`);
  expect(await editor(page, `e.selectionProperties().file`)).toBe(counted);
  await expect(page.getByTestId("flex-status")).toContainText("cut to length");
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  expect(errors).toEqual([]);
});

test.describe("copy and paste", () => {
  test.use({ permissions: ["clipboard-read", "clipboard-write"] });
  const mod = process.platform === "darwin" ? "Meta" : "Control";

  test("a pasted tube is shaped on its own: the one copied stays as it was", async ({ page }) => {
    const errors = await openModel(page, "pyramid4");
    const box = (await page.locator(".viewport canvas").boundingBox())!;
    await editor(page, `e.addPartAt("14653-f1.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
    await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
    const lines = (name: string) =>
      editor(
        page,
        `e.doc.files.find((f) => f.name === ${JSON.stringify(name)}).lines.filter((l) => l.kind === "raw" && l.text.includes("PATH_POINT")).map((l) => l.text)`,
      );
    const original = await lines("14653-f1-flex-1.ldr");

    await page.keyboard.press(`${mod}+c`);
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.85);
    await page.keyboard.press(`${mod}+v`);
    await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Paste Part");
    expect(await editor(page, `e.selectedRefs().map((r) => r.file)`)).toEqual(["14653-f1-flex-2.ldr"]);
    expect(await lines("14653-f1-flex-2.ldr")).toEqual(original);

    // Shape the copy (selected): the first stays straight.
    await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
    await drag(page, await editor(page, `e.viewer.pathHandleOnScreen(1)`), {
      clientX: box.x + box.width * 0.5,
      clientY: box.y + box.height * 0.33,
    });
    await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
    expect(await lines("14653-f1-flex-2.ldr")).not.toEqual(original);
    expect(await lines("14653-f1-flex-1.ldr")).toEqual(original);
    expect(errors).toEqual([]);
  });
});

test("the longer part offered is the one for where a drag ends, though the answers for earlier on come later", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("71944.dat", 14, ${box.x + box.width * 0.7}, ${box.y + box.height * 0.75})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  // Each search answers sooner than the one before it, as a busy machine may: the first answers last.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    const search = e.longerFlexPart.bind(e);
    let n = 0;
    e.longerFlexPart = async () => {
      const delay = Math.max(0, 1500 - 200 * n++);
      const found = await search();
      await new Promise((resolve) => setTimeout(resolve, delay));
      return found;
    };
  });
  // Dragged far, by way of lengths a shorter hose would reach.
  await drag(page, (await editor(page, `e.viewer.pathHandleOnScreen(1)`)) as Point, {
    clientX: box.x + box.width * 0.08,
    clientY: box.y + box.height * 0.9,
  });
  await expect(page.getByTestId("flex-too-short")).toBeVisible();
  // Every answer in.
  await page.waitForTimeout(1800);
  await page.getByTestId("flex-use-longer").click();
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Change Length");
  await expect(page.getByTestId("flex-too-short")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a ribbed hose, read from the library part: the same pieces straight, its length kept bent, a longer one offered", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("71944.dat", 14, ${box.x + box.width * 0.7}, ${box.y + box.height * 0.75})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  expect(await editor(page, `e.selectionProperties().file`)).toBe("71944.dat");
  // Straight, it is the library part: 17 ribs and an end piece at each end.
  const pieces = () =>
    editor(
      page,
      `e.doc.files.find((f) => f.name === "71944-flex-1.ldr").lines.filter((l) => l.kind === "ref").map((l) => l.file).sort().join(" ")`,
    );
  const straight = await pieces();
  expect(straight).toBe(["71944k01.dat", "71944k01.dat", ...Array(17).fill("71944k02.dat")].sort().join(" "));
  await expect(page.getByTestId("flex-status")).toContainText("Path 106 LDU long; the part is 106 LDU.");

  // Dragged a little: it bends and keeps its ribs and length.
  const end = (await editor(page, `e.viewer.pathHandleOnScreen(1)`)) as Point;
  await drag(page, end, { clientX: end.clientX - 20, clientY: end.clientY - 40 });
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  expect(await pieces()).toBe(straight);
  await expect(page.getByTestId("flex-too-short")).toHaveCount(0);

  // Dragged far: too short; the next ribbed hose that reaches is offered, and taken.
  await drag(page, (await editor(page, `e.viewer.pathHandleOnScreen(1)`)) as Point, {
    clientX: box.x + box.width * 0.08,
    clientY: box.y + box.height * 0.9,
  });
  await expect(page.getByTestId("flex-too-short")).toBeVisible();
  const use = page.getByTestId("flex-use-longer");
  await expect(use).toHaveText(/^\s*Use Technic Ribbed Hose\s+\d+L$/);
  await use.click();
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Change Length");
  await expect(page.getByTestId("flex-too-short")).toHaveCount(0);
  expect(await editor(page, `e.selectionProperties().file`)).not.toBe("71944.dat");
  expect(errors).toEqual([]);
});

for (const [part, links] of [
  ["2630.dat", "2630k02.dat"],
  ["27965.dat", "27965k02.dat"],
] as const) {
  test(`cable ${part}, read from the library part: its length kept bent, the same pieces`, async ({ page }) => {
    const errors = await openModel(page, "pyramid4");
    const box = (await page.locator(".viewport canvas").boundingBox())!;
    await editor(page, `e.addPartAt("${part}", 0, ${box.x + box.width * 0.75}, ${box.y + box.height * 0.9})`);
    await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
    expect(await editor(page, `e.selectionProperties().file`)).toBe(part);
    expect(await editor(page, `e.selectionProperties().flex.kind.family`)).toBe(`links:${links}`);
    await expect(page.getByTestId("flex-status")).toContainText("Path 360 LDU long; the part is 360 LDU.");
    const count = () =>
      editor(
        page,
        `e.doc.files.find((f) => f.name === "${part.replace(".dat", "-flex-1.ldr")}").lines.filter((l) => l.kind === "ref" && l.file === "${links}").length`,
      );
    const straight = await count();
    expect(straight).toBeGreaterThan(0);

    // Bent up onto the model: the same length, no warning.
    const ends = (await editor(page, `[e.viewer.pathHandleOnScreen(0), e.viewer.pathHandleOnScreen(1)]`)) as Point[];
    const end = ends.find((p) => p && p.clientX > box.x && p.clientX < box.x + box.width && p.clientY < box.y + box.height)!;
    await drag(page, end, { clientX: box.x + box.width * 0.5, clientY: box.y + box.height * 0.33 });
    await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
    expect(await editor(page, `e.selectionProperties().flex.length`)).toBeCloseTo(360, 1);
    await expect(page.getByTestId("flex-too-short")).toHaveCount(0);
    expect(await count()).toBe(straight);
    expect(errors).toEqual([]);
  });
}

test("a cable twisted in Properties: a whole turn leaves its ends as they were and turns its middle; one undo step", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("2630.dat", 0, ${box.x + box.width * 0.5}, ${box.y + box.height * 0.85})`);
  const twist = page.getByTestId("flex-twist");
  await expect(twist).toHaveValue("0");
  const ends = (await pointLines(page)).map(placeOf);
  const middle = () =>
    editor(
      page,
      `e.doc.files.find((f) => f.name === "2630-flex-1.ldr").lines.filter((l) => l.kind === "ref" && l.file === "2630k02.dat").map((l) => l.m.map((v) => v.toFixed(3)).join(" "))`,
    );
  const straight = await middle();

  await twist.fill("360");
  await twist.press("Enter");
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Twist");
  await expect(twist).toHaveValue("360");
  expect((await pointLines(page)).map(placeOf)).toEqual(ends);
  const turned = await middle();
  expect(turned.length).toBe(straight.length);
  expect(turned).not.toEqual(straight);

  await twist.blur();
  await editor(page, `e.undo()`);
  await expect(twist).toHaveValue("0");
  expect(await middle()).toEqual(straight);
  expect(errors).toEqual([]);
});

/** A rubber band as LDCad would write one: a looped path round two circle points (pulleys), lying level. */
const BAND = [
  "0 FILE main.ldr",
  "1 4 0 -24 0 1 0 0 0 1 0 0 0 1 3001.dat",
  "1 0 0 -40 0 1 0 0 0 1 0 0 0 1 band-1.ldr",
  "0 NOFILE",
  "0 FILE band-1.ldr",
  "0 Rubber band",
  "0 !LDCAD CONTENT [type=path] [looped=true]",
  "0 !LDCAD PATH_POINT [type=circle] [posOri=-40 0 0 1 0 0 0 0 1 0 -1 0] [cirR=30] [cirDir=xyCCW]",
  "0 !LDCAD PATH_POINT [type=circle] [posOri=60 0 0 1 0 0 0 0 1 0 -1 0] [cirR=15] [cirDir=xyCCW]",
  "0 !LDCAD PATH_SKIN [donCol=16] [donOri=1 0 0 0 1 0 0 0 1] [donPart=4-4cyli.dat] [donYSize=1] [donFinScale=fitDon2Seg] [donPlace=refsStat] [segSize=4] [segsCnt=0]",
  "0 !LDCAD GENERATED [generator=test]",
  "0 NOFILE",
  "",
].join("\n");

test("a rubber band round two circle points: a pulley moved, the band goes round both again; one undo step", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  await (await chooser).setFiles({ name: "belt.mpd", mimeType: "text/plain", buffer: Buffer.from(BAND) });
  await expect.poll(() => editor(page, `e.doc.files.map((f) => f.name).join(" ")`)).toBe("main.ldr band-1.ldr");
  // Loaded (its parts' geometry), so it takes the pointer.
  await page.waitForFunction(synced);
  const pieces = () => editor(page, `e.doc.files[1].lines.filter((l) => l.kind === "ref").length`);
  expect(await pieces()).toBe(0); // as written: none generated

  await editor(page, `e.select([e.doc.files[0].lines.filter((l) => l.kind === "ref")[1].id])`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(0)`)).not.toBeNull();
  const h = (await editor(page, `e.viewer.pathHandleOnScreen(0)`)) as Point;
  await drag(page, h, { clientX: h.clientX + 40, clientY: h.clientY + 40 });
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  // Made again round both: about 290-350 LDU of band, in pieces of about 4.
  expect(await pieces()).toBeGreaterThan(60);
  const header = await editor(page, `e.doc.files[1].lines.filter((l) => l.kind === "raw").map((l) => l.text).join("\\n")`);
  expect(header).toContain("[looped=true]");
  expect(header).toMatch(/\[type=circle\][^\n]*\[cirR=30\] \[cirDir=xyCCW\]/);
  expect(header).toMatch(/\[type=circle\][^\n]*\[cirR=15\] \[cirDir=xyCCW\]/);

  await editor(page, `e.undo()`);
  await expect.poll(pieces).toBe(0);
  expect(errors).toEqual([]);
});

for (const [part, what] of [
  ["4694c01-f1.dat", "a pneumatic valve"],
  ["4692c01.dat", "a distribution block (its outlets' lips rounded off)"],
])
  test(`a tube's end dragged over ${what} goes onto the nozzle nearest the pointer`, async ({ page }) => {
    const errors = await openModel(page, "pyramid4");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("menuitem", { name: "File" }).click();
    await page.getByRole("menuitem", { name: "Open…" }).click();
    const valve = `1 7 0 0 0 1 0 0 0 1 0 0 0 1 ${part}\n`;
    await (await chooser).setFiles({ name: "valve.ldr", mimeType: "text/plain", buffer: Buffer.from(valve) });
    await expect.poll(() => editor(page, `e.doc.files[0].lines.filter((l) => l.kind === "ref").length`)).toBe(1);
    await page.waitForFunction(synced);
    // The valve's nozzles (part space = model space here: it is at the origin, unturned).
    const nozzles = (await editor(page, `e.viewer.partPorts("${part}").filter((p) => p.kind === "nozzle").map((p) => p.m)`)) as number[][];
    expect(nozzles.length).toBe(3);

    const box = (await page.locator(".viewport canvas").last().boundingBox())!;
    await editor(page, `e.addPartAt("14653-f1.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.8})`);
    await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
    const tube = (await editor(page, `e.selectedRefs()[0].m`)) as number[];

    // Over the middle of the first nozzle (7 LDU out from where a tube stops on it).
    const n = nozzles[0];
    const over = (await editor(page, `e.viewer.modelPointOnScreen(${n[9] - n[1] * 7}, ${n[10] - n[4] * 7}, ${n[11] - n[7] * 7})`)) as Point;
    await drag(page, (await editor(page, `e.viewer.pathHandleOnScreen(1)`)) as Point, over);
    await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
    const end = placeOf((await pointLines(page))[1])
      .split(" ")
      .map(Number);
    expect(end.slice(0, 3).map((v, k) => Math.round(v + tube[9 + k]))).toEqual([n[9], n[10], n[11]].map((v) => Math.round(v)));
    // Running straight along the nozzle, as far as it reaches, before it bends (not bending through it).
    const reach = (await editor(page, `e.viewer.partPorts("${part}").find((p) => p.kind === "nozzle").reach`)) as number;
    expect(reach).toBeGreaterThan(5);
    const attachLine = (await editor(
      page,
      `e.doc.files.flatMap((f) => f.lines).find((l) => l.kind === "raw" && l.text.includes("PATH_ATTACH [end=end]"))?.text`,
    )) as string;
    expect(Number(/\[lead=([^\]]*)\]/.exec(attachLine)?.[1])).toBeCloseTo(reach, 3);
    expect(errors).toEqual([]);
  });

test("a sagging minifig chain (92338-f2) is a chain too, and its end ring goes over a stud", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  await (
    await chooser
  ).setFiles({ name: "brick.ldr", mimeType: "text/plain", buffer: Buffer.from("1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n") });
  await expect.poll(() => editor(page, `e.doc.files[0].lines.filter((l) => l.kind === "ref").length`)).toBe(1);
  await page.waitForFunction(synced);

  const box = (await page.locator(".viewport canvas").last().boundingBox())!;
  await editor(page, `e.addPartAt("92338-f2.dat", 0, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.8})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  await page.waitForFunction(synced);
  expect(await editor(page, `e.selectionProperties().flex.kind.family`)).toBe("links:30104k02.dat");
  const file = `e.doc.files.find((f) => f.name === "92338-f2-flex-1.ldr")`;
  expect(await editor(page, `${file}.lines.some((l) => l.kind === "raw" && l.text.startsWith("0 !BRICKED LINK_TURNS"))`)).toBe(true);

  // Its far end over one of the brick's studs (the brick at the origin: its studs' tops 4 up).
  const stud = (await editor(page, `e.viewer.partStuds("3001.dat")[0]`)) as number[];
  const over = (await editor(page, `e.viewer.modelPointOnScreen(${stud[9]}, -4, ${stud[11]})`)) as Point;
  await drag(page, (await editor(page, `e.viewer.pathHandleOnScreen(1)`)) as Point, over);
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  expect(await editor(page, `${file}.lines.find((l) => l.kind === "raw" && l.text.includes("PATH_ATTACH"))?.text`)).toMatch(
    /^0 !BRICKED PATH_ATTACH \[end=end\] \[part=3001\.dat\]/,
  );
  // Its end ring's hole round the stud: on its axis.
  const ring = (await editor(
    page,
    `(() => {
      const r = e.doc.files[0].lines.find((l) => l.kind === "ref" && l.file === "92338-f2-flex-1.ldr").m;
      const rings = ${file}.lines.filter((l) => l.kind === "ref" && l.file.toLowerCase() === "30104k01.dat");
      const m = rings[rings.length - 1].m;
      return [0, 2].map((i) => r[3 * i] * m[9] + r[3 * i + 1] * m[10] + r[3 * i + 2] * m[11] + r[9 + i]);
    })()`,
  )) as number[];
  expect(ring.map((v) => Math.round(v * 100) / 100 + 0)).toEqual([stud[9], stud[11]]);
  // Dropped where its other end was in the brick: that end, on nothing, let go and pulled out with the rest, none of it in the brick's body.
  const inside = (await editor(
    page,
    `(() => {
      const r = e.doc.files[0].lines.find((l) => l.kind === "ref" && l.file === "92338-f2-flex-1.ldr").m;
      const at = (m) => [0, 1, 2].map((i) => r[3 * i] * m[9] + r[3 * i + 1] * m[10] + r[3 * i + 2] * m[11] + r[9 + i]);
      return ${file}.lines.filter((l) => l.kind === "ref").map((l) => at(l.m)).filter((p) => Math.abs(p[0]) < 38 && p[1] > 2 && Math.abs(p[2]) < 18);
    })()`,
  )) as number[][];
  expect(inside).toEqual([]);
  expect(errors).toEqual([]);
});

/**
 * A minifig chain (60169) from a brick at x -60 to one at x 60 (both 1 x 1
 * bricks at y 0), its ends put over their studs, with `more` (LDraw lines)
 * opened beside them; and its links' centres (in the model), as it is now.
 */
async function chainBetweenBricks(page: Page, more = "") {
  const errors = await openModel(page, "pyramid4");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  const bricks = "1 4 -60 0 0 1 0 0 0 1 0 0 0 1 3005.dat\n1 4 60 0 0 1 0 0 0 1 0 0 0 1 3005.dat\n" + more;
  await (await chooser).setFiles({ name: "bricks.ldr", mimeType: "text/plain", buffer: Buffer.from(bricks) });
  const count = bricks.trim().split("\n").length;
  await expect.poll(() => editor(page, `e.doc.files[0].lines.filter((l) => l.kind === "ref").length`)).toBe(count);
  await page.waitForFunction(synced);
  const box = (await page.locator(".viewport canvas").last().boundingBox())!;
  await editor(page, `e.addPartAt("60169.dat", 0, ${box.x + box.width * 0.5}, ${box.y + box.height * 0.9})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  await page.waitForFunction(synced);
  const file = `e.doc.files.find((f) => f.name === "60169-flex-1.ldr")`;
  // All of it in view, then its ends over the bricks' studs (their tops 4 up).
  await editor(page, `e.viewer.frameModel()`);
  await page.waitForFunction(synced);
  for (const [end, x] of [
    [0, -60],
    [1, 60],
  ]) {
    const over = (await editor(page, `e.viewer.modelPointOnScreen(${x}, -4, 0)`)) as Point;
    // (Its last point: once it has hung from its first end, there are points between.)
    const last = `${file}.lines.filter((l) => l.kind === "raw" && l.text.startsWith("0 !LDCAD PATH_POINT")).length - 1`;
    const index = end === 0 ? 0 : await editor(page, last);
    await drag(page, (await editor(page, `e.viewer.pathHandleOnScreen(${index})`)) as Point, over);
    await expect
      .poll(() => editor(page, `${file}.lines.filter((l) => l.kind === "raw" && l.text.includes("PATH_ATTACH")).length`))
      .toBe(end + 1);
    await page.waitForFunction(synced);
  }
  const centres = async () =>
    (await editor(
      page,
      `(() => {
        const r = e.doc.files[0].lines.find((l) => l.kind === "ref" && l.file === "60169-flex-1.ldr").m;
        const at = (m) => [0, 1, 2].map((i) => r[3 * i] * m[9] + r[3 * i + 1] * m[10] + r[3 * i + 2] * m[11] + r[9 + i]);
        return ${file}.lines.filter((l) => l.kind === "ref" && l.file.toLowerCase() === "60169k02.dat").map((l) => at(l.m));
      })()`,
    )) as number[][];
  return { errors, centres };
}

/** Moves the brick at x 60 down `steps` grid steps. */
async function lowerRightBrick(page: Page, steps: number) {
  const brick = await editor(page, `e.doc.files[0].lines.find((l) => l.kind === "ref" && l.file === "3005.dat" && l.m[9] === 60).id`);
  await editor(page, `e.select([${brick}])`);
  for (let i = 0; i < steps; i++) await editor(page, `e.nudgeVertical(-1)`);
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move");
  await page.waitForFunction(synced);
}

test("a minifig chain hangs again when a brick its end is on moves: none of it left up where it hung before", async ({ page }) => {
  const { errors, centres } = await chainBetweenBricks(page);
  // Hung between them: down from one end to its lowest, then up to the other (LDraw +Y is down).
  const hung = (ys: number[]) => {
    const low = ys.indexOf(Math.max(...ys));
    return ys.every((y, i) => i === 0 || (i <= low ? y >= ys[i - 1] - 0.5 : y <= ys[i - 1] + 0.5));
  };
  expect(hung((await centres()).map((p) => p[1]))).toBe(true);
  await lowerRightBrick(page, 6);
  const ys = (await centres()).map((p) => p[1]);
  expect(hung(ys), ys.map((y) => y.toFixed(1)).join(" ")).toBe(true);
  expect(errors).toEqual([]);
});

test("a minifig chain that hangs again when a brick its end is on moves rests on a part under it, not through it", async ({ page }) => {
  // A brick under the middle, where the chain would hang through it (x and z -10 to 10, y 100 to 124).
  const { errors, centres } = await chainBetweenBricks(page, "1 4 0 100 0 1 0 0 0 1 0 0 0 1 3005.dat\n");
  const inMiddle = async () => (await centres()).filter((p) => Math.abs(p[0]) < 10 && p[1] > 100 && p[1] < 124 && Math.abs(p[2]) < 10);
  expect(await inMiddle()).toEqual([]);
  await lowerRightBrick(page, 1);
  expect(await inMiddle()).toEqual([]);
  // Well down, then back up most of the way: it settles from where it was with its ends where they now are.
  await lowerRightBrick(page, 5);
  for (let i = 0; i < 5; i++) await editor(page, `e.nudgeVertical(1)`);
  await page.waitForFunction(synced);
  expect(await editor(page, `e.doc.files[0].lines.find((l) => l.kind === "ref" && l.file === "3005.dat" && l.m[9] === 60).m[10]`)).toBe(24);
  expect(await inMiddle()).toEqual([]);
  // Turned by a drag on its gizmo's ring (hung as it goes, quicker), then let go: resting on it again.
  const from = (await editor(page, `e.viewer.modelPointOnScreen(66, 40, -10)`)) as Point;
  const to = (await editor(page, `e.viewer.modelPointOnScreen(46, 40, -10)`)) as Point;
  await drag(page, from, to);
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Rotate");
  await page.waitForFunction(synced);
  expect(await inMiddle()).toEqual([]);
  expect(errors).toEqual([]);
});

test("a minifig chain's end dragged over a bar goes round it: its end ring's hole on the bar, along it", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  // A 3L bar lying along X, from x -30 to 30, 40 LDU up.
  const bar = `1 7 -30 -40 0 0 1 0 -1 0 0 0 0 1 87994.dat\n`;
  await (await chooser).setFiles({ name: "bar.ldr", mimeType: "text/plain", buffer: Buffer.from(bar) });
  await expect.poll(() => editor(page, `e.doc.files[0].lines.filter((l) => l.kind === "ref").length`)).toBe(1);
  await page.waitForFunction(synced);
  expect(await editor(page, `e.viewer.partPorts("87994.dat").filter((p) => p.kind === "bar").length`)).toBe(31);

  const box = (await page.locator(".viewport canvas").last().boundingBox())!;
  await editor(page, `e.addPartAt("30104.dat", 0, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.8})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(0)`)).not.toBeNull();
  await page.waitForFunction(synced);
  const over = (await editor(page, `e.viewer.modelPointOnScreen(4, -40, 0)`)) as Point;
  await drag(page, (await editor(page, `e.viewer.pathHandleOnScreen(1)`)) as Point, over);
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  const file = `e.doc.files.find((f) => f.name === "30104-flex-1.ldr")`;
  expect(await editor(page, `${file}.lines.find((l) => l.kind === "raw" && l.text.includes("PATH_ATTACH"))?.text`)).toMatch(
    /^0 !BRICKED PATH_ATTACH \[end=end\] \[part=87994\.dat\]/,
  );
  // Its end ring nearest the bar: its hole's middle, (0, 2, 0) in it, on the bar's axis; its Y along X.
  const ring = (await editor(
    page,
    `(() => {
      const r = e.doc.files[0].lines.find((l) => l.kind === "ref" && l.file === "30104-flex-1.ldr").m;
      const at = (m) => [0, 1, 2].map((i) => r[3 * i] * m[9 + 0] + r[3 * i + 1] * m[9 + 1] + r[3 * i + 2] * m[9 + 2] + r[9 + i]);
      const turn = (m) => [0, 1, 2].map((i) => r[3 * i] * m[1] + r[3 * i + 1] * m[4] + r[3 * i + 2] * m[7]);
      const rings = ${file}.lines.filter((l) => l.kind === "ref" && l.file.toLowerCase() === "30104k01.dat");
      return rings.map((l) => {
        const o = at(l.m);
        const y = turn(l.m);
        return { hole: [0, 1, 2].map((i) => o[i] + 2 * y[i]), y };
      });
    })()`,
  )) as { hole: number[]; y: number[] }[];
  const on = ring.reduce((a, b) => (Math.hypot(a.hole[1] + 40, a.hole[2]) < Math.hypot(b.hole[1] + 40, b.hole[2]) ? a : b));
  expect(Math.hypot(on.hole[1] + 40, on.hole[2])).toBeLessThan(0.1);
  expect(Math.abs(on.hole[0])).toBeLessThan(30);
  expect(Math.abs(on.y[0])).toBeCloseTo(1, 3);
  expect(errors).toEqual([]);
});

test("a tube's end put on a brick's stud stays on it when the brick is moved with the arrow keys; undone together", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("14653-f1.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  const tube = (await editor(page, `e.selectedRefs()[0]`)) as { id: number; m: number[] };
  // Onto the top brick (pyramid4's pink 2 x 2).
  await drag(page, (await editor(page, `e.viewer.pathHandleOnScreen(1)`)) as Point, {
    clientX: box.x + box.width * 0.5,
    clientY: box.y + box.height * 0.33,
  });
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  const attachLine = await editor(
    page,
    `e.doc.files.find((f) => f.name.includes("-flex-")).lines.find((l) => l.kind === "raw" && l.text.includes("PATH_ATTACH"))?.text`,
  );
  expect(attachLine).toMatch(/^0 !BRICKED PATH_ATTACH \[end=end\] \[part=\S+\.dat\] \[at=/);
  const endAt = async () =>
    placeOf((await pointLines(page))[1])
      .split(" ")
      .map(Number)
      .slice(0, 3);
  const before = await endAt();

  // The brick it is on, selected and moved one step with an arrow key.
  const part = /\[part=(\S+)\]/.exec(attachLine)![1];
  const brick = (await editor(
    page,
    `e.doc.files[0].lines.filter((l) => l.kind === "ref" && l.file.toLowerCase() === "${part}").map((l) => ({ id: l.id, m: l.m }))`,
  )) as { id: number; m: number[] }[];
  // Of that part's copies, the one the end is on: nearest it.
  const world = before.map((v, k) => v + tube.m[9 + k]);
  const on = brick.sort(
    (a, b) => Math.hypot(...[0, 1, 2].map((k) => a.m[9 + k] - world[k])) - Math.hypot(...[0, 1, 2].map((k) => b.m[9 + k] - world[k])),
  )[0];
  await editor(page, `e.select([${on.id}])`);
  await page.locator(".viewport canvas").hover();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move");
  const moved = (await editor(page, `e.doc.files[0].lines.find((l) => l.id === ${on.id}).m`)) as number[];
  const delta = [0, 1, 2].map((k) => moved[9 + k] - on.m[9 + k]);
  expect(delta.some((d) => d !== 0)).toBe(true);
  expect(await endAt()).toEqual(before.map((v, k) => v + delta[k]));

  await editor(page, `e.undo()`);
  await expect.poll(endAt).toEqual(before);
  expect(errors).toEqual([]);
});

test("an LSynth hose is shown as LSynth made it: its constraints aren't drawn, listed or missing; the file is kept", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const at = (color: number, x: number, part: string) => `1 ${color} ${x} 0 0 1 0 0 0 1 0 0 0 1 ${part}`;
  // Made up here: plain parts stand in for what LSynth makes.
  const model = [
    "0 With a hose",
    at(4, -80, "3001.dat"),
    "0 SYNTH BEGIN TECHNIC_PNEUMATIC_HOSE 16",
    at(0, -40, "LS02.dat"),
    at(0, 40, "LS02.dat"),
    "0 SYNTH SYNTHESIZED BEGIN",
    at(16, -20, "3062b.dat"),
    at(16, 20, "3062b.dat"),
    "0 SYNTH SYNTHESIZED END",
    "0 SYNTH END",
    at(1, 80, "3001.dat"),
    "",
  ].join("\n");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  await (await chooser).setFiles({ name: "hose.ldr", mimeType: "text/plain", buffer: Buffer.from(model) });
  await expect.poll(() => editor(page, `e.doc.files[0].name`)).toBe("hose.ldr");
  await page.waitForFunction(synced);

  expect(await editor(page, `e.lastSync.missing`)).toEqual([]);
  expect(await editor(page, `e.sync.placements.map((p) => p.part)`)).toEqual(["3001.dat", "3062b.dat", "3062b.dat", "3001.dat"]);
  const tree = page.locator(".panel").filter({ hasText: "hose.ldr" }).first();
  await expect(tree).not.toContainText("LS02");
  expect(await editor(page, `e.text`)).toBe(model);
  expect(errors).toEqual([]);
});

test("a cable hung (Properties' Hang) sags between its ends, its length kept; one undo step", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("2630.dat", 0, ${box.x + box.width * 0.5}, ${box.y + box.height * 0.2})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  const [h0, h1] = (await editor(page, `[e.viewer.pathHandleOnScreen(0), e.viewer.pathHandleOnScreen(1)]`)) as Point[];
  // Straight, it is taut: not hung.
  await page.getByTestId("flex-hang").click();
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Add Part");

  // An end slid nearer (⌥: off the studs), then hung.
  await page.keyboard.down("Alt");
  await drag(page, h1, { clientX: (h0.clientX + h1.clientX) / 2 + 80, clientY: h1.clientY });
  await page.keyboard.up("Alt");
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  const before = await pointLines(page);
  await page.getByTestId("flex-hang").click();
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Hang");
  const ys = ((await pointLines(page)) as string[]).map((l) => Number(placeOf(l).split(" ")[1]));
  expect(ys.length).toBeGreaterThan(2);
  const endY = Math.max(ys[0], ys[ys.length - 1]);
  expect(Math.max(...ys)).toBeGreaterThan(endY + 20); // down is +Y
  expect(await editor(page, `e.selectionProperties().flex.length`)).toBeCloseTo(360, 0);

  await editor(page, `e.undo()`);
  await expect.poll(() => pointLines(page)).toEqual(before);
  expect(errors).toEqual([]);
});

test("a cable hung over a brick rests on it, its length kept; Push Out leaves a taut one as it is", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("2630.dat", 0, ${box.x + box.width * 0.5}, ${box.y + box.height * 0.2})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  const cable = (await editor(page, `[...e.selection][0]`)) as number;
  const placed = (page: Page, id: number) => editor(page, `e.doc.files[0].lines.find((l) => l.id === ${id}).m`) as Promise<number[]>;
  const at = await placed(page, cable);
  const points = async () => ((await pointLines(page)) as string[]).map((l) => placeOf(l).split(" ").map(Number));

  // A brick across its middle (it runs through it, straight): too taut to go round it, left as it was.
  const [h0, h1] = (await editor(page, `[e.viewer.pathHandleOnScreen(0), e.viewer.pathHandleOnScreen(1)]`)) as Point[];
  const put = async (x: number, y: number, z: number) => {
    await editor(page, `e.select([])`);
    await editor(page, `e.addPartAt("3001.dat", 4, 10, 10)`);
    await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Add Part");
    const brick = (await editor(page, `[...e.selection][0]`)) as number;
    const m = await placed(page, brick);
    for (const [axis, by] of [x - m[9], y - m[10], z - m[11]].entries()) if (by) await editor(page, `e.moveSelectionBy(${axis}, ${by})`);
    await editor(page, `e.select([${cable}])`);
    return brick;
  };
  const first = await put(at[9], at[10] - 12, at[11]);
  await page.getByTestId("flex-push-out").click();
  expect(await editor(page, `window.brickedStore.undoLabel`)).toBe("Move");
  expect((await points()).length).toBe(2);
  await editor(page, `e.deleteRefs([${first}])`);
  await editor(page, `e.select([${cable}])`);

  // An end slid nearer (⌥: off the studs), so it sags: hung, then a brick put where it sagged deepest, and hung again.
  await page.keyboard.down("Alt");
  await drag(page, h1, { clientX: (h0.clientX + h1.clientX) / 2 + 80, clientY: h1.clientY });
  await page.keyboard.up("Alt");
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  await page.getByTestId("flex-hang").click();
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Hang");
  const free = await points();
  const deepest = free.reduce((a, b) => (b[1] > a[1] ? b : a));
  await editor(page, `e.undo()`);
  // Its top 20 above where the cable hung lowest (a 2 x 4 brick: 80 along x, 24 high).
  const top = deepest[1] - 20;
  await put(at[9] + deepest[0], at[10] + top, at[11] + deepest[2]);
  await page.getByTestId("flex-hang").click();
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Hang");
  const hung = await points();
  // None of its points in the brick; some resting on its top, a little above it (the cable's thickness).
  for (const p of hung) expect(Math.abs(p[0] - deepest[0]) < 40 && p[1] > top && p[1] < top + 24).toBe(false);
  const resting = hung.filter((p) => Math.abs(p[0] - deepest[0]) < 35);
  expect(resting.length).toBeGreaterThan(0);
  for (const p of resting) expect(p[1]).toBeGreaterThan(top - 10);
  expect(await editor(page, `e.selectionProperties().flex.length`)).toBeCloseTo(360, 0);
  expect(errors).toEqual([]);
});

test("a hose laid out with Properties' quick shapes: an arc of the radius given, then an S-bend, then flipped; its length kept, one undo step each", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("76250.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  const points = async () => ((await pointLines(page)) as string[]).map((l) => placeOf(l).split(" ").map(Number));
  const [s0] = await points();
  // Its start's X (across) and the way it goes (−Y), from its posOri (x y z a b c d e f g h i).
  const across = [s0[3], s0[6], s0[9]];
  const on = [-s0[4], -s0[7], -s0[10]];
  const offset = (p: number[]) => {
    const d = [0, 1, 2].map((k) => p[k] - s0[k]);
    return [d[0] * on[0] + d[1] * on[1] + d[2] * on[2], d[0] * across[0] + d[1] * across[1] + d[2] * across[2]].map((v) => Math.round(v));
  };

  // 80 LDU on a radius of 40: two radians round.
  const radius = page.getByTestId("flex-radius");
  await radius.fill("40");
  await radius.press("Enter");
  await radius.blur();
  await page.getByTestId("flex-shape-arc").click();
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Shape");
  let now = await points();
  expect(now[0]).toEqual(s0);
  expect(offset(now.at(-1)!)).toEqual([Math.round(40 * Math.sin(2)), Math.round(40 * (1 - Math.cos(2)))]);
  await expect(page.getByTestId("flex-status")).toContainText("Path 80 LDU long; the part is 80 LDU.");

  // An S-bend on 10: on 20 + (80 − 10π) and 20 across.
  await radius.fill("10");
  await radius.press("Enter");
  await radius.blur();
  await page.getByTestId("flex-shape-s-bend").click();
  await expect.poll(async () => offset((await points()).at(-1)!)).toEqual([Math.round(20 + 80 - 10 * Math.PI), 20]);
  await expect(page.getByTestId("flex-status")).toContainText("Path 80 LDU long; the part is 80 LDU.");

  await editor(page, `e.undo()`);
  now = await points();
  expect(offset(now.at(-1)!)).toEqual([Math.round(40 * Math.sin(2)), Math.round(40 * (1 - Math.cos(2)))]);

  // Flipped: the arc bends the other way, its start as it was, as long as it was.
  await page.getByTestId("flex-flip").click();
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Flip");
  now = await points();
  expect(now[0]).toEqual(s0);
  expect(offset(now.at(-1)!)).toEqual([Math.round(40 * Math.sin(2)), -Math.round(40 * (1 - Math.cos(2)))]);
  await expect(page.getByTestId("flex-status")).toContainText("Path 80 LDU long; the part is 80 LDU.");
  expect(errors).toEqual([]);
});

test("a picked path point is moved by the arrow keys and turned by R, and Properties shows and sets where it is", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("14653-f1.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  const tube = (await editor(page, `e.selectedRefs()[0].m.slice()`)) as number[];
  await expect(page.getByTestId("point-heading")).toHaveCount(0);

  // Its far end picked: Properties shows where it is.
  const handle = (await editor(page, `e.viewer.pathHandleOnScreen(1)`)) as Point;
  await page.mouse.click(handle.clientX, handle.clientY);
  await expect(page.getByTestId("point-heading")).toContainText("End");
  const x = page.getByTestId("point-x");
  const shown = Number(await x.inputValue());
  const before = await pointLines(page);

  // An arrow key moves the point, not the tube.
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  expect(await editor(page, `e.selectedRefs()[0].m`)).toEqual(tube);
  expect(placeOf((await pointLines(page))[1])).not.toBe(placeOf(before[1]));
  expect(placeOf((await pointLines(page))[0])).toBe(placeOf(before[0]));

  // R turns it where it is.
  const moved = placeOf((await pointLines(page))[1])
    .split(" ")
    .slice(0, 3);
  await page.keyboard.press("r");
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Turn Point");
  expect(
    placeOf((await pointLines(page))[1])
      .split(" ")
      .slice(0, 3),
  ).toEqual(moved);

  // Typed into Properties: there.
  await x.fill(String(shown + 20));
  await x.press("Enter");
  await expect.poll(() => editor(page, `e.selectionProperties().point.position[0]`)).toBe(shown + 20);
  expect(await editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  await x.blur();

  // Esc: back to the part, and the keys move it again.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("point-heading")).toHaveCount(0);
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move");
  expect(await editor(page, `e.selectedRefs()[0].m`)).not.toEqual(tube);
  expect(errors).toEqual([]);
});

test("a tube's end put on a stud far off droops to it over the bricks between, rather than arching through them", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("14653-f1.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  // Its ends onto studs on either side of the pyramid.
  await drag(page, await editor(page, `e.viewer.pathHandleOnScreen(0)`), {
    clientX: box.x + box.width * 0.3,
    clientY: box.y + box.height * 0.66,
  });
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  const last = (await pointLines(page)).length - 1;
  await drag(page, await editor(page, `e.viewer.pathHandleOnScreen(${last})`), {
    clientX: box.x + box.width * 0.78,
    clientY: box.y + box.height * 0.56,
  });
  await expect.poll(async () => (await pointLines(page)).length).toBeGreaterThan(2);
  expect(await editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  const points = await pointLines(page);
  // Arriving down into its stud, its far end still picked.
  expect(points.at(-1)).toMatch(/posOri=\S+ \S+ \S+ \S+ 0 \S+ 0 -1 0 \S+ 0 \S+\]/);
  expect(await editor(page, `e.pathPoint && e.pathPoint.index`)).toBe(points.length - 1);
  // Through no brick: Push Out finds nothing to push it out of.
  const blocked = await page.evaluate(
    `(() => { let said = ""; const e = window.brickedStore.editor; e.onBlocked = (m) => (said = m); e.pickPathPoint(null); e.pushOutFlexPart(); return said; })()`,
  );
  expect(blocked).toMatch(/runs into nothing/);
  await editor(page, `e.undo()`);
  await expect.poll(async () => (await pointLines(page)).length).toBe(2);
  expect(errors).toEqual([]);
});

test("a 12L flexible hose (its links in its tube subpart) is a flexible part: the same pieces straight, its length kept bent", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("30527c01.dat", 0, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  expect(await editor(page, `e.selectionProperties().file`)).toBe("30527c01.dat");
  expect(await editor(page, `e.selectionProperties().flex.kind.family`)).toBe("links:30527k02.dat");
  const length = (await editor(page, `e.selectionProperties().flex.length`)) as number;
  expect(length).toBeCloseTo(33 * 5.161, 0);
  const count = (file: string) =>
    editor(
      page,
      `e.doc.files.find((f) => f.name === "30527c01-flex-1.ldr").lines.filter((l) => l.kind === "ref" && l.file.toLowerCase() === "${file}").length`,
    );
  expect(await count("30527k02.dat")).toBe(33);
  expect(await count("757.dat")).toBe(1);
  expect(await count("760.dat")).toBe(1);
  // Counted as the library part.
  const listed = await editor(page, `e.partsList("model").filter((p) => p.part.startsWith("30527"))`);
  expect(listed.map((p: { part: string; count: number }) => [p.part, p.count])).toEqual([["30527c01.dat", 1]]);

  // An end slid nearer (⌥, free): bent, the same length and pieces.
  const [h0, h1] = (await editor(page, `[e.viewer.pathHandleOnScreen(0), e.viewer.pathHandleOnScreen(1)]`)) as Point[];
  await page.keyboard.down("Alt");
  await drag(page, h1, { clientX: (h0.clientX + h1.clientX) / 2 + 40, clientY: h1.clientY - 60 });
  await page.keyboard.up("Alt");
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  expect(await editor(page, `e.selectionProperties().flex.length`)).toBeCloseTo(length, 1);
  await expect(page.getByTestId("flex-too-short")).toHaveCount(0);
  expect(await count("30527k02.dat")).toBe(33);
  expect(errors).toEqual([]);
});

test("an 8.5L flexible hose (its tube two mirrored halves of ribs) is a flexible part 140 LDU long, its pieces kept bent", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("73590a.dat", 0, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  expect(await editor(page, `e.selectionProperties().file`)).toBe("73590a.dat");
  expect(await editor(page, `e.selectionProperties().flex.kind.family`)).toBe("links:754.dat");
  // End to end, between its end sections.
  expect(await editor(page, `e.selectionProperties().flex.length`)).toBeCloseTo(140, 3);
  const count = (file: string) =>
    editor(
      page,
      `e.doc.files.find((f) => f.name === "73590a-flex-1.ldr").lines.filter((l) => l.kind === "ref" && l.file.toLowerCase() === "${file}").length`,
    );
  const counts = async () => Promise.all(["754.dat", "756.dat", "755.dat", "752.dat"].map(count));
  expect(await counts()).toEqual([50, 1, 2, 2]);
  const listed = await editor(page, `e.partsList("model").filter((p) => p.part.startsWith("73590"))`);
  expect(listed.map((p: { part: string; count: number }) => [p.part, p.count])).toEqual([["73590a.dat", 1]]);

  // An end slid nearer (⌥, free): bent, the same length and pieces.
  const [h0, h1] = (await editor(page, `[e.viewer.pathHandleOnScreen(0), e.viewer.pathHandleOnScreen(1)]`)) as Point[];
  await page.keyboard.down("Alt");
  await drag(page, h1, { clientX: (h0.clientX + h1.clientX) / 2, clientY: h1.clientY - 30 });
  await page.keyboard.up("Alt");
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  expect(await editor(page, `e.selectionProperties().flex.length`)).toBeCloseTo(140, 1);
  await expect(page.getByTestId("flex-too-short")).toHaveCount(0);
  expect(await counts()).toEqual([50, 1, 2, 2]);
  expect(errors).toEqual([]);
});

test("a hose's end piece sits on the stud it is put on (its face on the stud's base); an end that is a stud doesn't go on one", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  const attached = async (name: string) =>
    (await editor(
      page,
      `e.doc.files.find((f) => f.name === "${name}").lines.filter((l) => l.kind === "raw" && l.text.includes("PATH_ATTACH")).map((l) => l.text)`,
    )) as string[];
  // The 8.5L hose (73590a): its end piece 752's open face is 18 LDU past the path's end.
  await editor(page, `e.addPartAt("73590a.dat", 0, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  // Its end pieces drawn (their bounds give where their faces are).
  await expect.poll(() => editor(page, `e.viewer.partBounds("752.dat").isEmpty()`)).toBe(false);
  await drag(page, await editor(page, `e.viewer.pathHandleOnScreen(1)`), {
    clientX: box.x + box.width * 0.5,
    clientY: box.y + box.height * 0.45,
  });
  await expect.poll(() => attached("73590a-flex-1.ldr")).toHaveLength(1);
  const [line] = await attached("73590a-flex-1.ldr");
  const part = /\[part=([^\]]*)\]/.exec(line)![1];
  const at = /\[at=([^\]]*)\]/.exec(line)![1].trim().split(/\s+/).map(Number);
  // In the brick's space: over one of its studs, 18 up (-Y) from its base.
  const studs = (await editor(page, `e.viewer.partStuds("${part}")`)) as number[][];
  const under = studs.find((s) => Math.hypot(s[9] - at[0], s[11] - at[2]) < 1e-3)!;
  expect(under).toBeDefined();
  expect(at[1]).toBeCloseTo(under[10] - 18, 3);

  // The 12L hose (30527c01): its start is the end piece 757, a stud itself: over a stud it slides on, not on it.
  await editor(page, `e.addPartAt("30527c01.dat", 0, ${box.x + box.width * 0.15}, ${box.y + box.height * 0.85})`);
  await expect.poll(() => editor(page, `e.selectionProperties().file`)).toBe("30527c01.dat");
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(0)`)).not.toBeNull();
  await expect.poll(() => editor(page, `e.viewer.partBounds("757.dat").isEmpty()`)).toBe(false);
  await drag(page, await editor(page, `e.viewer.pathHandleOnScreen(0)`), {
    clientX: box.x + box.width * 0.5,
    clientY: box.y + box.height * 0.45,
  });
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  expect(await attached("30527c01-flex-1.ldr")).toEqual([]);
  expect(errors).toEqual([]);
});

/** a · b, LDraw transforms (rotation, then translation). */
const composed = (a: number[], b: number[]) => {
  const out = new Array<number>(12).fill(0);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) out[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
    out[9 + r] = a[9 + r];
    for (let k = 0; k < 3; k++) out[9 + r] += a[r * 3 + k] * b[9 + k];
  }
  return out;
};

test("a braided string's end goes on a stud as its end plate does: flat on it, the string leaving it level, towards its other end", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("76384.dat", 0, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  await expect.poll(() => editor(page, `e.viewer.partBounds("71149k01.dat").isEmpty()`)).toBe(false);
  await drag(page, await editor(page, `e.viewer.pathHandleOnScreen(1)`), {
    clientX: box.x + box.width * 0.5,
    clientY: box.y + box.height * 0.45,
  });
  const attached = () =>
    editor(
      page,
      `e.doc.files.find((f) => f.name === "76384-flex-1.ldr").lines.filter((l) => l.kind === "raw" && l.text.includes("PATH_ATTACH")).length`,
    );
  await expect.poll(attached).toBe(1);

  // In the model's space: the string, its end point and its end plates; every stud there.
  const got = (await editor(
    page,
    `(() => {
      const model = e.doc.files[0].lines.filter((l) => l.kind === "ref");
      const flex = model.find((r) => r.file.toLowerCase() === "76384-flex-1.ldr");
      const f = e.doc.files.find((x) => x.name === "76384-flex-1.ldr");
      const points = f.lines.filter((l) => l.kind === "raw" && l.text.includes("PATH_POINT")).map((l) => { const v = /posOri=([^\\]]*)/.exec(l.text)[1].trim().split(/\\s+/).map(Number); return [...v.slice(3), ...v.slice(0, 3)]; });
      const plates = f.lines.filter((l) => l.kind === "ref" && l.file.toLowerCase() === "71149k01.dat").map((r) => r.m);
      const studs = model.filter((r) => r !== flex).flatMap((r) => e.viewer.partStuds(r.file).map((s) => [r.m, s]));
      const b = e.viewer.partBounds("71149k01.dat");
      return { flex: flex.m, points, plates, studs, bottom: b.max.y };
    })()`,
  )) as { flex: number[]; points: number[][]; plates: number[][]; studs: number[][][]; bottom: number };
  const end = composed(got.flex, got.points.at(-1)!);
  const start = composed(got.flex, got.points[0]);
  const plate = got.plates
    .map((m) => composed(got.flex, m))
    .sort((a, b) => Math.hypot(a[9] - end[9], a[11] - end[11]) - Math.hypot(b[9] - end[9], b[11] - end[11]))[0];
  // Flat (upright, as on the pyramid's studs), its underside's middle on a stud's base.
  expect([plate[1], plate[4], plate[7]].map((v) => Math.round(v * 1e6) / 1e6 + 0)).toEqual([0, 1, 0]);
  const under = [plate[9] + plate[1] * got.bottom, plate[10] + plate[4] * got.bottom, plate[11] + plate[7] * got.bottom];
  const bases = got.studs.map(([m, s]) => composed(m, s));
  expect(bases.some((s) => Math.hypot(s[9] - under[0], s[10] - under[1], s[11] - under[2]) < 1e-3)).toBe(true);
  // The string leaves it level (the path arrives along the end point's -Y), from its other end's side.
  expect(Math.abs(end[4])).toBeLessThan(1e-6);
  const back = [end[1], end[7]];
  const toward = [start[9] - end[9], start[11] - end[11]];
  expect(back[0] * toward[0] + back[1] * toward[1]).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("a 9V electric cable is a flexible part: its plugs where the library part has them, counted as itself, its length kept bent", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("567c03.dat", 0, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  expect(await editor(page, `e.selectionProperties().file`)).toBe("567c03.dat");
  expect(await editor(page, `e.selectionProperties().flex.kind.family`)).toBe("links:993.dat");
  const length = (await editor(page, `e.selectionProperties().flex.length`)) as number;
  const count = (file: string) =>
    editor(
      page,
      `e.doc.files.find((f) => f.name === "567c03-flex-1.ldr").lines.filter((l) => l.kind === "ref" && l.file.toLowerCase() === "${file}").length`,
    );
  expect(await count("567c02.dat")).toBe(2);
  const tiles = (await count("993.dat")) as number;
  expect(tiles).toBeGreaterThan(10);
  const listed = await editor(page, `e.partsList("model").filter((p) => p.part.startsWith("567"))`);
  expect(listed.map((p: { part: string; count: number }) => [p.part, p.count])).toEqual([["567c03.dat", 1]]);

  // Its far end moved nearer (along the cable: it runs away from the camera here) and across, by the picked point's fields.
  await editor(page, `e.pickPathPoint(1)`);
  await editor(page, `e.movePathPointBy(2, -60)`);
  await editor(page, `e.movePathPointBy(0, 40)`);
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  expect(await editor(page, `e.selectionProperties().flex.length`)).toBeCloseTo(length, 1);
  await expect(page.getByTestId("flex-too-short")).toHaveCount(0);
  expect(await count("567c02.dat")).toBe(2);
  expect(errors).toEqual([]);
});

test("an electric cable's plug doesn't go on a stud (its pins go into a socket, end on): dragged over studs, it slides", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  const attached = (name: string) =>
    editor(
      page,
      `e.doc.files.find((f) => f.name === "${name}").lines.filter((l) => l.kind === "raw" && l.text.includes("PATH_ATTACH")).length`,
    );
  // A 4.5V cable's plug (Type 2) and an NXT cable's (RJ12): upright across the cable, but not plates.
  for (const [part, plug] of [
    ["567c03", "567c02"],
    ["933c02", "933c01"],
  ]) {
    await editor(page, `e.addPartAt("${part}.dat", 0, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
    await expect.poll(() => editor(page, `e.selectionProperties().file`)).toBe(`${part}.dat`);
    await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
    await expect.poll(() => editor(page, `e.viewer.partBounds("${plug}.dat").isEmpty()`)).toBe(false);
    await drag(page, await editor(page, `e.viewer.pathHandleOnScreen(1)`), {
      clientX: box.x + box.width * 0.5,
      clientY: box.y + box.height * 0.45,
    });
    await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
    expect(await attached(`${part}-flex-1.ldr`)).toBe(0);
    await editor(page, `e.undo()`);
  }
  expect(errors).toEqual([]);
});

test("a minifig chain is a flexible part, its links turning in turn; it hangs between its ends when one is moved", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("30104.dat", 0, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  await expect.poll(() => editor(page, `e.selectionProperties().file`)).toBe("30104.dat");
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  expect(await editor(page, `e.selectionProperties().flex.kind.family`)).toBe("links:30104k02.dat");
  const length = (await editor(page, `e.selectionProperties().flex.length`)) as number;
  const file = `e.doc.files.find((f) => f.name === "30104-flex-1.ldr")`;
  const lines = (pick: string) => editor(page, `${file}.lines.filter((l) => ${pick})`);
  expect(await lines(`l.kind === "raw" && l.text.startsWith("0 !BRICKED LINK_TURNS")`)).toHaveLength(1);
  expect(await lines(`l.kind === "ref" && l.file.toLowerCase() === "30104k02.dat"`)).toHaveLength(21);

  // Seen from above (so an end slides level), its first end dragged to its middle: it hangs between its ends,
  // points put between, its links below them.
  await editor(page, `e.viewer.lookFrom(e.viewer.active.id, "top")`);
  // (The view turns there over a moment: until its handle stays put.)
  let was = "";
  await expect
    .poll(async () => {
      const now = JSON.stringify(await editor(page, `e.viewer.pathHandleOnScreen(0)`));
      const still = now === was && now !== "null";
      was = now;
      return still;
    })
    .toBe(true);
  const middle = await editor(
    page,
    `(() => {
      const r = e.doc.files[0].lines.find((l) => l.kind === "ref" && l.file === "30104-flex-1.ldr").m;
      const p = [0, 1.5, 150];
      const q = [0, 1, 2].map((i) => r[3 * i] * p[0] + r[3 * i + 1] * p[1] + r[3 * i + 2] * p[2] + r[9 + i]);
      return e.viewer.modelPointOnScreen(q[0], q[1], q[2]);
    })()`,
  );
  await drag(page, await editor(page, `e.viewer.pathHandleOnScreen(0)`), middle);
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Move Point");
  const got = await editor(
    page,
    `(() => {
      const f = ${file};
      const points = f.lines.filter((l) => l.kind === "raw" && l.text.includes("PATH_POINT"));
      const links = f.lines.filter((l) => l.kind === "ref" && l.file.toLowerCase() === "30104k02.dat").map((l) => l.m[10]);
      const ends = f.lines.filter((l) => l.kind === "ref" && l.file.toLowerCase() === "30104k01.dat").map((l) => l.m[10]);
      return { points: points.length, low: Math.max(...links), ends };
    })()`,
  );
  expect(got.points).toBeGreaterThan(2);
  expect(got.low).toBeGreaterThan(Math.max(...got.ends) + 10);
  expect(await editor(page, `e.selectionProperties().flex.length`)).toBeCloseTo(length, 0);
  expect(await lines(`l.kind === "ref" && l.file.toLowerCase() === "30104k02.dat"`)).toHaveLength(21);
  expect(errors).toEqual([]);
});

test("a rubber belt is a loop round its pulleys, its length kept: double-clicked, it goes round two; a pulley's radius set", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("85543.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  await expect.poll(() => editor(page, `e.selectionProperties().file`)).toBe("85543.dat");
  expect(await editor(page, `e.selectionProperties().flex.kind.family`)).toBe("belt");
  const length = Math.PI * 15 * 2.5;
  const flexLength = () => editor(page, `e.selectionProperties().flex.length`) as Promise<number>;
  expect(await flexLength()).toBeCloseTo(length, 0);
  const file = `e.doc.files.find((f) => f.name === "85543-flex-1.ldr")`;
  const points = () => editor(page, `${file}.lines.filter((l) => l.kind === "raw" && l.text.includes("PATH_POINT")).length`);
  expect(await points()).toBe(1);
  expect(await editor(page, `${file}.lines.filter((l) => l.kind === "ref").every((l) => l.file === "4-4cyli.dat")`)).toBe(true);
  // No twist, hang or shapes for a belt: it says how it is edited instead.
  await expect(page.getByTestId("flex-belt-hint")).toBeVisible();
  await expect(page.getByTestId("flex-twist")).toHaveCount(0);

  // Double-clicked on the belt: a pulley there, the belt round it and the one it went round (both a pulley's size).
  const onBelt = await editor(
    page,
    `(() => {
      const r = e.doc.files[0].lines.find((l) => l.kind === "ref" && l.file === "85543-flex-1.ldr").m;
      const p = [18.75, 0, 0];
      const q = [0, 1, 2].map((i) => r[3 * i] * p[0] + r[3 * i + 1] * p[1] + r[3 * i + 2] * p[2] + r[9 + i]);
      return e.viewer.modelPointOnScreen(q[0], q[1], q[2]);
    })()`,
  );
  await page.mouse.dblclick(onBelt.clientX, onBelt.clientY);
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Add Point");
  expect(await points()).toBe(2);
  expect(await flexLength()).toBeCloseTo(length, 0);
  expect(await editor(page, `e.selectionProperties().point.radius`)).toBe(8.5);

  // The pulley made bigger: the belt still its length, the pulley nearer the other.
  const near = () =>
    editor(
      page,
      `(() => { const [a, b] = ${file}.lines.filter((l) => l.kind === "raw" && l.text.includes("PATH_POINT")).map((l) => l.text.match(/posOri=(\\S+) (\\S+) (\\S+)/).slice(1).map(Number)); return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); })()`,
    ) as Promise<number>;
  const apart = await near();
  await page.getByTestId("point-radius").fill("12");
  await page.getByTestId("point-radius").press("Enter");
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Point Radius");
  expect(await editor(page, `e.selectionProperties().point.radius`)).toBe(12);
  expect(await flexLength()).toBeCloseTo(length, 0);
  expect(await near()).toBeLessThan(apart - 1);
  await expect(page.getByTestId("flex-too-short")).toHaveCount(0);

  // Hang is refused (no ends); Delete Point leaves one pulley, the belt round it as it lies on its own.
  expect(await editor(page, `e.hangFlexPart()`)).toBe(false);
  expect(await editor(page, `e.deletePathPoint()`)).toBe(true);
  expect(await points()).toBe(1);
  expect(await flexLength()).toBeCloseTo(length, 0);
  expect(errors).toEqual([]);
});

test("a tube's point made a circle point from Properties: round it, the other way round, then a plain point again", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("14653-f1.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  // An end can't be one: no checkbox for it.
  await editor(page, `e.pickPathPoint(0)`);
  await expect(page.getByTestId("point-heading")).toHaveText(/Start/);
  await expect(page.getByTestId("point-circle")).toHaveCount(0);

  // A point between the ends, moved across so the tube bends through it.
  const a = (await editor(page, `e.viewer.pathHandleOnScreen(0)`)) as Point;
  const b = (await editor(page, `e.viewer.pathHandleOnScreen(1)`)) as Point;
  await page.mouse.dblclick((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
  await expect.poll(async () => (await pointLines(page)).length).toBe(3);
  await editor(page, `e.movePathPointBy(0, 20)`);
  const length = () => editor(page, `e.selectionProperties().flex.length`) as Promise<number>;

  const circle = page.getByTestId("point-circle");
  await expect(circle).not.toBeChecked();
  await circle.check();
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Circle Point");
  expect((await pointLines(page))[1]).toMatch(/\[type=circle\].*\[cirR=8mm\].*\[cirDir=(xy|zy)C?CW\]/);
  expect(await editor(page, `e.selectionProperties().point.radius`)).toBe(20);
  const round = await length();

  // Round the other side: a longer way (round the far side of the circle).
  const was = await editor(page, `e.selectionProperties().point.clockwise`);
  await page.getByTestId("point-wrap").click();
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Point Wrap");
  expect(await editor(page, `e.selectionProperties().point.clockwise`)).toBe(!was);
  expect(await length()).toBeGreaterThan(round + 20);
  await editor(page, `e.undo()`);

  // A plain point again.
  await expect(page.getByTestId("point-circle")).toBeChecked();
  await page.getByTestId("point-circle").uncheck();
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Plain Point");
  expect((await pointLines(page))[1]).toMatch(/\[type=bezier\]/);
  expect((await pointLines(page))[1]).not.toMatch(/cirR|cirDir/);
  expect(await editor(page, `e.selectionProperties().point.radius`)).toBeNull();
  expect(errors).toEqual([]);
});

test("a bent tube's pieces are bent in the sun's shadow and the sky's depth too, as they are drawn", async ({ page }) => {
  const errors = await openModel(page, "pyramid4", "realistic");
  await editor(page, `e.viewer.setSkySource("atlas")`);
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await editor(page, `e.addPartAt("14653-f1.dat", 4, ${box.x + box.width * 0.3}, ${box.y + box.height * 0.6})`);
  await expect.poll(() => editor(page, `e.viewer.pathHandleOnScreen(1)`)).not.toBeNull();
  const radius = page.getByTestId("flex-radius");
  await radius.fill("25");
  await radius.press("Enter");
  await radius.blur();
  await page.getByTestId("flex-shape-arc").click();
  await expect.poll(() => editor(page, `window.brickedStore.undoLabel`)).toBe("Shape");
  await editor(page, `e.select([])`);
  // The programs drawn with: those for instanced copies, by kind, and whether they bend.
  const bending = () =>
    page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const r = (window as any).brickedStore.editor.viewer.renderer;
      const gl = r.getContext() as WebGL2RenderingContext;
      const out: Record<string, boolean> = {};
      for (const p of r.info.programs as { program: WebGLProgram }[]) {
        const vs = gl.getAttachedShaders(p.program)!.find((s) => gl.getShaderParameter(s, gl.SHADER_TYPE) === gl.VERTEX_SHADER)!;
        const src = gl.getShaderSource(vs)!;
        if (!src.includes("#define USE_INSTANCING")) continue;
        const kind = (src.match(/#define SHADER_TYPE (\w+)/) ?? [])[1];
        out[kind] = (out[kind] ?? false) || (src.includes("#define BEND") && src.includes("bentMatrix(instanceMatrix"));
      }
      return out;
    });
  // The parts themselves, their depth for the sun's shadow map, and for the sky (drawn with a plain material).
  await expect.poll(bending).toMatchObject({ MeshPhysicalMaterial: true, MeshDepthMaterial: true, MeshBasicMaterial: true });
  expect(errors).toEqual([]);
});
