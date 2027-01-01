// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

// The path-traced reference harness (npm run reference; see src/render/reference/harness.ts).
// For each scene, in the realistic style: a path-traced reference, the real-time picture settled
// and its first frame, with heat maps and scores, in reference-results/<scene>/, plus
// reference-results/index.html to look at them side by side and report.json for the numbers.
// Options (environment): REFERENCE_SCENES=a,b to choose scenes, REFERENCE_SAMPLES (default 512),
// REFERENCE_SIZE=WxH (default 640x400).
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "fs";
import { join } from "path";
import { openModel } from "./helpers.ts";
import { NESTED } from "./models.ts";

const OUT = "reference-results";
const SAMPLES = Number(process.env.REFERENCE_SAMPLES ?? 512);
const [WIDTH, HEIGHT] = (process.env.REFERENCE_SIZE ?? "640x400").split("x").map(Number);

/** A model file of one part per line: [part, colour, x, y, z]. */
const ldr = (rows: [string, number, number, number, number][]) =>
  ["0 FILE main.ldr", ...rows.map(([p, c, x, y, z]) => `1 ${c} ${x} ${y} ${z} 1 0 0 0 1 0 0 0 1 ${p}`), "0 NOFILE", ""].join("\n");

interface Scene {
  name: string;
  about: string;
  /** A library model (?model=) or a model file's text. */
  model: { library: string } | { text: string };
}

const SCENES: Scene[] = [
  {
    name: "materials",
    about: "2 x 4 bricks in each kind of colour: white, red, yellow, blue, black, light grey, trans clear, trans red, chrome, pearl",
    model: {
      text: ldr(
        [15, 4, 14, 1, 0, 71, 47, 36, 383, 297].map((c, i) => ["3001.dat", c, (i % 5) * 100 - 200, 0, Math.floor(i / 5) * 80 - 40]),
      ),
    },
  },
  {
    name: "overhang",
    about: "Two pillars under a plate, a red brick beneath it: sky blocked overhead, light bouncing between surfaces",
    model: {
      text: ldr([
        ["3003.dat", 15, -60, 0, 0],
        ["3003.dat", 15, -60, -24, 0],
        ["3003.dat", 15, -60, -48, 0],
        ["3003.dat", 15, 60, 0, 0],
        ["3003.dat", 15, 60, -24, 0],
        ["3003.dat", 15, 60, -48, 0],
        ["3034.dat", 1, 0, -56, 0],
        ["3005.dat", 4, 0, 0, 0],
      ]),
    },
  },
  {
    name: "reflections",
    about: "Close up: a chrome brick with coloured bricks beside and on it, a pearl gold brick: what shiny parts reflect",
    model: {
      text: ldr([
        ["3001.dat", 383, 0, 0, -40],
        ["3004.dat", 1, -20, -24, -30],
        ["3003.dat", 4, -20, 0, 0],
        ["3003.dat", 15, 20, 0, 0],
        ["3003.dat", 14, 60, 0, -40],
        ["3003.dat", 14, 60, -24, -40],
        ["3003.dat", 297, -60, 0, -40],
      ]),
    },
  },
  { name: "pyramid4", about: "A small stepped pyramid of bricks", model: { library: "pyramid4" } },
  { name: "nested", about: "Submodels within submodels, in several colours, one of them see-through", model: { text: NESTED.text } },
];

const chosen = process.env.REFERENCE_SCENES?.split(",");
/** Where the sky occlusion comes from (the viewer's default when not given): to compare the two. */
const SKY = process.env.REFERENCE_SKY;
/** REFERENCE_SOFT_SUN=0: the real-time renderer's sun drawn as a point (the reference's is always a disc). */
const SOFT_SUN = process.env.REFERENCE_SOFT_SUN !== "0";
// REFERENCE_PART_OCCLUSION=0: parts shaded by screen-space ambient occlusion instead of their own.
// REFERENCE_BOUNCE=0: no light bounced between parts. REFERENCE_BOUNCE_UPDATES=full|spread|coarse: how
// it keeps up as the light turns (coarse: on a grid half as fine). REFERENCE_BOUNCES=n: the reference path traced
// with at most n bounces.

async function load(page: Page, scene: Scene) {
  const library = "library" in scene.model ? scene.model.library : "pyramid4";
  const errors = await openModel(page, library, "realistic");
  if ("text" in scene.model) {
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("menuitem", { name: "File" }).click();
    await page.getByRole("menuitem", { name: "Open…" }).click();
    await (await chooser).setFiles({ name: `${scene.name}.ldr`, mimeType: "text/plain", buffer: Buffer.from(scene.model.text) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await expect.poll(() => page.evaluate(() => (window as any).brickedStore.editor.name)).toBe(`${scene.name}.ldr`);
  }
  await page.evaluate(
    async ({ sky, softSun, partOcclusion, bounce, bounceUpdates }) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const editor = (window as any).brickedStore.editor;
      if (sky) editor.viewer.setSkySource(sky);
      editor.viewer.setSoftSun(softSun);
      if (partOcclusion !== undefined) editor.viewer.setPartOcclusion(partOcclusion);
      if (bounce !== undefined) editor.viewer.setBounceLight(bounce);
      if (bounceUpdates) editor.viewer.setBounceUpdates(bounceUpdates);
      // A real ground under the model (grey baseplates), drawn by both: the real-time renderer's
      // shadow-catching ground has no physical counterpart to path trace. This editor's only: no
      // setting changes.
      await editor.setGround(71);
      const v = editor.viewer;
      // Lens effects and per-copy variation are left out: the reference has neither.
      v.setDepthOfField(false);
      v.setBloom(false);
      v.setColorVariation(0);
      v.setAxisIndicator("off");
      v.frameModel();
    },
    {
      sky: SKY,
      softSun: SOFT_SUN,
      partOcclusion: process.env.REFERENCE_PART_OCCLUSION === undefined ? undefined : process.env.REFERENCE_PART_OCCLUSION !== "0",
      bounce: process.env.REFERENCE_BOUNCE === undefined ? undefined : process.env.REFERENCE_BOUNCE !== "0",
      bounceUpdates: process.env.REFERENCE_BOUNCE_UPDATES,
    },
  );
  await page.waitForTimeout(2000);
  return errors;
}

for (const scene of SCENES.filter((s) => !chosen || chosen.includes(s.name)))
  test(scene.name, async ({ page }) => {
    page.on("console", (m) => {
      if (m.type() === "error") console.log(`[${scene.name}] ${m.text()}`);
    });
    const errors = await load(page, scene);
    const result = await page.evaluate(
      async (o) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const w = window as any;
        const harness = await w.brickedReference();
        return harness.measure(w.brickedStore.editor.viewer, { ...o, onProgress: (s: number) => console.log(`samples ${Math.round(s)}`) });
      },
      {
        width: WIDTH,
        height: HEIGHT,
        samples: SAMPLES,
        bounces: process.env.REFERENCE_BOUNCES ? Number(process.env.REFERENCE_BOUNCES) : undefined,
      },
    );
    // An edit: the model's last part (or submodel) hidden, as deleting it would.
    const edit = await page.evaluate(
      async (o) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const w = window as any;
        const editor = w.brickedStore.editor;
        const refs = editor.doc.files[0].lines.filter((l: { kind: string }) => l.kind === "ref");
        const key = String(refs[refs.length - 1].id);
        const harness = await w.brickedReference();
        return harness.measureEdit(editor.viewer, o, async () => {
          editor.setHidden(key, true);
          await editor.sync.idle();
        });
      },
      { width: WIDTH, height: HEIGHT },
    );
    Object.assign(result.images, edit.images);
    const dir = join(OUT, scene.name);
    mkdirSync(dir, { recursive: true });
    for (const [name, url] of Object.entries(result.images as Record<string, string>))
      writeFileSync(join(dir, `${name}.png`), Buffer.from(url.split(",")[1], "base64"));
    const numbers = {
      settled: result.settled,
      first: result.first,
      settling: result.settling,
      editSettling: edit.score,
      noiseFloor: result.noiseFloor,
      referenceMs: result.referenceMs,
    };
    record(scene, { ...numbers, samples: SAMPLES, size: `${WIDTH}x${HEIGHT}` });
    const f = (x: number) => x.toFixed(2);
    console.log(
      `${scene.name}: accuracy ΔE ${f(numbers.settled.meanDeltaE)} (p95 ${f(numbers.settled.p95DeltaE)}, lightness ${f(numbers.settled.lightnessBias)}),` +
        ` noise ${f(numbers.noiseFloor)}, settling ΔE ${f(numbers.settling.meanDeltaE)} (p95 ${f(numbers.settling.p95DeltaE)}),` +
        ` after an edit ΔE ${f(numbers.editSettling.meanDeltaE)} (p95 ${f(numbers.editSettling.p95DeltaE)}),` +
        ` ${Math.round(numbers.referenceMs / 1000)} s`,
    );
    expect(errors).toEqual([]);
  });

/** Adds a scene's numbers to report.json and rewrites index.html. */
function record(scene: Scene, numbers: Record<string, unknown>) {
  mkdirSync(OUT, { recursive: true });
  const file = join(OUT, "report.json");
  const report: Record<string, { about: string } & Record<string, unknown>> = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : {};
  report[scene.name] = { about: scene.about, ...numbers, at: new Date().toISOString() };
  writeFileSync(file, JSON.stringify(report, null, 2));
  writeFileSync(join(OUT, "index.html"), page(report));
}

function page(report: Record<string, Record<string, unknown>>): string {
  const f = (x: unknown) => (typeof x === "number" ? x.toFixed(2) : "–");
  const row = (name: string, r: Record<string, unknown>) => {
    const s = r.settled as Record<string, number>;
    const st = r.settling as Record<string, number>;
    const ed = r.editSettling as Record<string, number>;
    const img = (file: string, label: string) => `<figure><img src="${name}/${file}.png"><figcaption>${label}</figcaption></figure>`;
    return `<section><h2>${name}</h2><p>${r.about}</p>
<p>Accuracy (settled vs path traced): mean ΔE <b>${f(s.meanDeltaE)}</b>, 95th percentile ${f(s.p95DeltaE)},
lightness bias ${f(s.lightnessBias)}, ${f(100 * s.over5)}% of pixels over ΔE 5.
Reference noise: mean ΔE ${f(r.noiseFloor)}.
Settling after the camera stops (first frame vs settled): mean ΔE <b>${f(st.meanDeltaE)}</b>, 95th percentile ${f(st.p95DeltaE)}.
Settling after an edit (the last part hidden): mean ΔE <b>${f(ed.meanDeltaE)}</b>, 95th percentile ${f(ed.p95DeltaE)}.
${r.samples} samples, ${r.size}, ${f((r.referenceMs as number) / 1000)} s.</p>
<div class="row">${img("reference", "Path traced")}${img("settled", "Real time, settled")}${img("first", "Real time, first frame")}${img("heatSettled", "ΔE settled vs path traced")}${img("heatFirst", "ΔE first frame vs settled")}</div>
<div class="row">${img("firstEdit", "After an edit, first frame")}${img("settledEdit", "After an edit, settled")}${img("heatEdit", "ΔE edit: first vs settled")}</div></section>`;
  };
  return `<!DOCTYPE html>
<!-- Copyright (c) 2021-2026 Ben Voß. Licensed under the MIT License. SPDX-License-Identifier: MIT -->
<html lang="en"><head><meta charset="utf-8"><title>BrickEd reference comparison</title>
<style>body{font:14px system-ui;margin:24px;background:#f4f4f2;color:#222}h2{margin:28px 0 4px}
.row{display:flex;gap:10px;flex-wrap:wrap}figure{margin:0}img{width:320px;display:block;border:1px solid #ccc}
figcaption{font-size:12px;color:#555;margin-top:2px}</style></head><body>
<h1>Real-time against path-traced</h1>
<p>ΔE is the CIELAB colour difference: about 2.3 is the smallest most people notice. Lightness bias below 0 means the
real-time picture is too dark. Heat maps: black is the same, red ΔE 7, yellow 14, white 20 or more.</p>
<p>A known limit of the reference: it traces the parts' flat LDraw geometry, while the real-time renderer rounds edges
in its shader, so seams between bricks and edge highlights differ by construction.</p>
${Object.entries(report)
  .map(([n, r]) => row(n, r))
  .join("\n")}
</body></html>`;
}
