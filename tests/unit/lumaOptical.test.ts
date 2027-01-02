import { describe, expect, it } from 'vitest';
import {
  applyFilmicShoulderLinear,
  applyShadowToePerceptual,
  softGamutCompressLinear,
} from '@/core/color/colorMath';
import {
  createDefaultAdjustments,
  isIdentityAdjustments,
  toSparseAdjustments,
} from '@/core/cgp/defaults';
import { parseCgpText } from '@/core/cgp/parser';
import { decodeRecipeFromHash, encodeRecipeToHash } from '@/core/cgp/shareCodec';
import {
  compareImageBuffers,
  evaluateImageQualityMetrics,
  measureGamutHuePreservation,
  measureSkinToneStability,
  MONK_SKIN_TONE_PATCHES_SRGB,
} from '@/core/quality/imageQualityMetrics';

describe('LUMA Stage L1 — Optical Tone, Soft Gamut Compression, CGP v2.0 & Quality Metrics', () => {
  it('preserves exact identity for in-gamut linear colors and prevents hue twist on wide-gamut Display P3 primaries', () => {
    // Exact identity for all in-gamut sRGB colors
    expect(softGamutCompressLinear(0.5, 0.3, 0.7)).toEqual([0.5, 0.3, 0.7]);
    expect(softGamutCompressLinear(0, 0, 0)).toEqual([0, 0, 0]);
    expect(softGamutCompressLinear(1, 1, 1)).toEqual([1, 1, 1]);

    // Vivid out-of-sRGB Display P3 colors (vivid orange-red, vivid emerald green, vivid P3 rose)
    const p3Samples: Array<[number, number, number]> = [
      [0.95, 0.28, 0.02],
      [0.12, 0.92, 0.10],
      [0.98, 0.10, 0.35],
      [0.04, 0.85, 0.92],
    ];
    const gamutReport = measureGamutHuePreservation(p3Samples);
    // Perceptual soft gamut compression must maintain drastically lower OKLab hue drift than naive clamp(0,1)!
    expect(gamutReport.softMaxHueDriftDeg).toBeLessThan(gamutReport.hardClipMaxHueDriftDeg);
    expect(gamutReport.softMaxHueDriftDeg).toBeLessThan(5.0);
  });

  it('applies smooth Filmic Shoulder Roll-off (anchored at 18% gray) and Shadow Toe anchoring cleanly', () => {
    // 1) Filmic shoulder at 0 -> exact identity
    expect(applyFilmicShoulderLinear(0.85, 0.65, 0.4, 0)).toEqual([0.85, 0.65, 0.4]);
    // Mid-gray (0.18) below knee (0.28) stays untouched
    expect(applyFilmicShoulderLinear(0.18, 0.18, 0.18, 1.0)).toEqual([0.18, 0.18, 0.18]);

    // Bright highlight (1.6, 1.1, 0.6) rolls off smoothly below 1.0 and reduces chroma harshness
    const [fr, fg, fb] = applyFilmicShoulderLinear(1.6, 1.1, 0.6, 0.8);
    expect(fr).toBeLessThan(1.0);
    expect(fr).toBeGreaterThan(fg);
    expect(fg).toBeGreaterThan(fb);
    // Relative chroma spread shrinks in highlights (natural film highlight desaturation)
    const origSpread = (1.6 - 0.6) / 1.6;
    const filmicSpread = (fr - fb) / Math.max(1e-5, fr);
    expect(filmicSpread).toBeLessThan(origSpread);

    // 2) Shadow Toe deepens flat Smart HDR shadows (yPer = 0.18) while leaving 0 and midtones (>=0.45) anchored
    expect(applyShadowToePerceptual(0, 1.0)).toBe(0);
    expect(applyShadowToePerceptual(0.5, 1.0)).toBe(0.5);
    const deepened = applyShadowToePerceptual(0.18, 0.8);
    expect(deepened).toBeLessThan(0.18);
    expect(deepened).toBeGreaterThan(0.1);
  });

  it('parses CGP v2.0 optical tone & detail aliases and round-trips through sparse & URL hash codecs', () => {
    const raw = JSON.stringify({
      schema_version: '2.0.0',
      recommendations: [
        {
          id: 'luma_filmic_test',
          name: 'LUMA 光学胶片测试',
          recommended: true,
          adjustments: {
            light: { local_contrast: 22 }, // alias -> tone.local_contrast
            tone: {
              highlight_rolloff: 45, // alias -> filmic_shoulder
              shadow_depth: 30, // alias -> shadow_toe
            },
            details: {
              halation: 18, // alias -> bloom
              soften_oversharpen: 25, // alias -> anti_oversharpen
              color_nr: 20, // alias -> color_denoise
            },
          },
        },
      ],
    });

    const parsed = parseCgpText(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const adj = parsed.document.recommendations[0].adjustments;
    expect(isIdentityAdjustments(adj)).toBe(false);
    expect(adj.tone.filmic_shoulder).toBe(45);
    expect(adj.tone.shadow_toe).toBe(30);
    expect(adj.tone.local_contrast).toBe(22);
    expect(adj.details.bloom).toBe(18);
    expect(adj.details.anti_oversharpen).toBe(25);
    expect(adj.details.color_denoise).toBe(20);

    const sparse = toSparseAdjustments(adj);
    expect(sparse.tone).toEqual({ filmic_shoulder: 45, shadow_toe: 30, local_contrast: 22 });
    expect(sparse.details?.bloom).toBe(18);
    expect(sparse.details?.anti_oversharpen).toBe(25);
    expect(sparse.details?.color_denoise).toBe(20);

    const hash = encodeRecipeToHash(adj, 'LUMA Optical');
    const restored = decodeRecipeFromHash(hash);
    expect(restored?.adjustments.tone.filmic_shoulder).toBe(45);
    expect(restored?.adjustments.details.bloom).toBe(18);
    expect(restored?.adjustments.details.anti_oversharpen).toBe(25);

    // Default remains exact identity
    expect(isIdentityAdjustments(createDefaultAdjustments())).toBe(true);
  });

  it('computes objective image quality metrics (halo energy, banding, clipping delta, Monk skin stability, PSNR)', () => {
    const w = 64;
    const h = 64;
    const smooth = new Uint8ClampedArray(w * h * 4);
    const ringed = new Uint8ClampedArray(w * h * 4);

    // Build a clean step edge vs an oversharpened dark/bright halo step edge
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const base = x < 32 ? 70 : 180;
        let rVal = base;
        if (x === 31) rVal = 35; // artificial dark sharpening halo
        if (x === 32) rVal = 225; // artificial bright sharpening halo

        smooth[i] = base;
        smooth[i + 1] = base;
        smooth[i + 2] = base;
        smooth[i + 3] = 255;

        ringed[i] = rVal;
        ringed[i + 1] = rVal;
        ringed[i + 2] = rVal;
        ringed[i + 3] = 255;
      }
    }

    const mSmooth = evaluateImageQualityMetrics(smooth, w, h);
    const mRinged = evaluateImageQualityMetrics(ringed, w, h, smooth);
    expect(mRinged.haloEnergy).toBeGreaterThan(mSmooth.haloEnergy * 1.4);

    const identicalCmp = compareImageBuffers(smooth, smooth);
    expect(identicalCmp.maxAbsDiff).toBe(0);
    expect(identicalCmp.psnrDb).toBe(Infinity);

    // Monk Skin Tone Scale stability check: identical patches -> 0° hue drift
    const skinId = measureSkinToneStability(
      MONK_SKIN_TONE_PATCHES_SRGB,
      MONK_SKIN_TONE_PATCHES_SRGB,
    );
    expect(skinId.maxHueDriftDeg).toBe(0);
    expect(skinId.maxChromaDelta).toBe(0);
  });
});
