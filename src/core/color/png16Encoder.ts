/**
 * Pure-frontend lossless 16-bit-per-channel (48-bit RGB) PNG encoder with optional iCCP ICC Profile.
 * Preserves full high-bit-depth GPU float precision without server round-trips.
 */
import { injectPngIccProfile } from './metadataWriter';

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function writeU32BE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

function buildChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new TextEncoder().encode(type);
  const crcBuf = new Uint8Array(4 + data.length);
  crcBuf.set(typeBytes, 0);
  crcBuf.set(data, 4);

  const out = new Uint8Array(12 + data.length);
  writeU32BE(out, 0, data.length);
  out.set(typeBytes, 4);
  out.set(data, 8);
  writeU32BE(out, 8 + data.length, crc32(crcBuf));
  return out;
}

async function zlibDeflate(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'undefined') {
    try {
      const cs = new CompressionStream('deflate');
      const writer = cs.writable.getWriter();
      const copy = new Uint8Array(raw.byteLength);
      copy.set(raw);
      void writer.write(copy);
      void writer.close();
      const chunks: Uint8Array[] = [];
      const reader = cs.readable.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) chunks.push(value);
      }
      return concatArrays(chunks);
    } catch {
      // Fall back to RFC 1950 stored-block zlib
    }
  }

  const parts: Uint8Array[] = [new Uint8Array([0x78, 0x01])];
  const maxBlock = 65535;
  for (let offset = 0; offset < raw.length || offset === 0; offset += maxBlock) {
    const end = Math.min(raw.length, offset + maxBlock);
    const isFinal = end >= raw.length ? 1 : 0;
    const len = end - offset;
    const nlen = ~len & 0xffff;
    const hdr = new Uint8Array([isFinal, len & 0xff, (len >>> 8) & 0xff, nlen & 0xff, (nlen >>> 8) & 0xff]);
    parts.push(hdr);
    if (len > 0) parts.push(raw.subarray(offset, end));
    if (end >= raw.length) break;
  }
  const trailer = new Uint8Array(4);
  writeU32BE(trailer, 0, adler32(raw));
  parts.push(trailer);
  return concatArrays(parts);
}

function concatArrays(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

/**
 * Encodes an RGBA Float32Array (values in [0, 1], length width*height*4)
 * into a standards-compliant 16-bit-per-channel RGB PNG (bitDepth=16, colorType=2).
 */
export async function encodePng16Bit(
  rgbaFloat: Float32Array,
  width: number,
  height: number,
  options: { iccProfile?: Uint8Array | null; iccProfileName?: string } = {},
): Promise<Uint8Array> {
  if (width <= 0 || height <= 0 || rgbaFloat.length < width * height * 4) {
    throw new Error('encodePng16Bit: invalid float pixel buffer dimensions');
  }

  // Filter byte (1 byte = 0 None) + width * 3 channels * 2 bytes per row
  const rowBytes = 1 + width * 6;
  const scanlines = new Uint8Array(rowBytes * height);

  for (let y = 0; y < height; y++) {
    const rowStart = y * rowBytes;
    scanlines[rowStart] = 0; // PNG filter type 0 (None)
    let dst = rowStart + 1;
    let src = y * width * 4;

    for (let x = 0; x < width; x++) {
      const r16 = Math.round(Math.min(1, Math.max(0, rgbaFloat[src])) * 65535);
      const g16 = Math.round(Math.min(1, Math.max(0, rgbaFloat[src + 1])) * 65535);
      const b16 = Math.round(Math.min(1, Math.max(0, rgbaFloat[src + 2])) * 65535);
      src += 4;

      scanlines[dst++] = (r16 >>> 8) & 0xff;
      scanlines[dst++] = r16 & 0xff;
      scanlines[dst++] = (g16 >>> 8) & 0xff;
      scanlines[dst++] = g16 & 0xff;
      scanlines[dst++] = (b16 >>> 8) & 0xff;
      scanlines[dst++] = b16 & 0xff;
    }
  }

  const compressed = await zlibDeflate(scanlines);

  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrData = new Uint8Array(13);
  writeU32BE(ihdrData, 0, width);
  writeU32BE(ihdrData, 4, height);
  ihdrData[8] = 16; // Bit depth = 16 bits per sample
  ihdrData[9] = 2; // Color type = 2 (Truecolor RGB)
  ihdrData[10] = 0; // Compression = deflate
  ihdrData[11] = 0; // Filter = adaptive
  ihdrData[12] = 0; // Interlace = none

  const png = concatArrays([
    signature,
    buildChunk('IHDR', ihdrData),
    buildChunk('IDAT', compressed),
    buildChunk('IEND', new Uint8Array(0)),
  ]);

  if (options.iccProfile && options.iccProfile.length > 0) {
    return injectPngIccProfile(png, options.iccProfile, options.iccProfileName || 'ColorProfile');
  }

  return png;
}
