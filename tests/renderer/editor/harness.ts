// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * Opens LDraw text in an Editor running on the fakes of fakeRender.ts (the
 * test file must vi.mock the render modules with them before this loads).
 */

import { refsOf, type PartRef } from "@core/document/Document";
import { Editor } from "@renderer/editor/Editor";
import { viewers, type FakeViewer } from "./fakeRender";

export interface Harness {
  ed: Editor;
  viewer: FakeViewer;
  /** The references of a file (the main model by default), in order. */
  refs(file?: string): PartRef[];
  /** The id of the `i`th reference of a file. */
  id(i: number, file?: string): number;
  /** The reference lines of a file as text ("4 3001.dat @ 0 0 0"), in order. */
  parts(file?: string): string[];
  /** Waits for edits to be drawn (and the Editor's follow-up to run). */
  settle(): Promise<void>;
}

export async function open(text: string, name = "model.mpd"): Promise<Harness> {
  const ed = new Editor();
  const viewer = viewers.at(-1)!;
  await ed.open(text, name, null);
  const fileOf = (key?: string) => (key ? ed.doc.files.find((f) => f.key === key.toLowerCase())! : ed.doc.files[0]);
  const refs = (file?: string) => refsOf(fileOf(file));
  const h: Harness = {
    ed,
    viewer,
    refs,
    id: (i, file) => refs(file)[i].id,
    parts: (file) => refs(file).map((r) => `${r.color} ${r.file} @ ${r.m[9]} ${r.m[10]} ${r.m[11]}`),
    async settle() {
      // afterEdit starts a sync, then tidies up once it is drawn.
      for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    },
  };
  return h;
}

/** LDraw text from lines. */
export const ldr = (...lines: string[]) => lines.join("\n") + "\n";

/** A reference line at a position (identity rotation). */
export const at = (color: number, x: number, y: number, z: number, file: string) => `1 ${color} ${x} ${y} ${z} 1 0 0 0 1 0 0 0 1 ${file}`;
