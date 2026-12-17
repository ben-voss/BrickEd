// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Exported files can come with companions (an OBJ's MTL), saved next to the
 * file chosen with the same base name. A file may need that name (the OBJ
 * names its MTL): NAME_TOKEN in it is replaced with the chosen base name.
 * In binary data, only the first kilobyte is searched (headers).
 */
export const NAME_TOKEN = "{{name}}";

const HEAD = 1024;

export function fillName(data: string | Uint8Array, base: string): string | Uint8Array {
  if (typeof data === "string") return data.split(NAME_TOKEN).join(base);
  const head = new TextDecoder().decode(data.subarray(0, HEAD));
  const at = head.indexOf(NAME_TOKEN);
  if (at < 0) return data;
  // Byte offset of the token (the head may end mid-character; the token itself is ASCII).
  const before = new TextEncoder().encode(head.slice(0, at)).length;
  const name = new TextEncoder().encode(base);
  const out = new Uint8Array(data.length - NAME_TOKEN.length + name.length);
  out.set(data.subarray(0, before));
  out.set(name, before);
  out.set(data.subarray(before + NAME_TOKEN.length), before + name.length);
  return out;
}

/** "folder/train.obj" -> "train". */
export const baseName = (file: string) => file.replace(/^.*[\\/]/, "").replace(/\.[^.]*$/, "");
