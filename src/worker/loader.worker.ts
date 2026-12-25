// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/// <reference lib="webworker" />
import { parseLDraw, type LDrawFile } from "@core/ldraw/parse";
import { parseLDConfig } from "@core/ldraw/colors";
import { buildPartGeometry, buildStudGeometry, hiResName, logoName, lowResName } from "./geometry";
import type { ColorDef, PartGeometryData, PartsRequest, PartsResult, WorkerRequest, WorkerResponse } from "@core/types";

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
  request.names.forEach((name, i) => {
    if (i % 25 === 0) progress(`Building geometry ${i + 1} / ${request.names.length}…`);
    const file = resolve(name);
    if (!file) {
      missing.add(name);
      return;
    }
    parts.push(buildPartGeometry(file, resolve, colors, missing, studKind));
  });
  const studKinds: PartsResult["studKinds"] = [];
  for (; studKindsBuilt < studNames.length; studKindsBuilt++) {
    studKinds.push({ kind: studKindsBuilt, data: buildStudGeometry(studNames[studKindsBuilt], resolve, colors, missing) });
  }
  const t2 = performance.now();
  return { parts, studKinds, missing: [...missing].sort(), filesLoaded, timings: { fetchParse: t1 - t0, geometry: t2 - t1 } };
}

function transferables(r: PartsResult): Transferable[] {
  const out: Transferable[] = [];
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
