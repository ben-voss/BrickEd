// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { command, openModel, state } from "./helpers.ts";

// Replace with Fewer Parts, with the library's own parts: three plates are a
// brick, shown in their place until kept or put back.

let opened = 0;
async function open(page: Page, lines: string[]) {
  const name = `r${++opened}.ldr`;
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  const text = ["0 FILE main.ldr", ...lines, "0 NOFILE", ""].join("\n");
  await (await chooser).setFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await expect.poll(() => page.evaluate(() => (window as any).brickedStore.editor.name)).toBe(name);
  await expect.poll(async () => (await state(page)).placements).toBe(lines.length);
}

/** The model's parts, as "colour file x y z". */
const parts = (page: Page) =>
  page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ((window as any).brickedStore.editor.doc.files[0].lines as any[])
      .filter((l) => l.kind === "ref")
      .map((l) => `${l.color} ${l.file} ${l.m.slice(9).join(" ")}`),
  );

const plate = (color: number, y: number) => `1 ${color} 0 ${y} 0 1 0 0 0 1 0 0 0 1 3020.dat`;

test("three plates become a brick, shown until kept", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await open(page, [plate(4, 0), plate(4, -8), plate(4, -16)]);
  await command(page, "select-all");
  await command(page, "replace-parts");

  const panel = page.getByTestId("replace-panel");
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("option").first()).toContainText("Brick 2 x 4");
  await expect(panel.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  // Shown in their place: a 2 × 4 brick whose top is the top plate's.
  await expect.poll(() => parts(page)).toEqual(["4 3001.dat 0 -16 0"]);

  // ↓ shows the next way (more parts, still fewer than three), ↑ goes back.
  const ways = await panel.getByRole("option").count();
  if (ways > 1) {
    await page.keyboard.press("ArrowDown");
    await expect(panel.getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
    await expect.poll(async () => (await parts(page)).length).toBeLessThan(3);
    await page.keyboard.press("ArrowUp");
  }
  await expect.poll(() => parts(page)).toEqual(["4 3001.dat 0 -16 0"]);

  // Return keeps it: one undo step.
  await page.keyboard.press("Enter");
  await expect(panel).toBeHidden();
  expect((await state(page)).undoLabel).toBe("Replace Parts");
  await command(page, "undo");
  await expect.poll(() => parts(page)).toEqual(["4 3020.dat 0 0 0", "4 3020.dat 0 -8 0", "4 3020.dat 0 -16 0"]);
  expect(errors).toEqual([]);
});

test("Esc puts the parts back, and a smooth top is noted", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await open(page, [plate(4, 0), plate(4, -8), "1 4 0 -16 0 1 0 0 0 1 0 0 0 1 87079.dat"]);
  await command(page, "select-all");
  await command(page, "replace-parts");
  const panel = page.getByTestId("replace-panel");
  await expect(panel.getByRole("option").first()).toContainText("Studs where the top was smooth");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect.poll(() => parts(page)).toEqual(["4 3020.dat 0 0 0", "4 3020.dat 0 -8 0", "4 87079.dat 0 -16 0"]);
  expect((await state(page)).selection).toBe(3);
  expect((await state(page)).dirty).toBe(false);
  expect(errors).toEqual([]);
});

test("says why when the parts can't be fewer", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  // A 1 × 2 plate (3023, which the library has moved to 3023b) and a 1 × 1 brick beside its end.
  await open(page, ["1 4 0 0 0 1 0 0 0 1 0 0 0 1 3023.dat", "1 4 10 0 20 1 0 0 0 1 0 0 0 1 3005.dat"]);
  await command(page, "select-all");
  await command(page, "replace-parts");
  await expect(page.locator(".notice")).toContainText("No fewer parts fill the space these parts do");
  await expect(page.getByTestId("replace-panel")).toBeHidden();
  expect(errors).toEqual([]);
});

test("slopes side by side become a wider slope", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  // Three 1 × 1 cheese slopes in a row, and a 45° 2 × 1 beside a 2 × 2.
  await open(page, [
    ...[0, 20, 40].map((x) => `1 4 ${x} 0 100 1 0 0 0 1 0 0 0 1 54200.dat`),
    "1 1 0 0 0 1 0 0 0 1 0 0 0 1 3040b.dat",
    "1 1 30 0 0 1 0 0 0 1 0 0 0 1 3039.dat",
  ]);
  await command(page, "select-all");
  await command(page, "replace-parts");
  const panel = page.getByTestId("replace-panel");
  await expect(panel.getByRole("option").first()).toContainText("Slope 31 1 x 3 x 0.667, Slope 45 2 x 3");
  await expect(panel.getByRole("option").first()).toContainText("2 parts for 5");
  await expect.poll(async () => (await parts(page)).sort()).toEqual(["1 3038.dat 20 0 0", "4 7825.dat 20 0 100"]);
  await page.keyboard.press("Enter");
  await expect(panel).toBeHidden();
  expect(errors).toEqual([]);
});

test("plates in an L become a corner plate, and baseplates one baseplate", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const one = (x: number, z: number) => `1 4 ${x} 0 ${z} 1 0 0 0 1 0 0 0 1 3024.dat`;
  await open(page, [one(20, 0), one(0, 20), one(20, 20)]);
  await command(page, "select-all");
  await command(page, "replace-parts");
  const panel = page.getByTestId("replace-panel");
  await expect(panel.getByRole("option").first()).toContainText("Plate 2 x 2 Corner");
  // The corner plate turned so its gap is where the plates' was (at x 0, z 0): every cell it fills is one they did.
  await expect.poll(() => parts(page)).toEqual(["4 2420.dat 20 0 20"]);
  const turn = await page.evaluate(() =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ((window as any).brickedStore.editor.doc.files[0].lines as { kind: string; m: number[] }[])
      .find((l) => l.kind === "ref")!
      .m.slice(0, 9),
  );
  expect(turn).toEqual([-1, 0, 0, 0, 1, 0, 0, 0, -1]);
  await page.keyboard.press("Escape");

  await open(
    page,
    [-160, 160].flatMap((x) => [-160, 160].map((z) => `1 2 ${x} 0 ${z} 1 0 0 0 1 0 0 0 1 3867.dat`)),
  );
  await command(page, "select-all");
  await command(page, "replace-parts");
  await expect(panel.getByRole("option").first()).toContainText("Baseplate 32 x 32");
  await expect.poll(() => parts(page)).toEqual(["2 3811.dat 0 0 0"]);
  await page.keyboard.press("Enter");
  expect(errors).toEqual([]);
});

test("Technic bricks end to end become a longer one", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await open(page, ["1 4 -20 0 0 1 0 0 0 1 0 0 0 1 3700.dat", "1 4 20 0 0 1 0 0 0 1 0 0 0 1 3700.dat"]);
  await command(page, "select-all");
  await command(page, "replace-parts");
  const panel = page.getByTestId("replace-panel");
  await expect(panel.getByRole("option").first()).toContainText("Technic Brick 1 x 4 with Holes");
  await expect(panel.getByRole("option").first()).toContainText("Holes where the parts met");
  await expect.poll(() => parts(page)).toEqual(["4 3701.dat 0 0 0"]);
  await page.keyboard.press("Enter");
  expect(errors).toEqual([]);
});
