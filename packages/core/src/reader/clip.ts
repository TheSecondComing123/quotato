// A scan clip (V9): the reader crops a region of a scanned page at a fixed resolution and sends PNG bytes. The app
// treats them as it treats any file from the frame, and a backup's or folder's clip gets the same check.

export const CLIP_SCALE = 2; // PNG pixels per PDF unit: 144 dpi, whatever the zoom
export const MAX_CLIP_SIDE = 4096; // pixels, so a decoded clip is at most 64 MB
export const MAX_CLIP_BYTES = 8 * 2 ** 20;

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR = [0x49, 0x48, 0x44, 0x52];
// An empty IEND chunk: its length, its name and its CRC.
const IEND = [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];

const at = (b: Uint8Array, i: number, want: number[]) => want.every((v, k) => b[i + k] === v);

// The pixel size of a PNG that starts with the signature and an IHDR chunk and ends with IEND, within the caps;
// null for anything else.
export function pngSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length > MAX_CLIP_BYTES || b.length < SIGNATURE.length + 25 + IEND.length) return null;
  if (!at(b, 0, SIGNATURE) || !at(b, 8, [0, 0, 0, 13]) || !at(b, 12, IHDR) || !at(b, b.length - IEND.length, IEND))
    return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const width = v.getUint32(16);
  const height = v.getUint32(20);
  return width >= 1 && width <= MAX_CLIP_SIDE && height >= 1 && height <= MAX_CLIP_SIDE ? { width, height } : null;
}
