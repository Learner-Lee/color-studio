import {
  linearDisplayP3ToSrgb,
  linearSrgbToOklab,
  softGamutCompressLinear,
  srgbToLinear,
} from '../color/colorMath';
import { computeHistogramFromRgba } from '../engine/HistogramEngine';

/**
 * Diverse human skin tone benchmark patches (Monk Skin Tone Scale MST-1 .. MST-10, sRGB 0..255).
 * Used to objectively test that grading algorithms preserve authentic skin-tone diversity without
 * shifting hues toward green/yellow/orange or collapsing tones into one artificial shade.
 */
export const MONK_SKIN_TONE_PATCHES_SRGB: ReadonlyArray<readonly [number, number, number]> = [
  [246, 237, 228], // MST-1
  [243, 231, 219], // MST-2
  [247, 234, 208], // MST-3
  [234, 218, 186], // MST-4
  [215, 189, 150], // MST-5
  [160, 126, 86], // MST-6
  [130, 92, 67], // MST-7
  [96, 65, 52], // MST-8
  [58, 49, 42], // MST-9
  [41, 36, 32], // MST-10
];

export interface ImageQualityMetrics {
  width: number;
  height: number;
  highlightClippedRatio: number;
  shadowClippedRatio: number;
  deltaHighlightClip: number;
  deltaShadowClip: number;
  meanLuma: number;
  lumaStdDev: number;
  haloEnergy: number;
  bandingScore: number;
}

export interface BufferComparisonMetrics {
  meanAbsDiff: number;
  maxAbsDiff: number;
  psnrDb: number;
}

export interface SkinToneStabilityReport {
  maxHueDriftDeg: number;
  meanHueDriftDeg: number;
  maxChromaDelta: number;
}

export interface GamutHuePreservationReport {
  softMaxHueDriftDeg: number;
  hardClipMaxHueDriftDeg: number;
}

function luma01(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function angularDiffDeg(aDeg: number, bDeg: number): number {
  let d = Math.abs(aDeg - bDeg) % 360;
  if (d > 180) d = 360 - d;
  return d;
}

/**
 * Evaluates objective image quality metrics on an RGBA pixel buffer:
 * clipping ratios (and deltas vs original), dynamic tonal spread, high-contrast edge halo energy,
 * and smooth gradient banding score.
 */
export function evaluateImageQualityMetrics(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  baselineRgba?: Uint8Array | Uint8ClampedArray | null,
): ImageQualityMetrics {
  const total = Math.max(1, width * height);
  const hist = computeHistogramFromRgba(rgba, total);
  const baseHist = baselineRgba ? computeHistogramFromRgba(baselineRgba, total) : null;

  const lumaGrid = new Float32Array(total);
  let sumY = 0;
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    const y = luma01(rgba[o], rgba[o + 1], rgba[o + 2]);
    lumaGrid[i] = y;
    sumY += y;
  }
  const meanLuma = sumY / total;

  let sumSq = 0;
  for (let i = 0; i < total; i++) {
    const d = lumaGrid[i] - meanLuma;
    sumSq += d * d;
  }
  const lumaStdDev = Math.sqrt(sumSq / total);

  // Measure high-contrast edge overshoot / sharpening halo energy (squared Laplacian energy normalized by image area)
  let haloEnergySq = 0;
  // Measure banding on smooth regions (adjacent step jumps >= 4/255 surrounded by near-flat plateaus)
  let smoothPairs = 0;
  let bandingJumps = 0;

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      const c = lumaGrid[idx];
      const l = lumaGrid[idx - 1];
      const r = lumaGrid[idx + 1];
      const u = lumaGrid[idx - width];
      const d = lumaGrid[idx + width];

      const grad = Math.abs(r - l) + Math.abs(d - u);
      const lap = Math.abs(4 * c - (l + r + u + d));
      if (grad > 0.08) {
        haloEnergySq += lap * lap;
      }

      // Smooth-region banding detector (horizontal)
      if (x >= 2 && x < width - 2) {
        const stepPrev = Math.abs(c - l);
        const stepCurr = Math.abs(r - c);
        const stepNext = Math.abs(lumaGrid[idx + 2] - r);
        if (stepPrev < 0.025 && stepNext < 0.025) {
          smoothPairs++;
          if (stepCurr >= 4 / 255 && stepPrev <= 0.5 / 255 && stepNext <= 0.5 / 255) {
            bandingJumps++;
          }
        }
      }
    }
  }

  return {
    width,
    height,
    highlightClippedRatio: hist.highlightClippedRatio,
    shadowClippedRatio: hist.shadowClippedRatio,
    deltaHighlightClip: baseHist ? hist.highlightClippedRatio - baseHist.highlightClippedRatio : 0,
    deltaShadowClip: baseHist ? hist.shadowClippedRatio - baseHist.shadowClippedRatio : 0,
    meanLuma,
    lumaStdDev,
    haloEnergy: Math.sqrt(haloEnergySq / total),
    bandingScore: smoothPairs > 0 ? bandingJumps / smoothPairs : 0,
  };
}

/**
 * Compares two equal-length RGBA buffers (e.g. Preview vs Tiled Export, or WebGPU vs WebGL2).
 */
export function compareImageBuffers(
  a: Uint8Array | Uint8ClampedArray,
  b: Uint8Array | Uint8ClampedArray,
): BufferComparisonMetrics {
  const len = Math.min(a.length, b.length);
  if (len === 0) return { meanAbsDiff: 0, maxAbsDiff: 0, psnrDb: Infinity };

  let sumAbs = 0;
  let sumSq = 0;
  let maxAbs = 0;
  let rgbCount = 0;

  for (let i = 0; i < len; i += 4) {
    for (let c = 0; c < 3; c++) {
      const diff = Math.abs(a[i + c] - b[i + c]);
      sumAbs += diff;
      sumSq += diff * diff;
      if (diff > maxAbs) maxAbs = diff;
      rgbCount++;
    }
  }

  const mse = sumSq / Math.max(1, rgbCount);
  const psnrDb = mse <= 1e-12 ? Infinity : 10 * Math.log10((255 * 255) / mse);
  return {
    meanAbsDiff: sumAbs / Math.max(1, rgbCount),
    maxAbsDiff: maxAbs,
    psnrDb,
  };
}

/**
 * Measures OKLab hue-angle drift & chroma stability across diverse skin-tone patches.
 */
export function measureSkinToneStability(
  originalPatches: ReadonlyArray<readonly [number, number, number]>,
  gradedPatches: ReadonlyArray<readonly [number, number, number]>,
): SkinToneStabilityReport {
  const count = Math.min(originalPatches.length, gradedPatches.length);
  if (count === 0) {
    return { maxHueDriftDeg: 0, meanHueDriftDeg: 0, maxChromaDelta: 0 };
  }

  let maxHueDriftDeg = 0;
  let sumHueDrift = 0;
  let maxChromaDelta = 0;

  for (let i = 0; i < count; i++) {
    const [or, og, ob] = originalPatches[i];
    const [gr, gg, gb] = gradedPatches[i];
    const [, oa, obLab] = linearSrgbToOklab(
      srgbToLinear(or / 255),
      srgbToLinear(og / 255),
      srgbToLinear(ob / 255),
    );
    const [, ga, gbLab] = linearSrgbToOklab(
      srgbToLinear(gr / 255),
      srgbToLinear(gg / 255),
      srgbToLinear(gb / 255),
    );

    const oHue = (Math.atan2(obLab, oa) * 180) / Math.PI;
    const gHue = (Math.atan2(gbLab, ga) * 180) / Math.PI;
    const dHue = angularDiffDeg(oHue, gHue);
    const dChroma = Math.abs(Math.hypot(ga, gbLab) - Math.hypot(oa, obLab));

    sumHueDrift += dHue;
    if (dHue > maxHueDriftDeg) maxHueDriftDeg = dHue;
    if (dChroma > maxChromaDelta) maxChromaDelta = dChroma;
  }

  return {
    maxHueDriftDeg,
    meanHueDriftDeg: sumHueDrift / count,
    maxChromaDelta,
  };
}

/**
 * Compares OKLab hue drift when mapping wide-gamut Display P3 colors into sRGB using
 * perceptual soft gamut compression vs naive per-channel clamp(0, 1).
 */
export function measureGamutHuePreservation(
  p3LinearSamples: ReadonlyArray<readonly [number, number, number]>,
): GamutHuePreservationReport {
  let softMaxHueDriftDeg = 0;
  let hardClipMaxHueDriftDeg = 0;

  for (const [pr, pg, pb] of p3LinearSamples) {
    const [sr, sg, sb] = linearDisplayP3ToSrgb(pr, pg, pb);
    // Reference true perceptual OKLab hue from unclipped wide-gamut tristimulus
    const [, refA, refB] = linearSrgbToOklab(sr, sg, sb);
    const refHue = (Math.atan2(refB, refA) * 180) / Math.PI;

    const [cr, cg, cb] = softGamutCompressLinear(sr, sg, sb);
    const [, softA, softB] = linearSrgbToOklab(cr, cg, cb);
    const softHue = (Math.atan2(softB, softA) * 180) / Math.PI;

    const hr = Math.max(0, Math.min(1, sr));
    const hg = Math.max(0, Math.min(1, sg));
    const hb = Math.max(0, Math.min(1, sb));
    const [, hardA, hardB] = linearSrgbToOklab(hr, hg, hb);
    const hardHue = (Math.atan2(hardB, hardA) * 180) / Math.PI;

    softMaxHueDriftDeg = Math.max(softMaxHueDriftDeg, angularDiffDeg(refHue, softHue));
    hardClipMaxHueDriftDeg = Math.max(hardClipMaxHueDriftDeg, angularDiffDeg(refHue, hardHue));
  }

  return { softMaxHueDriftDeg, hardClipMaxHueDriftDeg };
}
