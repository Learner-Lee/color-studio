import {
  ColorAdjustments,
  ColorWheelValue,
  ColorWheelsAdjustments,
  CurvePoint,
  CurvesAdjustments,
  DetailsAdjustments,
  GradingAdjustments,
  HSL_COLOR_KEYS,
  HslAdjustments,
  HslBandAdjustment,
  LightAdjustments,
  ParameterRangeSpec,
  PartialGradingAdjustments,
  ToneAdjustments,
  TransformAdjustments,
} from './types';

export const PARAM_SPECS = {
  master_strength: { min: 0, max: 100, default: 100, step: 1, unit: '%' },
  light: {
    exposure_ev: { min: -4, max: 4, default: 0, step: 0.05, unit: 'EV' },
    contrast: { min: -100, max: 100, default: 0, step: 1, unit: '' },
    highlights: { min: -100, max: 100, default: 0, step: 1, unit: '' },
    shadows: { min: -100, max: 100, default: 0, step: 1, unit: '' },
    whites: { min: -100, max: 100, default: 0, step: 1, unit: '' },
    blacks: { min: -100, max: 100, default: 0, step: 1, unit: '' },
    brilliance: { min: -100, max: 100, default: 0, step: 1, unit: '' },
    fade: { min: 0, max: 100, default: 0, step: 1, unit: '' },
  },
  tone: {
    filmic_shoulder: { min: 0, max: 100, default: 0, step: 1, unit: '' },
    shadow_toe: { min: 0, max: 100, default: 0, step: 1, unit: '' },
    local_contrast: { min: -100, max: 100, default: 0, step: 1, unit: '' },
  },
  color: {
    temperature: { min: -100, max: 100, default: 0, step: 1, unit: '' },
    tint: { min: -100, max: 100, default: 0, step: 1, unit: '' },
    vibrance: { min: -100, max: 100, default: 0, step: 1, unit: '' },
    saturation: { min: -100, max: 100, default: 0, step: 1, unit: '' },
  },
  hsl: {
    hue: { min: -100, max: 100, default: 0, step: 1, unit: '' },
    saturation: { min: -100, max: 100, default: 0, step: 1, unit: '' },
    lightness: { min: -100, max: 100, default: 0, step: 1, unit: '' },
  },
  color_wheels: {
    hue: { min: 0, max: 360, default: 0, step: 1, unit: '°' },
    saturation: { min: 0, max: 100, default: 0, step: 1, unit: '%' },
    luminance: { min: -100, max: 100, default: 0, step: 1, unit: '' },
    blending: { min: 0, max: 100, default: 50, step: 1, unit: '%' },
    balance: { min: -100, max: 100, default: 0, step: 1, unit: '' },
  },
  details: {
    sharpness: { min: 0, max: 100, default: 0, step: 1, unit: '' },
    clarity: { min: -100, max: 100, default: 0, step: 1, unit: '' },
    texture: { min: -100, max: 100, default: 0, step: 1, unit: '' },
    dehaze: { min: -100, max: 100, default: 0, step: 1, unit: '' },
    denoise: { min: 0, max: 100, default: 0, step: 1, unit: '' },
    color_denoise: { min: 0, max: 100, default: 0, step: 1, unit: '' },
    anti_oversharpen: { min: 0, max: 100, default: 0, step: 1, unit: '' },
    bloom: { min: 0, max: 100, default: 0, step: 1, unit: '' },
    vignette: { min: -100, max: 100, default: 0, step: 1, unit: '' },
    grain: { min: 0, max: 100, default: 0, step: 1, unit: '' },
    grain_size: { min: 0, max: 100, default: 35, step: 1, unit: '' },
  },
  lut: {
    strength: { min: 0, max: 100, default: 100, step: 1, unit: '%' },
  },
  transform: {
    straighten_deg: { min: -45, max: 45, default: 0, step: 0.1, unit: '°' },
  },
} as const satisfies Record<string, unknown>;

export function createDefaultLight(): LightAdjustments {
  return {
    exposure_ev: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    brilliance: 0,
    fade: 0,
  };
}

export function createDefaultTone(): ToneAdjustments {
  return {
    filmic_shoulder: 0,
    shadow_toe: 0,
    local_contrast: 0,
  };
}

export function createDefaultColor(): ColorAdjustments {
  return {
    temperature: 0,
    tint: 0,
    vibrance: 0,
    saturation: 0,
  };
}

export function createDefaultHslBand(): HslBandAdjustment {
  return { hue: 0, saturation: 0, lightness: 0 };
}

export function createDefaultHsl(): HslAdjustments {
  return {
    red: createDefaultHslBand(),
    orange: createDefaultHslBand(),
    yellow: createDefaultHslBand(),
    green: createDefaultHslBand(),
    aqua: createDefaultHslBand(),
    blue: createDefaultHslBand(),
    purple: createDefaultHslBand(),
    magenta: createDefaultHslBand(),
  };
}

export function createDefaultCurve(): CurvePoint[] {
  return [
    [0, 0],
    [1, 1],
  ];
}

export function createDefaultCurves(): CurvesAdjustments {
  return {
    rgb: createDefaultCurve(),
    red: createDefaultCurve(),
    green: createDefaultCurve(),
    blue: createDefaultCurve(),
  };
}

export function createDefaultColorWheel(): ColorWheelValue {
  return { hue: 0, saturation: 0, luminance: 0 };
}

export function createDefaultColorWheels(): ColorWheelsAdjustments {
  return {
    shadows: createDefaultColorWheel(),
    midtones: createDefaultColorWheel(),
    highlights: createDefaultColorWheel(),
    global: createDefaultColorWheel(),
    blending: 50,
    balance: 0,
  };
}

export function createDefaultDetails(): DetailsAdjustments {
  return {
    sharpness: 0,
    clarity: 0,
    texture: 0,
    dehaze: 0,
    denoise: 0,
    color_denoise: 0,
    anti_oversharpen: 0,
    bloom: 0,
    vignette: 0,
    grain: 0,
    grain_size: 35,
  };
}

export function createDefaultAdjustments(): GradingAdjustments {
  return {
    master_strength: 100,
    input_profile: 'standard',
    light: createDefaultLight(),
    tone: createDefaultTone(),
    color: createDefaultColor(),
    hsl: createDefaultHsl(),
    curves: createDefaultCurves(),
    color_wheels: createDefaultColorWheels(),
    details: createDefaultDetails(),
    lut: null,
  };
}

export function createDefaultTransform(): TransformAdjustments {
  return {
    rotate_deg: 0,
    straighten_deg: 0,
    flip_h: false,
    flip_v: false,
    crop: { x: 0, y: 0, width: 1, height: 1 },
    aspect_ratio: 'original',
  };
}

export function cloneAdjustments(adj: GradingAdjustments): GradingAdjustments {
  return {
    master_strength: adj.master_strength,
    input_profile: adj.input_profile ?? 'standard',
    light: { ...adj.light },
    tone: { ...createDefaultTone(), ...(adj.tone ?? {}) },
    color: { ...adj.color },
    hsl: {
      red: { ...adj.hsl.red },
      orange: { ...adj.hsl.orange },
      yellow: { ...adj.hsl.yellow },
      green: { ...adj.hsl.green },
      aqua: { ...adj.hsl.aqua },
      blue: { ...adj.hsl.blue },
      purple: { ...adj.hsl.purple },
      magenta: { ...adj.hsl.magenta },
    },
    curves: {
      rgb: adj.curves.rgb.map(([x, y]) => [x, y] as CurvePoint),
      red: adj.curves.red.map(([x, y]) => [x, y] as CurvePoint),
      green: adj.curves.green.map(([x, y]) => [x, y] as CurvePoint),
      blue: adj.curves.blue.map(([x, y]) => [x, y] as CurvePoint),
    },
    color_wheels: {
      shadows: { ...adj.color_wheels.shadows },
      midtones: { ...adj.color_wheels.midtones },
      highlights: { ...adj.color_wheels.highlights },
      global: { ...adj.color_wheels.global },
      blending: adj.color_wheels.blending,
      balance: adj.color_wheels.balance,
    },
    details: { ...createDefaultDetails(), ...adj.details },
    lut: adj.lut ? { ...adj.lut } : null,
  };
}

export function cloneTransform(t: TransformAdjustments): TransformAdjustments {
  return {
    rotate_deg: t.rotate_deg,
    straighten_deg: t.straighten_deg,
    flip_h: t.flip_h,
    flip_v: t.flip_v,
    crop: { ...t.crop },
    aspect_ratio: t.aspect_ratio,
  };
}

export function mergeAdjustments(
  base: GradingAdjustments,
  partial: PartialGradingAdjustments,
): GradingAdjustments {
  const out = cloneAdjustments(base);
  if (partial.master_strength !== undefined) {
    out.master_strength = partial.master_strength;
  }
  if (partial.input_profile !== undefined) {
    out.input_profile = partial.input_profile;
  }
  if (partial.light) {
    Object.assign(out.light, partial.light);
  }
  if (partial.tone) {
    Object.assign(out.tone, partial.tone);
  }
  if (partial.color) {
    Object.assign(out.color, partial.color);
  }
  if (partial.hsl) {
    for (const key of HSL_COLOR_KEYS) {
      if (partial.hsl[key]) {
        Object.assign(out.hsl[key], partial.hsl[key]);
      }
    }
  }
  if (partial.curves) {
    if (partial.curves.rgb) out.curves.rgb = partial.curves.rgb.map(([x, y]) => [x, y]);
    if (partial.curves.red) out.curves.red = partial.curves.red.map(([x, y]) => [x, y]);
    if (partial.curves.green) out.curves.green = partial.curves.green.map(([x, y]) => [x, y]);
    if (partial.curves.blue) out.curves.blue = partial.curves.blue.map(([x, y]) => [x, y]);
  }
  if (partial.color_wheels) {
    if (partial.color_wheels.shadows) Object.assign(out.color_wheels.shadows, partial.color_wheels.shadows);
    if (partial.color_wheels.midtones) Object.assign(out.color_wheels.midtones, partial.color_wheels.midtones);
    if (partial.color_wheels.highlights) Object.assign(out.color_wheels.highlights, partial.color_wheels.highlights);
    if (partial.color_wheels.global) Object.assign(out.color_wheels.global, partial.color_wheels.global);
    if (partial.color_wheels.blending !== undefined) out.color_wheels.blending = partial.color_wheels.blending;
    if (partial.color_wheels.balance !== undefined) out.color_wheels.balance = partial.color_wheels.balance;
  }
  if (partial.details) {
    Object.assign(out.details, partial.details);
  }
  if (partial.lut !== undefined) {
    out.lut = partial.lut ? { ...partial.lut } : null;
  }
  return out;
}

export function isIdentityCurve(points: CurvePoint[]): boolean {
  if (points.length < 2) return true;
  for (const [x, y] of points) {
    if (Math.abs(x - y) > 1e-4) return false;
  }
  return true;
}

export function isIdentityAdjustments(adj: GradingAdjustments): boolean {
  const def = createDefaultAdjustments();
  if ((adj.input_profile ?? 'standard') !== 'standard') return false;
  if (adj.lut && adj.lut.strength > 0) return false;
  for (const k of Object.keys(def.light) as Array<keyof LightAdjustments>) {
    if (Math.abs(adj.light[k] - def.light[k]) > 1e-5) return false;
  }
  const tone = adj.tone ?? def.tone;
  for (const k of Object.keys(def.tone) as Array<keyof ToneAdjustments>) {
    if (Math.abs((tone[k] ?? 0) - def.tone[k]) > 1e-5) return false;
  }
  for (const k of Object.keys(def.color) as Array<keyof ColorAdjustments>) {
    if (Math.abs(adj.color[k] - def.color[k]) > 1e-5) return false;
  }
  for (const k of HSL_COLOR_KEYS) {
    const b = adj.hsl[k];
    if (Math.abs(b.hue) > 1e-5 || Math.abs(b.saturation) > 1e-5 || Math.abs(b.lightness) > 1e-5) {
      return false;
    }
  }
  if (
    !isIdentityCurve(adj.curves.rgb) ||
    !isIdentityCurve(adj.curves.red) ||
    !isIdentityCurve(adj.curves.green) ||
    !isIdentityCurve(adj.curves.blue)
  ) {
    return false;
  }
  for (const wk of ['shadows', 'midtones', 'highlights', 'global'] as const) {
    const w = adj.color_wheels[wk];
    if (Math.abs(w.saturation) > 1e-5 || Math.abs(w.luminance) > 1e-5) return false;
  }
  if (
    Math.abs(adj.details.sharpness) > 1e-5 ||
    Math.abs(adj.details.clarity) > 1e-5 ||
    Math.abs(adj.details.texture) > 1e-5 ||
    Math.abs(adj.details.dehaze) > 1e-5 ||
    Math.abs(adj.details.denoise) > 1e-5 ||
    Math.abs(adj.details.color_denoise ?? 0) > 1e-5 ||
    Math.abs(adj.details.anti_oversharpen ?? 0) > 1e-5 ||
    Math.abs(adj.details.bloom ?? 0) > 1e-5 ||
    Math.abs(adj.details.vignette) > 1e-5 ||
    Math.abs(adj.details.grain) > 1e-5
  ) {
    return false;
  }
  return true;
}

export function isIdentityTransform(t: TransformAdjustments): boolean {
  return (
    t.rotate_deg === 0 &&
    Math.abs(t.straighten_deg) < 1e-4 &&
    !t.flip_h &&
    !t.flip_v &&
    Math.abs(t.crop.x) < 1e-4 &&
    Math.abs(t.crop.y) < 1e-4 &&
    Math.abs(t.crop.width - 1) < 1e-4 &&
    Math.abs(t.crop.height - 1) < 1e-4
  );
}

/**
 * Converts a full GradingAdjustments object into Sparse Delta Encoding (non-default fields only).
 * Used for compact JSON export, iterative AI refinement prompts, and URL Hash sharing.
 */
export function toSparseAdjustments(adj: GradingAdjustments): PartialGradingAdjustments {
  const def = createDefaultAdjustments();
  const sparse: PartialGradingAdjustments = {};

  if (Math.abs(adj.master_strength - def.master_strength) > 1e-4) {
    sparse.master_strength = roundNum(adj.master_strength, 1);
  }
  if (adj.input_profile && adj.input_profile !== 'standard') {
    sparse.input_profile = adj.input_profile;
  }

  const light: Partial<LightAdjustments> = {};
  for (const k of Object.keys(def.light) as Array<keyof LightAdjustments>) {
    if (Math.abs(adj.light[k] - def.light[k]) > 1e-4) {
      light[k] = roundNum(adj.light[k], k === 'exposure_ev' ? 2 : 1);
    }
  }
  if (Object.keys(light).length > 0) sparse.light = light;

  const tone: Partial<ToneAdjustments> = {};
  const srcTone = adj.tone ?? def.tone;
  for (const k of Object.keys(def.tone) as Array<keyof ToneAdjustments>) {
    if (Math.abs((srcTone[k] ?? 0) - def.tone[k]) > 1e-4) {
      tone[k] = roundNum(srcTone[k] ?? 0, 1);
    }
  }
  if (Object.keys(tone).length > 0) sparse.tone = tone;

  const color: Partial<ColorAdjustments> = {};
  for (const k of Object.keys(def.color) as Array<keyof ColorAdjustments>) {
    if (Math.abs(adj.color[k] - def.color[k]) > 1e-4) {
      color[k] = roundNum(adj.color[k], 1);
    }
  }
  if (Object.keys(color).length > 0) sparse.color = color;

  const hsl: Partial<Record<(typeof HSL_COLOR_KEYS)[number], Partial<HslBandAdjustment>>> = {};
  for (const bandKey of HSL_COLOR_KEYS) {
    const band = adj.hsl[bandKey];
    const part: Partial<HslBandAdjustment> = {};
    if (Math.abs(band.hue) > 1e-4) part.hue = roundNum(band.hue, 1);
    if (Math.abs(band.saturation) > 1e-4) part.saturation = roundNum(band.saturation, 1);
    if (Math.abs(band.lightness) > 1e-4) part.lightness = roundNum(band.lightness, 1);
    if (Object.keys(part).length > 0) hsl[bandKey] = part;
  }
  if (Object.keys(hsl).length > 0) sparse.hsl = hsl;

  const curves: Partial<CurvesAdjustments> = {};
  for (const ch of ['rgb', 'red', 'green', 'blue'] as const) {
    if (!isIdentityCurve(adj.curves[ch])) {
      curves[ch] = adj.curves[ch].map(([x, y]) => [roundNum(x, 3), roundNum(y, 3)]);
    }
  }
  if (Object.keys(curves).length > 0) sparse.curves = curves;

  const wheels: NonNullable<PartialGradingAdjustments['color_wheels']> = {};
  for (const wk of ['shadows', 'midtones', 'highlights', 'global'] as const) {
    const w = adj.color_wheels[wk];
    if (Math.abs(w.saturation) > 1e-4 || Math.abs(w.luminance) > 1e-4) {
      wheels[wk] = {
        hue: roundNum(w.hue, 1),
        saturation: roundNum(w.saturation, 1),
        luminance: roundNum(w.luminance, 1),
      };
    }
  }
  if (Object.keys(wheels).length > 0) {
    if (Math.abs(adj.color_wheels.blending - 50) > 1e-4) {
      wheels.blending = roundNum(adj.color_wheels.blending, 1);
    }
    if (Math.abs(adj.color_wheels.balance) > 1e-4) {
      wheels.balance = roundNum(adj.color_wheels.balance, 1);
    }
    sparse.color_wheels = wheels;
  }

  const details: Partial<DetailsAdjustments> = {};
  if (Math.abs(adj.details.sharpness) > 1e-4) details.sharpness = roundNum(adj.details.sharpness, 1);
  if (Math.abs(adj.details.clarity) > 1e-4) details.clarity = roundNum(adj.details.clarity, 1);
  if (Math.abs(adj.details.texture) > 1e-4) details.texture = roundNum(adj.details.texture, 1);
  if (Math.abs(adj.details.dehaze) > 1e-4) details.dehaze = roundNum(adj.details.dehaze, 1);
  if (Math.abs(adj.details.denoise) > 1e-4) details.denoise = roundNum(adj.details.denoise, 1);
  if (Math.abs(adj.details.color_denoise ?? 0) > 1e-4) {
    details.color_denoise = roundNum(adj.details.color_denoise, 1);
  }
  if (Math.abs(adj.details.anti_oversharpen ?? 0) > 1e-4) {
    details.anti_oversharpen = roundNum(adj.details.anti_oversharpen, 1);
  }
  if (Math.abs(adj.details.bloom ?? 0) > 1e-4) details.bloom = roundNum(adj.details.bloom, 1);
  if (Math.abs(adj.details.vignette) > 1e-4) details.vignette = roundNum(adj.details.vignette, 1);
  if (Math.abs(adj.details.grain) > 1e-4) {
    details.grain = roundNum(adj.details.grain, 1);
    if (Math.abs(adj.details.grain_size - 35) > 1e-4) {
      details.grain_size = roundNum(adj.details.grain_size, 1);
    }
  }
  if (Object.keys(details).length > 0) sparse.details = details;

  if (adj.lut && adj.lut.strength > 0) {
    sparse.lut = { ...adj.lut, strength: roundNum(adj.lut.strength, 1) };
  }

  return sparse;
}

export function clampWithSpec(val: number, spec: ParameterRangeSpec): { value: number; clamped: boolean } {
  if (val < spec.min) return { value: spec.min, clamped: true };
  if (val > spec.max) return { value: spec.max, clamped: true };
  return { value: val, clamped: false };
}

function roundNum(n: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}
