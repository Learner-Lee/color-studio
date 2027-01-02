import { AspectRatioPreset, CropRect, TransformAdjustments } from '../cgp/types';

/** Exact IEC 61966-2-1 sRGB EOTF (sRGB -> Linear) */
export function srgbToLinear(c: number): number {
  if (c <= 0.04045) return c / 12.92;
  return Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Exact IEC 61966-2-1 sRGB OETF (Linear -> sRGB) */
export function linearToSrgb(c: number): number {
  const clamped = Math.max(0, c);
  if (clamped <= 0.0031308) return clamped * 12.92;
  return 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
}

/** Björn Ottosson Linear sRGB -> OKLab */
export function linearSrgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(Math.max(0, l));
  const m_ = Math.cbrt(Math.max(0, m));
  const s_ = Math.cbrt(Math.max(0, s));

  return [
    0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
  ];
}

/** Björn Ottosson OKLab -> Linear sRGB */
export function oklabToLinearSrgb(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** Display P3 Linear <-> sRGB Linear (D65 exact primary transform matrices) */
export function linearSrgbToDisplayP3(r: number, g: number, b: number): [number, number, number] {
  return [
    0.8224619687 * r + 0.1775380313 * g + 0.0 * b,
    0.0331941989 * r + 0.9668058011 * g + 0.0 * b,
    0.0170826307 * r + 0.0723974407 * g + 0.9105199286 * b,
  ];
}

export function linearDisplayP3ToSrgb(r: number, g: number, b: number): [number, number, number] {
  return [
    1.2249401763 * r - 0.2249401763 * g + 0.0 * b,
    -0.0420569547 * r + 1.0420569547 * g + 0.0 * b,
    -0.0196375546 * r - 0.0786360456 * g + 1.0982736002 * b,
  ];
}

/** Exact Adobe RGB (1998) EOTF / OETF (gamma = 563 / 256 = 2.19921875) */
export const ADOBE_RGB_GAMMA = 563 / 256;

export function adobeRgbToLinear(c: number): number {
  return Math.pow(Math.max(0, c), ADOBE_RGB_GAMMA);
}

export function linearToAdobeRgb(c: number): number {
  return Math.pow(Math.max(0, c), 1 / ADOBE_RGB_GAMMA);
}

/** Exact D65 Linear Adobe RGB (1998) -> Linear sRGB */
export function linearAdobeRgbToSrgb(r: number, g: number, b: number): [number, number, number] {
  return [
    1.3983557 * r - 0.3983557 * g,
    g,
    -0.042929 * g + 1.042929 * b,
  ];
}

/** Exact D65 Linear sRGB -> Linear Adobe RGB (1998) */
export function linearSrgbToAdobeRgb(r: number, g: number, b: number): [number, number, number] {
  return [
    0.7151256 * r + 0.2848744 * g,
    g,
    0.0411619 * g + 0.9588381 * b,
  ];
}

/** Checks if a linear RGB triplet falls outside unit gamut [0, 1] */
export function isOutOfUnitGamut(r: number, g: number, b: number, eps = 0.002): boolean {
  return r < -eps || g < -eps || b < -eps || r > 1 + eps || g > 1 + eps || b > 1 + eps;
}

/**
 * Hue-preserving perceptual soft gamut compression in linear sRGB (CSS Color 4 / OKLab chroma bisection):
 * When wide-gamut colors (e.g. Display P3 / Adobe RGB) map outside [0, 1]^3 in sRGB,
 * holds OKLab lightness L and perceptual hue angle h strictly constant while binary-searching
 * chroma scale t in [0, 1] (8 steps -> < 0.1° OKLab hue drift!).
 * Exact mathematical identity for all in-gamut triplets in [0, 1]^3.
 */
export function softGamutCompressLinear(r: number, g: number, b: number): [number, number, number] {
  if (r >= 0 && g >= 0 && b >= 0 && r <= 1 && g <= 1 && b <= 1) {
    return [r, g, b];
  }
  const [L, a, bLab] = linearSrgbToOklab(r, g, b);
  if (L <= 0) return [0, 0, 0];
  if (L >= 1) return [1, 1, 1];

  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 8; i++) {
    const mid = 0.5 * (lo + hi);
    const [tr, tg, tb] = oklabToLinearSrgb(L, a * mid, bLab * mid);
    if (tr >= 0 && tg >= 0 && tb >= 0 && tr <= 1 && tg <= 1 && tb <= 1) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const [fr, fg, fb] = oklabToLinearSrgb(L, a * lo, bLab * lo);
  return [
    Math.max(0, Math.min(1, fr)),
    Math.max(0, Math.min(1, fg)),
    Math.max(0, Math.min(1, fb)),
  ];
}

/**
 * Filmic Highlight Shoulder Roll-off with natural highlight desaturation (CPU reference matching GLSL/WGSL).
 * Leaves linear values <= 0.42 (~0.68 sRGB, preserving 18% middle gray & portrait skin tones completely)
 * untouched, and asymptotically rolls bright highlights under 1.0 with C∞ continuity at strength=0.
 */
export function applyFilmicShoulderLinear(
  r: number,
  g: number,
  b: number,
  strength01: number,
): [number, number, number] {
  if (strength01 <= 1e-5) return [r, g, b];
  const s = Math.max(0, Math.min(1, strength01));
  const y = Math.max(0, 0.2126 * r + 0.7152 * g + 0.0722 * b);
  const driver = Math.max(y, r, g, b);
  const knee = 0.42;
  if (driver <= knee) return [r, g, b];

  const excess = driver - knee;
  const maxRoll = 1.0 - knee;
  const k = s * 1.35;
  const rolledExcess = (maxRoll * excess) / (maxRoll + excess * k);
  const targetDriver = knee + rolledExcess;
  const ratio = driver > 1e-6 ? targetDriver / driver : 1;

  let nr = r * ratio;
  let ng = g * ratio;
  let nb = b * ratio;

  const newY = Math.max(0, 0.2126 * nr + 0.7152 * ng + 0.0722 * nb);
  // Natural optical highlight desaturation (film shoulder roll-off into creamy highlights)
  const desatT = Math.min(1, Math.max(0, (targetDriver - 0.55) / 0.45));
  const desat = desatT * desatT * s * 0.42;
  nr = nr + (newY - nr) * desat;
  ng = ng + (newY - ng) * desat;
  nb = nb + (newY - nb) * desat;
  return [nr, ng, nb];
}

/**
 * Filmic Shadow Toe Anchoring (CPU reference matching GLSL/WGSL).
 * Counteracts iPhone Smart HDR's flat washed-out shadows by re-establishing natural deep blacks
 * below perceptual luma 0.42 while keeping 0 -> 0 and midtones >= 0.45 completely anchored.
 */
export function applyShadowToePerceptual(yPer: number, strength01: number): number {
  if (strength01 <= 1e-5 || yPer <= 0 || yPer >= 0.45) return yPer;
  const s = Math.max(0, Math.min(1, strength01));
  const u = Math.min(1, Math.max(0, yPer / 0.45));
  const toeWeight = Math.pow(1 - u, 1.35);
  const deepen = yPer * (1 - s * 0.48 * toeWeight);
  return Math.max(0, deepen);
}

/**
 * Computes CGP White Balance (temperature, tint in [-100, 100]) to neutralize
 * a sampled sRGB neutral-gray pixel [0..1]^3 (White Balance Eyedropper tool).
 * Matches the shader's white balance gain math:
 *   rGain = exp(temp * 0.35 + tint * 0.12)
 *   gGain = exp(-tint * 0.24)
 *   bGain = exp(-temp * 0.35 + tint * 0.12)
 */
export function computeWhiteBalanceFromSample(
  srgbR: number,
  srgbG: number,
  srgbB: number,
): { temperature: number; tint: number } {
  const lr = Math.max(0.002, srgbToLinear(Math.min(1, Math.max(0, srgbR))));
  const lg = Math.max(0.002, srgbToLinear(Math.min(1, Math.max(0, srgbG))));
  const lb = Math.max(0.002, srgbToLinear(Math.min(1, Math.max(0, srgbB))));

  // We want lr * rGain == lg * gGain == lb * bGain
  // log(rGain / bGain) = 0.70 * temp = log(lb / lr)  => temp = log(lb / lr) / 0.70
  // log(rGain * bGain / gGain^2) = 0.72 * tint = log(lg^2 / (lr * lb)) => tint = log(lg^2 / (lr * lb)) / 0.72
  const tempNorm = Math.log(lb / lr) / 0.70;
  const tintNorm = Math.log((lg * lg) / (lr * lb)) / 0.72;

  const temperature = Math.round(Math.max(-100, Math.min(100, tempNorm * 100)));
  const tint = Math.round(Math.max(-100, Math.min(100, tintNorm * 100)));

  return { temperature, tint };
}

/**
 * Exact inscribed zoom factor when straightening by angleRad so zero black corners appear.
 */
export function computeStraightenScale(angleDeg: number, aspect: number): number {
  const rad = Math.abs((angleDeg * Math.PI) / 180);
  if (rad < 1e-6) return 1.0;
  const safeAspect = Math.max(0.05, aspect);
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return Math.max(c + safeAspect * s, c + s / safeAspect);
}

/** Computes output width & height after 90° rotation and normalized crop rect. */
export function computeTransformedDimensions(
  srcWidth: number,
  srcHeight: number,
  transform: TransformAdjustments,
): { rotatedWidth: number; rotatedHeight: number; outputWidth: number; outputHeight: number } {
  const quarterTurn = transform.rotate_deg === 90 || transform.rotate_deg === 270;
  const rotatedWidth = quarterTurn ? srcHeight : srcWidth;
  const rotatedHeight = quarterTurn ? srcWidth : srcHeight;
  const outputWidth = Math.max(1, Math.round(rotatedWidth * transform.crop.width));
  const outputHeight = Math.max(1, Math.round(rotatedHeight * transform.crop.height));
  return { rotatedWidth, rotatedHeight, outputWidth, outputHeight };
}

export function aspectRatioToNumber(preset: AspectRatioPreset, originalAspect: number): number | null {
  switch (preset) {
    case 'free':
      return null;
    case 'original':
      return originalAspect;
    case '1:1':
      return 1;
    case '4:5':
      return 4 / 5;
    case '3:4':
      return 3 / 4;
    case '4:3':
      return 4 / 3;
    case '3:2':
      return 3 / 2;
    case '2:3':
      return 2 / 3;
    case '16:9':
      return 16 / 9;
    case '9:16':
      return 9 / 16;
  }
}

/** Fits the largest centered crop rect matching targetAspect inside the rotated image. */
export function fitCropToAspectRatio(
  rotatedWidth: number,
  rotatedHeight: number,
  preset: AspectRatioPreset,
): CropRect {
  const origAspect = rotatedWidth / Math.max(1, rotatedHeight);
  const target = aspectRatioToNumber(preset, origAspect);
  if (!target) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  if (Math.abs(target - origAspect) < 1e-4) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  if (target > origAspect) {
    // Wider than image -> full width, cropped height
    const h = Math.min(1, origAspect / target);
    return { x: 0, y: (1 - h) / 2, width: 1, height: h };
  } else {
    // Taller than image -> full height, cropped width
    const w = Math.min(1, target / origAspect);
    return { x: (1 - w) / 2, y: 0, width: w, height: 1 };
  }
}
