// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { OrthographicCamera, WebGLRenderer } from "three";
import { normaliseName } from "@core/ldraw/parse";
import type { PartModels } from "./PartModels";
import { PartStage } from "./PartStage";

/**
 * Small pictures of library parts, for the parts panel: drawn one at a time
 * on a single offscreen canvas and handed back as blob URLs, cached by part
 * and colour.
 *
 * Requests are batched: everything asked for in the same frame goes to the
 * worker as one request. A request can be aborted until its turn comes, so
 * rows scrolled past quickly cost nothing.
 */

/** Parts per worker request. */
const BATCH = 24;

type Job = { key: string; name: string; colour: number; waiters: ((url: string | null) => void)[] };

export class PartThumbnails {
  readonly size: number;
  private readonly renderer: WebGLRenderer;
  private readonly stage: PartStage;
  private readonly camera = new OrthographicCamera();
  /** Finished thumbnails, by "name|colour". */
  private readonly urls = new Map<string, string | null>();
  private readonly queue = new Map<string, Job>();
  private running = false;
  private disposed = false;

  constructor(
    private readonly models: PartModels,
    size = 128,
  ) {
    this.size = size;
    const canvas = document.createElement("canvas");
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(size, size, false);
    this.renderer.setClearColor(0x000000, 0);
    this.stage = new PartStage(this.renderer);
  }

  /**
   * A blob URL of the part drawn in `colour`, or null when the part can't be
   * built. Aborting before its turn comes drops the request (and resolves null).
   */
  get(file: string, colour: number, signal?: AbortSignal): Promise<string | null> {
    const name = normaliseName(file);
    const key = `${name}|${colour}`;
    if (this.urls.has(key)) return Promise.resolve(this.urls.get(key)!);
    if (signal?.aborted) return Promise.resolve(null);
    return new Promise((resolve) => {
      let job = this.queue.get(key);
      if (!job) this.queue.set(key, (job = { key, name, colour, waiters: [] }));
      const waiter = resolve;
      job.waiters.push(waiter);
      signal?.addEventListener("abort", () => {
        const j = this.queue.get(key);
        if (!j) return; // already drawn, or being drawn
        j.waiters = j.waiters.filter((w) => w !== waiter);
        if (!j.waiters.length) this.queue.delete(key);
        resolve(null);
      });
      this.pump();
    });
  }

  /** The cached thumbnail, if there is one (undefined: not made yet). */
  peek(file: string, colour: number): string | null | undefined {
    return this.urls.get(`${normaliseName(file)}|${colour}`);
  }

  dispose() {
    this.disposed = true;
    for (const job of this.queue.values()) job.waiters.forEach((w) => w(null));
    this.queue.clear();
    this.stage.dispose();
    this.renderer.dispose();
    for (const url of this.urls.values()) if (url) URL.revokeObjectURL(url);
  }

  private pump() {
    if (this.running || this.disposed) return;
    this.running = true;
    // Wait a frame so everything asked for by one layout pass goes in one batch.
    requestAnimationFrame(() => void this.drain().finally(() => (this.running = false)));
  }

  private async drain() {
    while (this.queue.size && !this.disposed) {
      // Most recent requests first: they are what is on screen now.
      const jobs = [...this.queue.values()].reverse().slice(0, BATCH);
      await this.models.load(jobs.map((j) => j.name));
      if (this.disposed) return;
      for (const job of jobs) {
        if (this.queue.get(job.key) !== job) continue; // cancelled while loading
        this.queue.delete(job.key);
        const url = await this.draw(job.name, job.colour);
        this.urls.set(job.key, url);
        job.waiters.forEach((w) => w(url));
      }
    }
    this.stage.show(null, undefined); // free the last part's buffers
  }

  private async draw(name: string, colour: number): Promise<string | null> {
    const model = this.models.get(name);
    if (!model) return null;
    this.stage.show(model, this.models.colour(colour));
    this.stage.fit(this.camera);
    this.stage.render(this.renderer, this.camera);
    const blob = await new Promise<Blob | null>((r) => (this.renderer.domElement as HTMLCanvasElement).toBlob(r, "image/png"));
    return blob ? URL.createObjectURL(blob) : null;
  }
}
