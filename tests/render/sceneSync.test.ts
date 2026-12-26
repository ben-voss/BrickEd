// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { SceneSync } from "@render/SceneSync";
import type { GeometryClient } from "@render/GeometryClient";
import type { Viewer } from "@render/Viewer";
import type { Placement } from "@render/PartBatch";
import type { PartGeometryData, PartsRequest } from "@core/types";
import { parseDocument } from "@core/document/io";
import { History, InsertRefs, RemoveRefs, UpdateRefs } from "@core/document/history";
import { refsOf } from "@core/document/Document";
import { translated } from "@core/ldraw/matrix";

/** Records what SceneSync asks of the viewer and the worker. */
function fakes() {
  const geometry = new Set<string>();
  const calls: Map<string, Placement[]>[] = [];
  const requests: PartsRequest[] = [];
  const viewer = {
    setColors() {},
    clear() {},
    hasGeometry: (n: string) => geometry.has(n),
    setWanted() {},
    addGeometry: (parts: PartGeometryData[]) => parts.forEach((p) => geometry.add(p.name)),
    syncParts: (changes: Map<string, Placement[]>) => (calls.push(changes), 0),
  } as unknown as Viewer;
  const client = {
    colors: async () => [],
    parts: async (r: PartsRequest) => {
      requests.push(r);
      return {
        parts: r.names.filter((n) => n !== "missing.dat").map((name) => ({ name }) as PartGeometryData),
        studKinds: [],
        missing: r.names.filter((n) => n === "missing.dat"),
        filesLoaded: 0,
        timings: { fetchParse: 0, geometry: 0 },
      };
    },
  } as unknown as GeometryClient;
  return { viewer, client, calls, requests };
}

const TEXT = [
  "0 FILE main.ldr",
  "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat",
  "1 1 40 0 0 1 0 0 0 1 0 0 0 1 3001.dat",
  "1 14 0 -24 0 1 0 0 0 1 0 0 0 1 3003.dat",
  "1 16 100 0 0 1 0 0 0 1 0 0 0 1 wheel.ldr",
  "0 FILE wheel.ldr",
  "1 16 0 0 0 1 0 0 0 1 0 0 0 1 3482.dat",
  "1 0 0 0 0 1 0 0 0 1 0 0 0 1 3641.dat",
].join("\n");

async function setup() {
  const doc = parseDocument(TEXT, "m.mpd");
  const f = fakes();
  const sync = new SceneSync(f.viewer, f.client, () => doc);
  const history = new History(() => doc);
  await sync.sync();
  return { doc, sync, history, refs: refsOf(doc.files[0]), ...f };
}

describe("SceneSync", () => {
  it("draws everything once, fetching each part's geometry in one request", async () => {
    const { calls, requests } = await setup();
    expect(requests.length).toBe(1);
    expect(requests[0].names.sort()).toEqual(["3001.dat", "3003.dat", "3482.dat", "3641.dat"]);
    expect([...calls[0].keys()].sort()).toEqual(["3001.dat", "3003.dat", "3482.dat", "3641.dat"]);
    expect(calls[0].get("3482.dat")![0].color).toBe(7); // colour 16 inside a colour-16 submodel: the default (light grey)
  });

  it("re-syncs only the moved part's batch", async () => {
    const { doc, sync, history, refs, calls } = await setup();
    history.apply(new UpdateRefs("Move", doc, new Map([[refs[0].id, { m: translated(refs[0].m, 20, 0, 0) }]])));
    const r = await sync.sync();
    expect(r.changedParts).toBe(1);
    expect([...calls[1].keys()]).toEqual(["3001.dat"]);
    expect(calls[1].get("3001.dat")!.length).toBe(2);
  });

  it("moving a submodel re-syncs its parts, not the rest", async () => {
    const { doc, sync, history, refs, calls } = await setup();
    history.apply(new UpdateRefs("Move", doc, new Map([[refs[3].id, { m: translated(refs[3].m, 0, -8, 0) }]])));
    await sync.sync();
    expect([...calls[1].keys()].sort()).toEqual(["3482.dat", "3641.dat"]);
  });

  it("removes a part that is no longer used, and fetches only new parts", async () => {
    const { doc, sync, history, refs, calls, requests } = await setup();
    history.apply(new RemoveRefs("Delete", [refs[2].id]));
    await sync.sync();
    expect(calls[1].get("3003.dat")).toEqual([]);
    history.apply(new InsertRefs("Add", doc.files[0].key, [{ color: 2, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -48, 0], file: "3062b.dat" }]));
    await sync.sync();
    expect(requests.at(-1)!.names).toEqual(["3062b.dat"]);
    expect([...calls[2].keys()]).toEqual(["3062b.dat"]);
  });

  it("reports missing parts and doesn't ask for them again", async () => {
    const { doc, sync, history, requests } = await setup();
    history.apply(new InsertRefs("Add", doc.files[0].key, [{ color: 2, m: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], file: "missing.dat" }]));
    const r = await sync.sync();
    expect(r.missing).toEqual(["missing.dat"]);
    await sync.sync();
    expect(requests.filter((q) => q.names.includes("missing.dat")).length).toBe(1);
  });

  it("does nothing when nothing changed", async () => {
    const { sync, calls } = await setup();
    const r = await sync.sync();
    expect(r.changedParts).toBe(0);
    expect(calls.length).toBe(1);
  });
});
