// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Stand-ins for the Viewer and the geometry worker, so the Editor runs in
 * Node without WebGL or workers. Use them in place of the real modules:
 *
 *   vi.mock("@render/Viewer", () => import("./fakeRender"));
 *   vi.mock("@render/GeometryClient", () => import("./fakeRender"));
 *
 * Each part is a plain box (see BOXES), with no studs unless a test gives
 * it some (`studs`). The viewer keeps what
 * SceneSync draws, so bounds of placements are real. Picking finds nothing
 * unless a test sets `pickResult` (`pickAlongResult` for drags); a point on the ground plane is where a
 * test puts it (`planePoint`).
 */

import { Box3, Matrix4, PerspectiveCamera, Vector3 } from "three";
import type { ColorDef, PartGeometryData, PartsRequest, PartsResult } from "@core/types";
import type { Placement } from "@render/PartBatch";
import type { Port } from "@core/ldraw/ports";

export const INDICATOR_PART = "3001.dat";

/** Part boxes (LDraw: -Y up, so a part's top is its min Y). */
export const BOXES: Record<string, [number, number, number, number, number, number]> = {
  "3001.dat": [-40, 0, -20, 40, 24, 20], // brick 2 x 4
  "3003.dat": [-20, 0, -20, 20, 24, 20], // brick 2 x 2
  "3005.dat": [-10, 0, -10, 10, 24, 10], // brick 1 x 1
  "3024.dat": [-10, 0, -10, 10, 8, 10], // plate 1 x 1
};
const DEFAULT_BOX: [number, number, number, number, number, number] = [-10, 0, -10, 10, 8, 10];
const boxOf = (part: string) => BOXES[part] ?? DEFAULT_BOX;

/** Every FakeViewer made, in order (each Editor makes one). */
export const viewers: FakeViewer[] = [];

export class FakeViewer {
  camera = new PerspectiveCamera();
  pointer: { clientX: number; clientY: number } | null = null;
  /** What pick() finds, and what pickAlong() does (a part drag's ray). */
  pickResult: { key: string; point: Vector3 } | null = null;
  pickAlongResult: { key: string; point: Vector3 } | null = null;
  /** Parts' studs (part space, as transforms), by part: none unless a test gives some. */
  studs: Record<string, number[][]> = {};
  /** Parts' ports (pin holes, nozzles, …), by part: none unless a test gives some. */
  ports: Record<string, Port[]> = {};
  /** Parts' vertices (part space), for partPositions. */
  positions: Record<string, number[]> = {};
  /** What partDescription() gives, by part (null for the rest). */
  descriptions: Record<string, string> = {};
  /** Where pointOnPlane() lands, or null for nowhere. */
  planePoint: Vector3 | null = new Vector3(0, 0, 0);
  /** What setSelection and setGizmo were last given. */
  selectionKeys: string[] = [];
  gizmo: { origin: Vector3; basis: number[] } | null = null;
  /** What setPathHandles was last given. */
  pathHandles: { points: readonly Vector3[] | null; selected: number | null; curve?: readonly Vector3[] } = {
    points: null,
    selected: null,
  };
  faded: ((key: string) => boolean) | null = null;

  onPick: unknown;
  onContextPick: unknown;
  onBoxSelect: unknown;
  gizmoListener: unknown;
  pathHandleListener: unknown;
  partDragListener: unknown;

  private readonly geometry = new Set<string>();
  /** What is drawn: placements by part. */
  private readonly drawn = new Map<string, Placement[]>();

  constructor() {
    viewers.push(this);
  }

  // SceneSync's side.
  setColors() {}
  clear() {
    this.drawn.clear();
  }
  forgetGeometry() {
    this.geometry.clear();
  }
  hasGeometry(part: string) {
    return this.geometry.has(part);
  }
  /** (Geometry is never dropped here: see Viewer.setWanted.) */
  setWanted() {}
  addGeometry(parts: PartGeometryData[]) {
    for (const p of parts) this.geometry.add(p.name);
  }
  syncParts(changes: Map<string, Placement[]>) {
    for (const [part, list] of changes) this.drawn.set(part, list);
    return 0;
  }
  groundLayout() {
    return "";
  }
  setGround() {}

  // The Editor's side.
  setFaded(f: ((key: string) => boolean) | null) {
    this.faded = f;
  }
  setContext() {}
  setSelection(keys: string[]) {
    this.selectionKeys = keys;
  }
  setGizmo(g: { origin: Vector3; basis: number[] } | null) {
    this.gizmo = g;
  }
  setPathHandles(points: readonly Vector3[] | null, selected: number | null, curve?: readonly Vector3[]) {
    this.pathHandles = { points, selected, curve };
  }
  setBaseplate() {}
  frameModel() {}
  frameActive() {}
  frameKeys() {}
  centreOn() {}
  dispose() {}
  async pickPoint() {
    return null;
  }
  pick() {
    return this.pickResult;
  }
  pickAlong() {
    return this.pickAlongResult;
  }
  pointOnPlane() {
    return this.planePoint?.clone() ?? null;
  }
  groupsInBox() {
    return [];
  }
  partBounds(part: string) {
    const b = boxOf(part);
    return new Box3(new Vector3(b[0], b[1], b[2]), new Vector3(b[3], b[4], b[5]));
  }
  partStuds(part: string): number[][] {
    return this.studs[part] ?? [];
  }
  partTubes(): number[][] {
    return [];
  }
  partDuploStuds(): number[][] {
    return [];
  }
  partOpenStuds(): number[][] {
    return [];
  }
  partPegs(): number[][] {
    return [];
  }
  partPorts(part: string): Port[] {
    return this.ports[part] ?? [];
  }
  partPositions(part: string) {
    const p = this.positions[part];
    return p ? new Float32Array(p) : null;
  }
  /** Parts' solids' fine cell centres (see partGrid.ts), by part: none unless a test gives some. */
  solids: Record<string, number[]> = {};
  partSolid(part: string) {
    const c = this.solids[part];
    return c ? { centres: new Float32Array(c), count: c.length / 3 } : null;
  }
  partShape(part: string) {
    return new Float32Array(boxOf(part));
  }
  partModel() {
    return null;
  }
  partDescription(part: string) {
    return this.descriptions[part] ?? null;
  }
  colorOf() {
    return null;
  }
  /** The bounds of the drawn copies with these keys (LDraw model space). */
  boundsOf(keys: readonly string[]) {
    const want = new Set(keys);
    const out = new Box3();
    const tmp = new Box3();
    for (const [part, list] of this.drawn)
      for (const p of list) if (p.key && want.has(p.key)) out.union(tmp.copy(this.partBounds(part)).applyMatrix4(p.matrix as Matrix4));
    return out;
  }
}

export { FakeViewer as Viewer };

/** Serves every part asked for, except "missing.dat". */
export class GeometryClient {
  onProgress: (message: string) => void = () => {};
  async colors(): Promise<ColorDef[]> {
    return [];
  }
  async parts(r: PartsRequest): Promise<PartsResult> {
    return {
      parts: r.names.filter((n) => n !== "missing.dat").map((name) => ({ name }) as PartGeometryData),
      studKinds: [],
      images: [],
      missing: r.names.filter((n) => n === "missing.dat"),
      filesLoaded: 0,
      timings: { fetchParse: 0, geometry: 0 },
    };
  }
  dispose() {}
}
