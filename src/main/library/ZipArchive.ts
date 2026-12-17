// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

import fs from "node:fs";
import fsp from "node:fs/promises";
import zlib from "node:zlib";

/**
 * Random access to the files in a ZIP archive on disk, without unpacking it:
 * the central directory is read once, and each file is read and inflated
 * only when asked for. LDraw's complete.zip holds ~38,000 files in 137 MB,
 * of which a model needs a few hundred.
 *
 * Stored and deflated entries, and ZIP64 archives, are supported; encrypted
 * entries aren't (LDraw's aren't).
 */
export interface ZipFileEntry {
  /** As stored (forward slashes). */
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  /** Offset of the entry's local header. */
  offset: number;
}

const SIG_END = 0x06054b50;
const SIG_END64 = 0x06064b50;
const SIG_LOCATOR64 = 0x07064b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

export class ZipArchive {
  readonly entries: ZipFileEntry[];
  /** The archive's size and modification time when it was read. */
  readonly stamp: { size: number; mtimeMs: number };

  constructor(readonly file: string) {
    const fd = fs.openSync(file, "r");
    try {
      const stat = fs.fstatSync(fd);
      this.stamp = { size: stat.size, mtimeMs: stat.mtimeMs };
      this.entries = readDirectory(fd, stat.size);
    } finally {
      fs.closeSync(fd);
    }
  }

  /** The contents of `entries` (from this archive), in order. */
  async read(entries: readonly ZipFileEntry[]): Promise<Buffer[]> {
    const handle = await fsp.open(this.file, "r");
    try {
      const out: Buffer[] = [];
      for (const e of entries) out.push(await readEntry(handle, e));
      return out;
    } finally {
      await handle.close();
    }
  }
}

function readAt(fd: number, position: number, length: number): Buffer {
  const buf = Buffer.alloc(length);
  const n = fs.readSync(fd, buf, 0, length, position);
  return buf.subarray(0, n);
}

function readDirectory(fd: number, fileSize: number): ZipFileEntry[] {
  // The end record is in the last 22 bytes plus up to 64 KB of comment.
  const tailLength = Math.min(fileSize, 22 + 0xffff + 20);
  const tail = readAt(fd, fileSize - tailLength, tailLength);
  let end = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === SIG_END) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("not a zip file (no end of central directory)");
  let count = tail.readUInt16LE(end + 10);
  let dirSize = tail.readUInt32LE(end + 12);
  let dirOffset = tail.readUInt32LE(end + 16);
  // ZIP64: the real values are in the ZIP64 end record, found through its locator just before.
  if (count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) {
    const locator = end - 20;
    if (locator >= 0 && tail.readUInt32LE(locator) === SIG_LOCATOR64) {
      const end64 = readAt(fd, Number(tail.readBigUInt64LE(locator + 8)), 56);
      if (end64.readUInt32LE(0) !== SIG_END64) throw new Error("bad ZIP64 end record");
      count = Number(end64.readBigUInt64LE(32));
      dirSize = Number(end64.readBigUInt64LE(40));
      dirOffset = Number(end64.readBigUInt64LE(48));
    }
  }

  const dir = readAt(fd, dirOffset, dirSize);
  const entries: ZipFileEntry[] = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > dir.length || dir.readUInt32LE(p) !== SIG_CENTRAL) throw new Error("bad central directory");
    const method = dir.readUInt16LE(p + 10);
    let compressedSize = dir.readUInt32LE(p + 20);
    let size = dir.readUInt32LE(p + 24);
    const nameLength = dir.readUInt16LE(p + 28);
    const extraLength = dir.readUInt16LE(p + 30);
    const commentLength = dir.readUInt16LE(p + 32);
    let offset = dir.readUInt32LE(p + 42);
    const name = dir.toString("utf8", p + 46, p + 46 + nameLength);
    // ZIP64 extra field: the 64-bit sizes and offset, for those stored as 0xffffffff, in this order.
    let x = p + 46 + nameLength;
    const extraEnd = x + extraLength;
    while (x + 4 <= extraEnd) {
      const id = dir.readUInt16LE(x);
      const len = dir.readUInt16LE(x + 2);
      if (id === 0x0001) {
        let q = x + 4;
        if (size === 0xffffffff) {
          size = Number(dir.readBigUInt64LE(q));
          q += 8;
        }
        if (compressedSize === 0xffffffff) {
          compressedSize = Number(dir.readBigUInt64LE(q));
          q += 8;
        }
        if (offset === 0xffffffff) offset = Number(dir.readBigUInt64LE(q));
      }
      x += 4 + len;
    }
    if (!name.endsWith("/")) entries.push({ name, method, compressedSize, size, offset });
    p = extraEnd + commentLength;
  }
  return entries;
}

async function readEntry(handle: fsp.FileHandle, e: ZipFileEntry): Promise<Buffer> {
  // The local header's name and extra field can differ in length from the central directory's.
  const header = Buffer.alloc(30);
  await handle.read(header, 0, 30, e.offset);
  if (header.readUInt32LE(0) !== SIG_LOCAL) throw new Error(`${e.name}: bad local header`);
  const start = e.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
  const data = Buffer.alloc(e.compressedSize);
  await handle.read(data, 0, e.compressedSize, start);
  if (e.method === 0) return data;
  if (e.method === 8) return zlib.inflateRawSync(data);
  throw new Error(`${e.name}: unsupported compression (method ${e.method})`);
}
