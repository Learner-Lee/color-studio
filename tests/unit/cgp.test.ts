import { describe, expect, it } from 'vitest';
import {
  createDefaultAdjustments,
  isIdentityAdjustments,
  mergeAdjustments,
  toSparseAdjustments,
} from '@/core/cgp/defaults';
import { parseCgpText } from '@/core/cgp/parser';
import { decodeRecipeFromHash, encodeRecipeToHash } from '@/core/cgp/shareCodec';
import { EXAMPLE_CGP_DOCUMENT } from '@/core/cgp/presets';

describe('CGP v1.0 Protocol & Fault-Tolerant Parser', () => {
  it('parses a full CGP v1.0 document cleanly with zero warnings', () => {
    const json = JSON.stringify(EXAMPLE_CGP_DOCUMENT);
    const res = parseCgpText(json);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.mode).toBe('document');
    expect(res.warnings).toHaveLength(0);
    expect(res.document.recommendations).toHaveLength(4);
    expect(res.document.recommendations[0].id).toBe('coastal_film');
    expect(res.document.recommendations[0].adjustments.light.highlights).toBe(-26);
  });

  it('extracts JSON wrapped in Markdown code fence with prose and repairs trailing commas & comments', () => {
    const aiReply = `
好的！我已经分析了你的海边日落照片，下面是为你定制的 2 套 CGP 方案：

\`\`\`json
{
  "schema_version": "1.0.0",
  "analysis": {
    "scene": "海边日落",
    "issues": ["高光偏硬",],
  },
  "recommendations": [
    {
      "id": "sunset_film",
      "name": "落日胶片",
      "recommended": true,
      "reason": "柔和暖金高光",
      // 稀疏增量参数
      "adjustments": {
        "light": { "exposure_ev": +0.25, "highlights": -25, },
        "color": { "temperature": 12, "vibrance": 15, },
      },
    },
  ],
}
\`\`\`

希望你喜欢这套调色方案！
`;
    const res = parseCgpText(aiReply);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.document.recommendations[0].name).toBe('落日胶片');
    expect(res.document.recommendations[0].adjustments.light.exposure_ev).toBe(0.25);
    expect(res.document.recommendations[0].adjustments.color.temperature).toBe(12);
    expect(res.warnings.some((w) => w.code === 'repaired')).toBe(true);
  });

  it('maps common LLM aliases, clamps out-of-range numbers, sanitizes curves, and validates Phase 2 spatial params', () => {
    const messy = JSON.stringify({
      schema_version: '1.1.0',
      recommendations: [
        {
          id: 'messy_test',
          name: '测试兼容',
          adjustments: {
            light: {
              exposure: 9.5, // alias + out of range -> clamped to 4
              black_point: -150, // alias + clamped to -100
              contrast: 200, // clamped to 100
            },
            color: {
              temp: -120, // alias + clamped to -100
            },
            hsl: {
              cyan: { hue: 15, luminance: 20 }, // aliases cyan->aqua, luminance->lightness
              unknown_band: { hue: 10 }, // ignored warning
            },
            curves: {
              master: [
                [255, 240],
                [0, 10],
                [128, 140],
              ], // 0..255 unsorted -> sorted [0,1]
            },
            details: {
              sharpen: 30, // alias -> sharpness
              clarity: 25, // Phase 2 first-class spatial param!
              texture: -15,
              de_haze: 18, // alias -> dehaze
              noise_reduction: 35, // alias -> denoise
            },
          },
        },
      ],
    });

    const res = parseCgpText(messy);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const adj = res.document.recommendations[0].adjustments;
    expect(adj.light.exposure_ev).toBe(4);
    expect(adj.light.blacks).toBe(-100);
    expect(adj.light.contrast).toBe(100);
    expect(adj.color.temperature).toBe(-100);
    expect(adj.hsl.aqua.hue).toBe(15);
    expect(adj.hsl.aqua.lightness).toBe(20);
    expect(adj.details.sharpness).toBe(30);
    expect(adj.details.clarity).toBe(25);
    expect(adj.details.texture).toBe(-15);
    expect(adj.details.dehaze).toBe(18);
    expect(adj.details.denoise).toBe(35);
    expect(adj.curves.rgb[0][0]).toBe(0);
    expect(adj.curves.rgb[2][0]).toBe(1);
    expect(adj.curves.rgb[1][0]).toBeCloseTo(128 / 255, 3);

    const codes = new Set(res.warnings.map((w) => w.code));
    expect(codes.has('alias')).toBe(true);
    expect(codes.has('clamped')).toBe(true);
    expect(codes.has('curve_sanitized')).toBe(true);
    expect(codes.has('ignored')).toBe(true);
  });

  it('supports pasting raw adjustments object directly', () => {
    const raw = JSON.stringify({
      light: { exposure_ev: -0.4, fade: 10 },
      color: { saturation: -100 },
    });
    const res = parseCgpText(raw);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.mode).toBe('raw_adjustments');
    expect(res.document.recommendations[0].adjustments.light.exposure_ev).toBe(-0.4);
    expect(res.document.recommendations[0].adjustments.color.saturation).toBe(-100);
  });

  it('safely rejects empty, truncated, oversized, and non-JSON/script inputs without throwing', () => {
    expect(parseCgpText('').ok).toBe(false);
    expect(parseCgpText('   ').ok).toBe(false);
    expect(parseCgpText('alert("xss")').ok).toBe(false);
    expect(parseCgpText('{"recommendations": [{"id": "cut"').ok).toBe(false);
    expect(parseCgpText('{"schema_version":"1.0.0","recommendations":[]}').ok).toBe(false);
    expect(parseCgpText('x'.repeat(600 * 1024)).ok).toBe(false);
  });

  it('encodes sparse delta adjustments and round-trips through URL hash codec', () => {
    const def = createDefaultAdjustments();
    expect(isIdentityAdjustments(def)).toBe(true);
    expect(toSparseAdjustments(def)).toEqual({});

    const custom = mergeAdjustments(def, {
      master_strength: 85,
      light: { exposure_ev: 0.35, highlights: -22 },
      color: { temperature: -10, vibrance: 18 },
      hsl: { blue: { hue: -12, saturation: 14, lightness: 5 } },
      details: { grain: 20, vignette: -15 },
    });

    const sparse = toSparseAdjustments(custom);
    expect(sparse.light?.contrast).toBeUndefined();
    expect(sparse.hsl?.red).toBeUndefined();
    expect(sparse.hsl?.blue?.hue).toBe(-12);

    const hash = encodeRecipeToHash(custom, '海边测试配方');
    expect(hash.startsWith('#cgp=')).toBe(true);
    const decoded = decodeRecipeFromHash(hash);
    expect(decoded).not.toBeNull();
    expect(decoded!.name).toBe('海边测试配方');
    expect(decoded!.adjustments.light.exposure_ev).toBe(0.35);
    expect(decoded!.adjustments.hsl.blue.hue).toBe(-12);
    expect(decoded!.adjustments.details.grain).toBe(20);
    expect(decoded!.adjustments.master_strength).toBe(85);

    // Invalid hash returns null safely
    expect(decodeRecipeFromHash('#cgp=!!!corrupt!!!')).toBeNull();
    expect(decodeRecipeFromHash('#other=123')).toBeNull();
  });

  it('parses CGP v1.2 camera Log / HDR input_profile aliases and preserves input_profile in sparse & hash codecs', () => {
    const logDoc = JSON.stringify({
      schema_version: '1.2.0',
      recommendations: [
        {
          id: 'sony_cine',
          name: 'Sony S-Log3 电影还原',
          adjustments: {
            log_profile: 'slog3', // alias -> input_profile: 's_log3'
            light: { exposure_ev: 0.2 },
          },
        },
        {
          id: 'apple_log_hdr',
          name: 'Apple Log 电影感',
          adjustments: {
            input_profile: 'apple_log',
            color: { temperature: 8 },
          },
        },
      ],
    });
    const res = parseCgpText(logDoc);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.document.recommendations[0].adjustments.input_profile).toBe('s_log3');
    expect(res.document.recommendations[1].adjustments.input_profile).toBe('apple_log');
    expect(res.warnings.some((w) => w.code === 'alias' && w.path.includes('input_profile'))).toBe(true);

    const sparse = toSparseAdjustments(res.document.recommendations[1].adjustments);
    expect(sparse.input_profile).toBe('apple_log');

    const hash = encodeRecipeToHash(res.document.recommendations[1].adjustments, 'Apple Log Look');
    const decoded = decodeRecipeFromHash(hash);
    expect(decoded?.adjustments.input_profile).toBe('apple_log');
  });
});
