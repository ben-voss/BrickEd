// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { PartColourData } from "@shared/rebrickable";

/**
 * Turns Rebrickable's download tables into what BrickEd uses (PartColourData):
 * the LDraw colours each LDraw part was made in, and BrickLink's numbers for
 * LDraw's colours and parts.
 *
 * Rebrickable has its own colour ids and part numbers. Its color_mappings and
 * part_mappings tables link them to LDraw's ("LD") and BrickLink's ("BL"):
 * an import row says what an outside id means here, an export row which
 * outside id to use for one of ours. Parts with no LD row have the same number
 * in both (most do).
 *
 * Which colours a part was made in: every colour it has an element (a LEGO
 * part-and-colour number) in, or appears in in a set's inventory.
 *
 * Which sets a part is in, and the years of those sets: the sets whose
 * inventory lists it, or lists a minifigure whose own inventory does.
 *
 * Feed it each table's rows with `row(table, fields)`, in any order, then call
 * `finish()`.
 */
/** The tables that must be there. */
export const TABLES = ["color_mappings", "part_mappings", "elements", "inventory_parts"] as const;
/** Read when there, for the sets and years (without them, there are none). */
export const SET_TABLES = ["inventories", "sets", "inventory_minifigs"] as const;
export type Table = (typeof TABLES)[number] | (typeof SET_TABLES)[number];

export class Summariser {
  /** Rebrickable colour -> every LDraw code that maps to it (Black: 0, and Rubber Black, 256). */
  private ldCodes = new Map<number, Set<number>>();
  /** LDraw code -> Rebrickable colour (import rows). */
  private ldToRb = new Map<number, number>();
  /** LDraw codes that an import row has claimed. */
  private ldImported = new Set<number>();
  /** Rebrickable colour -> BrickLink colour (export rows). */
  private rbToBl = new Map<number, number>();
  /** Rebrickable part -> its LDraw numbers, where the numbers differ. */
  private ldParts = new Map<string, Set<string>>();
  /**
   * LDraw number -> the Rebrickable part it means (import rows). Several of
   * Rebrickable's parts may be drawn by one LDraw part (3003, and the old
   * mould 3003a): this one gives its BrickLink number.
   */
  private ldMeans = new Map<string, string>();
  /** Rebrickable part -> BrickLink item number (export rows). */
  private blParts = new Map<string, string>();
  /** Rebrickable part -> Rebrickable colours it was made in. */
  private made = new Map<string, Set<number>>();
  /** Rebrickable part -> the inventories that list it. */
  private partInventories = new Map<string, number[]>();
  /** Inventory -> its set (or minifigure, "fig-…") number. */
  private inventorySet = new Map<number, string>();
  /** Set -> its year. */
  private setYear = new Map<string, number>();
  /** Minifigure -> the inventories (of sets) that list it. */
  private figInventories = new Map<string, number[]>();
  /** The columns of each table, from its header row. */
  private columns = new Map<Table, Map<string, number>>();

  /** One row; the first of each table is its header. */
  row(table: Table, fields: string[]): void {
    const cols = this.columns.get(table);
    if (!cols) {
      this.columns.set(table, new Map(fields.map((f, i) => [f.trim(), i])));
      return;
    }
    const get = (name: string) => fields[cols.get(name) ?? -1] ?? "";
    switch (table) {
      case "color_mappings": {
        const rb = Number(get("id"));
        const ext = Number(get("ext_id"));
        if (!Number.isInteger(rb) || !Number.isInteger(ext) || get("ext_id") === "") return;
        const imports = get("is_import_id") === "True";
        const exports = get("is_export_id") === "True";
        if (get("ext_system") === "LD") {
          let codes = this.ldCodes.get(rb);
          if (!codes) this.ldCodes.set(rb, (codes = new Set()));
          codes.add(ext);
          // Several of Rebrickable's colours may claim one LDraw code (178: Flat Dark Gold, and Two-tone Gold):
          // the one with the same number wins, else the first that imports it, so file order doesn't decide.
          const had = this.ldToRb.get(ext);
          if (had === undefined || (rb === ext && had !== ext) || (imports && !this.ldImported.has(ext))) {
            if (imports) this.ldImported.add(ext);
            if (had !== ext) this.ldToRb.set(ext, rb);
          }
        } else if (get("ext_system") === "BL" && exports) {
          this.rbToBl.set(rb, ext);
        }
        return;
      }
      case "part_mappings": {
        const part = get("part_num").toLowerCase();
        const ext = get("ext_id").toLowerCase();
        if (!part || !ext) return;
        if (get("ext_system") === "LD") {
          let ids = this.ldParts.get(part);
          if (!ids) this.ldParts.set(part, (ids = new Set()));
          ids.add(ext);
          if (get("is_import_id") === "True" && (!this.ldMeans.has(ext) || part === ext)) this.ldMeans.set(ext, part);
        } else if (get("ext_system") === "BL" && get("is_export_id") === "True") {
          this.blParts.set(part, get("ext_id"));
        }
        return;
      }
      case "elements":
      case "inventory_parts": {
        const part = get("part_num").toLowerCase();
        const colour = Number(get("color_id"));
        if (!part || !Number.isInteger(colour) || colour < 0) return;
        let colours = this.made.get(part);
        if (!colours) this.made.set(part, (colours = new Set()));
        colours.add(colour);
        if (table === "inventory_parts") {
          const inv = Number(get("inventory_id"));
          if (Number.isInteger(inv)) {
            const list = this.partInventories.get(part);
            if (list) list.push(inv);
            else this.partInventories.set(part, [inv]);
          }
        }
        return;
      }
      case "inventories": {
        const id = Number(get("id"));
        if (Number.isInteger(id) && get("set_num")) this.inventorySet.set(id, get("set_num"));
        return;
      }
      case "sets": {
        const year = Number(get("year"));
        if (get("set_num") && Number.isInteger(year) && year > 0) this.setYear.set(get("set_num"), year);
        return;
      }
      case "inventory_minifigs": {
        const inv = Number(get("inventory_id"));
        const fig = get("fig_num");
        if (!fig || !Number.isInteger(inv)) return;
        const list = this.figInventories.get(fig);
        if (list) list.push(inv);
        else this.figInventories.set(fig, [inv]);
        return;
      }
    }
  }

  /** The tables seen so far that had rows. */
  get tablesRead(): Table[] {
    return [...this.columns.keys()];
  }

  finish(source: PartColourData["source"]): PartColourData {
    const bricklinkColours: Record<number, number> = {};
    for (const [ld, rb] of this.ldToRb) {
      const bl = this.rbToBl.get(rb);
      if (bl !== undefined) bricklinkColours[ld] = bl;
    }

    const partColours: Record<string, number[]> = {};
    const bricklinkParts: Record<string, string> = {};
    // Colours: those of every Rebrickable part an LDraw part draws (3003 has 3003a's old-mould colours too).
    const lds = new Set<string>();
    const parts = new Set([...this.made.keys(), ...this.ldParts.keys(), ...this.blParts.keys()]);
    for (const rbPart of parts) {
      for (const ld of this.ldParts.get(rbPart) ?? [rbPart]) {
        lds.add(ld);
        const colours = this.made.get(rbPart);
        if (!colours) continue;
        const codes = new Set(partColours[ld]);
        for (const c of colours) for (const code of this.ldCodes.get(c) ?? []) codes.add(code);
        if (codes.size) partColours[ld] = [...codes].sort((a, b) => a - b);
      }
    }
    // Sets: those listing the part, or a minifigure that has it; per LDraw part, those of every part it draws.
    const partSets: Record<string, [number, number, number]> = {};
    if (this.inventorySet.size && this.setYear.size) {
      const figSets = new Map<string, string[]>();
      for (const [fig, invs] of this.figInventories) {
        const sets = invs.map((i) => this.inventorySet.get(i)).filter((s): s is string => !!s && !s.startsWith("fig-"));
        figSets.set(fig, sets);
      }
      const setsOf = (rbPart: string, into: Set<string>) => {
        for (const inv of this.partInventories.get(rbPart) ?? []) {
          const set = this.inventorySet.get(inv);
          if (!set) continue;
          if (set.startsWith("fig-")) for (const s of figSets.get(set) ?? []) into.add(s);
          else into.add(set);
        }
      };
      const byLd = new Map<string, Set<string>>();
      for (const rbPart of parts) {
        if (!this.partInventories.has(rbPart)) continue;
        for (const ld of this.ldParts.get(rbPart) ?? [rbPart]) {
          let sets = byLd.get(ld);
          if (!sets) byLd.set(ld, (sets = new Set()));
          setsOf(rbPart, sets);
        }
      }
      for (const [ld, sets] of byLd) {
        let first = Infinity;
        let last = -Infinity;
        for (const s of sets) {
          const y = this.setYear.get(s);
          if (y === undefined) continue;
          first = Math.min(first, y);
          last = Math.max(last, y);
        }
        if (sets.size && Number.isFinite(first)) partSets[ld] = [sets.size, first, last];
      }
    }

    // BrickLink's number: that of the one Rebrickable part the LDraw number means. That is the part the
    // import row names, else the part with the same number (when Rebrickable has one), else the only one.
    const drawnBy = new Map<string, string[]>();
    for (const rbPart of parts)
      for (const ld of this.ldParts.get(rbPart) ?? [rbPart]) drawnBy.set(ld, [...(drawnBy.get(ld) ?? []), rbPart]);
    for (const ld of lds) {
      const candidates = drawnBy.get(ld) ?? [];
      const rbPart = this.ldMeans.get(ld) ?? (candidates.includes(ld) ? ld : candidates.length === 1 ? candidates[0] : null);
      const bl = rbPart ? this.blParts.get(rbPart) : undefined;
      if (bl && bl.toLowerCase() !== ld) bricklinkParts[ld] = bl;
    }
    return { source, bricklinkColours, partColours, bricklinkParts, partSets };
  }
}

/**
 * Splits one CSV line into fields: commas, with double quotes around fields
 * that hold them ("" inside is a quote). Rebrickable's files keep each row on
 * one line.
 */
export function splitCsv(line: string): string[] {
  if (!line.includes('"')) return line.split(",");
  const out: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(field);
      field = "";
    } else field += ch;
  }
  out.push(field);
  return out;
}

/** Feeds text arriving in chunks to `line`, one whole line at a time (CR LF or LF). */
export function lineSplitter(line: (text: string) => void) {
  const decoder = new TextDecoder();
  let rest = "";
  const flush = (text: string, final: boolean) => {
    const parts = (rest + text).split("\n");
    rest = final ? "" : (parts.pop() ?? "");
    for (const p of parts) {
      const l = p.endsWith("\r") ? p.slice(0, -1) : p;
      if (l) line(l);
    }
  };
  return {
    push(chunk: Uint8Array) {
      flush(decoder.decode(chunk, { stream: true }), false);
    },
    end() {
      flush(decoder.decode(), true);
    },
  };
}
