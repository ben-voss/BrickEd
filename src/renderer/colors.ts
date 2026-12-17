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
