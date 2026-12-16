// A PNG's outline for tests: the signature, an IHDR for the given size, a placeholder chunk and IEND. Its CRCs aren't
// real; `pngSize` reads the structure, and the browser decodes the rest. `extra` pads it to a byte length.
export function png(width: number, height: number, extra = 0): Uint8Array {
  const out = new Uint8Array(8 + 25 + 12 + 12 + extra);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const v = new DataView(out.buffer);
  v.setUint32(16, width);
  v.setUint32(20, height);
  out.set([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82], out.length - 12);
  return out;
}
