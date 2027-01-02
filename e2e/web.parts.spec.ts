// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { expect, test, type Page } from "@playwright/test";
import { chooseCategory, compareImages, openModel, showPartsAs } from "./helpers.ts";

/** Thumbnails of the rows on screen in the parts panel: [finished, total]. */
const onScreen = (page: Page) =>
  page.evaluate(() => {
    const box = document.querySelector(".results")!.getBoundingClientRect();
    const shown = [...document.querySelectorAll(".results .thumb")].filter((t) => {
      const r = t.getBoundingClientRect();
      return r.bottom > box.top && r.top < box.bottom;
    });
    return { done: shown.filter((t) => t.classList.contains("done")).length, total: shown.length };
  });

test("parts panel draws thumbnails of the parts on screen, in the current colour", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await showPartsAs(page, "Grid");
  await chooseCategory(page, "Brick");

  await expect
    .poll(
      async () => {
        const { done, total } = await onScreen(page);
        return total > 5 && done === total;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  // Rows far below the fold aren't drawn until they scroll into view.
  expect(await page.locator(".results .thumb.done").count()).toBeLessThan(60);

  const first = page.locator(".results .thumb img").first();
  const red = await first.getAttribute("src");
  await page.click(".chip[aria-label^='Blue']");
  await expect.poll(() => first.getAttribute("src")).not.toBe(red);

  // A picture of a red 1×1 brick: mostly red where it isn't transparent.
  await page.click(".chip[aria-label^='Red']");
  await expect.poll(() => first.getAttribute("src")).toBe(red);
  const colour = await first.evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let r = 0,
      gb = 0,
      n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 250) continue;
      r += d[i];
      gb += (d[i + 1] + d[i + 2]) / 2;
      n++;
    }
    return { cover: n / (d.length / 4), r: r / n, gb: gb / n };
  });
  expect(colour.cover).toBeGreaterThan(0.2);
  expect(colour.r).toBeGreaterThan(colour.gb * 2);

  await showPartsAs(page, "Text");
  await expect(page.locator(".results .thumb")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("parts can be filtered by a colour they were made in (from Rebrickable's data), drawn in it, and the filter cleared", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  const library = page.locator(".panel.library");
  await showPartsAs(page, "Text");
  await chooseCategory(page, "Brick");
  const numbers = () => library.locator(".results .num").allTextContents();
  await expect.poll(async () => (await numbers()).length).toBeGreaterThan(50);
  const all = await numbers();

  const made: Record<string, number[]> = (await (await page.request.get("/api/rebrickable/data")).json()).partColours;
  const filter = library.getByRole("button", { name: "Filter by colour" });
  await expect(filter).toBeEnabled();
  await filter.click();
  const colours = page.getByRole("dialog", { name: "Filter by colour" });
  // Trans-Clear (47): fewer bricks, each one Rebrickable lists in it.
  await colours.locator(".chip[data-code='47']").click();
  await expect(colours).toBeHidden();
  await expect.poll(async () => (await numbers()).length).toBeLessThan(all.length);
  const clear = await numbers();
  expect(clear.length).toBeGreaterThan(0);
  for (const n of clear) expect(made[n.toLowerCase()], n).toContain(47);
  // The button shows the colour chosen.
  await expect(library.getByRole("button", { name: "Made in Trans Clear" })).toBeVisible();

  // Pictures are drawn in the colour filtered by, not the current colour (red):
  // Blue (1) bricks are blue.
  await showPartsAs(page, "Grid");
  await library.getByRole("button", { name: "Made in Trans Clear" }).click();
  await colours.locator(".chip[data-code='1']").click();
  const blueness = () =>
    library
      .locator(".results img")
      .first()
      .evaluate(async (img: HTMLImageElement) => {
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const g = c.getContext("2d")!;
        g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height).data;
        let blue = 0;
        let solid = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] <= 200) continue;
          solid++;
          if (d[i + 2] > d[i]) blue++;
        }
        return blue / Math.max(1, solid);
      });
  await expect.poll(blueness, { timeout: 10_000 }).toBeGreaterThan(0.8);

  // Any Colour, in the colours, clears it.
  await library.getByRole("button", { name: "Made in Blue" }).click();
  await colours.getByRole("button", { name: "Any colour" }).click();
  await expect(library.getByRole("button", { name: "Filter by colour" })).toBeVisible();
  await showPartsAs(page, "Text");
  await expect.poll(async () => (await numbers()).length).toBe(all.length);
  expect(errors).toEqual([]);
});

test("part preview shows the picked part, and turns when dragged", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.evaluate(() => localStorage.removeItem("bricked.library.picked"));
  await page.reload();
  await expect(page.locator(".preview .hint")).toContainText("Click a part");

  await page.locator(".library input[type=search]").fill("3001");
  await page.locator(".results li", { has: page.locator(".num", { hasText: /^3001$/ }) }).click();
  await expect(page.locator(".preview .caption")).toContainText("Brick 2x4");
  await expect(page.locator(".preview .hint")).toHaveCount(0);

  const view = page.locator(".preview .view");
  await page.waitForTimeout(300);
  const before = await view.screenshot();
  const box = (await view.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2 + 30, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const turned = await view.screenshot();
  expect((await compareImages(page, before, turned)).over).toBeGreaterThan(500);

  // Double-click: back to the standard view.
  await view.dblclick();
  await page.waitForTimeout(300);
  expect((await compareImages(page, before, await view.screenshot())).mean).toBeLessThan(0.5);
  expect(errors).toEqual([]);
});

/** The part's extent in a screenshot of the preview: pixels unlike the corner (background). */
const partBox = (page: Page, png: Buffer) =>
  page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = new OffscreenCanvas(img.width, img.height);
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, img.width, img.height).data;
    let x0 = img.width,
      y0 = img.height,
      x1 = -1,
      y1 = -1;
    for (let y = 0; y < img.height; y++)
      for (let x = 0; x < img.width; x++) {
        const i = (y * img.width + x) * 4;
        if (Math.max(Math.abs(d[i] - d[0]), Math.abs(d[i + 1] - d[1]), Math.abs(d[i + 2] - d[2])) < 24) continue;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
    return { w: x1 - x0 + 1, h: y1 - y0 + 1, width: img.width, height: img.height };
  }, png.toString("base64"));

/**
 * The part preview's picture once it is loaded and drawn: two screenshots in a row alike (a
 * busy machine can take a while to load the part, lay the panel out and draw it).
 */
async function previewShot(page: Page): Promise<Buffer> {
  const view = page.locator(".preview .view");
  await expect(page.locator(".preview .hint", { hasText: "Loading" })).toHaveCount(0, { timeout: 30_000 });
  let last = await view.screenshot();
  await expect
    .poll(async () => {
      const shot = await view.screenshot();
      const same = shot.equals(last);
      last = shot;
      return same;
    })
    .toBe(true);
  return last;
}

test("resizing the part preview refits an untouched part and keeps a turned one", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.locator(".library input[type=search]").fill("3001");
  await page.locator(".results li", { has: page.locator(".num", { hasText: /^3001$/ }) }).click();
  await expect(page.locator(".preview .caption")).toContainText("Brick 2x4");
  const view = page.locator(".preview .view");
  const fill = (b: { w: number; h: number; width: number; height: number }) => Math.max(b.w / b.width, b.h / b.height);
  const fitted = fill(await partBox(page, await previewShot(page)));
  const big = await view.boundingBox();

  // Untouched: a narrower, taller panel shows the part just as a reset would, filling it as much.
  await page.setViewportSize({ width: 900, height: 1200 });
  await expect.poll(async () => (await view.boundingBox())!.width).toBeLessThan(big!.width);
  const small = (await view.boundingBox())!;
  expect(small.width * small.height).toBeLessThan(big!.width * big!.height * 0.9);
  const resized = await previewShot(page);
  expect(fill(await partBox(page, resized))).toBeCloseTo(fitted, 1);
  await view.dblclick();
  expect((await compareImages(page, resized, await previewShot(page))).mean).toBeLessThan(0.5);

  // Turned: a resize keeps the turn and the scale (pixels per unit follow the panel height).
  await page.mouse.move(small.x + small.width / 2, small.y + small.height / 2);
  await page.mouse.down();
  await page.mouse.move(small.x + small.width / 2 + 90, small.y + small.height / 2 + 30, { steps: 6 });
  await page.mouse.up();
  const turnedSmall = await partBox(page, await previewShot(page));
  await page.setViewportSize({ width: 1500, height: 950 });
  await expect.poll(async () => (await view.boundingBox())!.width).toBeGreaterThan(small.width);
  const turned = await previewShot(page);
  const turnedBig = await partBox(page, turned);
  expect(turnedBig.height).not.toBe(turnedSmall.height);
  expect(turnedBig.h / turnedBig.height).toBeCloseTo(turnedSmall.h / turnedSmall.height, 1);
  await view.dblclick();
  expect((await compareImages(page, turned, await previewShot(page))).over).toBeGreaterThan(500);
  expect(errors).toEqual([]);
});

test("a part's tooltip: description, file and category, BrickLink's number, its colours, its sets and years, and how many the model has", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  // The model's first part, and what Rebrickable's data says of it.
  const file: string = await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const e = (window as any).brickedStore.editor;
    return e.doc.files[0].lines.find((l: { kind: string }) => l.kind === "ref").file;
  });
  const number = file.replace(/\.dat$/i, "");
  const data = await (await page.request.get("/api/rebrickable/data")).json();
  const colours: number = data.partColours[number.toLowerCase()].length;

  await chooseCategory(page, "All categories");
  await page.locator(".library input[type=search]").fill(number);
  const item = page.locator(".results li", { has: page.locator(".num", { hasText: new RegExp(`^${number}$`, "i") }) });
  await expect(item).toBeVisible();
  // Rebrickable's data may still be loading as the window opens.
  await expect(item).toHaveAttribute("title", /BrickLink: /);
  const tip = (await item.getAttribute("title"))!.split("\n");
  expect(tip[1]).toMatch(new RegExp(`^${number}\\.dat · \\w`, "i"));
  expect(tip).toContain(`BrickLink: ${data.bricklinkParts[number.toLowerCase()] ?? number.toLowerCase()}`);
  expect(tip).toContain(`Made in ${colours} colours`);
  const [sets, first, last]: number[] = data.partSets[number.toLowerCase()];
  expect(tip).toContain(`In ${sets.toLocaleString("en")} sets, ${first}–${last}`);
  expect(tip.some((l) => /^In this model: \d+$/.test(l))).toBe(true);
  expect(tip.join("\n")).not.toMatch(/double-click/);
  expect(errors).toEqual([]);
});

test("big categories split into groups; a new category starts at the top; a part picked elsewhere is shown", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const select = page.locator(".library").getByRole("combobox", { name: "Category" });
  const results = page.locator(".library .results");
  await showPartsAs(page, "Text");

  // Brick has groups: Plain, Modified, Printed… Plain lists no printed bricks.
  await select.click();
  const options = await page.getByRole("listbox", { name: "Category" }).getByRole("option").allTextContents();
  await page.keyboard.press("Escape");
  expect(options.map((o) => o.trim())).toEqual(expect.arrayContaining(["Brick", "Brick – Plain", "Brick – Modified", "Brick – Printed"]));
  await chooseCategory(page, "Brick/Plain");
  await expect(results.locator("li").first()).toBeVisible();
  expect((await results.locator(".desc").allTextContents()).some((d) => /pattern|sticker/i.test(d))).toBe(false);

  // Scrolled down, then another category: back at the top.
  await chooseCategory(page, "Brick");
  await results.evaluate((el) => (el.scrollTop = el.scrollHeight));
  expect(await results.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await chooseCategory(page, "Plate");
  await expect.poll(() => results.evaluate((el) => el.scrollTop)).toBe(0);

  // Selecting a brick in the model picks it, and the panel goes to its category and scrolls to it.
  const box = (await page.locator(".viewport canvas").boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const file = await page.evaluate(() => (window as any).brickedStore.editor.selectedRefs()[0].file as string);
  await expect(select).toHaveText("Brick");
  const picked = results.locator("li.picked");
  await expect(picked).toBeVisible();
  expect((await picked.locator(".num").textContent())!.toLowerCase()).toBe(file.replace(/\.dat$/i, "").toLowerCase());
  await expect(picked).toBeInViewport();
  expect(errors).toEqual([]);
});

test("typing in the category dropdown finds the category, at the top of the list with its groups below", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  const select = page.locator(".library").getByRole("combobox", { name: "Category" });
  const list = page.getByRole("listbox", { name: "Category" });
  /** The highlighted entry, and how far it is from the top of the list. */
  const found = () =>
    list.evaluate((l) => {
      const id = document.querySelector('[role="combobox"][aria-label="Category"]')!.getAttribute("aria-activedescendant");
      const el = document.getElementById(id!)!;
      return { text: el.textContent!.trim(), fromTop: el.getBoundingClientRect().top - l.getBoundingClientRect().top };
    });

  // Typing with it closed opens it on the match.
  await select.focus();
  await page.keyboard.type("brick");
  await expect(list).toBeVisible();
  await expect.poll(async () => (await found()).text).toBe("Brick");
  expect((await found()).fromTop).toBeLessThan(10);
  // Its groups follow it, in sight.
  await expect(list.getByRole("option", { name: "Brick – Plain" })).toBeInViewport();

  // After a pause, a new search; Enter chooses it.
  await page.waitForTimeout(900);
  await page.keyboard.type("plate");
  await expect.poll(async () => (await found()).text).toBe("Plate");
  expect((await found()).fromTop).toBeLessThan(10);
  // The letters were the dropdown's, not the 3D view's shortcuts (P picks a pivot point).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  expect(await page.evaluate(() => (window as any).brickedStore.editor.viewer.pickingPoint)).toBe(false);
  await page.keyboard.press("ArrowDown");
  const next = (await found()).text;
  expect(next).toMatch(/^Plate – /);
  await page.keyboard.press("Enter");
  await expect(list).toBeHidden();
  await expect(select).toHaveText(next);

  // Esc closes without choosing.
  await select.click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(select).toHaveText(next);
  expect(errors).toEqual([]);
});

test("a part dragged from the panel shows only the part: its picture, not its row", async ({ page }) => {
  const errors = await openModel(page, "pyramid4");
  await chooseCategory(page, "Brick");
  const row = page.locator(".library .results li").first();
  // Pressing a part gets its picture ready for the drag.
  await row.dispatchEvent("pointerdown");
  const image = await page.waitForFunction(() => {
    const img = [...document.querySelectorAll("body > img")].find((i) => (i as HTMLImageElement).src.startsWith("blob:"));
    return img && (img as HTMLImageElement).complete ? (img as HTMLImageElement).width : null;
  });
  expect(await image.jsonValue()).toBe(96);
  expect(errors).toEqual([]);
});

test("the category dropdown leaves out categories the toggles leave empty; a new category clears the search; any of its words finds a part", async ({
  page,
}) => {
  const errors = await openModel(page, "pyramid4");
  const library = page.locator(".panel.library");
  const select = library.getByRole("combobox", { name: "Category" });
  const options = async () => {
    await select.click();
    const all = await page.getByRole("listbox", { name: "Category" }).getByRole("option").allTextContents();
    await page.keyboard.press("Escape");
    return all.map((o) => o.trim());
  };
  // Moved parts are substitutes, hidden: no Moved category, until they are shown.
  expect(await options()).not.toContain("Moved");
  await library.getByRole("button", { name: "Substitutes" }).click();
  expect(await options()).toContain("Moved");
  await library.getByRole("button", { name: "Substitutes" }).click();

  // "up down" among the plain brackets: the Up ones and the Down ones.
  await showPartsAs(page, "Text");
  await chooseCategory(page, "Bracket/Plain");
  const search = library.getByPlaceholder("Search parts");
  await search.fill("up down");
  const descs = library.locator(".results .desc");
  await expect(descs.first()).toBeVisible();
  const found = await descs.allTextContents();
  expect(found.some((d) => /\bUp\b/.test(d))).toBe(true);
  expect(found.some((d) => /\bDown\b/.test(d))).toBe(true);
  expect(found.every((d) => /up|down/i.test(d))).toBe(true);

  // Another category: the search is cleared.
  await chooseCategory(page, "Plate");
  await expect(search).toHaveValue("");
  expect(errors).toEqual([]);
});

test("the colour filter's colours stay in the window, whole, when the Parts panel is narrow", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 600 });
  await page.goto("/");
  const library = page.locator(".panel.library");
  await expect.poll(async () => (await library.boundingBox())?.width).toBeLessThan(150);
  await library.getByRole("button", { name: "Filter by colour" }).click();
  const colours = page.getByRole("dialog", { name: "Filter by colour" });
  const r = (await colours.boundingBox())!;
  expect(r.x).toBeGreaterThanOrEqual(0);
  expect(r.x + r.width).toBeLessThanOrEqual(360);
  // Not cut off by the panel: a chip at the far right of the colours can be clicked.
  const chips = colours.locator(".grid").first().locator(".chip");
  const last = chips.nth(Math.min(9, (await chips.count()) - 1));
  expect((await last.boundingBox())!.x).toBeGreaterThan((await library.boundingBox())!.width);
  await last.click();
  await expect(colours).toBeHidden();
  await expect(library.getByRole("button", { name: /^Made in / })).toBeVisible();
});
