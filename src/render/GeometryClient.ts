// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { ColorDef, PartsRequest, PartsResult, WorkerRequest, WorkerResponse } from "@core/types";
import { fillImages, takeImages } from "./texmaps";

/** Promise-based access to the geometry worker (worker/loader.worker.ts). */
export class GeometryClient {
  private readonly worker: Worker;
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }>();
  /** Progress messages of the request in flight ("Fetching 120 library files…"). */
  onProgress: (message: string) => void = () => {};

  constructor(libraryBase?: string) {
    this.worker = new Worker(new URL("../worker/loader.worker.ts", import.meta.url), { type: "module", name: libraryBase });
    this.worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const msg = e.data;
      if (msg.type === "progress") return this.onProgress(msg.message);
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.type === "error") p.reject(new Error(msg.message));
      else if (msg.type === "colors") p.resolve(msg.colors as never);
      else if (msg.type === "images") p.resolve(msg.images as never);
      else p.resolve(msg.result as never);
    };
  }

  private send<T>(make: (id: number) => WorkerRequest): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: never) => void, reject });
      this.worker.postMessage(make(id));
    });
  }

  colors(): Promise<ColorDef[]> {
    return this.send((id) => ({ type: "colors", id }));
  }

  /** (Its texmap images go into the shared texture, and its texture coordinates refer to their layers: see texmaps.ts.) */
  parts(request: PartsRequest): Promise<PartsResult> {
    return this.send<PartsResult>((id) => ({ type: "parts", id, request })).then((r) => {
      takeImages(r, (names) => void this.images(names).then(fillImages, () => {}));
      return r;
    });
  }

  /** Images by name, again (see takeImages): as PartsResult.images has them. */
  images(names: string[]): Promise<PartsResult["images"]> {
    return this.send((id) => ({ type: "images", id, names }));
  }

  /** Stops the worker. Requests still waiting are rejected, so nothing waits forever. */
  dispose() {
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new Error("The geometry worker was stopped"));
    this.pending.clear();
  }
}
