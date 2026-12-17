// Copyright (c) 2021-2026 Ben Voß
// Licensed under the MIT License. See LICENCE in the project root.
// SPDX-License-Identifier: MIT

/**
 * A small ZIP reader and writer: stored and deflated entries, with optional
 * traditional PKWARE encryption ("ZipCrypto"), which is what Studio's .io
 * files use. Deflate goes through the platform's (De)CompressionStream, so
 * there is no dependency; it is in every browser we run in, Electron and Node.
 *
 * Not supported: ZIP64, AES encryption, multi-disk archives, and methods
 * other than stored (0) and deflate (8).
 */

export interface ZipEntry {
  /** Path inside the archive, with forward slashes. */
  name: string;
  data: Uint8Array;
}

// ---- CRC-32 --------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

const crcByte = (crc: number, b: number) => (CRC_TABLE[(crc ^ b) & 0xff] ^ (crc >>> 8)) >>> 0;

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---- ZipCrypto -----------------------------------------------------------------------

class ZipCrypto {
  private k0 = 0x12345678;
  private k1 = 0x23456789;
  private k2 = 0x34567890;

  constructor(password: string) {
    for (const b of new TextEncoder().encode(password)) this.update(b);
  }

  private update(b: number) {
    this.k0 = crcByte(this.k0, b);
    this.k1 = (Math.imul((this.k1 + (this.k0 & 0xff)) >>> 0, 134775813) + 1) >>> 0;
    this.k2 = crcByte(this.k2, this.k1 >>> 24);
  }

  private stream(): number {
    const t = (this.k2 | 2) & 0xffff;
    return (Math.imul(t, t ^ 1) >>> 8) & 0xff;
  }

  decrypt(data: Uint8Array): Uint8Array {
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) {
      const p = data[i] ^ this.stream();
      this.update(p);
      out[i] = p;
    }
    return out;
  }

  encrypt(data: Uint8Array): Uint8Array {
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) {
      out[i] = data[i] ^ this.stream();
      this.update(data[i]);
    }
    return out;
  }
}

// ---- Deflate -------------------------------------------------------------------------

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  // Written without waiting: the reader below drains the stream as the writer fills it.
  const writer = stream.writable.getWriter();
  void writer.write(data as Uint8Array<ArrayBuffer>).catch(() => {});
  void writer.close().catch(() => {});
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

const inflate = (data: Uint8Array) => pipe(data, new DecompressionStream("deflate-raw"));
const deflate = (data: Uint8Array) => pipe(data, new CompressionStream("deflate-raw"));

// ---- Reading -------------------------------------------------------------------------

export class ZipError extends Error {}

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_END = 0x06054b50;

/**
 * Every file in a ZIP archive (folders are left out). `password` is used for
 * encrypted entries; a wrong one throws, as does a damaged entry (its CRC).
 */
export async function readZip(bytes: Uint8Array, password?: string): Promise<ZipEntry[]> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end record is in the last 64 KB + 22 bytes (it may be followed by a comment).
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === SIG_END) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new ZipError("Not a ZIP archive");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (at === 0xffffffff) throw new ZipError("ZIP64 archives aren't supported");

  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== SIG_CENTRAL) throw new ZipError("Damaged ZIP directory");
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const time = view.getUint16(at + 12, true);
    const crc = view.getUint32(at + 16, true);
    const packed = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength)).replace(/\\/g, "/");
    at += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith("/")) continue;

    if (view.getUint32(local, true) !== SIG_LOCAL) throw new ZipError(`Damaged ZIP entry ${name}`);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    let data = bytes.subarray(start, start + packed);
    if (flags & 1) {
      if (password === undefined) throw new ZipError(`${name} is encrypted`);
      if (flags & 0x40) throw new ZipError(`${name} uses strong encryption, which isn't supported`);
      data = new ZipCrypto(password).decrypt(data);
      // The last header byte checks the password: the CRC's high byte (or the time's, with a data descriptor).
      const check = flags & 8 ? time >>> 8 : crc >>> 24;
      if (data[11] !== check) throw new ZipError("Wrong password");
      data = data.subarray(12);
    }
    if (method === 8) data = await inflate(data);
    else if (method !== 0) throw new ZipError(`${name}: compression method ${method} isn't supported`);
    if (crc32(data) !== crc) throw new ZipError(`${name} is damaged (CRC mismatch)`);
    entries.push({ name, data });
  }
  return entries;
}

// ---- Writing -------------------------------------------------------------------------

export interface WriteZipOptions {
  /** Encrypts every entry with ZipCrypto. */
  password?: string;
  /** Modification time of every entry (default: now). */
  date?: Date;
  /** Source of the encryption headers' random bytes (tests pass a fixed one). */
  random?: (out: Uint8Array) => void;
}

function dosTime(d: Date): { time: number; date: number } {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** A ZIP archive of `entries`, each deflated (or stored, when that's smaller). */
export async function writeZip(entries: ZipEntry[], options: WriteZipOptions = {}): Promise<Uint8Array> {
  const { time, date } = dosTime(options.date ?? new Date());
  const random = options.random ?? ((out: Uint8Array) => void crypto.getRandomValues(out as Uint8Array<ArrayBuffer>));
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const crc = crc32(entry.data);
    const deflated = await deflate(entry.data);
    const method = deflated.length < entry.data.length ? 8 : 0;
    let body = method === 8 ? deflated : entry.data;
    let flags = 0x800; // names are UTF-8
    if (options.password !== undefined) {
      flags |= 1;
      const header = new Uint8Array(12);
      random(header);
      header[11] = crc >>> 24;
      const plain = new Uint8Array(12 + body.length);
      plain.set(header);
      plain.set(body, 12);
      body = new ZipCrypto(options.password).encrypt(plain);
    }

    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, SIG_LOCAL, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, method, true);
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, body.length, true);
    lv.setUint32(22, entry.data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);

    const dir = new Uint8Array(46 + name.length);
    const dv = new DataView(dir.buffer);
    dv.setUint32(0, SIG_CENTRAL, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 20, true);
    dv.setUint16(8, flags, true);
    dv.setUint16(10, method, true);
    dv.setUint16(12, time, true);
    dv.setUint16(14, date, true);
    dv.setUint32(16, crc, true);
    dv.setUint32(20, body.length, true);
    dv.setUint32(24, entry.data.length, true);
    dv.setUint16(28, name.length, true);
    dv.setUint32(42, offset, true);
    dir.set(name, 46);

    chunks.push(local, body);
    central.push(dir);
    offset += local.length + body.length;
  }

  const dirSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, SIG_END, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, dirSize, true);
  ev.setUint32(16, offset, true);

  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of all) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
