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

export interface RefCmd {
  t: 1;
  color: number;
  /** [a b c d e f g h i x y z]: 3x3 row-major rotation, then translation */
  m: number[];
  file: string;
  invert: boolean;
}
export interface LineCmd {
  t: 2;
  color: number;
  p: number[];
}
export interface TriCmd {
  t: 3;
  color: number;
  p: number[];
}
export interface QuadCmd {
  t: 4;
  color: number;
  p: number[];
}
export interface CondCmd {
  t: 5;
  color: number;
  p: number[];
}
export interface WindingCmd {
  t: "winding";
  ccw: boolean;
}

export type Cmd = RefCmd | LineCmd | TriCmd | QuadCmd | CondCmd | WindingCmd;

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

  const start = (name: string) => {
    if (cur) cur.refs = [...refSet];
    cur = { name: normaliseName(name), description: "", kind: "unknown", commands: [], refs: [], certified: false };
    refSet = new Set();
    invertNext = false;
    files.push(cur);
    return cur;
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const type = line.charCodeAt(0) - 48;

    if (type === 0) {
      const t = line.split(/\s+/);
      if (t[1] === "FILE") {
        start(restAfterTokens(line, 2));
        continue;
      }
      if (t[1] === "NOFILE") {
        if (cur) (cur as LDrawFile).refs = [...refSet];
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
      f.commands.push({ t: 1, color, m, file, invert: invertNext });
      refSet.add(file);
      invertNext = false;
      continue;
    }

    const n = type === 2 ? 6 : type === 3 ? 9 : 12;
    if (t.length < 2 + n) continue;
    const p = new Array<number>(n);
    for (let i = 0; i < n; i++) p[i] = +t[2 + i];
    f.commands.push({ t: type, color, p } as LineCmd | TriCmd | QuadCmd | CondCmd);
    invertNext = false;
  }
  if (cur) (cur as LDrawFile).refs = [...refSet];
  return files;
}
