/**
 * Pure-frontend zero-dependency ZIP archive writer (STORE method, method 0).
 * Ideal for JPEG / PNG / WebP photo batches that are already compressed:
 * zero CPU waste, instant mobile packaging, RFC/PKWARE compliant with UTF-8 filenames.
 */

export interface ZipEntryInput {
  name: string;
  bytes: Uint8Array;
  lastModified?: Date;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

function deduplicateEntryName(rawName: string, seen: Set<string>): string {
  const sanitized = rawName.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'photo.jpg';
  if (!seen.has(sanitized.toLowerCase())) {
    seen.add(sanitized.toLowerCase());
    return sanitized;
  }

  const dot = sanitized.lastIndexOf('.');
  const stem = dot > 0 ? sanitized.slice(0, dot) : sanitized;
  const ext = dot > 0 ? sanitized.slice(dot) : '';
  let idx = 2;
  while (true) {
    const candidate = `${stem}_${idx}${ext}`;
    if (!seen.has(candidate.toLowerCase())) {
      seen.add(candidate.toLowerCase());
      return candidate;
    }
    idx++;
  }
}

export function createZipBytes(entries: ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const seenNames = new Set<string>();

  interface PreparedEntry {
    nameBytes: Uint8Array;
    data: Uint8Array;
    crc: number;
    dosTime: number;
    dosDate: number;
    localHeaderOffset: number;
  }

  const prepared: PreparedEntry[] = [];
  let offset = 0;

  for (const entry of entries) {
    const uniqueName = deduplicateEntryName(entry.name, seenNames);
    const nameBytes = encoder.encode(uniqueName);
    const { dosTime, dosDate } = toDosTimeDate(entry.lastModified ?? new Date());
    const crc = crc32(entry.bytes);

    prepared.push({
      nameBytes,
      data: entry.bytes,
      crc,
      dosTime,
      dosDate,
      localHeaderOffset: offset,
    });

    // Local File Header (30) + filename + file data
    offset += 30 + nameBytes.length + entry.bytes.length;
  }

  const centralDirOffset = offset;
  let centralDirSize = 0;
  for (const p of prepared) {
    centralDirSize += 46 + p.nameBytes.length;
  }

  const totalSize = centralDirOffset + centralDirSize + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  // Write Local File Headers + File Data
  let pos = 0;
  for (const p of prepared) {
    view.setUint32(pos, 0x04034b50, true); // Local file header signature
    view.setUint16(pos + 4, 20, true); // Version needed (2.0)
    view.setUint16(pos + 6, 0x0800, true); // UTF-8 filename flag
    view.setUint16(pos + 8, 0, true); // Compression method: 0 = STORE
    view.setUint16(pos + 10, p.dosTime, true);
    view.setUint16(pos + 12, p.dosDate, true);
    view.setUint32(pos + 14, p.crc, true);
    view.setUint32(pos + 18, p.data.length, true); // Compressed size
    view.setUint32(pos + 22, p.data.length, true); // Uncompressed size
    view.setUint16(pos + 26, p.nameBytes.length, true);
    view.setUint16(pos + 28, 0, true); // Extra field length
    pos += 30;

    out.set(p.nameBytes, pos);
    pos += p.nameBytes.length;

    out.set(p.data, pos);
    pos += p.data.length;
  }

  // Write Central Directory Headers
  for (const p of prepared) {
    view.setUint32(pos, 0x02014b50, true); // Central file header signature
    view.setUint16(pos + 4, 20, true); // Version made by
    view.setUint16(pos + 6, 20, true); // Version needed
    view.setUint16(pos + 8, 0x0800, true); // UTF-8 flag
    view.setUint16(pos + 10, 0, true); // Compression method: STORE
    view.setUint16(pos + 12, p.dosTime, true);
    view.setUint16(pos + 14, p.dosDate, true);
    view.setUint32(pos + 16, p.crc, true);
    view.setUint32(pos + 20, p.data.length, true);
    view.setUint32(pos + 24, p.data.length, true);
    view.setUint16(pos + 28, p.nameBytes.length, true);
    view.setUint16(pos + 30, 0, true); // Extra length
    view.setUint16(pos + 32, 0, true); // Comment length
    view.setUint16(pos + 34, 0, true); // Disk number start
    view.setUint16(pos + 36, 0, true); // Internal attrs
    view.setUint32(pos + 38, 0, true); // External attrs
    view.setUint32(pos + 42, p.localHeaderOffset, true);
    pos += 46;

    out.set(p.nameBytes, pos);
    pos += p.nameBytes.length;
  }

  // Write End of Central Directory Record (EOCD)
  view.setUint32(pos, 0x06054b50, true);
  view.setUint16(pos + 4, 0, true); // Number of this disk
  view.setUint16(pos + 6, 0, true); // Disk where CD starts
  view.setUint16(pos + 8, prepared.length, true); // Entries on this disk
  view.setUint16(pos + 10, prepared.length, true); // Total entries
  view.setUint32(pos + 12, centralDirSize, true);
  view.setUint32(pos + 16, centralDirOffset, true);
  view.setUint16(pos + 20, 0, true); // ZIP file comment length

  return out;
}

export function createZipBlob(entries: ZipEntryInput[]): Blob {
  const bytes = createZipBytes(entries);
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' });
}
