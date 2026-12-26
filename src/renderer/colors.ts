// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { ColorDef } from "@core/types";

const toSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

/** CSS colour for an LDraw colour (its rgb is linear). */
export function cssColor(c: ColorDef | undefined, alpha = true): string {
  if (!c) return "transparent";
  const [r, g, b] = c.rgb.map((v) => Math.round(Math.min(1, Math.max(0, toSrgb(v))) * 255));
  return alpha && c.alpha < 1 ? `rgba(${r}, ${g}, ${b}, ${Math.max(c.alpha, 0.35)})` : `rgb(${r}, ${g}, ${b})`;
}

/** A colour's name, without its code: "Light Bluish Gray". */
export const colorName = (c: ColorDef | undefined, code: number) => (c ? c.name.replace(/_/g, " ") : `Colour ${code}`);

export const colorLabel = (c: ColorDef | undefined, code: number) => (c ? `${c.name.replace(/_/g, " ")} (${code})` : `Colour ${code}`);

const FINISHES: { label: string; test: (c: ColorDef) => boolean }[] = [
  { label: "Solid", test: (c) => c.material === "plastic" && c.alpha >= 1 },
  { label: "Transparent", test: (c) => c.alpha < 1 },
  { label: "Chrome", test: (c) => c.material === "chrome" },
  { label: "Metallic", test: (c) => c.material === "metal" },
  { label: "Pearl", test: (c) => c.material === "pearl" },
  { label: "Rubber", test: (c) => c.material === "rubber" },
  { label: "Other", test: () => true },
];

/**
 * Colours grouped by finish (after bricked's ColorBrowserPanel): solid,
 * transparent, chrome, metallic, pearl, rubber, then the rest, each in the
 * order given; without 16 and 24 (the part's own colour and edge), and
 * without empty groups.
 */
export function colourGroups(colours: readonly ColorDef[]): { label: string; items: ColorDef[] }[] {
  const left = colours.filter((c) => c.code !== 16 && c.code !== 24);
  return FINISHES.map((g) => {
    const items = left.filter((c) => g.test(c));
    for (const c of items) left.splice(left.indexOf(c), 1);
    return { label: g.label, items };
  }).filter((g) => g.items.length > 0);
}
