// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { net, protocol } from "electron";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { APP_SCHEME } from "@shared/ipc";
import type { LibraryHost } from "./library/LibraryHost";

/**
 * The packaged renderer is served from app://bricked/: its own files, and the
 * library endpoints under /api/. Same origin for both, so module workers load
 * and the worker's library fetches need no CORS, exactly as on the web.
 */

export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  ]);
}

export function handleAppProtocol(rendererDir: string, library: LibraryHost): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      const r = await library.handle(url.pathname.slice(5), url.searchParams, request.method, () => request.text());
      // no-store: the same URLs answer differently once the library is changed.
      if (r) return new Response(r.body, { status: r.status, headers: { "Content-Type": r.contentType, "Cache-Control": "no-store" } });
      return new Response("Not found", { status: 404 });
    }
    const rel = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
    const file = path.normalize(path.join(rendererDir, rel));
    if (!file.startsWith(rendererDir + path.sep)) return new Response("Forbidden", { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
}
