// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/// <reference lib="webworker" />
import { parseLDraw, type LDrawFile } from "@core/ldraw/parse";
import { parseLDConfig } from "@core/ldraw/colors";
import { buildPartGeometry, buildStudGeometry, hiResName, logoName, lowResName } from "./geometry";
import {
  TEXMAP_SIZE,
  type ColorDef,
  type PartGeometryData,
  type PartsRequest,
  type PartsResult,
  type WorkerRequest,
  type WorkerResponse,
} from "@core/types";

/**
 * Geometry service: builds the meshes of the parts the editor asks for, off
 * the UI thread. The document itself (placements, submodels) lives on the
 * main thread (core/document); this worker only turns part names into
 * geometry. Parsed library files are cached for the life of the worker, so a
 * part added later only fetches what's new, and stud kinds keep their index.
 */

declare const self: DedicatedWorkerGlobalScope;

/** Library endpoint base: "/api/" on the page's own origin (see shared/ipc.ts LIBRARY_BASE); a worker name overrides it. */
const BASE = self.name || "/api/";

const library = new Map<string, LDrawFile | null>();
/** Names served from the library's primitive folders (p/). */
const primitives = new Set<string>();
let colorsPromise: Promise<Map<number, ColorDef>> | null = null;

function post(msg: WorkerResponse, transfer: Transferable[] = []) {
  self.postMessage(msg, transfer);
}

function getColors() {
  colorsPromise ??= fetch(`${BASE}ldconfig`)
    .then((r) => {
      if (!r.ok) throw new Error("LDConfig.ldr not found in the library");
      return r.text();
    })
    .then(parseLDConfig);
  return colorsPromise;
}

async function fetchBatch(names: string[]) {
  const res = await fetch(`${BASE}ldraw/batch`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ names }),
  });
  if (!res.ok) throw new Error(`Library request failed: ${res.status}`);
  const { files } = (await res.json()) as {
    files: Record<string, { kind: string; text: string } | null>;
  };
  for (const name of names) {
    const entry = files[name];
    const main = entry ? parseLDraw(entry.text, name)[0] : undefined;
    if (main) {
      main.name = name;
      if (main.kind === "unknown") main.kind = entry!.kind === "model" ? "model" : "part";
    }
    library.set(name, main ?? null);
    if (entry?.kind === "primitive") primitives.add(name);
  }
}

/** Parts embedded in the open document, overriding the library. */
const embedded = new Map<string, LDrawFile>();
/** Stud primitives seen so far; the index is the stud kind. */
const studNames: string[] = [];
let studKindsBuilt = 0;

const resolve = (n: string) => embedded.get(n) ?? library.get(n);

/** Texmap images seen so far; the index is MeshData.texcoords' (see PartsResult.images). */
const imageNames: string[] = [];
let imagesSent = 0;
/** Images that couldn't be found or read (reported missing for every part that uses one). */
const badImages = new Set<string>();
const imageIndex = (name: string) => {
  let k = imageNames.indexOf(name);
  if (k < 0) k = imageNames.push(name) - 1;
  return k;
};

/** The images, fetched from the library, as PartsResult.images carries them. */
async function fetchImages(names: string[]): Promise<(Uint8Array | null)[]> {
  if (!names.length) return [];
  let files: Record<string, string | null> = {};
  try {
    const res = await fetch(`${BASE}ldraw/images`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ names }),
    });
    if (res.ok) files = ((await res.json()) as { files: Record<string, string | null> }).files;
  } catch {
    // (No images: the parts are drawn without them.)
  }
  return Promise.all(names.map((n) => (files[n] ? decodeImage(files[n]) : null)));
}

/** sRGB to linear and back, for 8-bit values. */
const toLinear = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const toSrgb = (l: number) => Math.round(255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055));

/**
 * A PNG (base64) as TEXMAP_SIZE square RGBA, premultiplied by its alpha (so
 * it filters cleanly: no fringe of the colour under clear pixels), or null if
 * it can't be read. Premultiplied in linear light and stored as sRGB, which
 * the GPU turns back into linear exactly as it samples.
 */
async function decodeImage(base64: string): Promise<Uint8Array | null> {
  try {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = new OffscreenCanvas(TEXMAP_SIZE, TEXMAP_SIZE);
    const g = canvas.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.drawImage(bitmap, 0, 0, TEXMAP_SIZE, TEXMAP_SIZE);
    bitmap.close();
    const data = new Uint8Array(g.getImageData(0, 0, TEXMAP_SIZE, TEXMAP_SIZE).data.buffer);
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a === 255) continue;
      for (let c = 0; c < 3; c++) data[i + c] = toSrgb(toLinear[data[i + c]] * (a / 255));
    }
    return data;
  } catch {
    return null;
  }
}

async function buildParts(id: number, request: PartsRequest): Promise<PartsResult> {
  const progress = (message: string) => post({ type: "progress", id, message });
  const t0 = performance.now();
  const colors = await getColors();

  for (const e of request.embedded) {
    const f = parseLDraw(e.text, e.name)[0];
    if (!f) continue;
    f.name = e.name;
    f.kind = "part";
    embedded.set(e.name, f);
  }

  // Fetch dependencies wave by wave: one request per level of the tree.
  let pending = new Set<string>();
  const need = (n: string) => {
    if (!embedded.has(n) && !library.has(n)) pending.add(n);
  };
  const visit = (f: LDrawFile) => f.refs.forEach(need);
  for (const n of request.names) {
    const f = embedded.get(n);
    if (f) visit(f);
    else need(n);
  }
  let filesLoaded = 0;
  while (pending.size) {
    const names = [...pending];
    pending = new Set();
    progress(`Fetching ${names.length} library files…`);
    const BATCH = 400;
    const jobs: Promise<void>[] = [];
    for (let i = 0; i < names.length; i += BATCH) jobs.push(fetchBatch(names.slice(i, i + BATCH)));
    await Promise.all(jobs);
    for (const n of names) {
      const f = library.get(n);
      if (!f) continue;
      filesLoaded++;
      visit(f);
      // Also fetch the LDraw "Fast-Draw" (p/8/) version for distant copies, the 48-segment (p/48/)
      // one of a curve for full detail, and the logo version of studs, for the realistic renderer.
      if (primitives.has(n)) {
        for (const alt of [lowResName(n), hiResName(n), logoName(n)]) if (alt && !library.has(alt)) pending.add(alt);
      }
    }
  }
  const t1 = performance.now();

  // Geometry once per part; studs are collected per part and built once per stud primitive.
  const missing = new Set<string>();
  const studKind = (name: string) => {
    let k = studNames.indexOf(name);
    if (k < 0) k = studNames.push(name) - 1;
    return k;
  };
  const parts: PartGeometryData[] = [];
  const usedImages = new Set<string>();
  const image = (name: string) => {
    usedImages.add(name);
    return imageIndex(name);
  };
  request.names.forEach((name, i) => {
    if (i % 25 === 0) progress(`Building geometry ${i + 1} / ${request.names.length}…`);
    const file = resolve(name);
    if (!file) {
      missing.add(name);
      return;
    }
    parts.push(buildPartGeometry(file, resolve, colors, missing, studKind, image));
  });
  const studKinds: PartsResult["studKinds"] = [];
  for (; studKindsBuilt < studNames.length; studKindsBuilt++) {
    studKinds.push({ kind: studKindsBuilt, data: buildStudGeometry(studNames[studKindsBuilt], resolve, colors, missing) });
  }
  // Every image so far by name (a part may use one another request is still fetching), each one's data once.
  const first = imagesSent;
  const fresh = imageNames.slice(first);
  imagesSent = imageNames.length;
  const decoded = await fetchImages(fresh);
  const images: PartsResult["images"] = imageNames.map((name) => ({ name }));
  fresh.forEach((name, i) => {
    images[first + i].data = decoded[i];
    if (!decoded[i]) badImages.add(name);
  });
  for (const name of usedImages) if (badImages.has(name)) missing.add(`textures/${name}`);
  const t2 = performance.now();
  return { parts, studKinds, images, missing: [...missing].sort(), filesLoaded, timings: { fetchParse: t1 - t0, geometry: t2 - t1 } };
}

function transferables(r: PartsResult): Transferable[] {
  const out: Transferable[] = r.images.flatMap((im) => (im.data ? [im.data.buffer] : []));
  for (const p of [...r.parts, ...r.studKinds.map((k) => k.data)]) {
    out.push(
      p.studs.kind.buffer,
      p.studs.matrix.buffer,
      p.studs.color.buffer,
      p.connectors.buffer,
      p.tubes.buffer,
      p.duploStuds.buffer,
      p.ports.buffer,
      p.collision.buffer,
    );
    for (const l of [p, p.lod1, p.lod2, p.logo]) {
      if (!l) continue;
      out.push(
        l.positions.buffer,
        l.normals.buffer,
        l.colors.buffer,
        l.finishes.buffer,
        l.indices.buffer,
        l.bevel.buffer,
        l.linePositions.buffer,
        l.lineColors.buffer,
        l.condPositions.buffer,
        l.condOther.buffer,
        l.condControl1.buffer,
        l.condControl2.buffer,
        l.condColors.buffer,
      );
      if (l.texcoords) out.push(l.texcoords.buffer);
    }
  }
  return out;
}

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  try {
    if (msg.type === "colors") {
      post({ type: "colors", id: msg.id, colors: [...(await getColors()).values()] });
    } else {
      const result = await buildParts(msg.id, msg.request);
      post({ type: "parts", id: msg.id, result }, transferables(result));
    }
  } catch (err) {
    post({ type: "error", id: msg.id, message: err instanceof Error ? err.message : String(err) });
  }
};
