import { describe, expect, it } from 'vitest';
import exifr from 'exifr';
import { extractJpegSegments, sniffImageFormat } from '@/core/media/metadata';
import { injectJpegMetadata, injectPngIccProfile } from '@/core/color/metadataWriter';
import { buildAiPrompt, generateCgpJsonSchema } from '@/core/prompt/promptEngine';
import { computeHistogramFromRgba } from '@/core/engine/HistogramEngine';
import { createDefaultAdjustments, mergeAdjustments } from '@/core/cgp/defaults';
import { crc32, createZipBytes } from '@/core/storage/zipWriter';
import {
  classifyVideoCodecFamily,
  inferVideoInputProfile,
  isVideoFile,
  sniffVideoContainer,
} from '@/core/media/videoMetadata';
import { computeUniformKeyframeTimestamps, formatTimecode } from '@/core/media/videoKeyframes';

/** Builds a minimal valid Little-Endian EXIF APP1 payload with Make="Apple", Orientation=6, and GPS IFD */
function createTestExifApp1WithGps(): Uint8Array {
  const buf = new Uint8Array(180);
  const dv = new DataView(buf.buffer);
  // "Exif\0\0"
  buf.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 0);
  const tiff = 6;
  // "II" little-endian, magic 42, IFD0 offset = 8
  buf[tiff] = 0x49;
  buf[tiff + 1] = 0x49;
  dv.setUint16(tiff + 2, 42, true);
  dv.setUint32(tiff + 4, 8, true);

  // IFD0 at tiff + 8: 3 entries (Make, Orientation, GPSInfoIFDPointer)
  const ifd0 = tiff + 8;
  dv.setUint16(ifd0, 3, true);

  // Entry 0: Make (0x010F), ASCII (2), count 6 ("Apple\0"), offset = 60
  let p = ifd0 + 2;
  dv.setUint16(p, 0x010f, true);
  dv.setUint16(p + 2, 2, true);
  dv.setUint32(p + 4, 6, true);
  dv.setUint32(p + 8, 60, true);

  // Entry 1: Orientation (0x0112), SHORT (3), count 1, value = 6
  p += 12;
  dv.setUint16(p, 0x0112, true);
  dv.setUint16(p + 2, 3, true);
  dv.setUint32(p + 4, 1, true);
  dv.setUint16(p + 8, 6, true);

  // Entry 2: GPSInfoIFDPointer (0x8825), LONG (4), count 1, offset = 80
  p += 12;
  dv.setUint16(p, 0x8825, true);
  dv.setUint16(p + 2, 4, true);
  dv.setUint32(p + 4, 1, true);
  dv.setUint32(p + 8, 80, true);

  // Next IFD = 0
  dv.setUint32(p + 12, 0, true);

  // Make string at tiff + 60: "Apple\0"
  buf.set([0x41, 0x70, 0x70, 0x6c, 0x65, 0x00], tiff + 60);

  // GPS IFD at tiff + 80: 1 entry GPSLatitudeRef (0x0001) = "N\0"
  const gpsIfd = tiff + 80;
  dv.setUint16(gpsIfd, 1, true);
  dv.setUint16(gpsIfd + 2, 0x0001, true);
  dv.setUint16(gpsIfd + 4, 2, true);
  dv.setUint32(gpsIfd + 6, 2, true);
  buf[gpsIfd + 10] = 0x4e; // 'N'
  buf[gpsIfd + 11] = 0x00;
  dv.setUint32(gpsIfd + 14, 0, true);

  return buf;
}

/** Minimal syntactically valid JPEG stream: SOI + APP0 + SOS + EOI */
function createMinimalJpeg(): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x10, // APP0 len 16
    0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, // SOS
    0x00, 0xff, 0xd9, // EOI
  ]);
}

/** Minimal PNG stream with IHDR + IEND */
function createMinimalPng(): Uint8Array {
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // PNG sig
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, // IHDR len 13
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00,
    0x90, 0x77, 0x53, 0xde, // IHDR CRC
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82, // IEND
  ]);
}

describe('Binary Metadata Writer, Format Sniffing, Prompt Engine & Histogram', () => {
  it('injects EXIF + ICC into JPEG, resets Orientation to 1, preserves Make, and strips GPS', async () => {
    const exif = createTestExifApp1WithGps();
    const fakeIcc = new TextEncoder().encode('Display P3 ICC Profile Payload 1234567890');
    const baseJpeg = createMinimalJpeg();

    const patched = injectJpegMetadata(baseJpeg, {
      exifApp1: exif,
      stripGps: true,
      iccProfile: fakeIcc,
    });

    const segs = extractJpegSegments(patched);
    expect(segs.exifApp1).not.toBeNull();
    expect(segs.iccProfile).not.toBeNull();
    expect(Array.from(segs.iccProfile!)).toEqual(Array.from(fakeIcc));

    const parsed = await exifr.parse(patched, { tiff: true, gps: true, translateValues: false });
    expect(parsed.Make).toBe('Apple');
    expect(parsed.Orientation).toBe(1);
    expect(parsed.GPSLatitudeRef).toBeUndefined();
    expect(parsed.latitude).toBeUndefined();
  });

  it('injects a valid PNG iCCP chunk immediately after IHDR', async () => {
    const png = createMinimalPng();
    const icc = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const out = await injectPngIccProfile(png, icc, 'Display P3');

    // Byte 33..36 = chunk length, 37..40 = 'iCCP'
    const chunkType = String.fromCharCode(out[37], out[38], out[39], out[40]);
    expect(chunkType).toBe('iCCP');
    // Ends with IEND
    const endType = String.fromCharCode(out[out.length - 8], out[out.length - 7], out[out.length - 6], out[out.length - 5]);
    expect(endType).toBe('IEND');
  });

  it('accurately sniffs JPEG, PNG, WebP, HEIC, and RAW formats', () => {
    expect(sniffImageFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'photo.jpg', 'image/jpeg')).toBe('jpeg');
    expect(sniffImageFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]), 'a.png', '')).toBe('png');
    expect(
      sniffImageFormat(
        new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]),
        'a.webp',
        '',
      ),
    ).toBe('webp');
    expect(
      sniffImageFormat(
        new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]),
        'IMG_001.HEIC',
        '',
      ),
    ).toBe('heic');
    expect(sniffImageFormat(new Uint8Array([0x49, 0x49, 0x2a, 0x00]), 'DSC001.ARW', '')).toBe('raw');
    expect(sniffImageFormat(new Uint8Array([0x49, 0x49, 0x2a, 0x00]), 'IMG_001.DNG', '')).toBe('raw');
    // Canon CR3 magic ('ftypcrx ') even without extension
    expect(
      sniffImageFormat(
        new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x63, 0x72, 0x78, 0x20]),
        'mystery_file',
        '',
      ),
    ).toBe('raw');
    // Fujifilm RAF magic ('FUJIFILM')
    expect(
      sniffImageFormat(new TextEncoder().encode('FUJIFILMCCD-RAW 0201'), 'mystery_fuji', ''),
    ).toBe('raw');
  });

  it('builds a valid PKWARE STORE ZIP archive with CRC32 and deduplicated UTF-8 filenames', () => {
    const aBytes = new TextEncoder().encode('hello photo A');
    const bBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const zip = createZipBytes([
      { name: '海边.jpg', bytes: aBytes },
      { name: '海边.jpg', bytes: bBytes },
    ]);

    const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    // First Local File Header signature
    expect(dv.getUint32(0, true)).toBe(0x04034b50);
    expect(dv.getUint32(14, true)).toBe(crc32(aBytes));

    // EOCD at the tail (22 bytes)
    const eocdOffset = zip.length - 22;
    expect(dv.getUint32(eocdOffset, true)).toBe(0x06054b50);
    expect(dv.getUint16(eocdOffset + 8, true)).toBe(2); // 2 entries
    expect(dv.getUint16(eocdOffset + 10, true)).toBe(2);

    // Central Directory starts with 0x02014b50 and contains deduplicated second filename '海边_2.jpg'
    const cdOffset = dv.getUint32(eocdOffset + 16, true);
    expect(dv.getUint32(cdOffset, true)).toBe(0x02014b50);
    const decodedText = new TextDecoder().decode(zip.slice(cdOffset, eocdOffset));
    expect(decodedText).toContain('海边.jpg');
    expect(decodedText).toContain('海边_2.jpg');
  });

  it('builds strictly capability-aligned AI prompts for all 4 modes and generates CGP JSON Schema', () => {
    const pSmart = buildAiPrompt({
      mode: 'smart_recommend',
      sourceContext: {
        width: 4032,
        height: 3024,
        color_space: 'display-p3',
        camera_make: 'Apple',
        camera_model: 'iPhone 16 Pro',
        has_hdr_gain_map: true,
      },
    });
    expect(pSmart).toContain('luma-v4-optical');
    expect(pSmart).toContain('display-p3');
    expect(pSmart).toContain('HDR Gain Map');
    // Phase 2 spatial convolution filters, Phase 3 input_profile & LUMA Stage L1 optical controls
    expect(pSmart).toContain('clarity');
    expect(pSmart).toContain('texture');
    expect(pSmart).toContain('dehaze');
    expect(pSmart).toContain('denoise');
    expect(pSmart).toContain('filmic_shoulder');
    expect(pSmart).toContain('bloom');
    expect(pSmart).toContain('anti_oversharpen');
    expect(pSmart).toContain('input_profile');

    const pVideo = buildAiPrompt({
      mode: 'smart_recommend',
      crossShotConsistency: true,
      sourceContext: {
        media_type: 'video',
        width: 3840,
        height: 2160,
        duration_sec: 18.5,
        fps: 29.97,
        video_codec: 'hvc1.1.6.L150.90',
        audio_codec: 'mp4a.40.2',
        input_profile: 'apple_log',
        keyframe_count: 6,
      },
    });
    expect(pVideo).toContain('Contact Sheet');
    expect(pVideo).toContain('apple_log');
    expect(pVideo).toContain('跨镜头一致性优先');

    const pCustom = buildAiPrompt({ mode: 'custom_style', styleRequest: '港风胶片夜景' });
    expect(pCustom).toContain('港风胶片夜景');

    const pRef = buildAiPrompt({ mode: 'reference_match' });
    expect(pRef).toContain('图 2（风格参考图）');

    const adj = mergeAdjustments(createDefaultAdjustments(), { light: { exposure_ev: 0.4 } });
    const pRefine = buildAiPrompt({
      mode: 'iterative_refine',
      refineRequest: '天空太蓝了',
      currentAdjustments: adj,
    });
    expect(pRefine).toContain('天空太蓝了');
    expect(pRefine).toContain('"exposure_ev": 0.4');

    const schema = generateCgpJsonSchema();
    expect(schema.$schema).toContain('2020-12');
    expect(schema.title).toContain('CGP');
  });

  it('computes accurate RGB + Luma histograms and clipping ratios', () => {
    // 4 pixels: pure black, pure white, mid-gray, red
    const rgba = new Uint8ClampedArray([
      0, 0, 0, 255,
      255, 255, 255, 255,
      128, 128, 128, 255,
      255, 0, 0, 255,
    ]);
    const h = computeHistogramFromRgba(rgba, 4);
    expect(h.totalPixels).toBe(4);
    expect(h.shadowClippedRatio).toBeCloseTo(0.25, 4);
    expect(h.highlightClippedRatio).toBeCloseTo(0.5, 4); // white + pure red (r=255)
    expect(h.red[255]).toBe(2);
    expect(h.luma[128]).toBe(1);
  });

  it('sniffs video containers, classifies codecs, infers Log/HDR profiles, and computes keyframe timestamps', () => {
    expect(isVideoFile('clip.MP4')).toBe(true);
    expect(isVideoFile('IMG_001.MOV')).toBe(true);
    expect(isVideoFile('photo.DNG')).toBe(false);

    // QuickTime MOV magic: ftypqt
    expect(
      sniffVideoContainer(
        new Uint8Array([0, 0, 0, 20, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20]),
        'unknown',
        '',
      ),
    ).toBe('mov');
    // MP4 magic: ftypisom
    expect(
      sniffVideoContainer(
        new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]),
        'unknown',
        '',
      ),
    ).toBe('mp4');
    // WebM EBML magic
    expect(sniffVideoContainer(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]), 'x', '')).toBe('webm');

    expect(classifyVideoCodecFamily('avc1.640028')).toBe('h264');
    expect(classifyVideoCodecFamily('hvc1.1.6.L120.90')).toBe('hevc');
    expect(classifyVideoCodecFamily('apcn')).toBe('prores');

    expect(
      inferVideoInputProfile({ fileName: 'clip.mp4', transferCharacteristics: 18, colorPrimaries: 9 }),
    ).toBe('hlg');
    expect(
      inferVideoInputProfile({ fileName: 'clip.mp4', transferCharacteristics: 16, colorPrimaries: 9 }),
    ).toBe('pq');
    expect(
      inferVideoInputProfile({ fileName: 'DJI_0012_DLogM.MP4', transferCharacteristics: 1, colorPrimaries: 1 }),
    ).toBe('d_log_m');
    expect(
      inferVideoInputProfile({ fileName: 'iPhone_AppleLog_01.MOV', transferCharacteristics: null, colorPrimaries: null }),
    ).toBe('apple_log');

    const ts4 = computeUniformKeyframeTimestamps(10, 4);
    expect(ts4).toHaveLength(4);
    expect(ts4[0]).toBeCloseTo(0.6, 2);
    expect(ts4[3]).toBeCloseTo(9.4, 2);
    expect(formatTimecode(65.4)).toBe('01:05.4');
  });
});
