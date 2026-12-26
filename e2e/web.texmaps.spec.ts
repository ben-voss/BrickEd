// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import path from "node:path";
import { expect, test, type Download, type Page } from "@playwright/test";
import { command, openModel } from "./helpers.ts";
import { exampleModel } from "../build/devPaths.ts";

// A white 2 x 4 tile printed with LDraw's texmap extension (87079pxf: a yellow and red "DEFENDER"
// on black, its image in the library's parts/textures/), beside the same tile plain (87079).
const MODEL = (part: string) => ["0 FILE main.ldr", `1 15 0 0 0 1 0 0 0 1 0 0 0 1 ${part}`, "0 NOFILE", ""].join("\n");

/** Yellow pixels in a PNG (the print's: the tile is white, the background grey). */
async function yellow(page: Page, png: Buffer) {
  const p = await page.context().newPage();
  const n = await p.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let count = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 140 && d[i + 1] > 120 && d[i + 2] < 0.6 * d[i + 1]) count++;
    return count;
  }, png.toString("base64"));
  await p.close();
  return n;
}

async function show(page: Page, part: string, name = `${part}.ldr`, text = MODEL(part)) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  await (await chooser).setFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  await expect
    .poll(() =>
      page.evaluate((n) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const e = (window as any).brickedStore.editor;
        return e.name === n && !e.loading && !!e.lastSync;
      }, name),
    )
    .toBe(true);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const missing = await page.evaluate(() => (window as any).brickedStore.editor.lastSync.missing as string[]);
  expect(missing).toEqual([]);
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (window as any).brickedStore.editor.viewer;
    v.setDepthOfField(false);
    v.setAxisIndicator("off");
    v.frameModel();
  });
  const view = page.locator(".viewport-host").filter({ visible: true });
  // (Until it has settled: the realistic renderer refines its first frames.)
  await page.waitForTimeout(1500);
  return yellow(page, await view.screenshot());
}

for (const style of ["editor", "realistic"] as const)
  test(`a part printed with a texmap shows its image (${style})`, async ({ page }) => {
    await openModel(page, "pyramid4", style);
    const printed = await show(page, "87079pxf.dat");
    const plain = await show(page, "87079.dat");
    expect(plain).toBeLessThan(50);
    expect(printed).toBeGreaterThan(2000);
  });

test("a print on transparent plastic is opaque ink in the editor style too: the part's own walls don't tint it", async ({ page }) => {
  // The same printed tile in white, clear and trans-red, seen from above: its black is black on all three. (The
  // tile's walls under the print, drawn after it, used to wash it out: about half as much of it was dark.)
  await openModel(page, "pyramid4", "editor");
  const tile = (colour: number) => ["0 FILE main.ldr", `1 ${colour} 0 0 0 1 0 0 0 1 0 0 0 1 87079pxf.dat`, "0 NOFILE", ""].join("\n");
  const view = page.locator(".viewport-host").filter({ visible: true });
  /** Pixels darker than 100: the print's black. */
  const dark = async () => {
    const png = await view.screenshot();
    return page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, img.width, img.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (Math.max(d[i], d[i + 1], d[i + 2]) < 100) n++;
      return n;
    }, png.toString("base64"));
  };
  const counts: number[] = [];
  for (const c of [15, 47, 36]) {
    await show(page, "", `t${c}.ldr`, tile(c));
    counts.push(await dark());
  }
  expect(counts[0]).toBeGreaterThan(10_000);
  expect(counts[1] / counts[0]).toBeGreaterThan(0.8);
  expect(counts[2] / counts[0]).toBeGreaterThan(0.8);
});

test("a texmap in a submodel lays its image on the parts there, its image given the older way", async ({ page }) => {
  await openModel(page, "pyramid4", "editor");
  // A yellow image, given as `0 FILE` then `0 !DATA START`, its base64 straight after "!:".
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 16;
    const g = c.getContext("2d")!;
    g.fillStyle = "#f0d000";
    g.fillRect(0, 0, 16, 16);
    return c.toDataURL("image/png").split(",")[1];
  });
  const model = (texmap: boolean) =>
    [
      "0 FILE main.ldr",
      "1 15 0 0 0 1 0 0 0 1 0 0 0 1 printed.ldr",
      "0 FILE printed.ldr",
      ...(texmap ? ["0 !TEXMAP START PLANAR -20 0 -20 20 0 -20 -20 0 20 yellow.png"] : []),
      "1 16 0 0 0 1 0 0 0 1 0 0 0 1 3068b.dat",
      ...(texmap ? ["0 !TEXMAP END"] : []),
      "",
      "0 FILE yellow.png",
      "0 !DATA START",
      ...png.match(/.{1,76}/g)!.map((l) => `0 !:${l}`),
      "0 !DATA END",
      "",
    ].join("\n");
  const printed = await show(page, "", "printed.mpd", model(true));
  const plain = await show(page, "", "plain.mpd", model(false));
  expect(plain).toBeLessThan(50);
  expect(printed).toBeGreaterThan(2000);
});

test("the part preview shows a texmap's image too", async ({ page }) => {
  // (Picked as the parts panel keeps it: printed parts are listed under their plain part.)
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("bricked.library.picked", "87079pxf.dat"));
  await page.reload();
  await expect(page.locator(".preview .caption")).toContainText("DEFENDER");
  const view = page.locator(".preview .view");
  await expect.poll(async () => yellow(page, await view.screenshot()), { timeout: 10_000 }).toBeGreaterThan(500);
});

test("a texmap's image embedded in the model (0 !DATA) is drawn, and the model saves as it was", async ({ page }) => {
  await openModel(page, "pyramid4", "editor");
  // A yellow image, made in the page, embedded in an MPD whose own part (a white square) is printed with it.
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 16;
    const g = c.getContext("2d")!;
    g.fillStyle = "#f2cd37";
    g.fillRect(0, 0, 16, 16);
    return c.toDataURL("image/png").split(",")[1];
  });
  const lines = png.match(/.{1,76}/g)!.map((l) => `0 !: ${l}`);
  const model = [
    "0 FILE main.ldr",
    "1 15 0 0 0 1 0 0 0 1 0 0 0 1 printed.dat",
    "0 NOFILE",
    "0 FILE printed.dat",
    "0 Printed square",
    "0 !LDRAW_ORG Unofficial_Part",
    "0 BFC CERTIFY CCW",
    "0 !TEXMAP START PLANAR -40 0 -40 40 0 -40 -40 0 40 e2e-own-yellow.png",
    "0 !: 4 16 -40 0 -40 -40 0 40 40 0 40 40 0 -40",
    "0 !TEXMAP FALLBACK",
    "4 16 -40 0 -40 -40 0 40 40 0 40 40 0 -40",
    "0 !TEXMAP END",
    "0 NOFILE",
    "0 !DATA e2e-own-yellow.png",
    ...lines,
    "",
  ].join("\n");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  await (await chooser).setFiles({ name: "own.mpd", mimeType: "text/plain", buffer: Buffer.from(model) });
  await expect
    .poll(() =>
      page.evaluate(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const e = (window as any).brickedStore.editor;
        return e.name === "own.mpd" && !e.loading && !!e.lastSync;
      }),
    )
    .toBe(true);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  expect(await page.evaluate(() => (window as any).brickedStore.editor.lastSync.missing)).toEqual([]);
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (window as any).brickedStore.editor.viewer;
    v.setDepthOfField(false);
    v.setAxisIndicator("off");
    v.frameModel();
  });
  await page.waitForTimeout(1000);
  const view = page.locator(".viewport-host").filter({ visible: true });
  expect(await yellow(page, await view.screenshot())).toBeGreaterThan(5000);
  // The model tree shows the part, not the image.
  await expect(page.locator(".tree")).not.toContainText("e2e-own-yellow");
  // Saved (downloaded, in the browser) as it was read.
  const download = page.waitForEvent("download");
  await page.keyboard.press("ControlOrMeta+s");
  const saved = await (await download).path();
  expect((await import("node:fs")).readFileSync(saved, "utf8")).toBe(model);
});

const STUDIO_SAMPLE = exampleModel("studio_texmaps1.io") ?? "";

test("Studio's textures (PE_TEX_INFO) on a Studio file's custom parts are drawn", async ({ page }) => {
  test.skip(!fs.existsSync(STUDIO_SAMPLE), "needs buildinginstructions.js's Studio sample");
  // (Realistic: it draws no black edge lines, so black is the textures' checkers.)
  await openModel(page, "pyramid4", "realistic");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  await (await chooser).setFiles(STUDIO_SAMPLE);
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const e = (window as any).brickedStore.editor;
          return e.name === "studio_texmaps1.ldr" && !e.loading && !!e.lastSync;
        }),
      { timeout: 60_000 },
    )
    .toBe(true);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  expect(await page.evaluate(() => (window as any).brickedStore.editor.lastSync.missing)).toEqual([]);
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (window as any).brickedStore.editor.viewer;
    v.setDepthOfField(false);
    v.setAxisIndicator("off");
    v.frameModel();
  });
  await page.waitForTimeout(1500);
  const png = await page.locator(".viewport-host").filter({ visible: true }).screenshot();
  const p = await page.context().newPage();
  const black = await p.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 45 && d[i + 1] < 45 && d[i + 2] < 45) n++;
    return n;
  }, png.toString("base64"));
  await p.close();
  // (About 2,750 with them, at the test's screen size; about 850 without, the darkest shade of the black parts.)
  expect(black).toBeGreaterThan(1800);
});

// The examples of printed parts (build/examples/makeTextureExamples.ts writes them): each opens with nothing missing.
/** Opens one of the examples/ models (after pyramid4, to have the app up), once it is drawn. */
async function openExample(page: Page, file: string) {
  await openModel(page, "pyramid4");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "File" }).click();
  await page.getByRole("menuitem", { name: "Open…" }).click();
  await (await chooser).setFiles(`examples/${file}`);
  await expect
    .poll(() =>
      page.evaluate(
        (n) => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const e = (window as any).brickedStore.editor;
          return e.name === n && !e.loading && !!e.lastSync;
        },
        file.replace(/\.io$/, ".ldr"),
      ),
    )
    .toBe(true);
}

for (const file of ["texmaps-library.ldr", "texmaps-own.mpd", "texmaps-studio.io"])
  test(`the printed parts example ${file} opens with every part and image`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openExample(page, file);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await page.evaluate(() => (window as any).brickedStore.editor.lastSync.missing)).toEqual([]);
    expect(errors).toEqual([]);
  });

/** How many texmap layers are in use (see texmaps.ts). */
const usedLayers = (page: Page) =>
  page.evaluate(async (file) => {
    // (The app's own module: the dev server serves files outside its root under /@fs/.)
    const m = await import(/* @vite-ignore */ `/@fs${file}`);
    await new Promise((r) => setTimeout(r, 50)); // (past takeImages' hold)
    return (m.texmapLayers() as { name: string; refs: number }[]).length;
  }, path.resolve("src/render/texmaps.ts"));

test("a document's images are freed when it closes, and come back when it opens again", async ({ page }) => {
  const layers = () => usedLayers(page);
  await openModel(page, "pyramid4");
  const before = await layers();
  await openExample(page, "texmaps-library.ldr");
  const open = await layers();
  expect(open - before).toBeGreaterThanOrEqual(8);
  await command(page, "close");
  await expect.poll(layers).toBe(before);
  // Opened again, every print is back (and drawn: the shown model has its layers again).
  await openExample(page, "texmaps-library.ldr");
  expect(await layers()).toBe(open);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  expect(await page.evaluate(() => (window as any).brickedStore.editor.lastSync.missing)).toEqual([]);
});

test("a part's images are freed with its geometry once it is long unused, and asked for again when it is back", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openExample(page, "texmaps-library.ldr");
  const open = await usedLayers(page);
  await command(page, "select-all");
  await command(page, "delete");
  await expect.poll(() => usedLayers(page)).toBe(open); // (kept a while: KEEP_UNUSED)
  // As if many other parts had gone unused since (more than KEEP_UNUSED): these are the oldest, and go.
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const v = (window as any).brickedStore.editor.viewer;
    for (let i = 0; i < 100; i++) v.unused.add(`unused${i}.dat`);
    v.dropUnused();
  });
  expect(await usedLayers(page)).toBe(0);
  // Back (undo): its geometry fetched again, and its images, which the worker had sent before.
  await command(page, "undo");
  await expect.poll(() => usedLayers(page)).toBe(open);
  await expect
    .poll(() =>
      page.evaluate(async (file) => {
        const m = await import(/* @vite-ignore */ `/@fs${file}`);
        const ls = m.texmapLayers() as { layer: number }[];
        // Every layer has its image (no layer left clear).
        return ls.every((l) => (m.layerPixels(l.layer) as { pixels: Uint8Array }).pixels.some((v) => v !== 0));
      }, path.resolve("src/render/texmaps.ts")),
    )
    .toBe(true);
  expect(errors).toEqual([]);
});

test("export as glTF carries the prints: images baked onto their colours, with texture coordinates", async ({ page }) => {
  await openExample(page, "texmaps-own.mpd");
  const download = page.waitForEvent("download");
  await command(page, "export-gltf");
  const bytes = fs.readFileSync((await (await download).path())!);
  const json = JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)));
  // Its four images, on a colour or two each.
  expect(json.images.length).toBeGreaterThanOrEqual(4);
  expect(json.images.every((im: { mimeType: string }) => im.mimeType === "image/png")).toBe(true);
  const printed = json.materials.filter(
    (m: { pbrMetallicRoughness?: { baseColorTexture?: object } }) => m.pbrMetallicRoughness?.baseColorTexture,
  );
  expect(printed.length).toBe(json.textures.length);
  const prims = json.meshes.flatMap((m: { primitives: { attributes: Record<string, number>; material: number }[] }) => m.primitives);
  const withPrint = prims.filter((p: { material: number }) => printed.includes(json.materials[p.material]));
  expect(withPrint.length).toBeGreaterThan(0);
  for (const p of withPrint) expect(p.attributes.TEXCOORD_0).toBeDefined();
});

test("export as OBJ carries the prints: baked PNGs beside it, named by its MTL, on faces with texture coordinates", async ({ page }) => {
  await openExample(page, "texmaps-own.mpd");
  const got = new Map<string, Download>();
  page.on("download", (d) => got.set(d.suggestedFilename(), d));
  await command(page, "export-obj");
  await expect.poll(() => got.has("texmaps-own.mtl")).toBe(true);
  const mtl = fs.readFileSync((await got.get("texmaps-own.mtl")!.path())!, "utf8");
  const maps = [...mtl.matchAll(/^map_Kd (?:-clamp on )?(\S+)$/gm)].map((m) => m[1]);
  expect(maps.length).toBeGreaterThanOrEqual(4);
  expect(maps[0]).toBe("texmaps-own-print-1.png");
  await expect.poll(() => maps.every((f) => got.has(f))).toBe(true);
  for (const f of maps) {
    const png = fs.readFileSync((await got.get(f)!.path())!);
    expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
  }
  const obj = fs.readFileSync((await got.get("texmaps-own.obj")!.path())!, "utf8");
  expect(obj).toMatch(/^vt [\d.]+ [\d.]+$/m);
  // Each printed material's faces have texture coordinates; the others none.
  const printed = new Set([...mtl.matchAll(/^newmtl (\S+)\n(?:(?!newmtl)[\s\S])*?map_Kd/gm)].map((m) => m[1]));
  let material = "";
  for (const line of obj.split("\n")) {
    if (line.startsWith("usemtl ")) material = line.slice(7);
    else if (line.startsWith("f ")) expect(/\/\d+\//.test(line.split(" ")[1])).toBe(printed.has(material));
  }
});
