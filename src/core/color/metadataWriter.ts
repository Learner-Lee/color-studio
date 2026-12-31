/**
 * Pure-frontend binary metadata processor for JPEG (EXIF APP1 + ICC_PROFILE APP2)
 * and PNG (iCCP chunk) to preserve wide-gamut ICC profiles, normalize orientation,
 * and optionally strip GPS privacy tags without uploading images anywhere.
 */

function readU16(bytes: Uint8Array, offset: number, littleEndian: boolean): number {
  return littleEndian
    ? bytes[offset] | (bytes[offset + 1] << 8)
    : (bytes[offset] << 8) | bytes[offset + 1];
}

function writeU16(bytes: Uint8Array, offset: number, value: number, littleEndian: boolean): void {
  if (littleEndian) {
    bytes[offset] = value & 0xff;
    bytes[offset + 1] = (value >>> 8) & 0xff;
  } else {
    bytes[offset] = (value >>> 8) & 0xff;
    bytes[offset + 1] = value & 0xff;
  }
}

function readU32(bytes: Uint8Array, offset: number, littleEndian: boolean): number {
  return littleEndian
    ? (bytes[offset] |
        (bytes[offset + 1] << 8) |
        (bytes[offset + 2] << 16) |
        (bytes[offset + 3] << 24)) >>>
        0
    : ((bytes[offset] << 24) |
        (bytes[offset + 1] << 16) |
        (bytes[offset + 2] << 8) |
        bytes[offset + 3]) >>>
        0;
}

function writeU32(bytes: Uint8Array, offset: number, value: number, littleEndian: boolean): void {
  if (littleEndian) {
    bytes[offset] = value & 0xff;
    bytes[offset + 1] = (value >>> 8) & 0xff;
    bytes[offset + 2] = (value >>> 16) & 0xff;
    bytes[offset + 3] = (value >>> 24) & 0xff;
  } else {
    bytes[offset] = (value >>> 24) & 0xff;
    bytes[offset + 1] = (value >>> 16) & 0xff;
    bytes[offset + 2] = (value >>> 8) & 0xff;
    bytes[offset + 3] = value & 0xff;
  }
}

const TIFF_TYPE_SIZES: Record<number, number> = {
  1: 1, // BYTE
  2: 1, // ASCII
  3: 2, // SHORT
  4: 4, // LONG
  5: 8, // RATIONAL
  6: 1, // SBYTE
  7: 1, // UNDEFINED
  8: 2, // SSHORT
  9: 4, // SLONG
  10: 8, // SRATIONAL
  11: 4, // FLOAT
  12: 8, // DOUBLE
};

/**
 * Sanitizes a raw JPEG APP1 EXIF payload ("Exif\0\0" + TIFF structure):
 * - Resets Orientation (0x0112) to 1 (upright) because exported pixels are already rotated.
 * - When stripGps is true, wipes the GPS IFD data and removes tag 0x8825 from IFD0.
 */
export function sanitizeExifApp1(
  rawApp1: Uint8Array,
  options: { stripGps: boolean; resetOrientation?: boolean } = { stripGps: true, resetOrientation: true },
): Uint8Array {
  const out = new Uint8Array(rawApp1);
  if (
    out.length < 14 ||
    out[0] !== 0x45 ||
    out[1] !== 0x78 ||
    out[2] !== 0x69 ||
    out[3] !== 0x66 ||
    out[4] !== 0x00 ||
    out[5] !== 0x00
  ) {
    return out;
  }

  const tiffStart = 6;
  const bo0 = out[tiffStart];
  const bo1 = out[tiffStart + 1];
  const littleEndian = bo0 === 0x49 && bo1 === 0x49;
  const bigEndian = bo0 === 0x4d && bo1 === 0x4d;
  if (!littleEndian && !bigEndian) return out;

  const magic = readU16(out, tiffStart + 2, littleEndian);
  if (magic !== 42) return out;

  const ifd0Rel = readU32(out, tiffStart + 4, littleEndian);
  const ifd0Pos = tiffStart + ifd0Rel;
  if (ifd0Pos + 2 > out.length) return out;

  const entryCount = readU16(out, ifd0Pos, littleEndian);
  const entriesStart = ifd0Pos + 2;
  const entriesEnd = entriesStart + entryCount * 12;
  if (entriesEnd + 4 > out.length) return out;

  const keptEntries: Uint8Array[] = [];

  for (let i = 0; i < entryCount; i++) {
    const pos = entriesStart + i * 12;
    const tag = readU16(out, pos, littleEndian);

    // 0x0112 Orientation -> force 1 (Normal)
    if (tag === 0x0112 && options.resetOrientation !== false) {
      const entryCopy = out.slice(pos, pos + 12);
      writeU16(entryCopy, 2, 3, littleEndian); // SHORT
      writeU32(entryCopy, 4, 1, littleEndian); // count 1
      writeU16(entryCopy, 8, 1, littleEndian); // value = 1
      writeU16(entryCopy, 10, 0, littleEndian);
      keptEntries.push(entryCopy);
      continue;
    }

    // 0x8825 GPSInfoIFDPointer -> wipe GPS sub-IFD and drop entry
    if (tag === 0x8825 && options.stripGps) {
      const gpsIfdRel = readU32(out, pos + 8, littleEndian);
      wipeSubIfd(out, tiffStart, tiffStart + gpsIfdRel, littleEndian);
      continue;
    }

    keptEntries.push(out.slice(pos, pos + 12));
  }

  // Rewrite compacted IFD0 (same buffer length so all internal TIFF offsets stay valid!)
  const nextIfdOffset = readU32(out, entriesEnd, littleEndian);
  writeU16(out, ifd0Pos, keptEntries.length, littleEndian);
  let writePos = entriesStart;
  for (const entry of keptEntries) {
    out.set(entry, writePos);
    writePos += 12;
  }
  writeU32(out, writePos, nextIfdOffset, littleEndian);
  writePos += 4;
  // Zero any vacated trailing slots
  while (writePos < entriesEnd + 4) {
    out[writePos++] = 0;
  }

  return out;
}

function wipeSubIfd(buf: Uint8Array, tiffStart: number, ifdPos: number, littleEndian: boolean): void {
  if (ifdPos < tiffStart || ifdPos + 2 > buf.length) return;
  const count = readU16(buf, ifdPos, littleEndian);
  const end = ifdPos + 2 + count * 12 + 4;
  if (end > buf.length) return;

  for (let i = 0; i < count; i++) {
    const pos = ifdPos + 2 + i * 12;
    const type = readU16(buf, pos + 2, littleEndian);
    const valCount = readU32(buf, pos + 4, littleEndian);
    const byteLen = (TIFF_TYPE_SIZES[type] ?? 1) * valCount;
    if (byteLen > 4) {
      const valRel = readU32(buf, pos + 8, littleEndian);
      const valPos = tiffStart + valRel;
      if (valPos >= tiffStart && valPos + byteLen <= buf.length) {
        buf.fill(0, valPos, valPos + byteLen);
      }
    }
  }
  buf.fill(0, ifdPos, end);
}

function buildJpegSegment(markerByte: number, payload: Uint8Array): Uint8Array {
  const segLen = payload.length + 2;
  const seg = new Uint8Array(2 + segLen);
  seg[0] = 0xff;
  seg[1] = markerByte;
  seg[2] = (segLen >>> 8) & 0xff;
  seg[3] = segLen & 0xff;
  seg.set(payload, 4);
  return seg;
}

function buildJpegIccSegments(iccProfile: Uint8Array): Uint8Array[] {
  const maxChunkData = 65533 - 14; // 65519 bytes per APP2 chunk
  const totalChunks = Math.ceil(iccProfile.length / maxChunkData);
  const segments: Uint8Array[] = [];
  const sig = new TextEncoder().encode('ICC_PROFILE\0');

  for (let i = 0; i < totalChunks; i++) {
    const slice = iccProfile.subarray(i * maxChunkData, Math.min(iccProfile.length, (i + 1) * maxChunkData));
    const payload = new Uint8Array(14 + slice.length);
    payload.set(sig, 0);
    payload[12] = i + 1;
    payload[13] = totalChunks;
    payload.set(slice, 14);
    segments.push(buildJpegSegment(0xe2, payload));
  }
  return segments;
}

/**
 * Injects optional EXIF APP1 and ICC_PROFILE APP2 segments into a browser-encoded JPEG.
 */
export function injectJpegMetadata(
  jpegBytes: Uint8Array,
  options: {
    exifApp1?: Uint8Array | null;
    stripGps?: boolean;
    iccProfile?: Uint8Array | null;
  },
): Uint8Array {
  if (jpegBytes.length < 4 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    return jpegBytes;
  }

  const parts: Uint8Array[] = [jpegBytes.subarray(0, 2)]; // SOI
  const injectExif = Boolean(options.exifApp1 && options.exifApp1.length >= 14);
  const injectIcc = Boolean(options.iccProfile && options.iccProfile.length > 0);

  if (!injectExif && !injectIcc) return jpegBytes;

  let offset = 2;
  let inserted = false;

  const pushCustomSegments = () => {
    if (inserted) return;
    inserted = true;
    if (injectExif && options.exifApp1) {
      const cleaned = sanitizeExifApp1(options.exifApp1, {
        stripGps: options.stripGps !== false,
        resetOrientation: true,
      });
      if (cleaned.length <= 65531) {
        parts.push(buildJpegSegment(0xe1, cleaned));
      }
    }
    if (injectIcc && options.iccProfile) {
      parts.push(...buildJpegIccSegments(options.iccProfile));
    }
  };

  while (offset + 2 <= jpegBytes.length) {
    if (jpegBytes[offset] !== 0xff) {
      pushCustomSegments();
      parts.push(jpegBytes.subarray(offset));
      break;
    }

    const segStart = offset;
    let mPos = offset;
    while (mPos < jpegBytes.length && jpegBytes[mPos] === 0xff) mPos++;
    if (mPos >= jpegBytes.length) {
      pushCustomSegments();
      parts.push(jpegBytes.subarray(segStart));
      break;
    }
    const marker = jpegBytes[mPos];

    // SOS or EOI -> insert custom segments before entropy data and append rest verbatim
    if (marker === 0xda || marker === 0xd9) {
      pushCustomSegments();
      parts.push(jpegBytes.subarray(segStart));
      break;
    }

    if (mPos + 3 > jpegBytes.length) {
      pushCustomSegments();
      parts.push(jpegBytes.subarray(segStart));
      break;
    }

    const segLen = (jpegBytes[mPos + 1] << 8) | jpegBytes[mPos + 2];
    const segEnd = mPos + 1 + segLen;
    if (segLen < 2 || segEnd > jpegBytes.length) {
      pushCustomSegments();
      parts.push(jpegBytes.subarray(segStart));
      break;
    }

    // Keep APP0 (JFIF) right at the start, then insert custom EXIF/ICC immediately after it
    if (marker === 0xe0) {
      parts.push(jpegBytes.subarray(segStart, segEnd));
      pushCustomSegments();
      offset = segEnd;
      continue;
    }

    // Drop duplicate browser APP1/APP2 ICC if replacing
    if (marker === 0xe1 && injectExif) {
      offset = segEnd;
      continue;
    }
    if (marker === 0xe2 && injectIcc) {
      offset = segEnd;
      continue;
    }

    pushCustomSegments();
    parts.push(jpegBytes.subarray(segStart, segEnd));
    offset = segEnd;
  }

  return concatUint8Arrays(parts);
}

// --- PNG CRC32 & iCCP chunk injection ---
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

/**
 * Compresses raw bytes into RFC 1950 zlib stream (uses native CompressionStream('deflate') when available,
 * falls back to RFC-compliant uncompressed zlib stored blocks so unit tests & older browsers work identically).
 */
async function zlibCompress(input: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'undefined') {
    try {
      const cs = new CompressionStream('deflate');
      const writer = cs.writable.getWriter();
      const copy = new Uint8Array(input.byteLength);
      copy.set(input);
      void writer.write(copy);
      void writer.close();
      const chunks: Uint8Array[] = [];
      const reader = cs.readable.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) chunks.push(value);
      }
      return concatUint8Arrays(chunks);
    } catch {
      // Fallback to stored zlib block
    }
  }

  // RFC 1950 stored-block zlib (valid in every PNG decoder)
  const parts: Uint8Array[] = [new Uint8Array([0x78, 0x01])]; // CMF=0x78, FLG=0x01
  const maxBlock = 65535;
  for (let offset = 0; offset < input.length || offset === 0; offset += maxBlock) {
    const end = Math.min(input.length, offset + maxBlock);
    const isFinal = end >= input.length ? 1 : 0;
    const len = end - offset;
    const nlen = ~len & 0xffff;
    const header = new Uint8Array(5);
    header[0] = isFinal;
    header[1] = len & 0xff;
    header[2] = (len >>> 8) & 0xff;
    header[3] = nlen & 0xff;
    header[4] = (nlen >>> 8) & 0xff;
    parts.push(header);
    if (len > 0) parts.push(input.subarray(offset, end));
    if (end >= input.length) break;
  }
  const trailer = new Uint8Array(4);
  writeU32(trailer, 0, adler32(input), false);
  parts.push(trailer);
  return concatUint8Arrays(parts);
}

/**
 * Inserts a valid PNG `iCCP` chunk immediately after `IHDR`.
 */
export async function injectPngIccProfile(
  pngBytes: Uint8Array,
  iccProfile: Uint8Array,
  profileName = 'ICC Profile',
): Promise<Uint8Array> {
  // Check PNG signature
  if (
    pngBytes.length < 33 ||
    pngBytes[0] !== 0x89 ||
    pngBytes[1] !== 0x50 ||
    pngBytes[2] !== 0x4e ||
    pngBytes[3] !== 0x47
  ) {
    return pngBytes;
  }

  const safeName = profileName.replace(/[^\x20-\x7e]/g, '').slice(0, 70) || 'ColorProfile';
  const nameBytes = new TextEncoder().encode(safeName);
  const compressed = await zlibCompress(iccProfile);

  const chunkData = new Uint8Array(nameBytes.length + 2 + compressed.length);
  chunkData.set(nameBytes, 0);
  chunkData[nameBytes.length] = 0; // null separator
  chunkData[nameBytes.length + 1] = 0; // compression method 0 = deflate
  chunkData.set(compressed, nameBytes.length + 2);

  const typeBytes = new TextEncoder().encode('iCCP');
  const crcInput = new Uint8Array(4 + chunkData.length);
  crcInput.set(typeBytes, 0);
  crcInput.set(chunkData, 4);

  const iccpChunk = new Uint8Array(12 + chunkData.length);
  writeU32(iccpChunk, 0, chunkData.length, false);
  iccpChunk.set(typeBytes, 4);
  iccpChunk.set(chunkData, 8);
  writeU32(iccpChunk, 8 + chunkData.length, crc32(crcInput), false);

  // IHDR ends at byte 33 (8 sig + 4 len + 4 type + 13 data + 4 crc)
  const ihdrEnd = 33;
  const parts: Uint8Array[] = [pngBytes.subarray(0, ihdrEnd), iccpChunk];

  // Copy remaining chunks, skipping existing iCCP / sRGB chunks
  let offset = ihdrEnd;
  while (offset + 12 <= pngBytes.length) {
    const len = readU32(pngBytes, offset, false);
    const total = 12 + len;
    if (offset + total > pngBytes.length) {
      parts.push(pngBytes.subarray(offset));
      break;
    }
    const type = String.fromCharCode(
      pngBytes[offset + 4],
      pngBytes[offset + 5],
      pngBytes[offset + 6],
      pngBytes[offset + 7],
    );
    if (type !== 'iCCP' && type !== 'sRGB') {
      parts.push(pngBytes.subarray(offset, offset + total));
    }
    offset += total;
  }

  return concatUint8Arrays(parts);
}

function concatUint8Arrays(arrays: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const a of arrays) total += a.length;
  const result = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    result.set(a, offset);
    offset += a.length;
  }
  return result;
}
