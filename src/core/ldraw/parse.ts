// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Minimal, allocation-light LDraw parser.
 *
 * Coordinates are kept as flat number arrays. Nothing here creates a
 * Vector3 per point, which on large models was the main source of GC pressure.
 */

export type FileKind = "model" | "part" | "unknown";

/**
 * Which drawing of a texmap a line belongs to (lines of every other kind are
 * in both): "tex" the `0 !:` lines, drawn only with the texmap's image;
 * "plain" the fallback's, drawn only without it (it is missing or unreadable).
 */
export type TexmapOnly = "tex" | "plain";

export interface RefCmd {
  t: 1;
  color: number;
  /** In one of a texmap's drawings only (see TexmapOnly). */
  only?: TexmapOnly;
  /** [a b c d e f g h i x y z]: 3x3 row-major rotation, then translation */
  m: number[];
  file: string;
  invert: boolean;
}
export interface LineCmd {
  t: 2;
  color: number;
  /** In one of a texmap's drawings only (see TexmapOnly). */
  only?: TexmapOnly;
  p: number[];
}
export interface TriCmd {
  t: 3;
  color: number;
  /** In one of a texmap's drawings only (see TexmapOnly). */
  only?: TexmapOnly;
  p: number[];
  /** Studio's texture coordinates, u and v per corner (v from the image's bottom), when the line has them (see StudioTexCmd). */
  uv?: number[];
}
export interface QuadCmd {
  t: 4;
  color: number;
  /** In one of a texmap's drawings only (see TexmapOnly). */
  only?: TexmapOnly;
  p: number[];
}
export interface CondCmd {
  t: 5;
  color: number;
  /** In one of a texmap's drawings only (see TexmapOnly). */
  only?: TexmapOnly;
  p: number[];
}
export interface WindingCmd {
  t: "winding";
  ccw: boolean;
}

/** How a texmap's image is laid on (LDraw's !TEXMAP extension). */
export type TexmapMethod = "planar" | "cylindrical" | "spherical";

/**
 * `0 !TEXMAP START` or `NEXT`: an image laid on the geometry that follows
 * (to the matching END, or for NEXT the next line only), and on the files it
 * draws. `p` is the method's three points (9 numbers, this file's space),
 * `a` its angles in degrees (cylindrical one, spherical two).
 */
export interface TexmapCmd {
  t: "texmap";
  next: boolean;
  method: TexmapMethod;
  p: number[];
  a: number[];
  /** The image (normalised name, as written: looked up under textures/ first). */
  image: string;
}
/** `0 !TEXMAP END`: back to the texmap before (or none). */
export interface TexmapEndCmd {
  t: "texend";
}
/**
 * BrickLink Studio's texture: `0 PE_TEX_INFO <base64 PNG>`, laid on the
 * triangles that give their own texture coordinates (TriCmd.uv), in the
 * lines its `0 PE_TEX_PATH` picks (-1: this file and the files it draws).
 */
export interface StudioTexCmd {
  t: "studiotex";
  /** The image's key: "data:" and a hash of its content (see imageHash). */
  image: string;
  /**
   * PE_TEX_PATH's numbers, empty for -1: each picks a line of the file it is
   * in, counting its type 1, 3 and 4 lines from 0, then the next a line of
   * the file that one draws, and so on. A path ending on a file is all of it.
   */
  path: number[];
}

export type Cmd = RefCmd | LineCmd | TriCmd | QuadCmd | CondCmd | WindingCmd | TexmapCmd | TexmapEndCmd | StudioTexCmd;

export interface LDrawFile {
  name: string;
  description: string;
  kind: FileKind;
  commands: Cmd[];
  /** Child file names referenced by type-1 lines (deduplicated). */
  refs: string[];
  /** BFC CERTIFY: its triangles' winding is meaningful (see flatten). */
  certified: boolean;
  /** Its !LDRAW_ORG says it is a primitive (also 8_ and 48_ ones). */
  primitive?: boolean;
  /** The images its texmaps lay on (normalised names, deduplicated), if any. */
  images?: string[];
  /** Images it carries itself (Studio's PE_TEX_INFO): base64, by key. */
  ownImages?: Map<string, string>;
}

/**
 * A key for an image given in a file (embedded, or Studio's): "data:" and a
 * hash of its base64 (two 32-bit FNV-1a hashes and its length), so images are
 * told apart by content, whatever they are called.
 */
export function imageHash(base64: string): string {
  let a = 0x811c9dc5,
    b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < base64.length; i++) {
    const c = base64.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return `data:${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}${base64.length.toString(36)}`;
}

export function normaliseName(name: string): string {
  return name.trim().replace(/\\/g, "/").toLowerCase();
}

/** Returns the remainder of `line` after skipping `n` whitespace-separated tokens. */
function restAfterTokens(line: string, n: number): string {
  let i = 0;
  const len = line.length;
  for (let k = 0; k < n; k++) {
    while (i < len && (line[i] === " " || line[i] === "\t")) i++;
    while (i < len && line[i] !== " " && line[i] !== "\t") i++;
  }
  return line.slice(i).trim();
}

const TEXMAP_POINTS: Record<TexmapMethod, number> = { planar: 0, cylindrical: 1, spherical: 2 };

/** The image name at the start of `rest`: quoted (with \" and \\ escapes) or up to the next space. */
function imageName(rest: string): string {
  if (!rest.startsWith('"')) return rest.split(/\s+/)[0] ?? "";
  let out = "";
  for (let i = 1; i < rest.length; i++) {
    const c = rest[i];
    if (c === "\\" && i + 1 < rest.length) out += rest[++i];
    else if (c === '"') break;
    else out += c;
  }
  return out;
}

/** A `0 !TEXMAP START|NEXT` line's command (`t`: its tokens), or null if it is malformed. */
export function texmapOf(line: string, t: string[]): TexmapCmd | null {
  const method = t[3]?.toLowerCase() as TexmapMethod;
  if (!(method in TEXMAP_POINTS)) return null;
  const n = 9 + TEXMAP_POINTS[method];
  const nums = t.slice(4, 4 + n).map(Number);
  if (nums.length < n || nums.some((v) => !Number.isFinite(v))) return null;
  const image = normaliseName(imageName(restAfterTokens(line, 4 + n)));
  if (!image) return null;
  return { t: "texmap", next: t[2] === "NEXT", method, p: nums.slice(0, 9), a: nums.slice(9), image };
}

function orgKind(type: string): FileKind {
  const t = type.toLowerCase().replace(/^unofficial_/, "");
  if (t === "model" || t === "submodel") return "model";
  return "part"; // part, subpart, primitive, shortcut, part alias, ...
}

/**
 * Parses text that may contain several files (MPD). The first file is the
 * main one. `defaultName` is used when there is no `0 FILE` header.
 */
export function parseLDraw(text: string, defaultName: string): LDrawFile[] {
  const files: LDrawFile[] = [];
  let cur: LDrawFile | null = null;
  let refSet = new Set<string>();
  let invertNext = false;
  /** Between a texmap's FALLBACK and its END: geometry for programs without texmaps (or without its image). */
  let fallback = false;
  /** Texmaps started inside a fallback (programs without texmaps ignore them): their ENDs aren't the fallback's. */
  let fallbackDepth = 0;
  /** In a `0 !DATA` block (an embedded image: its `0 !:` lines are base64, not geometry). */
  let inData = false;
  let images = new Set<string>();
  /** The last `0 PE_TEX_PATH`, for the PE_TEX_INFO after it. */
  let texPath: number[] = [];
  /** Texmaps started (and not ended) in this file: a STEP ends them all. */
  let open = 0;

  const finish = (f: LDrawFile) => {
    f.refs = [...refSet];
    if (images.size) f.images = [...images];
  };

  const start = (name: string) => {
    if (cur) finish(cur);
    cur = { name: normaliseName(name), description: "", kind: "unknown", commands: [], refs: [], certified: false };
    refSet = new Set();
    images = new Set();
    invertNext = false;
    fallback = false;
    fallbackDepth = 0;
    texPath = [];
    open = 0;
    files.push(cur);
    return cur;
  };

  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) continue;
    if (inData) {
      if (/^0\s+!:/.test(line)) continue;
      inData = false;
    }
    if (/^0\s+!DATA\s/.test(line)) {
      inData = true;
      // The older form, `0 FILE <name>` then `0 !DATA START`: that file is the data, not LDraw.
      const file = cur as LDrawFile | null; // (set in start, a closure: not narrowed here)
      if (file && file.commands.length === 0 && /^0\s+!DATA\s+START$/.test(line)) {
        files.pop();
        cur = null;
      }
      continue;
    }
    let type = line.charCodeAt(0) - 48;

    // "0 !: <line>": geometry only programs that draw texmaps draw (as we do, given its image).
    let only: TexmapOnly | undefined = fallback ? "plain" : undefined;
    if (type === 0 && /^0\s+!:\s/.test(line)) {
      if (fallback) continue; // (not for programs without texmaps)
      only = "tex";
      line = restAfterTokens(line, 2);
      type = line.charCodeAt(0) - 48;
      if (type === 0) continue; // (not allowed: "!:" doesn't nest)
    }

    if (type === 0) {
      const t = line.split(/\s+/);
      if (t[1] === "PE_TEX_PATH") {
        const path = t.slice(2).map(Number);
        texPath = path.every((n) => Number.isInteger(n) && n >= 0) ? path : [];
        continue;
      }
      if (t[1] === "PE_TEX_INFO" && t[2]) {
        const f = cur ?? start(defaultName);
        // (With numbers before the image, a box to project it through: not drawn. See docs/texmaps-tasks.md.)
        if (t.length === 3) {
          const image = imageHash(t[2]);
          (f.ownImages ??= new Map()).set(image, t[2]);
          f.commands.push({ t: "studiotex", image, path: texPath });
        }
        texPath = [];
        continue;
      }
      if (t[1] === "!TEXMAP") {
        const f = cur ?? start(defaultName);
        if (fallback) {
          if (t[2] === "START") fallbackDepth++;
          else if (t[2] === "END" && fallbackDepth > 0) fallbackDepth--;
          else if (t[2] === "END") {
            fallback = false;
            open--;
            f.commands.push({ t: "texend" });
          }
        } else if (t[2] === "START" || t[2] === "NEXT") {
          const cmd = texmapOf(line, t);
          if (t[2] === "START") open++;
          if (cmd) {
            f.commands.push(cmd);
            images.add(cmd.image);
          } else if (!cmd && t[2] === "START") {
            // (A START we can't read still has its END: keep them paired.)
            f.commands.push({ t: "texmap", next: false, method: "planar", p: [0, 0, 0, 0, 0, 0, 0, 0, 0], a: [], image: "" });
          }
        } else if (t[2] === "FALLBACK") {
          fallback = true;
        } else if (t[2] === "END" && open > 0) {
          open--;
          f.commands.push({ t: "texend" });
        }
        continue;
      }
      if (t[1] === "STEP" && open > 0) {
        // (As the texmap spec has it: a STEP ends the texmaps in force, and a fallback.)
        const f = cur!;
        for (; open > 0; open--) f.commands.push({ t: "texend" });
        fallback = false;
        fallbackDepth = 0;
        continue;
      }
      if (t[1] === "FILE") {
        start(restAfterTokens(line, 2));
        continue;
      }
      if (t[1] === "NOFILE") {
        if (cur) finish(cur);
        cur = null;
        continue;
      }
      const f = cur ?? start(defaultName);
      if (t[1] === "!LDRAW_ORG" && t[2]) {
        f.kind = orgKind(t[2]);
        f.primitive = /primitive$/i.test(t[2]);
      } else if (t[1] === "BFC") {
        for (let i = 2; i < t.length; i++) {
          if (t[i] === "INVERTNEXT") invertNext = true;
          else if (t[i] === "CERTIFY") f.certified = true;
          else if (t[i] === "NOCERTIFY") f.certified = false;
          else if (t[i] === "CW") f.commands.push({ t: "winding", ccw: false });
          else if (t[i] === "CCW") f.commands.push({ t: "winding", ccw: true });
        }
      } else if (!f.description && f.commands.length === 0 && t[1] && !t[1].startsWith("!") && !t[1].endsWith(":") && t[1] !== "//") {
        f.description = restAfterTokens(line, 1);
      }
      continue;
    }

    if (type < 1 || type > 5) continue;
    const f = cur ?? start(defaultName);
    const t = line.split(/\s+/);
    const color = Number(t[1]);

    if (type === 1) {
      if (t.length < 15) continue;
      const x = +t[2],
        y = +t[3],
        z = +t[4];
      const m = [+t[5], +t[6], +t[7], +t[8], +t[9], +t[10], +t[11], +t[12], +t[13], x, y, z];
      const file = normaliseName(restAfterTokens(line, 14));
      f.commands.push(only ? { t: 1, color, m, file, invert: invertNext, only } : { t: 1, color, m, file, invert: invertNext });
      refSet.add(file);
      invertNext = false;
      continue;
    }

    const n = type === 2 ? 6 : type === 3 ? 9 : 12;
    if (t.length < 2 + n) continue;
    const p = new Array<number>(n);
    for (let i = 0; i < n; i++) p[i] = +t[2 + i];
    if (type === 3 && t.length === 17) {
      const uv = t.slice(11, 17).map(Number);
      if (uv.every(Number.isFinite)) {
        f.commands.push(only ? { t: 3, color, p, uv, only } : { t: 3, color, p, uv });
        invertNext = false;
        continue;
      }
    }
    f.commands.push((only ? { t: type, color, p, only } : { t: type, color, p }) as LineCmd | TriCmd | QuadCmd | CondCmd);
    invertNext = false;
  }
  if (cur) finish(cur);
  return files;
}
