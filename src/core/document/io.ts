// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { normaliseName } from "../ldraw/parse";
import { newRefId, type DocLine, type LdrDocument, type Mat, type ModelFile, type PartRef } from "./Document";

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

function parseRef(raw: string): PartRef | null {
  let line = raw.trim();
  const texmapOnly = /^0\s+!:\s/.test(line);
  if (texmapOnly) line = restAfterTokens(line, 2);
  const t = line.split(/\s+/);
  if (t.length < 15) return null;
  const nums = t.slice(1, 14).map(Number);
  if (nums.some((n) => !Number.isFinite(n))) return null;
  const [color, x, y, z, a, b, c, d, e, f, g, h, i] = nums;
  const ref: PartRef = {
    kind: "ref",
    id: newRefId(),
    color,
    m: [a, b, c, d, e, f, g, h, i, x, y, z],
    file: restAfterTokens(line, 14),
    raw,
  };
  if (texmapOnly) ref.texmapOnly = true;
  return ref;
}

/**
 * Parses LDraw text (a plain .ldr/.dat or an MPD) into a document, keeping
 * every line. `fileName` names the main file when there is no `0 FILE`.
 */
export function parseDocument(text: string, fileName: string): LdrDocument {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length - crlf;
  const eol = crlf >= lf ? "\r\n" : "\n";
  const trailingNewline = /\r?\n$/.test(text);
  const parts = text.split(/(\r?\n)/);
  const rawLines: string[] = [];
  const ends: string[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    rawLines.push(parts[i]);
    ends.push(parts[i + 1] ?? "");
  }
  if (trailingNewline) {
    rawLines.pop();
    ends.pop();
  }

  const doc: LdrDocument = { files: [], preamble: [], eol, lineEnds: crlf > 0 && lf > 0 ? ends : null, trailingNewline };
  const isMpd = rawLines.some((l) => /^\s*0\s+FILE\s/i.test(l));
  let cur: ModelFile | null = null;
  let afterNoFile: ModelFile | null = null;

  if (!isMpd) {
    cur = { name: fileName, key: normaliseName(fileName), header: null, lines: [], noFile: null };
    doc.files.push(cur);
  }

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (isMpd) {
      // (An embedded image, 0 !DATA, is a file of its own: see isDataFile. In
      // the older form, 0 FILE then 0 !DATA START ... END, those lines are its own.)
      if (/^0\s+FILE\s/i.test(trimmed) || (/^0\s+!DATA\s/i.test(trimmed) && !/^0\s+!DATA\s+(START|END)$/i.test(trimmed))) {
        const name = restAfterTokens(trimmed, 2);
        cur = { name, key: normaliseName(name), header: raw, lines: [], noFile: null };
        doc.files.push(cur);
        afterNoFile = null;
        continue;
      }
      if (/^0\s+NOFILE\b/i.test(trimmed) && cur) {
        cur.noFile = raw;
        afterNoFile = cur;
        cur = null;
        continue;
      }
      if (!cur) {
        // Text outside any file: before the first, or between NOFILE and the next FILE.
        if (afterNoFile) afterNoFile.lines.push({ kind: "raw", text: raw });
        else doc.preamble.push(raw);
        continue;
      }
    }
    let line: DocLine | null = null;
    if ((trimmed.startsWith("1") && /^1\s/.test(trimmed)) || /^0\s+!:\s+1\s/.test(trimmed)) line = parseRef(raw);
    cur!.lines.push(line ?? { kind: "raw", text: raw });
  }
  if (doc.files.length === 0) doc.files.push({ name: fileName, key: normaliseName(fileName), header: null, lines: [], noFile: null });
  return doc;
}

/** Shortest text for a number, at most 6 decimals, no "-0". */
export function formatNumber(n: number): string {
  const r = Math.round(n * 1e6) / 1e6;
  if (Object.is(r, -0) || r === 0) return "0";
  return String(r);
}

export function formatRef(ref: PartRef): string {
  const m = ref.m;
  const nums = [m[9], m[10], m[11], m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8]].map(formatNumber);
  const color = ref.color >= 0x2000000 ? `0x${ref.color.toString(16).toUpperCase()}` : String(ref.color);
  return `${ref.texmapOnly ? "0 !: " : ""}1 ${color} ${nums.join(" ")} ${ref.file}`;
}

export function writeDocument(doc: LdrDocument): string {
  const out: string[] = [...doc.preamble];
  for (const file of doc.files) {
    if (file.header !== null) out.push(file.header);
    else if (doc.files.length > 1) out.push(`0 FILE ${file.name}`);
    for (const line of file.lines) out.push(line.kind === "raw" ? line.text : (line.raw ?? formatRef(line)));
    if (file.noFile !== null) out.push(file.noFile);
  }
  const ends = doc.lineEnds;
  if (ends && ends.length === out.length) {
    let text = "";
    out.forEach((line, i) => (text += line + (i < out.length - 1 || doc.trailingNewline ? ends[i] || doc.eol : "")));
    return text;
  }
  return out.join(doc.eol) + (doc.trailingNewline ? doc.eol : "");
}

/** Updates a reference's colour and matrix, dropping its original text. */
export function setRef(ref: PartRef, color: number, m: Mat): void {
  ref.color = color;
  ref.m = m.slice();
  ref.raw = null;
}
