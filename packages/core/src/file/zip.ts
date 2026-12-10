import { Inflate } from 'fflate';
import { err, ok, type QErrorCode, type Result } from '../errors';

// Reads an untrusted zip from its central directory. fflate's streaming Unzip isn't used: it finds the end
// of a descriptor-terminated entry by scanning for a signature the data itself can contain, and it checks no
// CRC. Here every entry's local header must agree with the directory, entries must tile the file with no gap
// or overlap, and each entry's real output must match its stated size and CRC-32, so the caps can be checked
// on the stated sizes before anything is inflated: output that runs past its stated size stops at once.
export interface ZipLimits {
  total: number; // decompressed bytes, all entries
  entry: (name: string) => number; // decompressed bytes, one entry
  entries: number;
  ratio: number; // decompressed bytes per byte of the file
}

const fail = (code: QErrorCode, detail: string) => err<Map<string, Uint8Array>>(code, detail);

const u16 = (b: Uint8Array, i: number) => (b[i] as number) | ((b[i + 1] as number) << 8);
const u32 = (b: Uint8Array, i: number) => (u16(b, i) | (u16(b, i + 2) << 16)) >>> 0;

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
export function crc32(data: Uint8Array, crc = 0): number {
  let c = ~crc;
  for (const b of data) c = (CRC[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return ~c >>> 0;
}

interface Entry {
  name: string;
  flags: number;
  method: number;
  crc: number;
  size: number; // compressed
  length: number; // decompressed
  offset: number;
}

const bytes = async (file: Blob, start: number, end: number) =>
  new Uint8Array(await file.slice(start, end).arrayBuffer());

const ZIP64 = 0xffffffff;

// `allowed` vets every name before any data is read; `keep` picks the entries returned (the rest are still
// inflated and checked).
export async function readZip(
  file: Blob,
  limits: ZipLimits,
  allowed: (name: string) => boolean,
  keep: (name: string) => boolean,
): Promise<Result<Map<string, Uint8Array>>> {
  // End of central directory: the last 22 bytes plus a comment of up to 65,535 bytes, ending the file.
  const tailStart = Math.max(0, file.size - 22 - 0xffff);
  const tail = await bytes(file, tailStart, file.size);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (u32(tail, i) === 0x06054b50 && i + 22 + u16(tail, i + 20) === tail.length) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return fail('F001', 'not a zip');
  if (eocd >= 20 && u32(tail, eocd - 20) === 0x07064b50) return fail('F007', 'ZIP64');
  const count = u16(tail, eocd + 10);
  const cdSize = u32(tail, eocd + 12);
  const cdOffset = u32(tail, eocd + 16);
  if (u16(tail, eocd + 4) || u16(tail, eocd + 6)) return fail('F007', 'multi-disk');
  if (count === 0xffff || cdSize === ZIP64 || cdOffset === ZIP64) return fail('F007', 'ZIP64');
  if (u16(tail, eocd + 8) !== count) return fail('F002', 'entry counts disagree');
  if (count > limits.entries) return fail('F005', `${count} entries`);
  const eocdAt = tailStart + eocd;
  if (cdOffset + cdSize !== eocdAt) return fail('F002', 'central directory misplaced');

  const cd = await bytes(file, cdOffset, cdOffset + cdSize);
  const entries: Entry[] = [];
  const names = new Set<string>();
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > cd.length || u32(cd, p) !== 0x02014b50) return fail('F002', 'bad central directory');
    const nameLen = u16(cd, p + 28);
    const extraLen = u16(cd, p + 30);
    const end = p + 46 + nameLen + extraLen + u16(cd, p + 32);
    if (end > cd.length) return fail('F002', 'bad central directory');
    const raw = cd.subarray(p + 46, p + 46 + nameLen);
    const e: Entry = {
      name: String.fromCharCode(...raw),
      flags: u16(cd, p + 8),
      method: u16(cd, p + 10),
      crc: u32(cd, p + 16),
      size: u32(cd, p + 20),
      length: u32(cd, p + 24),
      offset: u32(cd, p + 42),
    };
    if (e.flags & 0x41) return fail('F007', `${e.name} is encrypted`);
    if (e.method !== 0 && e.method !== 8) return fail('F007', `${e.name} uses compression ${e.method}`);
    if (e.size === ZIP64 || e.length === ZIP64 || e.offset === ZIP64 || hasZip64(cd, p + 46 + nameLen, extraLen)) {
      return fail('F007', 'ZIP64');
    }
    if (u16(cd, p + 34)) return fail('F007', 'multi-disk');
    if (raw.some((b) => b === 0 || b > 0x7f) || names.has(e.name) || !allowed(e.name)) {
      return fail('F008', JSON.stringify(e.name));
    }
    if (e.method === 0 && e.size !== e.length) return fail('F002', `${e.name}: stored sizes disagree`);
    if (e.length > limits.entry(e.name)) return fail(e.name === 'doc.yjs' ? 'F004' : 'F003', e.name);
    names.add(e.name);
    entries.push(e);
    p = end;
  }
  if (p !== cd.length) return fail('F002', 'bad central directory');
  const total = entries.reduce((a, e) => a + e.length, 0);
  if (total > limits.total) return fail('F003', `${total} bytes`);
  if (total > limits.ratio * file.size) return fail('F006', `${total} bytes from ${file.size}`);

  // Entries in file order must start at 0 and run, each straight after the last, up to the directory.
  entries.sort((a, b) => a.offset - b.offset);
  const out = new Map<string, Uint8Array>();
  let at = 0;
  for (const e of entries) {
    if (e.offset !== at) return fail('F002', `${e.name}: gap or overlap`);
    const head = await bytes(file, e.offset, e.offset + 30);
    if (head.length < 30 || u32(head, 0) !== 0x04034b50) return fail('F002', `${e.name}: bad local header`);
    const nameLen = u16(head, 26);
    const extraLen = u16(head, 28);
    const localName = String.fromCharCode(...(await bytes(file, e.offset + 30, e.offset + 30 + nameLen)));
    const flags = u16(head, 6);
    if (localName !== e.name || u16(head, 8) !== e.method || (flags & 0x49) !== (e.flags & 0x49)) {
      return fail('F002', `${e.name}: local header disagrees`);
    }
    if (!(flags & 8) && (u32(head, 14) !== e.crc || u32(head, 18) !== e.size || u32(head, 22) !== e.length)) {
      return fail('F002', `${e.name}: local header disagrees`);
    }
    const start = e.offset + 30 + nameLen + extraLen;
    at = start + e.size;
    if (flags & 8) {
      // Data descriptor, with or without its signature.
      const d = await bytes(file, at, at + 16);
      const s = u32(d, 0) === 0x08074b50 ? 4 : 0;
      if (d.length < s + 12 || u32(d, s) !== e.crc || u32(d, s + 4) !== e.size || u32(d, s + 8) !== e.length) {
        return fail('F002', `${e.name}: data descriptor disagrees`);
      }
      at += s + 12;
    }
    if (at > cdOffset) return fail('F002', `${e.name}: runs into the directory`);
    const data = await inflate(file.slice(start, start + e.size), e);
    if (!data.ok) return data;
    if (keep(e.name)) out.set(e.name, data.value);
  }
  if (at !== cdOffset) return fail('F002', 'data after the last entry');
  return ok(out);
}

function hasZip64(cd: Uint8Array, start: number, len: number) {
  for (let i = start; i + 4 <= start + len; i += 4 + u16(cd, i + 2)) if (u16(cd, i) === 0x0001) return true;
  return false;
}

const PIECE = 1 << 16;

async function inflate(data: Blob, e: Entry): Promise<Result<Uint8Array>> {
  const out = new Uint8Array(e.length);
  let n = 0;
  let crc = 0;
  let over = false;
  const take = (chunk: Uint8Array) => {
    if (n + chunk.length > e.length) {
      over = true;
      throw new Error('longer than stated');
    }
    out.set(chunk, n);
    n += chunk.length;
    crc = crc32(chunk, crc);
  };
  const inflater = e.method === 8 ? new Inflate(take) : undefined;
  try {
    const reader = data.stream().getReader();
    for (let r = await reader.read(); !r.done; r = await reader.read()) {
      for (let i = 0; i < r.value.length; i += PIECE) {
        const piece = r.value.subarray(i, i + PIECE);
        if (inflater) inflater.push(piece);
        else take(piece);
      }
    }
    inflater?.push(new Uint8Array(0), true);
  } catch (x) {
    return err('F002', `${e.name}: ${over ? 'longer than stated' : String(x)}`);
  }
  if (n !== e.length || crc !== e.crc) return err('F002', `${e.name}: size or CRC mismatch`);
  return ok(out);
}
