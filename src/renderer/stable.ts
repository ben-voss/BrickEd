// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { computed, type ComputedRef } from "vue";

/**
 * Whether `a` and `b` hold the same plain data: primitives, arrays, Maps,
 * Sets and plain objects, compared all the way down (objects of other kinds
 * only when they are the same object).
 */
export function sameData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameData(a[i], b[i])) return false;
    return true;
  }
  if (a instanceof Map) {
    if (!(b instanceof Map) || a.size !== b.size) return false;
    for (const [k, v] of a) if (!b.has(k) || !sameData(v, b.get(k))) return false;
    return true;
  }
  if (a instanceof Set) {
    if (!(b instanceof Set) || a.size !== b.size) return false;
    for (const v of a) if (!b.has(v)) return false;
    return true;
  }
  const plain = (o: object) => {
    const p = Object.getPrototypeOf(o);
    return p === Object.prototype || p === null;
  };
  if (!plain(a) || !plain(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  for (const k of ka) if (!(k in rb) || !sameData(ra[k], rb[k])) return false;
  return true;
}

/**
 * A computed that keeps its last value while `get` gives the same data
 * (sameData), so what shows it isn't drawn again. For what is worked out
 * again on every edit (the store's rev) but changes with few: moving parts,
 * as the motors do every frame, changes no counts.
 */
export function stableComputed<T>(get: () => T): ComputedRef<T> {
  return computed((old?: T) => {
    const next = get();
    return old !== undefined && sameData(old, next) ? old : next;
  });
}
