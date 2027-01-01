// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { isDataFile, isEmbeddedPart, type LdrDocument, type ModelFile } from "../document/Document";
import { parseDocument, setRef, writeDocument } from "../document/io";
import { indexRefs } from "../document/Document";
import { straightening } from "../document/straighten";
import { normaliseName } from "../ldraw/parse";
import { readZip, writeZip, ZipError, type ZipEntry } from "./zip";

/**
 * BrickLink Studio's .io files: a ZIP archive encrypted with a fixed,
 * published password. Inside:
 *
 * - `model.ldr`: the model in plain LDraw (LDraw colour codes), MPD when it
 *   has submodels. This is what we read and write.
 * - `model2.ldr`, `modelv1.ldr`: Studio's own versions (model2 uses BrickLink
 *   colour codes and carries a copy of every part). Ignored on import, not
 *   written on export.
 * - `CustomParts/`: parts that aren't in Studio's library, each an LDraw file
 *   (often a small MPD of the part and its subparts), with `connectivity/`
 *   and `collider/` data beside them; and copies of the library subparts
 *   and primitives they use.
 * - `.info` (version and part count), `thumbnail.png`, `errorPartList.err`.
 */

export const STUDIO_PASSWORD = "soho0909";
/** What `.info` claims; the oldest Studio 2 format, which later versions still open. */
const STUDIO_VERSION = "2.0.12_1";

export interface StudioImport {
  /** LDraw text: model.ldr, plus the custom parts it uses as embedded files (an MPD). */
  text: string;
  /** Custom parts added to the document, by name. */
  customParts: string[];
  /** Submodels whose rotations were straightened (see core/document/straighten), by name. */
  straightened: string[];
}

/** Names that the library has, out of `names` (normalised). */
export type LibraryLookup = (names: string[]) => Promise<Set<string>>;

const BOM = "﻿";
const decode = (data: Uint8Array) => {
  const text = new TextDecoder().decode(data);
  return text.startsWith(BOM) ? text.slice(1) : text;
};

/** The names a file's type-1 lines refer to (normalised). */
function referencesOf(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!/^1\s/.test(t)) continue;
    const name = t.split(/\s+/).slice(14).join(" ");
    if (name) out.push(normaliseName(name));
  }
  return out;
}

/**
 * Where a file in CustomParts/ is referenced from, when it doesn't name
 * itself with `0 FILE`: as Studio lays the folder out, CustomParts/ is
 * parts/ (and CustomParts/s/s/ its s/), CustomParts/p/ is p/.
 */
function libraryNameOf(path: string): string {
  const rel = path.slice("CustomParts/".length);
  if (/^s\/s\//i.test(rel)) return rel.slice(2);
  if (/^p\//i.test(rel)) return rel.slice(2);
  return rel;
}

interface PartFile {
  name: string;
  /** The file's text, with its `0 FILE` line. */
  text: string;
}

/** The LDraw files in CustomParts/, split where one holds several (`0 FILE`), by normalised name. */
function customFiles(entries: ZipEntry[]): Map<string, PartFile> {
  const out = new Map<string, PartFile>();
  for (const e of entries) {
    if (!/^CustomParts\//i.test(e.name) || !/\.(dat|ldr)$/i.test(e.name)) continue;
    if (/^CustomParts\/(connectivity|collider)\//i.test(e.name)) continue;
    const lines = decode(e.data).split(/\r?\n/);
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    let cur: PartFile | null = null;
    const blocks: PartFile[] = [];
    for (const line of lines) {
      const m = /^\s*0\s+FILE\s+(.+?)\s*$/i.exec(line);
      if (m) {
        cur = { name: m[1], text: line };
        blocks.push(cur);
      } else if (cur) {
        if (!/^\s*0\s+NOFILE\b/i.test(line)) cur.text += "\n" + line;
      } else {
        // No `0 FILE` before this line: the file is one part, named by its path.
        const name = libraryNameOf(e.name);
        cur = { name, text: `0 FILE ${name}\n${line}` };
        blocks.push(cur);
      }
    }
    for (const b of blocks) if (!out.has(normaliseName(b.name))) out.set(normaliseName(b.name), b);
  }
  return out;
}

/**
 * Reads a Studio .io file. The custom parts the model uses become embedded
 * parts of the document, with their subparts and primitives where the
 * library doesn't have them (`has` asks it); the library's own are used
 * otherwise, as Studio's copies are of those.
 */
export async function readStudio(bytes: Uint8Array, fileName: string, has: LibraryLookup): Promise<StudioImport> {
  let entries: ZipEntry[];
  try {
    entries = await readZip(bytes, STUDIO_PASSWORD);
  } catch (err) {
    throw new Error(`${fileName} isn't a Studio file that can be read: ${err instanceof ZipError ? err.message : String(err)}`);
  }
  const model = entries.find((e) => e.name.toLowerCase() === "model.ldr");
  let text = model ? decode(model.data) : "";
  if (!text.trim()) {
    throw new Error(
      `${fileName} has no LDraw model in it (model.ldr is ${model ? "empty" : "missing"}). Open it in Studio and save it again.`,
    );
  }

  const doc = parseDocument(text, fileName);
  // Studio places submodels at an angle with their parts turned back inside them: moved into the parts, so both read square.
  const straight = straightening(doc);
  if (straight.changes.size) {
    const where = indexRefs(doc);
    for (const [id, m] of straight.changes) {
      const ref = where.get(id)!.ref;
      setRef(ref, ref.color, m);
    }
    text = writeDocument(doc);
  }
  const straightened = straight.files;
  const own = new Set(doc.files.map((f) => f.key));
  const custom = customFiles(entries);
  const included = new Map<string, PartFile>();
  const include = (key: string) => {
    const f = custom.get(key);
    if (!f || own.has(key) || included.has(key)) return false;
    included.set(key, f);
    return true;
  };

  // Custom parts the model uses: always theirs.
  let added = [...new Set(referencesOf(text))].filter(include);
  // Below them, Studio's copies only where the library has nothing.
  while (added.length) {
    const wanted = [
      ...new Set(added.flatMap((k) => referencesOf(included.get(k)!.text)).filter((k) => custom.has(k) && !own.has(k) && !included.has(k))),
    ];
    if (!wanted.length) break;
    const inLibrary = await has(wanted);
    added = wanted.filter((k) => !inLibrary.has(k) && include(k));
  }

  if (!included.size) return { text, customParts: [], straightened };

  const eol = doc.eol;
  const isMpd = doc.files[0].header !== null;
  const main = isMpd ? text : `0 FILE ${fileName}${eol}${text}`;
  const parts = [...included.values()].map((f) => f.text.replace(/\n/g, eol));
  const joined = [main.replace(/(\r?\n)*$/, ""), ...parts].join(eol) + eol;
  return { text: joined, customParts: [...included.values()].map((f) => f.name), straightened };
}

/** Where Studio keeps an embedded part in CustomParts/ (see libraryNameOf). */
const customPathOf = (name: string) => `CustomParts/${/^s\//i.test(name) ? "s/" : ""}${name.replace(/\\/g, "/")}`;

function writeFiles(doc: LdrDocument, files: ModelFile[]): string {
  return writeDocument({ ...doc, files, preamble: files[0].key === doc.files[0].key ? doc.preamble : [], lineEnds: null });
}

export interface StudioExport {
  /** How many parts the model has (`.info`). */
  totalParts: number;
  /** A picture of the model, PNG, for Studio's file browser. */
  thumbnail?: Uint8Array;
  date?: Date;
  /** For tests: the encryption headers' random bytes. */
  random?: (out: Uint8Array) => void;
}

/**
 * Writes a document as a Studio .io file. Its embedded parts go to
 * CustomParts/, as Studio keeps them; everything else (the main model and
 * its submodels) is model.ldr.
 */
export async function writeStudio(doc: LdrDocument, options: StudioExport): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const main = doc.files[0];
  // (Embedded data, 0 !DATA, left out: Studio doesn't read it.)
  const modelFiles = doc.files.filter((f) => f === main || (!isEmbeddedPart(f) && !isDataFile(f)));
  const partFiles = doc.files.filter((f) => f !== main && isEmbeddedPart(f));

  // A single file left: write it without a `0 FILE` line, as Studio does.
  const single = modelFiles.length === 1 ? [{ ...main, header: null, noFile: null }] : modelFiles;
  const entries: ZipEntry[] = [
    { name: ".info", data: encoder.encode(JSON.stringify({ version: STUDIO_VERSION, total_parts: options.totalParts })) },
    { name: "model.ldr", data: encoder.encode(BOM + writeFiles(doc, single)) },
  ];
  for (const f of partFiles) {
    const header = f.header ?? `0 FILE ${f.name}`;
    entries.push({ name: customPathOf(f.name), data: encoder.encode(writeFiles(doc, [{ ...f, header }])) });
  }
  if (options.thumbnail) entries.push({ name: "thumbnail.png", data: options.thumbnail });
  entries.push({ name: "errorPartList.err", data: encoder.encode("[]") });
  return writeZip(entries, { password: STUDIO_PASSWORD, date: options.date, random: options.random });
}
