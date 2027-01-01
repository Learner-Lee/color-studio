import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  adobeRgbToLinear,
  computeStraightenScale,
  computeTransformedDimensions,
  computeWhiteBalanceFromSample,
  fitCropToAspectRatio,
  isOutOfUnitGamut,
  linearAdobeRgbToSrgb,
  linearDisplayP3ToSrgb,
  linearSrgbToAdobeRgb,
  linearSrgbToDisplayP3,
  linearSrgbToOklab,
  linearToAdobeRgb,
  linearToSrgb,
  oklabToLinearSrgb,
  srgbToLinear,
} from '@/core/color/colorMath';
import { encodePng16Bit } from '@/core/color/png16Encoder';
import {
  appleLogToLinear,
  applyInputProfileIdtCpu,
  cLog3ToLinear,
  dLogMToLinear,
  hlgToLinear,
  linearCinemaGamutToRec709,
  linearRec2020ToRec709,
  linearSGamut3CineToRec709,
  pqToLinearSdrRef,
  rec709ToLinear,
  sLog3ToLinear,
} from '@/core/color/logProfiles';
import { buildCurveLutRGBA32F, evaluateMonotoneCurve } from '@/core/color/spline';
import { parseCubeLut, sampleLut3DTetrahedral } from '@/core/color/cubeLut';
import { createDefaultCurves, createDefaultTransform } from '@/core/cgp/defaults';

describe('Color Science Math & Transform Geometry', () => {
  it('sRGB <-> Linear round-trips accurately across full [0, 1] domain', () => {
    for (let i = 0; i <= 100; i++) {
      const v = i / 100;
      const lin = srgbToLinear(v);
      const back = linearToSrgb(lin);
      expect(back).toBeCloseTo(v, 6);
    }
    expect(srgbToLinear(0)).toBe(0);
    expect(srgbToLinear(1)).toBeCloseTo(1, 6);
  });

  it('Linear sRGB <-> OKLab round-trips accurately for grays, primaries, and skin tones', () => {
    const samples: Array<[number, number, number]> = [
      [0, 0, 0],
      [0.5, 0.5, 0.5],
      [1, 1, 1],
      [0.85, 0.15, 0.12],
      [0.12, 0.72, 0.25],
      [0.10, 0.30, 0.88],
      [0.72, 0.43, 0.31], // skin tone
    ];
    for (const [r, g, b] of samples) {
      const [L, a, lb] = linearSrgbToOklab(r, g, b);
      const [r2, g2, b2] = oklabToLinearSrgb(L, a, lb);
      expect(r2).toBeCloseTo(r, 5);
      expect(g2).toBeCloseTo(g, 5);
      expect(b2).toBeCloseTo(b, 5);
    }
  });

  it('Display P3 <-> sRGB linear matrix transforms are exact inverses', () => {
    const [pr, pg, pb] = linearSrgbToDisplayP3(0.7, 0.35, 0.2);
    const [sr, sg, sb] = linearDisplayP3ToSrgb(pr, pg, pb);
    expect(sr).toBeCloseTo(0.7, 5);
    expect(sg).toBeCloseTo(0.35, 5);
    expect(sb).toBeCloseTo(0.2, 5);
  });

  it('Adobe RGB (1998) gamma 563/256 EOTF/OETF, D65 matrix transforms, and out-of-gamut detection are accurate', () => {
    for (let i = 0; i <= 100; i++) {
      const v = i / 100;
      const lin = adobeRgbToLinear(v);
      const back = linearToAdobeRgb(lin);
      expect(back).toBeCloseTo(v, 6);
    }
    expect(adobeRgbToLinear(0)).toBe(0);
    expect(adobeRgbToLinear(1)).toBeCloseTo(1, 6);

    const [ar, ag, ab] = linearSrgbToAdobeRgb(0.65, 0.42, 0.18);
    const [sr, sg, sb] = linearAdobeRgbToSrgb(ar, ag, ab);
    expect(sr).toBeCloseTo(0.65, 5);
    expect(sg).toBeCloseTo(0.42, 5);
    expect(sb).toBeCloseTo(0.18, 5);

    // Pure Adobe RGB green (0, 1, 0) exceeds sRGB gamut (negative R in linear sRGB)
    const [gSrgbR, gSrgbG, gSrgbB] = linearAdobeRgbToSrgb(0, 1, 0);
    expect(isOutOfUnitGamut(gSrgbR, gSrgbG, gSrgbB)).toBe(true);
    expect(isOutOfUnitGamut(0.5, 0.5, 0.5)).toBe(false);
  });

  it('encodes valid lossless 16-bit-per-channel RGB PNG with IHDR bitDepth=16, IDAT, optional iCCP, and IEND', async () => {
    // 2x2 RGBA32F pixels: red, green, blue, mid-gray
    const rgbaFloat = new Float32Array([
      1.0, 0.0, 0.0, 1.0,
      0.0, 1.0, 0.0, 1.0,
      0.0, 0.0, 1.0, 1.0,
      0.5, 0.5, 0.5, 1.0,
    ]);
    const fakeIcc = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04, 0x05]);
    const pngBytes = await encodePng16Bit(rgbaFloat, 2, 2, {
      iccProfile: fakeIcc,
      iccProfileName: 'Adobe RGB (1998)',
    });

    // PNG magic signature
    expect(Array.from(pngBytes.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    // Walk chunks to verify IHDR (bitDepth=16, colorType=2), iCCP, IDAT, IEND
    const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
    let pos = 8;
    const chunkTypes: string[] = [];
    let ihdrWidth = 0;
    let ihdrHeight = 0;
    let ihdrBitDepth = 0;
    let ihdrColorType = 0;

    while (pos < pngBytes.length) {
      const len = view.getUint32(pos, false);
      const type = String.fromCharCode(
        pngBytes[pos + 4],
        pngBytes[pos + 5],
        pngBytes[pos + 6],
        pngBytes[pos + 7],
      );
      chunkTypes.push(type);
      if (type === 'IHDR') {
        ihdrWidth = view.getUint32(pos + 8, false);
        ihdrHeight = view.getUint32(pos + 12, false);
        ihdrBitDepth = pngBytes[pos + 16];
        ihdrColorType = pngBytes[pos + 17];
      }
      pos += 12 + len;
    }

    expect(ihdrWidth).toBe(2);
    expect(ihdrHeight).toBe(2);
    expect(ihdrBitDepth).toBe(16);
    expect(ihdrColorType).toBe(2); // Truecolor RGB
    expect(chunkTypes[0]).toBe('IHDR');
    expect(chunkTypes).toContain('iCCP');
    expect(chunkTypes).toContain('IDAT');
    expect(chunkTypes[chunkTypes.length - 1]).toBe('IEND');
  });

  it('computes neutral white balance correction from sampled pixels', () => {
    expect(computeWhiteBalanceFromSample(0.5, 0.5, 0.5)).toEqual({ temperature: 0, tint: 0 });
    // Bluish cast should push temperature positive (warmer)
    const coolSample = computeWhiteBalanceFromSample(0.45, 0.52, 0.65);
    expect(coolSample.temperature).toBeGreaterThan(10);
    // Greenish cast should push tint positive (magenta)
    const greenSample = computeWhiteBalanceFromSample(0.45, 0.62, 0.45);
    expect(greenSample.tint).toBeGreaterThan(10);
  });

  it('Fritsch-Carlson monotone cubic spline preserves exact identity and prevents overshoot', () => {
    const defCurves = createDefaultCurves();
    const lut = buildCurveLutRGBA32F(defCurves, 256);
    for (let i = 0; i < 256; i++) {
      const expected = i / 255;
      expect(lut[i * 4]).toBeCloseTo(expected, 6);
      expect(lut[i * 4 + 1]).toBeCloseTo(expected, 6);
      expect(lut[i * 4 + 2]).toBeCloseTo(expected, 6);
      expect(lut[i * 4 + 3]).toBeCloseTo(expected, 6);
    }

    // Steep monotonic step: must never overshoot outside [0.1, 0.9] in [0.4, 0.5] and must remain non-decreasing
    const steep: Array<[number, number]> = [
      [0, 0],
      [0.4, 0.1],
      [0.5, 0.9],
      [1, 1],
    ];
    let prev = -1;
    for (let i = 0; i <= 200; i++) {
      const x = i / 200;
      const y = evaluateMonotoneCurve(steep, x);
      expect(y).toBeGreaterThanOrEqual(prev - 1e-6);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(1);
      prev = y;
    }
    expect(evaluateMonotoneCurve(steep, 0.4)).toBeCloseTo(0.1, 6);
    expect(evaluateMonotoneCurve(steep, 0.5)).toBeCloseTo(0.9, 6);
  });

  it('parses built-in .cube 3D LUTs and performs exact tetrahedral interpolation', () => {
    // Build a 5x5x5 identity .cube LUT and test all 6 tetrahedral simplexes
    const size = 5;
    const lines = ['TITLE "Identity 5"', `LUT_3D_SIZE ${size}`];
    for (let b = 0; b < size; b++) {
      for (let g = 0; g < size; g++) {
        for (let r = 0; r < size; r++) {
          lines.push(`${r / (size - 1)} ${g / (size - 1)} ${b / (size - 1)}`);
        }
      }
    }
    const idLut = parseCubeLut(lines.join('\n'), 'id5');
    const simplexTests: Array<[number, number, number]> = [
      [0.82, 0.43, 0.12], // r >= g >= b
      [0.82, 0.12, 0.43], // r >= b > g
      [0.43, 0.12, 0.82], // b > r >= g
      [0.12, 0.43, 0.82], // b >= g > r
      [0.12, 0.82, 0.43], // g > b >= r
      [0.43, 0.82, 0.12], // g > r > b
    ];
    for (const [r, g, b] of simplexTests) {
      const [ro, go, bo] = sampleLut3DTetrahedral(idLut, r, g, b);
      expect(ro).toBeCloseTo(r, 5);
      expect(go).toBeCloseTo(g, 5);
      expect(bo).toBeCloseTo(b, 5);
    }

    // Verify all 4 built-in .cube files in public/luts parse cleanly
    const lutsDir = path.resolve(process.cwd(), 'public/luts');
    for (const file of fs.readdirSync(lutsDir)) {
      if (!file.endsWith('.cube')) continue;
      const text = fs.readFileSync(path.join(lutsDir, file), 'utf8');
      const parsed = parseCubeLut(text, file);
      expect(parsed.size).toBe(17);
      expect(parsed.data.length).toBe(17 * 17 * 17 * 4);
    }

    // Invalid LUT rejection
    expect(() => parseCubeLut('LUT_1D_SIZE 32\n0 0 0', 'bad1d')).toThrow();
    expect(() => parseCubeLut('LUT_3D_SIZE 2\n0 0 0', 'short')).toThrow();
  });

  it('computes non-destructive transform dimensions, aspect crops, and black-corner-free straighten scale', () => {
    expect(computeStraightenScale(0, 1.5)).toBe(1);
    const scale15 = computeStraightenScale(15, 1.5);
    expect(scale15).toBeGreaterThan(1.3);

    // Verify all 4 corners remain inside [-0.5, 0.5] after inverse straighten mapping
    const aspect = 1.5;
    const rad = (15 * Math.PI) / 180;
    const cs = Math.cos(-rad);
    const sn = Math.sin(-rad);
    for (const [u, v] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ]) {
      const cx = (u - 0.5) * aspect;
      const cy = v - 0.5;
      const rx = (cx * cs - cy * sn) / scale15 / aspect + 0.5;
      const ry = (cx * sn + cy * cs) / scale15 + 0.5;
      expect(rx).toBeGreaterThanOrEqual(-1e-6);
      expect(rx).toBeLessThanOrEqual(1 + 1e-6);
      expect(ry).toBeGreaterThanOrEqual(-1e-6);
      expect(ry).toBeLessThanOrEqual(1 + 1e-6);
    }

    const t = createDefaultTransform();
    t.rotate_deg = 90;
    t.crop = fitCropToAspectRatio(800, 1200, '1:1');
    const dims = computeTransformedDimensions(1200, 800, t);
    expect(dims.rotatedWidth).toBe(800);
    expect(dims.rotatedHeight).toBe(1200);
    expect(dims.outputWidth).toBe(800);
    expect(dims.outputHeight).toBe(800);
  });

  it('camera Log & HDR IDT curves accurately invert 18% middle gray and preserve D65 neutral white balance', () => {
    // All D65 gamut matrices must preserve neutral gray identically (row sum = 1.0)
    for (const fn of [linearRec2020ToRec709, linearSGamut3CineToRec709, linearCinemaGamutToRec709]) {
      const [r, g, b] = fn(0.18, 0.18, 0.18);
      expect(r).toBeCloseTo(0.18, 5);
      expect(g).toBeCloseTo(0.18, 5);
      expect(b).toBeCloseTo(0.18, 5);
    }

    // Exact published 18% linear reflection middle-gray inversions
    expect(appleLogToLinear(0.488272)).toBeCloseTo(0.18, 3);
    expect(sLog3ToLinear(420 / 1023)).toBeCloseTo(0.18, 4);
    expect(cLog3ToLinear(0.331228)).toBeCloseTo(0.18, 3);
    expect(dLogMToLinear(0.398765)).toBeCloseTo(0.18, 3);

    // Rec.709, HLG, and PQ monotonicity & endpoints
    expect(rec709ToLinear(0)).toBe(0);
    expect(rec709ToLinear(1)).toBeCloseTo(1, 5);
    expect(hlgToLinear(0)).toBe(0);
    expect(hlgToLinear(0.5)).toBeCloseTo(1 / 12, 4);
    expect(hlgToLinear(1)).toBeCloseTo(1, 4);
    expect(pqToLinearSdrRef(0)).toBe(0);
    expect(pqToLinearSdrRef(0.58)).toBeGreaterThan(0.8); // ~203 nits diffuse white around PQ 0.58

    // Full CPU IDT pipeline outputs valid bounded neutral [0, 1] linear values for all 7 video profiles
    for (const profile of ['rec709', 'apple_log', 's_log3', 'c_log3', 'd_log_m', 'hlg', 'pq'] as const) {
      const [lo] = applyInputProfileIdtCpu(0.2, 0.2, 0.2, profile);
      const [midR, midG, midB] = applyInputProfileIdtCpu(0.5, 0.5, 0.5, profile);
      const [hi] = applyInputProfileIdtCpu(0.85, 0.85, 0.85, profile);
      expect(lo).toBeGreaterThanOrEqual(0);
      expect(hi).toBeLessThanOrEqual(1);
      expect(hi).toBeGreaterThan(midR);
      expect(midR).toBeGreaterThan(lo);
      // Neutral gray input must stay neutral gray through every gamut matrix + tone mapper
      expect(midR).toBeCloseTo(midG, 4);
      expect(midG).toBeCloseTo(midB, 4);
    }
  });
});
