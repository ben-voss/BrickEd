// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import { BrowserWindow } from "electron";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * A PDF of an HTML document (building instructions), printed by Chromium in
 * a hidden window, at the page size its CSS asks for. The page is loaded
 * from a temporary file (it is too big for a data URL), with scripts off:
 * it needs none, and is only ever our own.
 */
export async function htmlToPdf(html: string): Promise<Uint8Array> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "bricked-pdf-"));
  const file = path.join(dir, "instructions.html");
  const win = new BrowserWindow({
    show: false,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true },
  });
  try {
    await fsp.writeFile(file, html, "utf8");
    await win.loadFile(file);
    const pdf = await win.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true });
    return new Uint8Array(pdf);
  } finally {
    win.destroy();
    await fsp.rm(dir, { recursive: true, force: true });
  }
}
