// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

// Takes the pictures in MANUAL.md, and the README's screenshot, of the example model
// (examples/lighthouse-point.ldr). Run with `npm run manual-images`; each test writes its pictures.
import { test, type Locator, type Page } from "@playwright/test";
import fs from "node:fs";
import { chooseCategory, command, openModel } from "./helpers.ts";

const OUT = "images/manual";
const MODEL = fs.readFileSync("examples/lighthouse-point.ldr", "utf8");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

/** Opens the app on the example model (or other text), in the realistic style. */
async function lighthouse(page: Page, text = MODEL, name = "lighthouse-point.ldr") {
  await openModel(page, "pyramid4", "realistic");
  await page.evaluate(
    async ([text, name]) => {
      const e = (window as Win).brickedStore.editor;
      await e.open(text, name, null);
      await e.sync.idle();
    },
    [text, name],
  );
  await settle(page);
}

/** Lets the view finish drawing (the sky shading builds up over a few frames). */
const settle = (page: Page, ms = 3000) => page.waitForTimeout(ms);

/** The parts placed in the main model whose file is one of `files`. */
async function select(page: Page, ...files: string[]) {
  await page.evaluate((files) => {
    const e = (window as Win).brickedStore.editor;
    e.select(e.doc.files[0].lines.filter((l: Win) => l.kind === "ref" && files.includes(l.file)).map((l: Win) => l.id));
  }, files);
}

/** Moves every view's camera `f` times as far from what it looks at (below 1 is closer). */
async function zoom(page: Page, f: number) {
  await page.evaluate((f) => {
    const v = (window as Win).brickedStore.editor.viewer;
    const cameras = v.cameraStates();
    for (const c of Object.values(cameras) as Win[])
      c.position = c.position.map((p: number, i: number) => c.target[i] + (p - c.target[i]) * f);
    v.restoreCameras(cameras);
  }, f);
}

/** Moves every view's camera across (`dx`) and up (`dy`), in parts of its distance: the model goes the other way on screen. */
async function pan(page: Page, dx: number, dy: number) {
  await page.evaluate(
    ([dx, dy]) => {
      const v = (window as Win).brickedStore.editor.viewer;
      const cameras = v.cameraStates();
      const sub = (a: number[], b: number[]) => a.map((x, i) => x - b[i]);
      const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const unit = (a: number[]) => a.map((x) => x / Math.hypot(...a));
      for (const c of Object.values(cameras) as Win[]) {
        const sight = sub(c.target, c.position);
        const distance = Math.hypot(...sight);
        const right = unit(cross(sight, c.up ?? [0, 1, 0]));
        const up = unit(cross(right, sight));
        const by = right.map((r, i) => (r * dx + up[i] * dy) * distance);
        c.position = c.position.map((p: number, i: number) => p + by[i]);
        c.target = c.target.map((p: number, i: number) => p + by[i]);
      }
      v.restoreCameras(cameras);
    },
    [dx, dy],
  );
}

/** A docked panel, by its tab's name. */
const panel = (page: Page, title: string) =>
  page.locator(".dv-groupview").filter({ has: page.locator(".dv-tab", { hasText: new RegExp(`^${title}$`) }) });

/** Saves a picture of the page, of an element, or of the box round several: a JPEG for a name ending .jpg (the 3D views, which are large as PNGs), else a PNG. */
async function save(page: Page, name: string, ...parts: Locator[]) {
  const jpeg = name.endsWith(".jpg");
  const path = `${OUT}/${jpeg ? name : `${name}.png`}`;
  const kind = jpeg ? ({ type: "jpeg", quality: 85 } as const) : {};
  if (parts.length === 0) return void (await page.screenshot({ path, ...kind }));
  const boxes = await Promise.all(parts.map(async (p) => (await p.boundingBox())!));
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const width = Math.max(...boxes.map((b) => b.x + b.width)) - x;
  const height = Math.max(...boxes.map((b) => b.y + b.height)) - y;
  await page.screenshot({ path, clip: { x, y, width, height }, ...kind });
}

/** Numbered badges just after elements (a panel's name, say), as in a diagram. */
async function badges(page: Page, marks: [number, Locator][]) {
  for (const [n, target] of marks) {
    const b = (await target.first().boundingBox())!;
    const [x, y] = [b.x + b.width + 6, b.y + b.height / 2 - 14];
    await page.evaluate(
      ([n, x, y]) => {
        const d = document.createElement("div");
        d.textContent = String(n);
        d.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:28px;height:28px;border-radius:50%;background:#f5b800;color:#111;font:bold 16px/28px system-ui;text-align:center;z-index:99999;box-shadow:0 0 0 3px #111;pointer-events:none`;
        document.body.append(d);
      },
      [n, x, y],
    );
  }
}

const views = (page: Page) => page.locator(".views");
const tab = (page: Page, title: string) => page.locator(".dv-tab", { hasText: new RegExp(`^${title}$`) });

test.beforeAll(() => fs.mkdirSync(OUT, { recursive: true }));

test("screenshot", async ({ page }) => {
  await lighthouse(page);
  await zoom(page, 0.8);
  await chooseCategory(page, "Boat");
  await select(page, "2551.dat");
  await settle(page);
  await page.screenshot({ path: "images/screenshot.png" });
});

test("start page", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("start-page").waitFor();
  const chooser = page.waitForEvent("filechooser");
  await page.getByTestId("start-page").getByText("Open…").click();
  await (await chooser).setFiles({ name: "lighthouse-point.ldr", mimeType: "text/plain", buffer: Buffer.from(MODEL) });
  await page.waitForFunction(() => (window as Win).brickedStore?.editor?.lastSync);
  await settle(page, 6000);
  await command(page, "start-page");
  await settle(page, 1500);
  await save(page, "start-page");
});

test("library setup", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("start-page").waitFor();
  // As the first time BrickEd is used, with no library (here, one is in use: only the dialog is shown).
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("bricked:library-setup")));
  const setup = page.locator("dialog[open][data-testid=library-setup]");
  // Both open, as when neither is set up, in the packaged app's default folders on a Mac (not this computer's).
  for (const source of ["library", "rebrickable"]) {
    await setup.getByTestId(`setup-${source}-change`).click();
    await setup.getByLabel(`Download ${source} folder`).fill(`~/Library/Application Support/bricked/${source}`);
  }
  await save(page, "library-setup", setup);
});

test("library settings", async ({ page }) => {
  // Settings > Library as on a Mac, in the packaged app's default folders (not this computer's), with a newer
  // official zip on library.ldraw.org: the page is told so instead of asking.
  const folder = (source: string) => `~/Library/Application Support/bricked/${source}`;
  const day = (d: string) => Date.parse(`${d}T12:00:00Z`);
  const zip = (id: string, file: string, size: number, modified: number) => ({ id, file, size, modified });
  await page.route("**/api/library", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const status = await (await route.fetch()).json();
    const zips = [zip("official", "complete.zip", 137e6, day("2026-12-15")), zip("unofficial", "ldrawunf.zip", 70e6, day("2026-12-15"))];
    await route.fulfill({ json: { ...status, path: folder("library"), saved: null, defaultPath: folder("library"), zips } });
  });
  await page.route("**/api/rebrickable", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const status = await (await route.fetch()).json();
    const files = [zip("all", "all_downloads.zip", 20.6e6, day("2026-12-31"))];
    const at = folder("rebrickable");
    await route.fulfill({ json: { ...status, path: at, saved: null, defaultPath: at, folder: at, files, modified: day("2026-12-31") } });
  });
  const latest = (id: string, file: string) => ({ id, file, state: "latest", modified: null, size: null, notify: false });
  await page.route("**/api/library/updates", (route) =>
    route.fulfill({
      json: {
        enabled: true,
        checking: false,
        library: {
          path: folder("library"),
          checkedAt: new Date().setHours(9, 10),
          files: [
            { id: "official", file: "complete.zip", state: "newer", modified: day("2026-12-30"), size: 139e6, notify: true },
            latest("unofficial", "ldrawunf.zip"),
          ],
          available: true,
        },
        rebrickable: {
          path: folder("rebrickable"),
          checkedAt: new Date().setHours(9, 10),
          files: [latest("all", "all_downloads.zip")],
          available: false,
        },
      },
    }),
  );
  await page.goto("/");
  await page.getByTestId("start-page").waitFor();
  await command(page, "settings");
  const dialog = page.locator("dialog.settings[open]");
  await dialog.getByRole("tab", { name: "Library" }).click();
  await dialog.getByTestId("library-update-available").waitFor();
  await save(page, "library-updates", dialog);
  await page.keyboard.press("Escape");
  // And the start page's notice.
  await save(page, "update-notice", page.getByTestId("update-notice"));
});

test("window", async ({ page }) => {
  await lighthouse(page);
  await zoom(page, 0.8);
  await settle(page);
  await badges(page, [
    [1, page.locator(".toolbar .brand")],
    [2, page.getByText("lighthouse-point.ldr", { exact: true }).first()],
    [3, tab(page, "Parts")],
    [4, tab(page, "Part")],
    [5, tab(page, "Colours")],
    [6, views(page).locator(".name").first()],
    [7, tab(page, "Model Tree")],
    [8, tab(page, "Properties")],
    [9, tab(page, "Parts List")],
    [10, page.locator(".steps .all")],
  ]);
  await save(page, "window.jpg");
});

test("adding parts", async ({ page }) => {
  await lighthouse(page);
  await chooseCategory(page, "Slope");
  await page.locator(".library .num").first().click();
  await settle(page, 2000);
  await save(page, "parts", panel(page, "Parts"), panel(page, "Part"));
});

test("selecting and moving", async ({ page }) => {
  await lighthouse(page);
  await select(page, "2551.dat");
  await command(page, "frame-selection");
  await zoom(page, 1.5);
  await pan(page, 0, 0.04);
  await settle(page);
  await save(page, "selected.jpg", views(page));
  await save(page, "properties", panel(page, "Properties"));
  await save(page, "colours", panel(page, "Colours"));
  await save(page, "toolbar", page.locator(".toolbar"));
  // The right-click menu, over the boat in the middle of the view.
  const box = (await views(page).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
  await page.locator(".context-menu").waitFor();
  const menu = (await page.locator(".context-menu").boundingBox())!;
  await page.screenshot({
    path: `${OUT}/right-click.png`,
    clip: { x: menu.x - 8, y: menu.y - 8, width: menu.width + 16, height: menu.height + 16 },
  });
});

test("submodels and steps", async ({ page }) => {
  await lighthouse(page);
  await zoom(page, 0.8);
  await save(page, "model-tree", panel(page, "Model Tree"));
  await page.evaluate(() => {
    const e = (window as Win).brickedStore.editor;
    e.enterSubmodel(e.doc.files[0].lines.find((l: Win) => l.kind === "ref" && l.file === "cottage.ldr").id);
  });
  await pan(page, 0, -0.06);
  await settle(page);
  await save(page, "submodel.jpg", views(page));
  await page.keyboard.press("Escape");
  await page.evaluate(() => (window as Win).brickedStore.editor.leaveSubmodel());
  await page.evaluate(() => (window as Win).brickedStore.editor.setStep(21));
  await pan(page, 0, -0.06);
  await settle(page);
  await save(page, "steps.jpg", views(page), page.locator(".steps"));
  // The step's view, in the Properties panel.
  await page.getByTestId("step-view-use").click();
  await save(page, "step-view", page.getByTestId("step-view"));
});

test("joints and flexible parts", async ({ page }) => {
  // Tall enough for the Properties panel to show the whole pose.
  await page.setViewportSize({ width: 1600, height: 1300 });
  await lighthouse(page);
  await page.evaluate(() => {
    const e = (window as Win).brickedStore.editor;
    e.enterSubmodel(e.doc.files[0].lines.find((l: Win) => l.kind === "ref" && l.file === "keeper.ldr").id);
    const keeper = e.doc.files.find((f: Win) => f.name === "keeper.ldr");
    e.select(keeper.lines.filter((l: Win) => l.kind === "ref" && l.file === "973p01.dat").map((l: Win) => l.id));
  });
  await command(page, "frame-selection");
  await zoom(page, 2.5);
  await panel(page, "Properties").getByRole("button", { name: "Wave" }).click();
  await settle(page);
  await save(page, "pose.jpg", views(page));
  await save(page, "pose-properties", panel(page, "Properties"));
  await page.evaluate(() => (window as Win).brickedStore.editor.leaveSubmodel());
  await select(page, "76384-flex-1.ldr");
  await command(page, "frame-selection");
  await zoom(page, 1.6);
  await settle(page);
  await save(page, "flexible.jpg", views(page));
  await save(page, "flexible-properties", panel(page, "Properties"));
});

test("replacing parts", async ({ page }) => {
  const plate = (y: number) => `1 4 0 ${y} 0 1 0 0 0 1 0 0 0 1 3020.dat`;
  const cheese = (x: number) => `1 14 ${x} 0 60 1 0 0 0 1 0 0 0 1 54200.dat`;
  const text = ["0 FILE main.ldr", plate(0), plate(-8), plate(-16), cheese(-20), cheese(0), cheese(20), "0 NOFILE", ""].join("\n");
  await lighthouse(page, text, "plates.ldr");
  await command(page, "select-all");
  await command(page, "frame-selection");
  await zoom(page, 1.4);
  await settle(page);
  await save(page, "replace-before.jpg", views(page));
  // Off to the left, clear of the panel.
  await zoom(page, 2.2 / 1.4);
  await pan(page, 0.15, 0);
  await command(page, "replace-parts");
  await page.getByTestId("replace-panel").waitFor();
  await settle(page);
  await save(page, "replace.jpg", views(page), page.getByTestId("replace-panel"));
});

test("looks and layouts", async ({ page }) => {
  await lighthouse(page);
  await zoom(page, 0.8);
  await pan(page, 0, -0.05);
  await settle(page);
  await save(page, "style-realistic.jpg", views(page));
  await page
    .locator(".toolbar")
    .getByRole("radio", { name: /Editor/ })
    .click();
  await settle(page);
  await save(page, "style-editor.jpg", views(page));
  await page
    .locator(".toolbar")
    .getByRole("radio", { name: /Realistic/ })
    .click();
  await command(page, "layout-top-side");
  await settle(page);
  await save(page, "layout.jpg", views(page));
});

test("parts lists and pictures", async ({ page }) => {
  await lighthouse(page);
  await panel(page, "Info").locator(".dv-tab", { hasText: "Parts List" }).click();
  await settle(page, 1500);
  await save(page, "parts-list", panel(page, "Parts List"));
  await command(page, "export-image");
  await page.locator(".export").waitFor();
  await settle(page, 1500);
  await save(page, "export-image", page.locator(".export"));
  await page.keyboard.press("Escape");
  await command(page, "settings");
  await page.locator(".settings").waitFor();
  await page.locator(".settings").getByRole("tab", { name: "Rendering" }).click();
  await settle(page, 1000);
  await save(page, "settings", page.locator(".settings"));
});

test("instructions", async ({ page, context }) => {
  await lighthouse(page);
  await zoom(page, 0.8);
  await command(page, "export-instructions");
  const dialog = page.locator(".instructions");
  await dialog.waitFor();
  await dialog.getByRole("radio", { name: "HTML" }).click();
  // Once the preview is drawn.
  await dialog.getByTestId("instructions-count").filter({ hasText: "pages" }).waitFor({ timeout: 60_000 });
  await settle(page, 800);
  await save(page, "export-instructions", dialog);
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Export…" }).click();
  const html = fs.readFileSync(await (await download).path(), "utf8");
  // A page of them, as it prints (its sheets are A4 landscape).
  const book = await context.newPage();
  await book.setViewportSize({ width: 1240, height: 900 });
  await book.setContent(html);
  await book.emulateMedia({ media: "print" });
  await book.waitForTimeout(500);
  await book
    // A page with a callout: the jetty, built in a box beside the step that places it.
    .locator(".sheet:has(.callout)")
    .nth(1)
    .screenshot({ path: `${OUT}/instructions-page.jpg`, type: "jpeg", quality: 85 });
  await book.close();
});
