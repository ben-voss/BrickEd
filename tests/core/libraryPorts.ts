// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { LibraryService } from "../../src/main/library/LibraryService";
import { parseLDraw, type LDrawFile } from "../../src/core/ldraw/parse";
import { parseLDConfig } from "../../src/core/ldraw/colors";
import { buildPartGeometry } from "../../src/worker/geometry";
import { unpackPorts, type Port } from "../../src/core/ldraw/ports";
import { testLibraryDir } from "../../build/devPaths.ts";

/** The ports of library parts, found as the geometry worker finds them. */
export async function portsOf(names: string[]): Promise<Map<string, Port[]>> {
  const s = new LibraryService(testLibraryDir);
  const files = new Map<string, LDrawFile | null>();
  let pending = new Set(names);
  while (pending.size) {
    const batch = [...pending];
    pending = new Set();
    const r = await s.handle("ldraw/batch", new URLSearchParams(), "POST", async () => JSON.stringify({ names: batch }));
    const got = JSON.parse(r!.body).files as Record<string, { kind: string; text: string } | null>;
    for (const n of batch) {
      const e = got[n];
      const f = e ? parseLDraw(e.text, n)[0] : undefined;
      if (f) {
        f.name = n;
        if (f.kind === "unknown") f.kind = "part";
      }
      files.set(n, f ?? null);
      f?.refs.forEach((x) => files.has(x) || pending.add(x));
    }
  }
  const colors = parseLDConfig((await s.ldconfig()) ?? "");
  const out = new Map<string, Port[]>();
  for (const n of names)
    out.set(
      n,
      unpackPorts(
        buildPartGeometry(
          files.get(n)!,
          (x) => files.get(x),
          colors,
          new Set(),
          () => 0,
        ).ports,
      ),
    );
  return out;
}
