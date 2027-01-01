// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/// <reference lib="webworker" />
import { imageHash, parseLDraw, type LDrawFile } from "@core/ldraw/parse";
import { parseLDConfig } from "@core/ldraw/colors";
import { buildPartGeometry, buildStudGeometry, hiResName, IDENTITY, logoName, lowResName, texmappedPartOf, withTexmap } from "./geometry";
import { projectionOf } from "@core/ldraw/texmap";
import { FileCache } from "./fileCache";
import {
  texmapSizeFor,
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

/** Commands of library files kept between builds: some 80 MB (see FileCache). */
const LIBRARY_BUDGET = 400_000;
/** Library files parsed so far (null: not in the library), the least used let go past LIBRARY_BUDGET. */
const library = new FileCache(LIBRARY_BUDGET);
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
    keepOwnImages(main);
    if (entry?.kind === "primitive") primitives.add(name);
  }
}

/** The text each part embedded in the open document came as last (to see one change); not flatten's generated ones. */
const embeddedText = new Map<string, string>();

/**
 * The geometry of parts under a model's texmap (see texmappedPartOf), kept
 * as built (results' buffers are sent away), least recently used first: a
 * copy moved under the texmap is laid on it again without rebuilding the
 * part. Emptied when an embedded part changes (it may be one, or in one).
 */
const texmapBases = new Map<string, PartGeometryData>();
const TEXMAP_BASES = 32;
/** Stud primitives seen so far; the index is the stud kind. */
const studNames: string[] = [];
let studKindsBuilt = 0;

// (A primitive let go is one again when fetched again.)
library.onTrim = (names) => names.forEach((n) => primitives.delete(n));

/**
 * Texmap images seen so far, by key (see PartsResult.images): "lib:" and a
 * library name, or "data:" and the hash of an embedded image. The index is
 * MeshData.texcoords'.
 */
const imageKeys: string[] = [];
let imagesSent = 0;
/** Images that couldn't be found or read, by key (reported missing for every part that uses one). */
const badImages = new Set<string>();
/** The open document's embedded images (0 !DATA), by name, as their keys; and each key's base64. */
const embeddedImages = new Map<string, string>();
const embeddedData = new Map<string, string>();

/** The images a parsed file carries itself (Studio's), kept for when a part uses them. */
function keepOwnImages(f: LDrawFile | undefined) {
  for (const [key, data] of f?.ownImages ?? []) embeddedData.set(key, data);
}

/**
 * A texmap image's key: a file's own image is one already (see imageHash);
 * else an embedded image of that name first, then the library's (each under
 * textures/ first).
 */
function imageKey(name: string): string {
  if (name.startsWith("data:")) return name;
  const own = embeddedImages.get(`textures/${name}`) ?? embeddedImages.get(name);
  return own ?? `lib:${name}`;
}

const imageIndex = (key: string) => {
  let k = imageKeys.indexOf(key);
  if (k < 0) k = imageKeys.push(key) - 1;
  return k;
};

/** The images, by key: embedded ones decoded, the rest fetched from the library; as PartsResult.images carries them. */
async function fetchImages(keys: string[]): Promise<(Uint8Array | null)[]> {
  const fromLibrary = await fetchLibraryImages(keys.filter((k) => k.startsWith("lib:")).map((k) => k.slice(4)));
  return Promise.all(
    keys.map((k) => {
      const b64 = k.startsWith("lib:") ? fromLibrary.get(k.slice(4)) : embeddedData.get(k);
      return b64
        ? decodeImage(b64).then((data) => {
            if (data) imageSizes.set(k, Math.sqrt(data.length / 4));
            return data;
          })
        : null;
    }),
  );
}

/** Library images, base64, by name (none for those it hasn't). */
async function fetchLibraryImages(names: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!names.length) return out;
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
  for (const n of names) if (files[n]) out.set(n, files[n]);
  return out;
}

/** sRGB to linear and back, for 8-bit values. */
const toLinear = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
const toSrgb = (l: number) => Math.round(255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055));

/** Each image's size (see TEXMAP_SIZES), by key, once decoded. */
const imageSizes = new Map<string, number>();

/**
 * A PNG (base64) as square RGBA (its size by texmapSizeFor), premultiplied by its alpha (so
 * it filters cleanly: no fringe of the colour under clear pixels), or null if
 * it can't be read. Premultiplied in linear light and stored as sRGB, which
 * the GPU turns back into linear exactly as it samples.
 */
async function decodeImage(base64: string): Promise<Uint8Array | null> {
  try {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const size = texmapSizeFor(bitmap.width, bitmap.height);
    const canvas = new OffscreenCanvas(size, size);
    const g = canvas.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    g.drawImage(bitmap, 0, 0, size, size);
    bitmap.close();
    const data = new Uint8Array(g.getImageData(0, 0, size, size).data.buffer);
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

/** The texmap images (by name, as written) the files of these parts use, all the way down. */
function imagesOf(names: string[], resolve: (n: string) => LDrawFile | null | undefined): Set<string> {
  const out = new Set<string>();
  const seen = new Set<string>();
  const visit = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    const f = resolve(name);
    if (!f) return;
    for (const im of f.images ?? []) out.add(im);
    for (const key of f.ownImages?.keys() ?? []) out.add(key);
    f.refs.forEach(visit);
  };
  names.forEach(visit);
  return out;
}

/** The names flatten gives the parts it generates for copies under a model's texmap (see FlatPlacement.drawn). */
const GENERATED = "bricked-texmap/";

async function buildParts(id: number, request: PartsRequest): Promise<PartsResult> {
  library.begin();
  try {
    return await buildPartsNow(id, request);
  } finally {
    library.end();
  }
}

async function buildPartsNow(id: number, request: PartsRequest): Promise<PartsResult> {
  const progress = (message: string) => post({ type: "progress", id, message });
  const t0 = performance.now();
  const colors = await getColors();

  // The document's embedded parts (and flatten's generated ones), for this build only: each request brings them all.
  const embedded = new Map<string, LDrawFile>();
  for (const e of request.embedded) {
    if (!e.name.startsWith(GENERATED)) {
      const was = embeddedText.get(e.name);
      if (was !== undefined && was !== e.text) texmapBases.clear();
      embeddedText.set(e.name, e.text);
    }
    const f = parseLDraw(e.text, e.name)[0];
    if (!f) continue;
    f.name = e.name;
    f.kind = "part";
    embedded.set(e.name, f);
    keepOwnImages(f);
  }
  const resolve = (n: string) => embedded.get(n) ?? library.get(n);
  for (const im of request.images ?? []) {
    const key = imageHash(im.data);
    embeddedImages.set(im.name, key);
    embeddedData.set(key, im.data);
  }

  // Fetch dependencies wave by wave: one request per level of the tree.
  let pending = new Set<string>();
  const need = (n: string) => {
    if (!embedded.has(n) && library.get(n) === undefined) pending.add(n);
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
  // The images first, so a texmap whose image is missing can draw its fallback instead.
  const first = imagesSent;
  for (const name of imagesOf(request.names, resolve)) imageIndex(imageKey(name));
  const fresh = imageKeys.slice(first);
  imagesSent = imageKeys.length;
  const decoded = await fetchImages(fresh);
  fresh.forEach((key, i) => {
    if (!decoded[i]) badImages.add(key);
  });
  const image = (name: string) => {
    const key = imageKey(name);
    if (badImages.has(key)) {
      missing.add(`textures/${name}`);
      return -1;
    }
    return imageIndex(key);
  };
  // Parts laid under a model's texmap: built from the part's own geometry (kept for the next time).
  const texmapped = new Map<string, NonNullable<ReturnType<typeof texmappedPartOf>>>();
  for (const name of request.names) {
    const f = embedded.get(name);
    const t = f && texmappedPartOf(f);
    if (t) texmapped.set(name, t);
  }
  const bases = new Set([...texmapped.values()].map((t) => t.part));
  const baseOf = (part: string): PartGeometryData | null => {
    let g = texmapBases.get(part);
    if (g)
      texmapBases.delete(part); // (to the end: just used)
    else {
      const file = resolve(part);
      if (!file) return null;
      g = buildPartGeometry(file, resolve, colors, missing, studKind, image);
      if (texmapBases.size >= TEXMAP_BASES) texmapBases.delete(texmapBases.keys().next().value!);
    }
    texmapBases.set(part, g);
    return g;
  };
  request.names.forEach((name, i) => {
    if (i % 25 === 0) progress(`Building geometry ${i + 1} / ${request.names.length}…`);
    const t = texmapped.get(name);
    if (t) {
      const base = baseOf(t.part);
      if (!base) {
        missing.add(t.part);
        return;
      }
      const p = projectionOf(t.texmap, IDENTITY);
      const k = p ? image(t.texmap.image) : -1;
      const g = p && k >= 0 ? withTexmap(base, p, k) : structuredClone(base);
      parts.push({ ...g, name, shapeOf: t.part });
      return;
    }
    if (bases.has(name)) {
      const base = baseOf(name);
      if (base) parts.push(structuredClone(base));
      else missing.add(name);
      return;
    }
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
  const images: PartsResult["images"] = imageKeys.map((name) => ({ name, size: imageSizes.get(name) }));
  fresh.forEach((_, i) => (images[first + i].data = decoded[i]));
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
      p.openStuds.buffer,
      p.pegs.buffer,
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
    } else if (msg.type === "images") {
      const decoded = await fetchImages(msg.names);
      const images = msg.names.map((name, i) => ({ name, size: imageSizes.get(name), data: decoded[i] }));
      post(
        { type: "images", id: msg.id, images },
        images.flatMap((im) => (im.data ? [im.data.buffer] : [])),
      );
    } else {
      const result = await buildParts(msg.id, msg.request);
      post({ type: "parts", id: msg.id, result }, transferables(result));
    }
  } catch (err) {
    post({ type: "error", id: msg.id, message: err instanceof Error ? err.message : String(err) });
  }
};
