import {
  CGP_CAPABILITY_PROFILE,
  CGP_PIPELINE_VERSION,
  CGP_SCHEMA_VERSION,
  CgpDocument,
  GradingAdjustments,
  PartialGradingAdjustments,
} from './types';
import { createDefaultAdjustments, mergeAdjustments } from './defaults';

export interface BuiltInLutMeta {
  id: string;
  name: string;
  description: string;
  url: string;
  input_space: 'srgb';
}

export interface BuiltInStylePreset {
  id: string;
  name: string;
  tag: string;
  description: string;
  adjustments: GradingAdjustments;
}

export const BUILT_IN_LUTS: BuiltInLutMeta[] = [
  {
    id: 'kodak_coastal_2383',
    name: 'Kodak Coastal 2383',
    description: '经典胶片印片曲线：暖日高光、通透青蓝暗部与柔和胶片反差',
    url: './luts/kodak_coastal_2383.cube',
    input_space: 'srgb',
  },
  {
    id: 'fuji_clean_air',
    name: 'Fuji Clean Air',
    description: '日系清透空气感：轻抬阴影黑位、青绿通透、柔和粉彩高光',
    url: './luts/fuji_clean_air.cube',
    input_space: 'srgb',
  },
  {
    id: 'cinematic_teal_amber',
    name: 'Cinematic Teal & Amber',
    description: '现代电影青橙分离：深邃冷青阴影衬托琥珀暖调主体',
    url: './luts/cinematic_teal_amber.cube',
    input_space: 'srgb',
  },
  {
    id: 'silver_tri_x',
    name: 'Silver Tri-X B&W',
    description: '经典银盐黑白纪实：压暗天空、扎实反差与微暖银盐纸基',
    url: './luts/silver_tri_x.cube',
    input_space: 'srgb',
  },
];

function makePreset(
  id: string,
  name: string,
  tag: string,
  description: string,
  partial: PartialGradingAdjustments,
): BuiltInStylePreset {
  return {
    id,
    name,
    tag,
    description,
    adjustments: mergeAdjustments(createDefaultAdjustments(), partial),
  };
}

/**
 * Pure-parameter built-in CGP style presets.
 * Clicking any preset strictly applies its grading parameters onto the user's currently imported photo.
 */
export const BUILT_IN_STYLE_PRESETS: BuiltInStylePreset[] = [
  makePreset('coastal_film', '海边胶片', '胶片', '柔化高光 + 通透青蓝 + 暖金日光与细腻颗粒', {
    master_strength: 92,
    light: {
      exposure_ev: -0.05,
      contrast: -8,
      highlights: -26,
      shadows: 24,
      whites: 6,
      blacks: -6,
      brilliance: 10,
      fade: 8,
    },
    color: { temperature: 6, tint: 3, vibrance: 16, saturation: 4 },
    hsl: {
      blue: { hue: -10, saturation: 12, lightness: 6 },
      aqua: { hue: -6, saturation: 14, lightness: 8 },
      orange: { hue: 4, saturation: 10, lightness: 4 },
      green: { hue: -12, saturation: -14, lightness: 6 },
    },
    curves: {
      rgb: [
        [0, 0.03],
        [0.25, 0.27],
        [0.5, 0.52],
        [0.78, 0.8],
        [1, 0.98],
      ],
    },
    color_wheels: {
      shadows: { hue: 205, saturation: 14, luminance: 0 },
      highlights: { hue: 42, saturation: 16, luminance: 0 },
    },
    details: { sharpness: 12, vignette: -12, grain: 14, grain_size: 38 },
  }),

  makePreset('natural_clarity', '自然通透', '自然', '克制校准动态范围，压高光提阴影，还原干净通透感', {
    light: {
      exposure_ev: 0.05,
      contrast: 8,
      highlights: -30,
      shadows: 26,
      whites: 8,
      blacks: -4,
      brilliance: 14,
    },
    color: { temperature: 2, tint: 1, vibrance: 12, saturation: 2 },
    hsl: {
      blue: { hue: -2, saturation: 8, lightness: 4 },
      orange: { hue: 0, saturation: 6, lightness: 2 },
    },
    details: { sharpness: 14, vignette: 0, grain: 0 },
  }),

  makePreset('japanese_airy', '日系清透', '日系', '轻盈微过曝、低反差、抬升暗部与清爽青蓝调', {
    master_strength: 90,
    light: {
      exposure_ev: 0.25,
      contrast: -16,
      highlights: -22,
      shadows: 36,
      whites: 10,
      blacks: 8,
      fade: 12,
    },
    color: { temperature: -12, tint: -2, vibrance: 10, saturation: -8 },
    hsl: {
      blue: { hue: -18, saturation: 8, lightness: 16 },
      aqua: { hue: -8, saturation: 16, lightness: 12 },
      yellow: { hue: 6, saturation: -14, lightness: 8 },
      green: { hue: 12, saturation: -20, lightness: 10 },
    },
    curves: {
      rgb: [
        [0, 0.05],
        [0.3, 0.34],
        [0.7, 0.74],
        [1, 0.99],
      ],
    },
    details: { sharpness: 6, vignette: 0, grain: 10, grain_size: 30 },
  }),

  makePreset('cinematic_teal_orange', '电影青橙', '电影', '青色阴影与琥珀暖光分离，电影质感对比与轻暗角', {
    master_strength: 88,
    light: {
      exposure_ev: -0.1,
      contrast: 20,
      highlights: -24,
      shadows: 12,
      whites: 12,
      blacks: -16,
      fade: 5,
    },
    color: { temperature: 10, tint: 4, vibrance: 18, saturation: 6 },
    hsl: {
      blue: { hue: -16, saturation: 14, lightness: -8 },
      orange: { hue: -4, saturation: 18, lightness: 4 },
      green: { hue: -25, saturation: -30, lightness: -10 },
    },
    color_wheels: {
      shadows: { hue: 196, saturation: 28, luminance: -4 },
      midtones: { hue: 35, saturation: 10, luminance: 0 },
      highlights: { hue: 36, saturation: 26, luminance: 2 },
      blending: 55,
    },
    details: { sharpness: 14, vignette: -24, grain: 16, grain_size: 40 },
  }),

  makePreset('hk_neon_retro', '港风霓虹', '港风', '幽微青绿阴影 + 温润洋红琥珀 + 800T 夜景颗粒', {
    master_strength: 94,
    light: {
      exposure_ev: 0.08,
      contrast: 14,
      highlights: -30,
      shadows: 22,
      blacks: -10,
      fade: 10,
    },
    color: { temperature: -6, tint: -8, vibrance: 16, saturation: 6 },
    hsl: {
      aqua: { hue: -8, saturation: 18, lightness: 6 },
      magenta: { hue: -10, saturation: 16, lightness: 4 },
      orange: { hue: -6, saturation: 14, lightness: 4 },
      blue: { hue: -14, saturation: 10, lightness: -6 },
    },
    color_wheels: {
      shadows: { hue: 168, saturation: 24, luminance: 0 },
      highlights: { hue: 38, saturation: 18, luminance: 2 },
    },
    details: { sharpness: 12, vignette: -20, grain: 22, grain_size: 42 },
  }),

  makePreset('editorial_portrait', '杂志人像', '人像', 'OKLab 肤色保护，肤色干净红润，压沉环境杂色', {
    master_strength: 95,
    light: {
      exposure_ev: 0.08,
      contrast: 8,
      highlights: -14,
      shadows: 16,
      whites: 6,
      blacks: -8,
      brilliance: 8,
      fade: 4,
    },
    color: { temperature: 4, tint: 4, vibrance: 14, saturation: -2 },
    hsl: {
      orange: { hue: -3, saturation: -4, lightness: 6 },
      red: { hue: 4, saturation: 6, lightness: 2 },
      green: { hue: -14, saturation: -18, lightness: -8 },
      blue: { hue: -6, saturation: -10, lightness: 4 },
    },
    color_wheels: {
      shadows: { hue: 210, saturation: 8, luminance: 0 },
      highlights: { hue: 35, saturation: 10, luminance: 0 },
    },
    details: { sharpness: 10, vignette: -10, grain: 8, grain_size: 30 },
  }),

  makePreset('nordic_minimal', '北欧冷淡', '极简', '克制低饱和高级灰，弱化杂乱黄绿，呈现清冷空气感', {
    master_strength: 90,
    light: {
      exposure_ev: 0.14,
      contrast: -4,
      highlights: -10,
      shadows: 18,
      blacks: -4,
      fade: 6,
    },
    color: { temperature: -12, tint: 2, vibrance: -6, saturation: -16 },
    hsl: {
      orange: { hue: -2, saturation: -8, lightness: 8 },
      yellow: { hue: 0, saturation: -28, lightness: 6 },
      green: { hue: 10, saturation: -34, lightness: -4 },
    },
    details: { sharpness: 8, vignette: 0, grain: 6 },
  }),

  makePreset('warm_portra', '暖阳胶片', '暖调', '奶油暖高光 + 温柔暖金中间调 + 哑光胶片阴影', {
    master_strength: 92,
    light: {
      exposure_ev: 0.12,
      contrast: -10,
      highlights: -20,
      shadows: 24,
      fade: 12,
    },
    color: { temperature: 14, tint: 6, vibrance: 10, saturation: -4 },
    hsl: {
      orange: { hue: 2, saturation: 4, lightness: 6 },
      green: { hue: -18, saturation: -22, lightness: 4 },
    },
    curves: {
      rgb: [
        [0, 0.04],
        [0.25, 0.27],
        [0.5, 0.53],
        [0.75, 0.77],
        [1, 0.97],
      ],
    },
    details: { sharpness: 6, vignette: -14, grain: 16, grain_size: 36 },
  }),

  makePreset('silver_mono', '银盐黑白', '黑白', '高反差纪实黑白光影与有机胶片颗粒', {
    light: {
      exposure_ev: 0.12,
      contrast: 32,
      highlights: -12,
      shadows: 12,
      whites: 16,
      blacks: -20,
      fade: 6,
    },
    color: { saturation: -100 },
    curves: {
      rgb: [
        [0, 0.02],
        [0.25, 0.18],
        [0.5, 0.52],
        [0.75, 0.84],
        [1, 0.99],
      ],
    },
    details: { sharpness: 20, vignette: -26, grain: 28, grain_size: 46 },
  }),
];

/** Example CGP v1.0 document used solely for JSON parser testing / schema reference. */
export const EXAMPLE_CGP_DOCUMENT: CgpDocument = {
  schema_version: CGP_SCHEMA_VERSION,
  pipeline_version: CGP_PIPELINE_VERSION,
  capability_profile: CGP_CAPABILITY_PROFILE,
  analysis: {
    scene: '户外自然光场景',
    subject: '主体层次清晰，包含天空与环境背景',
    lighting: '自然光，明暗反差适中',
    exposure_assessment: '整体曝光基本正常，高光细节可进一步柔和保护',
    dynamic_range: '中等偏高动态范围',
    dominant_colors: ['自然蓝', '暖橙', '中性灰'],
    skin_tone_present: false,
    issues: ['高光略硬', '暗部通透度可提升'],
    aesthetic_notes: '适合柔和胶片反差、自然通透或电影冷暖对比方向。',
  },
  recommendations: [
    {
      id: 'coastal_film',
      name: '海边胶片',
      recommended: true,
      tags: ['最佳推荐', '胶片'],
      reason: '柔化高光并提升画面通透感与胶片层次。',
      description: '柔和反差 + 通透蓝青 + 细腻胶片颗粒',
      cautions: ['若画面天空出现轻微软阶，可略回调蓝色饱和度'],
      intensity_default: 92,
      adjustments: BUILT_IN_STYLE_PRESETS[0].adjustments,
    },
    {
      id: 'natural_clarity',
      name: '自然通透',
      recommended: false,
      tags: ['自然真实'],
      reason: '忠实还原现场观感并优化高光阴影平衡。',
      description: '干净克制的曝光与色彩校准',
      cautions: ['适合作为进一步微调的基础方案'],
      intensity_default: 100,
      adjustments: BUILT_IN_STYLE_PRESETS[1].adjustments,
    },
    {
      id: 'japanese_airy',
      name: '日系清透',
      recommended: false,
      tags: ['日系', '空气感'],
      reason: '降低画面厚重感，打造清爽通透氛围。',
      description: '柔和低反差 + 提亮阴影 + 清爽冷青调',
      cautions: ['高光较明亮时可适度压低 highlights'],
      intensity_default: 90,
      adjustments: BUILT_IN_STYLE_PRESETS[2].adjustments,
    },
    {
      id: 'cinematic_teal_orange',
      name: '电影青橙',
      recommended: false,
      tags: ['电影感'],
      reason: '强化冷暖分离与大银幕反差氛围。',
      description: '青色阴影 + 琥珀高光 + 轻柔暗角',
      cautions: ['暗部偏深时可开启溢出提示检查细节'],
      intensity_default: 88,
      adjustments: BUILT_IN_STYLE_PRESETS[3].adjustments,
    },
  ],
};
