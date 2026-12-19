// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { compose } from "../ldraw/matrix";
import { normaliseName } from "../ldraw/parse";
import { indexRefs, refsOf, type LdrDocument, type Mat } from "./Document";
import type { Operation } from "./history";
import { parseDocument } from "./io";

/**
 * Substitute parts: library parts that stand in for another part, and draw
 * nothing of their own but a reference to it. There are two kinds:
 *   - moved (renamed): "0 ~Moved to 10a", kept so old models still load;
 *   - aliases: "0 =Brick 2 x 4", another number for the same part.
 * Replacing one in a model points its references at the part it stands
 * for, placed and coloured as the substitute draws it, so the model looks
 * the same.
 */

export type SubstituteKind = "moved" | "alias";

/** What a substitute part stands for: the part, and how the substitute places and colours it. */
export interface Substitute {
  kind: SubstituteKind;
  /** As the substitute writes it ("10a.dat"). */
  file: string;
  color: number;
  m: Mat;
}

/** A part file's kind of substitute, from its first line, or null if it isn't one. */
export function substituteKind(text: string): SubstituteKind | null {
  const first = text.slice(0, text.search(/\r|\n|$/)).trim();
  if (/^0\s+~\s*Moved\s+to\b/i.test(first)) return "moved";
  if (/^0\s+=/.test(first)) return "alias";
  return null;
}

/**
 * What a part file stands for, if it is a substitute whose only drawing is
 * one reference (as moved parts and aliases are). Null otherwise: a part
 * that draws anything else isn't replaced.
 */
export function substituteIn(text: string): Substitute | null {
  const kind = substituteKind(text);
  if (!kind) return null;
  const file = parseDocument(text, "substitute.dat").files[0];
  const refs = refsOf(file);
  const drawing = file.lines.some((l) => l.kind === "raw" && /^\s*[2-5]\s/.test(l.text));
  if (refs.length !== 1 || drawing) return null;
  return { kind, file: refs[0].file, color: refs[0].color, m: refs[0].m.slice() };
}

/** How deep a chain of moves is followed ("moved to" a part that has since moved again). */
const MAX_CHAIN = 8;

/**
 * The substitutes a document uses (normalised name -> what it stands for,
 * through any chain of moves), found by reading their files. `candidates`
 * are the names that may be substitutes (from the part index), so only
 * those are read; `read` gets library files' text (null if missing).
 */
export async function findSubstitutes(
  doc: LdrDocument,
  candidates: ReadonlySet<string>,
  read: (names: string[]) => Promise<Map<string, string | null>>,
): Promise<Map<string, Substitute>> {
  const own = new Set(doc.files.map((f) => f.key));
  const used = new Set<string>();
  for (const f of doc.files) for (const r of refsOf(f)) used.add(normaliseName(r.file));
  const found = new Map<string, Substitute>();
  let wanted = [...used].filter((n) => candidates.has(n) && !own.has(n));
  for (let depth = 0; wanted.length && depth < MAX_CHAIN; depth++) {
    const texts = await read(wanted);
    const next: string[] = [];
    for (const name of wanted) {
      const text = texts.get(name);
      const sub = text ? substituteIn(text) : null;
      if (!sub) continue;
      found.set(name, sub);
      const to = normaliseName(sub.file);
      if (candidates.has(to) && !found.has(to)) next.push(to);
    }
    wanted = next;
  }
  // Each one straight to the end of its chain.
  const resolved = new Map<string, Substitute>();
  for (const [name, sub] of found) {
    let s = sub;
    const seen = new Set([name]);
    for (;;) {
      const key = normaliseName(s.file);
      const next = found.get(key);
      if (!next || seen.has(key)) break;
      seen.add(key);
      s = { kind: s.kind, file: next.file, color: next.color === 16 ? s.color : next.color, m: compose(s.m, next.m) };
    }
    resolved.set(name, s);
  }
  return resolved;
}

/** A reference's replacement. */
export interface RefChange {
  file: string;
  color: number;
  m: Mat;
}

/**
 * The references of `doc` to substitutes, and what each becomes (by
 * reference id). With `only` (normalised substitute names), just those.
 */
export function substituteChanges(
  doc: LdrDocument,
  subs: ReadonlyMap<string, Substitute>,
  only?: ReadonlySet<string>,
): Map<number, RefChange> {
  const out = new Map<number, RefChange>();
  const own = new Set(doc.files.map((f) => f.key));
  for (const f of doc.files)
    for (const r of refsOf(f)) {
      const key = normaliseName(r.file);
      const s = own.has(key) || (only && !only.has(key)) ? undefined : subs.get(key);
      if (s) out.set(r.id, { file: s.file, color: s.color === 16 ? r.color : s.color, m: compose(r.m, s.m) });
    }
  return out;
}

/** One substitute part a document uses, and what it would become. */
export interface SubstituteUse {
  /** Normalised name ("3062.dat"). */
  key: string;
  /** As the model first writes it ("3062.DAT"). */
  name: string;
  kind: SubstituteKind;
  /** The part it stands for, as the substitute writes it. */
  to: string;
  /** How many references use it. */
  count: number;
  /** The colour of its first use (and of its replacement there). */
  color: number;
}

/** The substitutes `doc` uses, one entry each, in the order the model first uses them. */
export function substituteUses(doc: LdrDocument, subs: ReadonlyMap<string, Substitute>): SubstituteUse[] {
  const out = new Map<string, SubstituteUse>();
  const own = new Set(doc.files.map((f) => f.key));
  for (const f of doc.files)
    for (const r of refsOf(f)) {
      const key = normaliseName(r.file);
      const s = own.has(key) ? undefined : subs.get(key);
      if (!s) continue;
      const use = out.get(key);
      if (use) use.count++;
      else out.set(key, { key, name: r.file, kind: s.kind, to: s.file, count: 1, color: s.color === 16 ? r.color : s.color });
    }
  return [...out.values()];
}

/** How many references of `doc` are to substitutes, of each kind. */
export function countByKind(doc: LdrDocument, subs: ReadonlyMap<string, Substitute>): Record<SubstituteKind, number> {
  const counts = { moved: 0, alias: 0 };
  const own = new Set(doc.files.map((f) => f.key));
  for (const f of doc.files)
    for (const r of refsOf(f)) {
      const key = normaliseName(r.file);
      const s = own.has(key) ? undefined : subs.get(key);
      if (s) counts[s.kind]++;
    }
  return counts;
}

/** Changes references' part, colour and placement (one undo step), keeping their ids and places in the file. */
export class ReplaceRefs implements Operation {
  private readonly before = new Map<number, RefChange & { raw: string | null }>();

  constructor(
    readonly label: string,
    private readonly changes: ReadonlyMap<number, RefChange>,
  ) {}

  apply(doc: LdrDocument) {
    const where = indexRefs(doc);
    this.before.clear();
    for (const [id, c] of this.changes) {
      const ref = where.get(id)?.ref;
      if (!ref) continue;
      this.before.set(id, { file: ref.file, color: ref.color, m: ref.m.slice(), raw: ref.raw });
      ref.file = c.file;
      ref.color = c.color;
      ref.m = c.m.slice();
      ref.raw = null;
    }
  }

  revert(doc: LdrDocument) {
    const where = indexRefs(doc);
    for (const [id, b] of this.before) {
      const ref = where.get(id)?.ref;
      if (!ref) continue;
      ref.file = b.file;
      ref.color = b.color;
      ref.m = b.m.slice();
      ref.raw = b.raw;
    }
  }
}
