// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import type { IncomingMessage } from "node:http";
import type { Plugin } from "vite";
import type { LibraryHost } from "../src/main/library/LibraryHost.ts";

/** Serves the LDraw library under /api/ on the web dev and preview servers (and /api/library, to change it). */
export function ldrawLibrary(library: LibraryHost): Plugin {
  const readBody = (req: IncomingMessage) =>
    new Promise<string>((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      req.on("error", reject);
    });
  const middleware = async (req: IncomingMessage, res: import("node:http").ServerResponse, next: () => void) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!url.pathname.startsWith("/api/")) return next();
    const r = await library.handle(url.pathname.slice(5), url.searchParams, req.method ?? "GET", () => readBody(req));
    if (!r) return next();
    res.statusCode = r.status;
    res.setHeader("Content-Type", r.contentType);
    res.setHeader("Cache-Control", "no-store"); // the same URLs answer differently once the library is changed
    res.end(r.body);
  };
  return {
    name: "ldraw-library",
    configureServer: (server) => void server.middlewares.use(middleware),
    configurePreviewServer: (server) => void server.middlewares.use(middleware),
  };
}
