// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

// Messages and data shared between the main thread and the loader worker.
// Everything heavy is a typed array so it can be *transferred* (zero-copy)
// rather than structured-cloned.

export interface ColorDef {
  code: number;
  name: string;
  /** linear-space RGB, 0..1 */
  rgb: [number, number, number];
  edge: [number, number, number];
  alpha: number;
  material: "plastic" | "chrome" | "metal" | "pearl" | "rubber" | "other";
}

/**
 * The sizes, in pixels, texmap images are stretched to (square), smallest
 * first: each image the smallest its own width and height fit (the largest
 * for any bigger), as the layer of the texture holding that size's images.
 * (Most of the library's are 512 or less.)
 */
export const TEXMAP_SIZES = [512, 1024] as const;
/** The largest of TEXMAP_SIZES. */
export const TEXMAP_SIZE = 1024;

/** The size (of TEXMAP_SIZES) an image of this width and height is stretched to. */
export const texmapSizeFor = (width: number, height: number) => TEXMAP_SIZES.find((s) => Math.max(width, height) <= s) ?? TEXMAP_SIZE;

/** Shaded triangles (indexed, welded, smoothed) for one detail level. */
export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  /** rgba per vertex; alpha < 0 means "use the instance's colour" (LDraw 16) */
  colors: Float32Array;
  /** [metalness, roughness] per vertex; negative = use the instance's finish */
  finishes: Float32Array;
  /** Solid triangles first, then triangles with a fixed transparent colour. */
  indices: Uint16Array | Uint32Array;
  /**
   * Rounded-edge data for the realistic renderer, 49 floats per triangle in
   * index order: 7 edges, each (code, d0, d1, d2, a0, a1, a2). Edges 0-2 are
   * the triangle's own (opposite corners 0-2); 3-6 are rounded edges of the
   * same flat face that meet its corners, borrowed from other triangles of
   * that face (see triangleBevel), or unused (code 0, d = 10000). d_i is the
   * signed distance from corner i to the edge's line, positive towards the
   * edge's inside; a_i is how far corner i lies past the edge's end at the
   * shared corner, along the edge (> 0: measure to that end point instead;
   * -10000 on own edges). Both are linear over the triangle, so the GPU
   * interpolates them, and their gradients give the direction to the edge.
   * |code| = |v| + 2 for an edge without a neighbouring face that is assumed
   * convex from whichever side is seen + 4 on a triangle whose winding is
   * known to face outwards (BFC-certified), where v is the bevel vector: the
   * part of the normal at the rounded edge perpendicular to this face (|v| =
   * 0: not rounded). code < 0 for a concave edge.
   */
  bevel: Float32Array;
  /** indices[0, solidIndexCount) are solid; the rest are fixed-transparent ("glass"). */
  solidIndexCount: number;
  /**
   * Texmaps (LDraw's !TEXMAP), only for a mesh with any: per vertex (u, v,
   * image), u and v across the image from its top-left (0 to 1 over it; outside
   * it, the image doesn't cover the vertex), image its index + 1 (negative
   * for an image that goes all the way round and repeats across u), or 0 for
   * an untextured vertex. The worker's index is PartsResult.images'; GeometryClient
   * turns it into the texture's layer (see render/texmaps.ts).
   */
  texcoords?: Float32Array;
}

/**
 * Geometry for one unique part, in the part's own LDraw coordinate space.
 * The top-level mesh is full detail; lod1/lod2 are cheaper versions for
 * distant copies, or null when they would be identical to the level above.
 */
export interface PartGeometryData extends LodData {
  name: string;
  description: string;
  /** LDraw "Fast-Draw" primitives (p/8/): 8-segment studs and cylinders */
  lod1: LodData | null;
  /** lod1 without studs */
  lod2: LodData | null;
  /** full detail with LEGO-logo studs (realistic renderer, close up) */
  logo: LodData | null;

  /** triangles before welding/degenerate removal */
  sourceTriangles: number;
  /**
   * The part whose shape this is, if another's: a copy with a model's
   * texmap laid on it (see withTexmap) is that part's shape, printed. What
   * goes by shape alone (the brick-grid volume's cells, baked occlusion) is
   * made once for both.
   */
  shapeOf?: string;
  /** Studs of this part, drawn as instances of the worker's stud kinds (PartsResult.studKinds) (not in the mesh above). */
  studs: PartStuds;
  /**
   * Where other parts can go on this one: every stud it is drawn with that
   * takes a brick (see SNAP_STUDS in core/ldraw/studSnap.ts), instanced or
   * not, as LDraw transforms in part space, 12 numbers each. For stud snapping.
   */
  connectors: Float32Array;
  /**
   * The tubes under it that studs go in beside (see isTube in
   * core/ldraw/studSnap.ts), as LDraw transforms in part space as drawn, 12
   * numbers each. For where its underside's sockets are.
   */
  tubes: Float32Array;
  /**
   * Its Duplo studs (see isDuploStud in core/ldraw/studSnap.ts), as LDraw
   * transforms in part space, 12 numbers each, as connectors are. For stud
   * snapping Duplo parts onto Duplo.
   */
  duploStuds: Float32Array;
  /**
   * Its open studs (see isOpenStud in core/ldraw/studSnap.ts), the ones of
   * `connectors` a peg goes down into, as connectors are.
   */
  openStuds: Float32Array;
  /**
   * The pegs under it (see isPeg in core/ldraw/studSnap.ts: a 1 x N plate's
   * solid tube), as tubes are. Each goes down into an open stud.
   */
  pegs: Float32Array;
  /**
   * Where a flexible part's end can go on this one beyond its studs: pin
   * holes, axle holes, pneumatic nozzles, axles and bars (core/ldraw/ports.ts), packed as
   * packPorts writes them (13 numbers each).
   */
  ports: Float32Array;
  /**
   * Its shape for collision detection: boxes following its body's surface
   * (6 numbers each: min x, y, z, max x, y, z; part space), studs and joints
   * left out; empty for none. For collision detection (core/ldraw/collision.ts);
   * see worker/collisionShape.ts.
   */
  collision: Float32Array;
}

export interface PartStuds {
  /** per stud: stud kind (PartsResult.studKinds[].kind) */
  kind: Uint16Array;
  /** per stud: column-major 4x4 in part space */
  matrix: Float32Array;
  /** per stud: colour key (-1 = the placement's colour, >= 0 = fixed LDraw colour) */
  color: Int32Array;
}

/** Triangles plus LDraw lines: one detail level of a part. */
export type LodData = MeshData & LineData;

export interface LineData {
  // Edge lines (LDraw type 2), non-indexed pairs.
  linePositions: Float32Array;
  /** rgba per vertex; alpha -1 = instance main colour, -2 = instance edge colour (24) */
  lineColors: Float32Array;

  // Conditional lines (LDraw type 5): two vertices per line, each carrying
  // the other endpoint and both control points.
  condPositions: Float32Array;
  condOther: Float32Array;
  condControl1: Float32Array;
  condControl2: Float32Array;
  condColors: Float32Array;
}

/** Library files and embedded parts the worker should build geometry for. */
export interface PartsRequest {
  /** Normalised part names. */
  names: string[];
  /** Parts embedded in the document (MPD files with geometry), by normalised name. Override the library. */
  embedded: { name: string; text: string }[];
  /** Images embedded in the document (0 !DATA, base64), by normalised name: texmaps find them before the library's. */
  images?: { name: string; data: string }[];
}

export interface PartsResult {
  /** Geometry of each requested part that could be resolved. */
  parts: PartGeometryData[];
  /**
   * Stud primitives first used by these parts. `kind` is the index that
   * PartStuds.kind refers to; it is stable for the life of the worker.
   */
  studKinds: { kind: number; data: PartGeometryData }[];
  /**
   * Every texmap image the worker has met, by the index MeshData.texcoords
   * refers to (stable for the life of the worker). `name` is a key: "lib:"
   * and the library's name, or "data:" and a hash of an embedded image's
   * content (so two documents' images of the same name are kept apart).
   * Each one's `data` comes
   * once, in the first result after it is met: the image as RGBA bytes
   * (premultiplied by alpha), `size` square (one of TEXMAP_SIZES, stretched to
   * it: texmaps cover their image 0 to 1 whatever its shape), or null if it
   * couldn't be found or read. `size` is given every time once it is known.
   */
  images: { name: string; size?: number; data?: Uint8Array | null }[];
  /** Files that couldn't be found (requested parts or their subfiles). */
  missing: string[];
  filesLoaded: number;
  timings: { fetchParse: number; geometry: number };
}

export type WorkerRequest =
  | { type: "colors"; id: number }
  | { type: "parts"; id: number; request: PartsRequest }
  /** Images again, by name (as PartsResult.images names them): one whose layer was freed, needed again. */
  | { type: "images"; id: number; names: string[] };

export type WorkerResponse =
  | { type: "progress"; id: number; message: string }
  | { type: "colors"; id: number; colors: ColorDef[] }
  | { type: "parts"; id: number; result: PartsResult }
  | { type: "images"; id: number; images: PartsResult["images"] }
  | { type: "error"; id: number; message: string };
