// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { Matrix4 } from "three";
import { flatten, type FlatPlacement } from "@core/document/flatten";
import { embeddedImages, isEmbeddedPart, type LdrDocument, type ModelFile } from "@core/document/Document";
import { parseDocument, writeDocument } from "@core/document/io";
import { toColumnMajor } from "@core/ldraw/matrix";
import type { GeometryClient } from "./GeometryClient";
import type { Placement } from "./PartBatch";
import type { Viewer } from "./Viewer";

export interface SyncReport {
  /** Placements drawn. */
  placements: number;
  /** Parts whose copies changed. */
  changedParts: number;
  /** Time spent updating the GPU buffers (ms). */
  rebuildMs: number;
  /** Library files and parts that couldn't be found. */
  missing: string[];
}

/** 0..1 from a placement key, the same every load (drives colour variation). */
function seedOf(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return ((h >>> 0) * 0.6180339887) % 1;
}

function samePlacements(a: FlatPlacement[], b: FlatPlacement[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const p = a[i],
      q = b[i];
    if (p.key !== q.key || p.color !== q.color) return false;
    for (let k = 0; k < 12; k++) if (p.m[k] !== q.m[k]) return false;
  }
  return true;
}

function toPlacement(p: FlatPlacement): Placement {
  return { key: p.key, matrix: new Matrix4().fromArray(toColumnMajor(p.m)), color: p.color, seed: seedOf(p.key) };
}

/**
 * Keeps the Viewer in step with the document. After each change the
 * document is flattened (cheap), parts without geometry are fetched from
 * the worker, and only parts whose copies changed are handed to the Viewer,
 * which rewrites just their instance buffers.
 *
 * Calls are coalesced: a sync requested while one is running is done once
 * that finishes, from the document as it is then.
 */
export class SceneSync {
  private drawn = new Map<string, FlatPlacement[]>();
  /** Every copy of the last sync, in document order (hidden ones too). */
  placements: FlatPlacement[] = [];
  private running: Promise<SyncReport> | null = null;
  private again = false;
  private colorsLoaded: Promise<void> | null = null;
  private readonly missing = new Set<string>();
  private groundColor: number | null = null;
  /** Called after each sync that changed what is drawn. */
  onSynced: (report: SyncReport) => void = () => {};
  /** Copies not to draw (hidden): by key. Change it, then sync. */
  hidden: (key: string) => boolean = () => false;

  constructor(
    private readonly viewer: Viewer,
    private geometry: GeometryClient,
    private readonly document: () => LdrDocument,
  ) {}

  private loadColors() {
    this.colorsLoaded ??= this.geometry.colors().then((c) => this.viewer.setColors(c));
    return this.colorsLoaded;
  }

  /**
   * Draws from another worker (another library): forgets all geometry, colours
   * and missing parts. The next sync loads and draws everything again.
   */
  useGeometry(geometry: GeometryClient) {
    this.geometry = geometry;
    this.viewer.forgetGeometry();
    this.drawn.clear();
    this.placements = [];
    this.missing.clear();
    this.colorsLoaded = null;
  }

  /** Forget what is drawn (a new document). The next sync draws everything. */
  reset() {
    this.viewer.clear();
    this.drawn.clear();
    this.placements = [];
    this.missing.clear();
  }

  sync(): Promise<SyncReport> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        let report: SyncReport;
        do {
          this.again = false;
          report = await this.syncOnce();
        } while (this.again);
        return report;
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  /** Resolves once no sync is running (whether it succeeded or not). */
  async idle(): Promise<void> {
    while (this.running) await this.running.catch(() => {});
  }

  /** Loads geometry for parts about to be added (so their size is known when placing them). */
  async prepare(names: string[]): Promise<void> {
    await this.loadColors();
    await this.ensureGeometry(names, flatten(this.document()).embedded);
  }

  /**
   * Ensures geometry for these parts (and the embedded parts of the
   * document) is in the Viewer. `generated`: parts made for texmapped copies
   * (see Flattened.generated), sent with the embedded parts.
   */
  private async ensureGeometry(names: Iterable<string>, embedded: Map<string, ModelFile>, generated = new Map<string, string>()) {
    const need = [...new Set(names)].filter((n) => !this.viewer.hasGeometry(n) && !this.missing.has(n));
    if (need.length === 0) return;
    const doc = this.document();
    // Every embedded part of the document, so embedded subparts resolve too.
    const parts = doc.files.filter((f) => embedded.has(f.key) || isEmbeddedPart(f));
    const result = await this.geometry.parts({
      names: need,
      embedded: parts
        .map((f) => ({
          name: f.key,
          text: writeDocument({ ...doc, files: [{ ...f, header: null, noFile: null }], preamble: [], lineEnds: null }),
        }))
        .concat([...generated].filter(([name]) => need.includes(name)).map(([name, text]) => ({ name, text }))),
      images: embeddedImages(doc),
    });
    this.viewer.addGeometry(result.parts, result.studKinds);
    for (const m of result.missing) this.missing.add(m);
    for (const n of need) if (!this.viewer.hasGeometry(n)) this.missing.add(n);
  }

  private async syncOnce(): Promise<SyncReport> {
    await this.loadColors();
    // Files that have arrived (a pasted submodel, an image) are no longer missing.
    for (const f of this.document().files) {
      this.missing.delete(f.key);
      this.missing.delete(`textures/${f.key}`);
    }
    // (A texmap whose image is missing has its fallback drawn instead.)
    const flattened = () => flatten(this.document(), undefined, (image) => this.missing.has(`textures/${image}`));
    let flat = flattened();
    // (A texmapped copy needs its part too: what the editor asks of it, its studs and size, is the part's.)
    const needed = (p: FlatPlacement) => [p.part, ...(p.drawn ? [p.drawn] : [])];
    const lacking = () => flat.placements.some((p) => needed(p).some((n) => !this.viewer.hasGeometry(n) && !this.missing.has(n)));
    // (Again if that found an image missing: its fallback's parts.)
    for (let tries = 0; tries < 3 && lacking(); tries++) {
      await this.ensureGeometry(flat.placements.flatMap(needed), flat.embedded, flat.generated);
      flat = flattened(); // it may have changed while waiting
    }

    // (What the document has, hidden copies too, keeps its geometry: see Viewer.setWanted.)
    this.viewer.setWanted(flat.placements.flatMap(needed));

    const byPart = new Map<string, FlatPlacement[]>();
    for (const p of flat.placements) {
      const drawn = p.drawn && this.viewer.hasGeometry(p.drawn) ? p.drawn : p.part;
      if (!this.viewer.hasGeometry(drawn) || this.hidden(p.key)) continue;
      let list = byPart.get(drawn);
      if (!list) byPart.set(drawn, (list = []));
      list.push(p);
    }

    const changes = new Map<string, Placement[]>();
    for (const [part, list] of byPart) {
      const old = this.drawn.get(part);
      if (!old || !samePlacements(old, list)) changes.set(part, list.map(toPlacement));
    }
    for (const part of this.drawn.keys()) if (!byPart.has(part)) changes.set(part, []);
    this.drawn = byPart;
    this.placements = flat.placements;

    const rebuildMs = changes.size ? this.viewer.syncParts(changes) : 0;
    const report: SyncReport = {
      placements: flat.placements.length,
      changedParts: changes.size,
      rebuildMs,
      missing: [...this.missing].sort(),
    };
    if (changes.size) this.onSynced(report);
    return report;
  }

  /** The baseplate ground for the realistic renderer, laid out under the model. */
  async loadGround(color: number) {
    this.groundColor = color;
    const text = this.viewer.groundLayout(color);
    if (!text) return;
    const flat = flatten(parseDocument(text, "ground.ldr"));
    await this.ensureGeometry(
      flat.placements.map((p) => p.part),
      new Map(),
    );
    if (this.groundColor !== color) return; // superseded
    const byPart = new Map<string, Placement[]>();
    for (const p of flat.placements) {
      let list = byPart.get(p.part);
      if (!list) byPart.set(p.part, (list = []));
      list.push({ ...toPlacement(p), key: undefined, seed: (seedOf(p.key) + 0.5) % 1 });
    }
    this.viewer.setGround(byPart);
  }
}
