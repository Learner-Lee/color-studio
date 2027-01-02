import { z } from 'zod';
import {
  CGP_CAPABILITY_PROFILE,
  CGP_PIPELINE_VERSION,
  CGP_SCHEMA_VERSION,
  CgpDocument,
  CgpParseResult,
  CgpParseWarning,
  CurvePoint,
  GradingAdjustments,
  GradingRecommendation,
  HSL_COLOR_KEYS,
  HslColorKey,
  INPUT_COLOR_PROFILE_KEYS,
  ImageAnalysis,
  InputColorProfile,
  LutInputSpace,
  ParameterRangeSpec,
} from './types';
import {
  PARAM_SPECS,
  clampWithSpec,
  createDefaultAdjustments,
  createDefaultCurve,
} from './defaults';

const MAX_INPUT_BYTES = 512 * 1024;

const LUT_INPUT_SPACES: readonly LutInputSpace[] = [
  'srgb',
  'rec709',
  'apple_log',
  's_log3',
  'c_log3',
  'd_log_m',
];

const curvePointSchema = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]);

const hslBandSchema = z.object({
  hue: z.number().min(-100).max(100),
  saturation: z.number().min(-100).max(100),
  lightness: z.number().min(-100).max(100),
});

const colorWheelSchema = z.object({
  hue: z.number().min(0).max(360),
  saturation: z.number().min(0).max(100),
  luminance: z.number().min(-100).max(100),
});

export const adjustmentsSchema = z.object({
  master_strength: z.number().min(0).max(100),
  input_profile: z
    .enum(['standard', 'rec709', 'apple_log', 's_log3', 'c_log3', 'd_log_m', 'hlg', 'pq'])
    .default('standard'),
  light: z.object({
    exposure_ev: z.number().min(-4).max(4),
    contrast: z.number().min(-100).max(100),
    highlights: z.number().min(-100).max(100),
    shadows: z.number().min(-100).max(100),
    whites: z.number().min(-100).max(100),
    blacks: z.number().min(-100).max(100),
    brilliance: z.number().min(-100).max(100),
    fade: z.number().min(0).max(100),
  }),
  tone: z.object({
    filmic_shoulder: z.number().min(0).max(100),
    shadow_toe: z.number().min(0).max(100),
    local_contrast: z.number().min(-100).max(100),
  }),
  color: z.object({
    temperature: z.number().min(-100).max(100),
    tint: z.number().min(-100).max(100),
    vibrance: z.number().min(-100).max(100),
    saturation: z.number().min(-100).max(100),
  }),
  hsl: z.object({
    red: hslBandSchema,
    orange: hslBandSchema,
    yellow: hslBandSchema,
    green: hslBandSchema,
    aqua: hslBandSchema,
    blue: hslBandSchema,
    purple: hslBandSchema,
    magenta: hslBandSchema,
  }),
  curves: z.object({
    rgb: z.array(curvePointSchema).min(2).max(16),
    red: z.array(curvePointSchema).min(2).max(16),
    green: z.array(curvePointSchema).min(2).max(16),
    blue: z.array(curvePointSchema).min(2).max(16),
  }),
  color_wheels: z.object({
    shadows: colorWheelSchema,
    midtones: colorWheelSchema,
    highlights: colorWheelSchema,
    global: colorWheelSchema,
    blending: z.number().min(0).max(100),
    balance: z.number().min(-100).max(100),
  }),
  details: z.object({
    sharpness: z.number().min(0).max(100),
    clarity: z.number().min(-100).max(100),
    texture: z.number().min(-100).max(100),
    dehaze: z.number().min(-100).max(100),
    denoise: z.number().min(0).max(100),
    color_denoise: z.number().min(0).max(100),
    anti_oversharpen: z.number().min(0).max(100),
    bloom: z.number().min(0).max(100),
    vignette: z.number().min(-100).max(100),
    grain: z.number().min(0).max(100),
    grain_size: z.number().min(0).max(100),
  }),
  lut: z
    .object({
      id: z.string().min(1).max(120),
      name: z.string().min(1).max(120),
      strength: z.number().min(0).max(100),
      input_space: z.enum(['srgb', 'rec709', 'apple_log', 's_log3', 'c_log3', 'd_log_m']),
    })
    .nullable(),
});

export const recommendationSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(80),
  recommended: z.boolean(),
  tags: z.array(z.string().max(40)).max(8),
  reason: z.string().max(500),
  description: z.string().max(500),
  cautions: z.array(z.string().max(240)).max(8),
  intensity_default: z.number().min(0).max(100),
  adjustments: adjustmentsSchema,
});

export const analysisSchema = z.object({
  scene: z.string().max(200),
  subject: z.string().max(200),
  lighting: z.string().max(200),
  exposure_assessment: z.string().max(300),
  dynamic_range: z.string().max(200),
  dominant_colors: z.array(z.string().max(60)).max(12),
  skin_tone_present: z.boolean(),
  issues: z.array(z.string().max(240)).max(12),
  aesthetic_notes: z.string().max(500),
});

export const cgpDocumentSchema = z.object({
  schema_version: z.string().min(1).max(20),
  pipeline_version: z.string().min(1).max(20),
  capability_profile: z.string().min(1).max(40),
  source_context: z
    .object({
      color_space: z.string().max(40).optional(),
      width: z.number().int().positive().optional(),
      height: z.number().int().positive().optional(),
      camera_make: z.string().max(80).optional(),
      camera_model: z.string().max(80).optional(),
      has_hdr_gain_map: z.boolean().optional(),
      media_type: z.enum(['photo', 'video']).optional(),
      duration_sec: z.number().nonnegative().optional(),
      fps: z.number().positive().optional(),
      video_codec: z.string().max(60).optional(),
      audio_codec: z.string().max(60).optional(),
      input_profile: z
        .enum(['standard', 'rec709', 'apple_log', 's_log3', 'c_log3', 'd_log_m', 'hlg', 'pq'])
        .optional(),
      keyframe_count: z.number().int().positive().optional(),
    })
    .optional(),
  analysis: analysisSchema,
  recommendations: z.array(recommendationSchema).min(1).max(10),
});

/**
 * Stage 1: Safe plain-text JSON extraction and lightweight syntax repair (no eval).
 */
export function extractJsonCandidate(raw: string, warnings: CgpParseWarning[]): string | null {
  let text = raw.trim();
  if (!text) return null;

  // Strip UTF-8 BOM
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1).trim();
  }

  // Prefer ```json ... ``` fenced block if present
  const fenceRegex = /```(?:json|JSON)?\s*\n?([\s\S]*?)```/;
  const fenceMatch = text.match(fenceRegex);
  if (fenceMatch && fenceMatch[1]) {
    text = fenceMatch[1].trim();
  }

  // Locate outermost balanced JSON object
  const start = text.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  let end = -1;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }

  if (end === -1) {
    // Possibly truncated JSON — return substring from start for descriptive error
    return text.slice(start);
  }

  let candidate = text.slice(start, end + 1);

  // Repair smart quotes outside/around tokens if standard JSON.parse fails
  try {
    JSON.parse(candidate);
    return candidate;
  } catch {
    let repaired = candidate
      .replace(/[\u201c\u201d]/g, '"')
      .replace(/[\u2018\u2019]/g, "'");

    // Strip single-line // comments outside strings
    repaired = stripLineCommentsOutsideStrings(repaired);

    // Strip leading '+' on positive numbers (e.g. "exposure_ev": +0.3)
    repaired = repaired.replace(/(:\s*)\+(\d)/g, '$1$2');

    // Remove trailing commas before } or ]
    repaired = repaired.replace(/,\s*([}\]])/g, '$1');

    if (repaired !== candidate) {
      warnings.push({
        path: '$',
        code: 'repaired',
        message: '已自动修复 JSON 语法细节（如尾逗号、正号前缀、注释或智能引号）。',
      });
    }
    return repaired;
  }
}

function stripLineCommentsOutsideStrings(src: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      if (i < src.length) out += '\n';
    } else {
      out += ch;
    }
  }
  return out;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asFiniteNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.trim());
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function sanitizeString(v: unknown, fallback = '', maxLen = 500): string {
  if (typeof v !== 'string') return fallback;
  return v.trim().slice(0, maxLen);
}

function sanitizeStringArray(v: unknown, maxItems = 10, maxLen = 240): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .slice(0, maxItems)
    .map((s) => s.trim().slice(0, maxLen));
}

function clampField(
  rawVal: unknown,
  spec: ParameterRangeSpec,
  path: string,
  warnings: CgpParseWarning[],
): number {
  const n = asFiniteNumber(rawVal);
  if (n === null) {
    if (rawVal !== undefined) {
      warnings.push({
        path,
        code: 'ignored',
        message: `字段 ${path} 非有效数字，已回退默认值 ${spec.default}。`,
      });
    }
    return spec.default;
  }
  const { value, clamped } = clampWithSpec(n, spec);
  if (clamped) {
    warnings.push({
      path,
      code: 'clamped',
      message: `字段 ${path} 超出范围 [${spec.min}, ${spec.max}]（原值 ${n}），已修正为 ${value}。`,
    });
  }
  return value;
}

function sanitizeCurve(raw: unknown, path: string, warnings: CgpParseWarning[]): CurvePoint[] {
  if (!Array.isArray(raw) || raw.length < 2) {
    if (raw !== undefined) {
      warnings.push({
        path,
        code: 'curve_sanitized',
        message: `曲线 ${path} 控制点不足，已使用默认线性曲线。`,
      });
    }
    return createDefaultCurve();
  }

  let modified = false;
  const pts: CurvePoint[] = [];

  for (const item of raw) {
    let x: number | null = null;
    let y: number | null = null;
    if (Array.isArray(item) && item.length >= 2) {
      x = asFiniteNumber(item[0]);
      y = asFiniteNumber(item[1]);
    } else if (isRecord(item)) {
      x = asFiniteNumber(item.x);
      y = asFiniteNumber(item.y);
      modified = true;
    }
    if (x === null || y === null) {
      modified = true;
      continue;
    }
    // Support 0..255 curves accidentally output by models by scaling to [0,1]
    if (x > 1.001 || y > 1.001) {
      if (x <= 255 && y <= 255) {
        x = x / 255;
        y = y / 255;
        modified = true;
      }
    }
    const cx = Math.min(1, Math.max(0, x));
    const cy = Math.min(1, Math.max(0, y));
    if (cx !== x || cy !== y) modified = true;
    pts.push([cx, cy]);
  }

  if (pts.length < 2) {
    warnings.push({
      path,
      code: 'curve_sanitized',
      message: `曲线 ${path} 缺少有效控制点，已恢复默认线性曲线。`,
    });
    return createDefaultCurve();
  }

  pts.sort((a, b) => a[0] - b[0]);

  // Deduplicate close x coordinates to keep strictly increasing x
  const deduped: CurvePoint[] = [];
  for (const p of pts) {
    const prev = deduped[deduped.length - 1];
    if (prev && Math.abs(p[0] - prev[0]) < 0.004) {
      prev[1] = p[1];
      modified = true;
    } else {
      deduped.push(p);
    }
  }

  // Cap max 16 points
  const finalPts = deduped.slice(0, 16);
  if (deduped.length > 16) modified = true;

  if (finalPts.length < 2) {
    return createDefaultCurve();
  }

  if (modified) {
    warnings.push({
      path,
      code: 'curve_sanitized',
      message: `曲线 ${path} 控制点已自动排序并归一化至 [0, 1]。`,
    });
  }

  return finalPts;
}

export function normalizeAdjustments(
  raw: unknown,
  prefix: string,
  warnings: CgpParseWarning[],
): GradingAdjustments {
  const out = createDefaultAdjustments();
  if (!isRecord(raw)) return out;

  if (raw.master_strength !== undefined) {
    out.master_strength = clampField(
      raw.master_strength,
      PARAM_SPECS.master_strength,
      `${prefix}.master_strength`,
      warnings,
    );
  }

  // Light
  if (isRecord(raw.light)) {
    const l = raw.light;
    // Alias: exposure -> exposure_ev
    let rawExp = l.exposure_ev;
    if (rawExp === undefined && l.exposure !== undefined) {
      rawExp = l.exposure;
      warnings.push({
        path: `${prefix}.light.exposure`,
        code: 'alias',
        message: '已将别名 light.exposure 映射为 light.exposure_ev。',
      });
    }
    if (rawExp !== undefined) {
      out.light.exposure_ev = clampField(
        rawExp,
        PARAM_SPECS.light.exposure_ev,
        `${prefix}.light.exposure_ev`,
        warnings,
      );
    }
    // Alias: brightness -> soft EV contribution if exposure_ev not provided
    if (l.brightness !== undefined) {
      const bVal = asFiniteNumber(l.brightness);
      if (bVal !== null && Math.abs(bVal) > 0) {
        const addedEv = (bVal / 100) * 0.75;
        const combined = clampWithSpec(out.light.exposure_ev + addedEv, PARAM_SPECS.light.exposure_ev);
        out.light.exposure_ev = Number(combined.value.toFixed(2));
        warnings.push({
          path: `${prefix}.light.brightness`,
          code: 'alias',
          message: `已将 light.brightness (${bVal}) 折算并入 exposure_ev，避免光线参数冲突。`,
        });
      }
    }
    // Alias: black_point -> blacks
    let rawBlacks = l.blacks;
    if (rawBlacks === undefined && l.black_point !== undefined) {
      rawBlacks = l.black_point;
      warnings.push({
        path: `${prefix}.light.black_point`,
        code: 'alias',
        message: '已将别名 light.black_point 映射为 light.blacks。',
      });
    }
    if (rawBlacks !== undefined) {
      out.light.blacks = clampField(rawBlacks, PARAM_SPECS.light.blacks, `${prefix}.light.blacks`, warnings);
    }

    for (const key of ['contrast', 'highlights', 'shadows', 'whites', 'brilliance', 'fade'] as const) {
      if (l[key] !== undefined) {
        out.light[key] = clampField(l[key], PARAM_SPECS.light[key], `${prefix}.light.${key}`, warnings);
      }
    }
    if (l.local_contrast !== undefined) {
      out.tone.local_contrast = clampField(
        l.local_contrast,
        PARAM_SPECS.tone.local_contrast,
        `${prefix}.tone.local_contrast`,
        warnings,
      );
      warnings.push({
        path: `${prefix}.light.local_contrast`,
        code: 'alias',
        message: '已将 light.local_contrast 映射为 tone.local_contrast。',
      });
    }
  }

  // Tone (LUMA Filmic Tone Mapping & Local Depth)
  if (isRecord(raw.tone)) {
    const t = raw.tone;
    const rawShoulder = t.filmic_shoulder ?? t.highlight_rolloff ?? t.filmic_rolloff;
    if (t.filmic_shoulder === undefined && (t.highlight_rolloff !== undefined || t.filmic_rolloff !== undefined)) {
      warnings.push({
        path: `${prefix}.tone.filmic_shoulder`,
        code: 'alias',
        message: '已将高光滚降别名映射为 tone.filmic_shoulder。',
      });
    }
    if (rawShoulder !== undefined) {
      out.tone.filmic_shoulder = clampField(
        rawShoulder,
        PARAM_SPECS.tone.filmic_shoulder,
        `${prefix}.tone.filmic_shoulder`,
        warnings,
      );
    }
    const rawToe = t.shadow_toe ?? t.shadow_depth;
    if (t.shadow_toe === undefined && t.shadow_depth !== undefined) {
      warnings.push({
        path: `${prefix}.tone.shadow_toe`,
        code: 'alias',
        message: '已将 tone.shadow_depth 映射为 tone.shadow_toe。',
      });
    }
    if (rawToe !== undefined) {
      out.tone.shadow_toe = clampField(
        rawToe,
        PARAM_SPECS.tone.shadow_toe,
        `${prefix}.tone.shadow_toe`,
        warnings,
      );
    }
    if (t.local_contrast !== undefined) {
      out.tone.local_contrast = clampField(
        t.local_contrast,
        PARAM_SPECS.tone.local_contrast,
        `${prefix}.tone.local_contrast`,
        warnings,
      );
    }
  }

  // Color
  if (isRecord(raw.color)) {
    const c = raw.color;
    let rawTemp = c.temperature;
    if (rawTemp === undefined && (c.temp !== undefined || c.warmth !== undefined)) {
      rawTemp = c.temp ?? c.warmth;
      warnings.push({
        path: `${prefix}.color.temperature`,
        code: 'alias',
        message: '已将色温别名映射为 color.temperature。',
      });
    }
    if (rawTemp !== undefined) {
      out.color.temperature = clampField(
        rawTemp,
        PARAM_SPECS.color.temperature,
        `${prefix}.color.temperature`,
        warnings,
      );
    }
    for (const key of ['tint', 'vibrance', 'saturation'] as const) {
      if (c[key] !== undefined) {
        out.color[key] = clampField(c[key], PARAM_SPECS.color[key], `${prefix}.color.${key}`, warnings);
      }
    }
  }

  // HSL
  if (isRecord(raw.hsl)) {
    const hslRaw = raw.hsl;
    const aliasMap: Record<string, HslColorKey> = { cyan: 'aqua' };
    for (const [rawKey, val] of Object.entries(hslRaw)) {
      const targetKey = (aliasMap[rawKey] ?? rawKey) as HslColorKey;
      if (rawKey in aliasMap) {
        warnings.push({
          path: `${prefix}.hsl.${rawKey}`,
          code: 'alias',
          message: `已将 hsl.${rawKey} 映射为 hsl.${targetKey}。`,
        });
      }
      if (!HSL_COLOR_KEYS.includes(targetKey)) {
        warnings.push({
          path: `${prefix}.hsl.${rawKey}`,
          code: 'ignored',
          message: `未知 HSL 色带 ${rawKey}，已忽略。`,
        });
        continue;
      }
      if (!isRecord(val)) continue;
      if (val.hue !== undefined) {
        out.hsl[targetKey].hue = clampField(val.hue, PARAM_SPECS.hsl.hue, `${prefix}.hsl.${targetKey}.hue`, warnings);
      }
      if (val.saturation !== undefined) {
        out.hsl[targetKey].saturation = clampField(
          val.saturation,
          PARAM_SPECS.hsl.saturation,
          `${prefix}.hsl.${targetKey}.saturation`,
          warnings,
        );
      }
      const rawLightness = val.lightness ?? val.luminance;
      if (val.lightness === undefined && val.luminance !== undefined) {
        warnings.push({
          path: `${prefix}.hsl.${targetKey}.luminance`,
          code: 'alias',
          message: `已将 hsl.${targetKey}.luminance 映射为 lightness。`,
        });
      }
      if (rawLightness !== undefined) {
        out.hsl[targetKey].lightness = clampField(
          rawLightness,
          PARAM_SPECS.hsl.lightness,
          `${prefix}.hsl.${targetKey}.lightness`,
          warnings,
        );
      }
    }
  }

  // Curves
  if (isRecord(raw.curves)) {
    const cv = raw.curves;
    const rawRgb = cv.rgb ?? cv.master;
    if (cv.rgb === undefined && cv.master !== undefined) {
      warnings.push({
        path: `${prefix}.curves.master`,
        code: 'alias',
        message: '已将 curves.master 映射为 curves.rgb。',
      });
    }
    if (rawRgb !== undefined) out.curves.rgb = sanitizeCurve(rawRgb, `${prefix}.curves.rgb`, warnings);
    if (cv.red !== undefined) out.curves.red = sanitizeCurve(cv.red, `${prefix}.curves.red`, warnings);
    if (cv.green !== undefined) out.curves.green = sanitizeCurve(cv.green, `${prefix}.curves.green`, warnings);
    if (cv.blue !== undefined) out.curves.blue = sanitizeCurve(cv.blue, `${prefix}.curves.blue`, warnings);
  }

  // Color Wheels
  if (isRecord(raw.color_wheels)) {
    const cw = raw.color_wheels;
    for (const wk of ['shadows', 'midtones', 'highlights', 'global'] as const) {
      const wRaw = cw[wk];
      if (!isRecord(wRaw)) continue;
      if (wRaw.hue !== undefined) {
        const n = asFiniteNumber(wRaw.hue);
        if (n !== null) {
          out.color_wheels[wk].hue = ((n % 360) + 360) % 360;
        }
      }
      if (wRaw.saturation !== undefined) {
        out.color_wheels[wk].saturation = clampField(
          wRaw.saturation,
          PARAM_SPECS.color_wheels.saturation,
          `${prefix}.color_wheels.${wk}.saturation`,
          warnings,
        );
      }
      if (wRaw.luminance !== undefined) {
        out.color_wheels[wk].luminance = clampField(
          wRaw.luminance,
          PARAM_SPECS.color_wheels.luminance,
          `${prefix}.color_wheels.${wk}.luminance`,
          warnings,
        );
      }
    }
    if (cw.blending !== undefined) {
      out.color_wheels.blending = clampField(
        cw.blending,
        PARAM_SPECS.color_wheels.blending,
        `${prefix}.color_wheels.blending`,
        warnings,
      );
    }
    if (cw.balance !== undefined) {
      out.color_wheels.balance = clampField(
        cw.balance,
        PARAM_SPECS.color_wheels.balance,
        `${prefix}.color_wheels.balance`,
        warnings,
      );
    }
  }

  // Details
  if (isRecord(raw.details)) {
    const d = raw.details;
    const rawSharp = d.sharpness ?? d.sharpen ?? d.sharpening;
    if (d.sharpness === undefined && (d.sharpen !== undefined || d.sharpening !== undefined)) {
      warnings.push({
        path: `${prefix}.details.sharpness`,
        code: 'alias',
        message: '已将锐化别名映射为 details.sharpness。',
      });
    }
    if (rawSharp !== undefined) {
      out.details.sharpness = clampField(
        rawSharp,
        PARAM_SPECS.details.sharpness,
        `${prefix}.details.sharpness`,
        warnings,
      );
    }
    if (d.vignette !== undefined) {
      out.details.vignette = clampField(
        d.vignette,
        PARAM_SPECS.details.vignette,
        `${prefix}.details.vignette`,
        warnings,
      );
    }
    if (d.grain !== undefined) {
      out.details.grain = clampField(d.grain, PARAM_SPECS.details.grain, `${prefix}.details.grain`, warnings);
    }
    if (d.grain_size !== undefined) {
      out.details.grain_size = clampField(
        d.grain_size,
        PARAM_SPECS.details.grain_size,
        `${prefix}.details.grain_size`,
        warnings,
      );
    }
    if (d.clarity !== undefined) {
      out.details.clarity = clampField(
        d.clarity,
        PARAM_SPECS.details.clarity,
        `${prefix}.details.clarity`,
        warnings,
      );
    }
    if (d.texture !== undefined) {
      out.details.texture = clampField(
        d.texture,
        PARAM_SPECS.details.texture,
        `${prefix}.details.texture`,
        warnings,
      );
    }
    const rawDehaze = d.dehaze ?? d.de_haze;
    if (d.dehaze === undefined && d.de_haze !== undefined) {
      warnings.push({
        path: `${prefix}.details.de_haze`,
        code: 'alias',
        message: '已将 details.de_haze 映射为 details.dehaze。',
      });
    }
    if (rawDehaze !== undefined) {
      out.details.dehaze = clampField(
        rawDehaze,
        PARAM_SPECS.details.dehaze,
        `${prefix}.details.dehaze`,
        warnings,
      );
    }
    const rawDenoise = d.denoise ?? d.noise_reduction ?? d.luminance_nr ?? d.nr;
    if (
      d.denoise === undefined &&
      (d.noise_reduction !== undefined || d.luminance_nr !== undefined || d.nr !== undefined)
    ) {
      warnings.push({
        path: `${prefix}.details.denoise`,
        code: 'alias',
        message: '已将降噪别名映射为 details.denoise。',
      });
    }
    if (rawDenoise !== undefined) {
      out.details.denoise = clampField(
        rawDenoise,
        PARAM_SPECS.details.denoise,
        `${prefix}.details.denoise`,
        warnings,
      );
    }
    const rawColorDenoise = d.color_denoise ?? d.color_nr ?? d.chroma_denoise;
    if (
      d.color_denoise === undefined &&
      (d.color_nr !== undefined || d.chroma_denoise !== undefined)
    ) {
      warnings.push({
        path: `${prefix}.details.color_denoise`,
        code: 'alias',
        message: '已将彩色降噪别名映射为 details.color_denoise。',
      });
    }
    if (rawColorDenoise !== undefined) {
      out.details.color_denoise = clampField(
        rawColorDenoise,
        PARAM_SPECS.details.color_denoise,
        `${prefix}.details.color_denoise`,
        warnings,
      );
    }
    const rawAntiSharp = d.anti_oversharpen ?? d.soften_oversharpen ?? d.anti_sharpen;
    if (
      d.anti_oversharpen === undefined &&
      (d.soften_oversharpen !== undefined || d.anti_sharpen !== undefined)
    ) {
      warnings.push({
        path: `${prefix}.details.anti_oversharpen`,
        code: 'alias',
        message: '已将去过锐别名映射为 details.anti_oversharpen。',
      });
    }
    if (rawAntiSharp !== undefined) {
      out.details.anti_oversharpen = clampField(
        rawAntiSharp,
        PARAM_SPECS.details.anti_oversharpen,
        `${prefix}.details.anti_oversharpen`,
        warnings,
      );
    }
    const rawBloom = d.bloom ?? d.halation;
    if (d.bloom === undefined && d.halation !== undefined) {
      warnings.push({
        path: `${prefix}.details.halation`,
        code: 'alias',
        message: '已将 details.halation 映射为 details.bloom。',
      });
    }
    if (rawBloom !== undefined) {
      out.details.bloom = clampField(
        rawBloom,
        PARAM_SPECS.details.bloom,
        `${prefix}.details.bloom`,
        warnings,
      );
    }
  }

  // LUT
  if (raw.input_profile !== undefined || raw.log_profile !== undefined) {
    const rawProf = String(raw.input_profile ?? raw.log_profile ?? '')
      .trim()
      .toLowerCase()
      .replace(/[-\s]+/g, '_');
    const profileAliasMap: Record<string, InputColorProfile> = {
      srgb: 'standard',
      auto: 'standard',
      bt709: 'rec709',
      rec_709: 'rec709',
      applelog: 'apple_log',
      slog3: 's_log3',
      sony_slog3: 's_log3',
      clog3: 'c_log3',
      canon_log3: 'c_log3',
      dlogm: 'd_log_m',
      dlog_m: 'd_log_m',
      d_log: 'd_log_m',
      bt2100_hlg: 'hlg',
      hdr10: 'pq',
      st2084: 'pq',
    };
    const mapped = (profileAliasMap[rawProf] ?? rawProf) as InputColorProfile;
    if (INPUT_COLOR_PROFILE_KEYS.includes(mapped)) {
      if (raw.input_profile === undefined || rawProf in profileAliasMap) {
        warnings.push({
          path: `${prefix}.input_profile`,
          code: 'alias',
          message: `已将输入色彩配置 "${rawProf}" 映射为 input_profile: "${mapped}"。`,
        });
      }
      out.input_profile = mapped;
    } else if (rawProf) {
      warnings.push({
        path: `${prefix}.input_profile`,
        code: 'ignored',
        message: `未知输入色彩配置 "${rawProf}"，已回退为 standard。`,
      });
    }
  }

  if (isRecord(raw.lut) && typeof raw.lut.id === 'string' && raw.lut.id.trim()) {
    const inputSpaceRaw = typeof raw.lut.input_space === 'string' ? raw.lut.input_space : 'srgb';
    const inputSpace: LutInputSpace = LUT_INPUT_SPACES.includes(inputSpaceRaw as LutInputSpace)
      ? (inputSpaceRaw as LutInputSpace)
      : 'srgb';
    out.lut = {
      id: raw.lut.id.trim().slice(0, 120),
      name: sanitizeString(raw.lut.name, raw.lut.id.trim(), 120),
      strength: clampField(
        raw.lut.strength ?? 100,
        PARAM_SPECS.lut.strength,
        `${prefix}.lut.strength`,
        warnings,
      ),
      input_space: inputSpace,
    };
  }

  return out;
}

function normalizeAnalysis(raw: unknown): ImageAnalysis {
  const a = isRecord(raw) ? raw : {};
  return {
    scene: sanitizeString(a.scene, '未提供场景描述', 200),
    subject: sanitizeString(a.subject, '未提供主体信息', 200),
    lighting: sanitizeString(a.lighting, '自然光', 200),
    exposure_assessment: sanitizeString(a.exposure_assessment, '整体曝光基本正常', 300),
    dynamic_range: sanitizeString(a.dynamic_range, '标准动态范围', 200),
    dominant_colors: sanitizeStringArray(a.dominant_colors, 12, 60),
    skin_tone_present: Boolean(a.skin_tone_present),
    issues: sanitizeStringArray(a.issues, 12, 240),
    aesthetic_notes: sanitizeString(a.aesthetic_notes, '', 500),
  };
}

function normalizeRecommendation(
  raw: unknown,
  idx: number,
  warnings: CgpParseWarning[],
): GradingRecommendation | null {
  if (!isRecord(raw)) return null;
  const prefix = `recommendations[${idx}]`;
  const id = sanitizeString(raw.id, `look_${idx + 1}`, 80).replace(/[^a-zA-Z0-9_-]/g, '_') || `look_${idx + 1}`;
  const name = sanitizeString(raw.name, `调色方案 ${idx + 1}`, 80);
  const intensityDefault = clampField(
    raw.intensity_default ?? 100,
    PARAM_SPECS.master_strength,
    `${prefix}.intensity_default`,
    warnings,
  );
  const adjustments = normalizeAdjustments(raw.adjustments, `${prefix}.adjustments`, warnings);
  if (raw.adjustments && isRecord(raw.adjustments) && raw.adjustments.master_strength === undefined) {
    adjustments.master_strength = intensityDefault;
  }

  return {
    id,
    name,
    recommended: Boolean(raw.recommended),
    tags: sanitizeStringArray(raw.tags, 8, 40),
    reason: sanitizeString(raw.reason, '根据画面光线与色彩特征生成的自适应调色方案。', 500),
    description: sanitizeString(raw.description, '', 500),
    cautions: sanitizeStringArray(raw.cautions ?? raw.watch_outs, 8, 240),
    intensity_default: intensityDefault,
    adjustments,
  };
}

/**
 * Parses arbitrary user-pasted text (plain JSON or AI Markdown reply) into a validated CgpDocument.
 */
export function parseCgpText(rawInput: string): CgpParseResult {
  if (typeof rawInput !== 'string' || rawInput.trim().length === 0) {
    return {
      ok: false,
      error: '粘贴内容为空',
      details: ['请粘贴外部 AI 返回的 JSON 调色方案（支持包含 Markdown 代码块与说明文字）。'],
    };
  }

  if (rawInput.length > MAX_INPUT_BYTES) {
    return {
      ok: false,
      error: '输入文本过大',
      details: [`单个 CGP 方案大小不得超过 ${MAX_INPUT_BYTES / 1024} KB。`],
    };
  }

  const warnings: CgpParseWarning[] = [];
  const candidate = extractJsonCandidate(rawInput, warnings);
  if (!candidate) {
    return {
      ok: false,
      error: '未找到有效的 JSON 对象',
      details: ['请确认已完整复制 AI 输出中的 `{ ... }` JSON 段落。'],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'JSON 解析失败';
    return {
      ok: false,
      error: 'JSON 语法解析失败（可能被外部 AI 截断）',
      details: [
        msg,
        '提示：若 AI 输出被截断，可让 AI 只输出非默认值参数，或回复「继续补全剩余 JSON」。',
      ],
    };
  }

  if (!isRecord(parsed)) {
    return {
      ok: false,
      error: 'JSON 根节点必须是对象',
      details: ['期望格式为 `{ "schema_version": "1.0.0", "recommendations": [...] }`。'],
    };
  }

  // Detect input shape: full CgpDocument vs single recommendation vs raw adjustments
  let mode: 'document' | 'single_recommendation' | 'raw_adjustments' = 'document';
  let recommendations: GradingRecommendation[] = [];

  const rawList = Array.isArray(parsed.recommendations)
    ? parsed.recommendations
    : Array.isArray(parsed.presets)
      ? parsed.presets
      : null;

  if (rawList) {
    mode = 'document';
    for (let i = 0; i < Math.min(rawList.length, 10); i++) {
      const rec = normalizeRecommendation(rawList[i], i, warnings);
      if (rec) recommendations.push(rec);
    }
  } else if (isRecord(parsed.adjustments)) {
    mode = 'single_recommendation';
    const rec = normalizeRecommendation(parsed, 0, warnings);
    if (rec) {
      rec.recommended = true;
      recommendations = [rec];
    }
  } else if (
    isRecord(parsed.light) ||
    isRecord(parsed.tone) ||
    isRecord(parsed.color) ||
    isRecord(parsed.hsl) ||
    isRecord(parsed.curves) ||
    isRecord(parsed.color_wheels) ||
    isRecord(parsed.details) ||
    isRecord(parsed.lut)
  ) {
    mode = 'raw_adjustments';
    const adjustments = normalizeAdjustments(parsed, 'adjustments', warnings);
    recommendations = [
      {
        id: 'imported_look',
        name: '导入的调色配方',
        recommended: true,
        tags: ['导入配方'],
        reason: '直接导入的单套 CGP 调色参数。',
        description: '',
        cautions: [],
        intensity_default: adjustments.master_strength,
        adjustments,
      },
    ];
  }

  if (recommendations.length === 0) {
    return {
      ok: false,
      error: '未找到可用的调色推荐方案',
      details: [
        'JSON 中需要包含非空的 `recommendations` 数组，或者包含 `adjustments` / `light` / `color` 等调色参数块。',
      ],
    };
  }

  // Ensure at least one recommendation is marked recommended
  if (!recommendations.some((r) => r.recommended)) {
    recommendations[0].recommended = true;
  }

  const schemaVersion = sanitizeString(
    parsed.schema_version ?? parsed.schemaVersion,
    CGP_SCHEMA_VERSION,
    20,
  );
  if (!schemaVersion.startsWith('1.') && !schemaVersion.startsWith('2.')) {
    warnings.push({
      path: 'schema_version',
      code: 'version',
      message: `检测到非 1.x/2.x 协议版本 (${schemaVersion})，已按 CGP v2.0 兼容规则解析。`,
    });
  }

  const doc: CgpDocument = {
    schema_version: schemaVersion,
    pipeline_version: sanitizeString(parsed.pipeline_version, CGP_PIPELINE_VERSION, 20),
    capability_profile: sanitizeString(parsed.capability_profile, CGP_CAPABILITY_PROFILE, 40),
    analysis: normalizeAnalysis(parsed.analysis),
    recommendations,
  };

  if (isRecord(parsed.source_context)) {
    const sc = parsed.source_context;
    doc.source_context = {
      color_space: typeof sc.color_space === 'string' ? sc.color_space.slice(0, 40) : undefined,
      width: asFiniteNumber(sc.width) ? Math.max(1, Math.round(Number(sc.width))) : undefined,
      height: asFiniteNumber(sc.height) ? Math.max(1, Math.round(Number(sc.height))) : undefined,
      camera_make: typeof sc.camera_make === 'string' ? sc.camera_make.slice(0, 80) : undefined,
      camera_model: typeof sc.camera_model === 'string' ? sc.camera_model.slice(0, 80) : undefined,
      has_hdr_gain_map: typeof sc.has_hdr_gain_map === 'boolean' ? sc.has_hdr_gain_map : undefined,
      media_type: sc.media_type === 'video' ? 'video' : sc.media_type === 'photo' ? 'photo' : undefined,
    };
  }

  // Final strict Zod safety check
  const checked = cgpDocumentSchema.safeParse(doc);
  if (!checked.success) {
    return {
      ok: false,
      error: 'CGP Schema 校验未通过',
      details: checked.error.issues.map((iss) => `${iss.path.join('.')}: ${iss.message}`),
    };
  }

  return {
    ok: true,
    document: checked.data,
    warnings,
    mode,
  };
}
