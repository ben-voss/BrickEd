// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";
import {
  holdLayers,
  LAYERS_APART,
  layerOf,
  layerPixels,
  layersOfPart,
  releaseLayers,
  takeImages,
  texmapLayers,
  texmapUniforms,
} from "@render/texmaps";
import { TEXMAP_SIZE, type PartGeometryData, type PartsResult } from "@core/types";

const image = (v: number, size: number = TEXMAP_SIZE) => new Uint8Array(size * size * 4).fill(v);
/** How many layers the texture for large (1024) images has, or small (512) ones: 0 for none. */
const depth = (small = false) => {
  const t = (small ? texmapUniforms.uTexmaps : texmapUniforms.uTexmapsLarge).value;
  return t.image.width === (small ? 512 : TEXMAP_SIZE) ? t.image.depth : 0;
};
/** The large texture's layers' ids (see LAYERS_APART). */
const L = LAYERS_APART;

/** A part whose geometry uses these images (worker indices + 1, as texcoords carry them), one a vertex. */
const part = (name: string, ...images: number[]) =>
  ({
    name,
    texcoords: new Float32Array(images.flatMap((k) => [0, 0, k])),
    lod1: null,
    lod2: null,
    logo: null,
  }) as unknown as PartGeometryData;

const result = (parts: PartGeometryData[], images: PartsResult["images"]): PartsResult => ({
  parts,
  studKinds: [],
  images,
  missing: [],
  filesLoaded: 0,
  timings: { fetchParse: 0, geometry: 0 },
});

describe("texmap layers", () => {
  it("are held by what uses them, freed when none does, and reused", () => {
    const a = layerOf("a"),
      b = layerOf("b");
    holdLayers([a, b]);
    holdLayers([a]);
    expect(texmapLayers()).toEqual([
      { name: "a", layer: L, size: TEXMAP_SIZE, refs: 2 },
      { name: "b", layer: L + 1, size: TEXMAP_SIZE, refs: 1 },
    ]);
    releaseLayers([a]);
    expect(texmapLayers().map((l) => l.name)).toEqual(["a", "b"]);
    releaseLayers([a]);
    expect(texmapLayers().map((l) => l.name)).toEqual(["b"]);
    expect(layerPixels(a)).toBeNull();
    // The next image takes the free layer.
    expect(layerOf("c")).toBe(L);
    holdLayers([L]);
    releaseLayers([L, b]);
    expect(texmapLayers()).toEqual([]);
    expect(depth()).toBe(0); // (back to the placeholder)
  });

  it("grow by doubling, and shrink once a quarter or less is used", () => {
    const ls = Array.from({ length: 9 }, (_, i) => layerOf(`img${i}`));
    holdLayers(ls);
    expect(depth()).toBe(16);
    releaseLayers(ls.slice(4)); // 4 of 16 left
    expect(depth()).toBe(8);
    releaseLayers(ls.slice(2, 4)); // 2 of 8
    expect(depth()).toBe(4);
    releaseLayers(ls.slice(0, 2));
    expect(depth()).toBe(0);
  });

  it("keep each size apart: an image of 512 or less on the small texture, a larger one on the large", () => {
    vi.useFakeTimers();
    const small = layerOf("small", 512),
      large = layerOf("large", TEXMAP_SIZE);
    expect([small, large]).toEqual([0, L]);
    expect([depth(true), depth()]).toEqual([1, 1]);
    takeImages(result([part("p.dat", 1)], [{ name: "small", size: 512, data: image(7, 512) }]));
    expect(layerPixels(small)).toMatchObject({ size: 512 });
    expect(layerPixels(small)!.pixels[0]).toBe(7);
    // (Pixels of the wrong size for its layer are refused.)
    takeImages(result([part("q.dat", 1)], [{ name: "large", size: TEXMAP_SIZE, data: image(9, 512) }]));
    expect(layerPixels(large)!.pixels[0]).toBe(0);
    holdLayers([small, large]);
    vi.runAllTimers(); // (takeImages' hold ends)
    vi.useRealTimers();
    releaseLayers([small, large]);
    expect([depth(true), depth()]).toEqual([0, 0]);
  });

  it("from a worker's result: only the images its geometry uses, held until it has been taken, the rest asked for again", () => {
    vi.useFakeTimers();
    try {
      const p = part("printed.dat", 2, 3);
      const refetch = vi.fn();
      takeImages(result([p], [{ name: "unused", data: image(1) }, { name: "sent", data: image(2) }, { name: "sent before" }]), refetch);
      // (Worker indices turned into layers.)
      const layers = layersOfPart(p);
      expect(texmapLayers().map((l) => [l.name, l.refs])).toEqual([
        ["sent", 1],
        ["sent before", 1],
      ]);
      expect(layerPixels(layers[0])!.pixels[0]).toBe(2);
      expect(refetch).toHaveBeenCalledWith(["sent before"]);
      holdLayers(layers); // (the Viewer takes it)
      vi.runAllTimers();
      expect(texmapLayers().map((l) => l.refs)).toEqual([1, 1]);
      releaseLayers(layers);
      expect(texmapLayers()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});
