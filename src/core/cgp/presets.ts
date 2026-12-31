import {
  CGP_CAPABILITY_PROFILE,
  CGP_PIPELINE_VERSION,
  CGP_SCHEMA_VERSION,
  CgpDocument,
  GradingRecommendation,
} from './types';
import { createDefaultAdjustments, mergeAdjustments } from './defaults';

export interface BuiltInSample {
  id: string;
  name: string;
  subtitle: string;
  url: string;
  cgpDocument: CgpDocument;
}

export interface BuiltInLutMeta {
  id: string;
  name: string;
  description: string;
  url: string;
  input_space: 'srgb';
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

function makeRec(
  partial: Omit<GradingRecommendation, 'adjustments'> & {
    adjustments: Parameters<typeof mergeAdjustments>[1];
  },
): GradingRecommendation {
  return {
    ...partial,
    adjustments: mergeAdjustments(createDefaultAdjustments(), partial.adjustments),
  };
}

export const SAMPLE_CGP_DOCUMENTS: Record<string, CgpDocument> = {
  seaside_golden_hour: {
    schema_version: CGP_SCHEMA_VERSION,
    pipeline_version: CGP_PIPELINE_VERSION,
    capability_profile: CGP_CAPABILITY_PROFILE,
    analysis: {
      scene: '日落海滨海岸线',
      subject: '海平线落日、海浪反光、沙滩前景与左侧绿植岬角',
      lighting: '侧逆光黄金时刻，高光集中于太阳与海面波光，左侧岩石阴影较深',
      exposure_assessment: '整体曝光均衡，太阳核心高光略微刺眼，左侧岬角暗部可适度提亮',
      dynamic_range: '高动态范围场景，明暗反差较大',
      dominant_colors: ['天蓝', '琥珀金', '海青', '暖沙色', '深绿'],
      skin_tone_present: false,
      issues: ['太阳周边高光略硬', '左侧绿植礁石细节偏暗', '海水层次可进一步通透'],
      aesthetic_notes: '适合保留暖金高光的同时强化海水青蓝通透感，或走电影级冷暖分离路线。',
    },
    recommendations: [
      makeRec({
        id: 'coastal_film',
        name: '海边胶片',
        recommended: true,
        tags: ['最佳推荐', '胶片', '通透'],
        reason: '柔化落日刺眼高光，提升海水通透感与礁石暗部细节，并赋予细腻胶片氛围。',
        description: '轻柔胶片反差 + 通透海青蓝 + 暖金日光高光，保留自然不过度的色彩层次。',
        cautions: ['若画面天空出现轻微软阶，可将蓝色饱和度回调 3–5 格'],
        intensity_default: 92,
        adjustments: {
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
              [0.78, 0.80],
              [1, 0.98],
            ],
          },
          color_wheels: {
            shadows: { hue: 205, saturation: 14, luminance: 0 },
            highlights: { hue: 42, saturation: 16, luminance: 0 },
          },
          details: { sharpness: 12, vignette: -12, grain: 14, grain_size: 38 },
        },
      }),
      makeRec({
        id: 'natural_clarity',
        name: '自然通透优化',
        recommended: false,
        tags: ['自然真实', '平衡动态范围'],
        reason: '忠实还原现场肉眼观感，重点解决高光过硬与暗部发闷问题。',
        description: '干净、克制的曝光与色彩校准，适合发朋友圈或作为二次精修起点。',
        cautions: ['保持暗角为 0，确保海岸线四角自然明亮'],
        intensity_default: 100,
        adjustments: {
          light: {
            exposure_ev: 0.05,
            contrast: 8,
            highlights: -32,
            shadows: 28,
            whites: 8,
            blacks: -4,
            brilliance: 14,
          },
          color: { temperature: 2, tint: 1, vibrance: 12, saturation: 2 },
          hsl: {
            blue: { hue: -2, saturation: 8, lightness: 4 },
            orange: { hue: 0, saturation: 6, lightness: 2 },
          },
          details: { sharpness: 16, vignette: 0, grain: 0 },
        },
      }),
      makeRec({
        id: 'japanese_airy_sea',
        name: '日系清透海风',
        recommended: false,
        tags: ['日系', '空气感', '清爽'],
        reason: '降低画面厚重感，将海天推向清爽青蓝调，打造明快轻盈的夏日胶片质感。',
        description: '微微过曝、低反差、抬升阴影、清爽青蓝色调。',
        cautions: ['太阳中心高光较为明亮，如需更多云层细节可压低高光'],
        intensity_default: 90,
        adjustments: {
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
        },
      }),
      makeRec({
        id: 'cinematic_dusk',
        name: '电影琥珀青橙',
        recommended: false,
        tags: ['电影感', '冷暖对比'],
        reason: '强化夕阳暖金与海天冷青的色彩冲突，营造大银幕史诗黄昏氛围。',
        description: '扎实 S 曲线对比 + 青色阴影 + 琥珀高光 + 轻柔电影暗角。',
        cautions: ['对比度较高，注意礁石暗部不要完全死黑'],
        intensity_default: 88,
        adjustments: {
          master_strength: 88,
          light: {
            exposure_ev: -0.15,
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
        },
      }),
    ],
  },

  urban_neon_night: {
    schema_version: CGP_SCHEMA_VERSION,
    pipeline_version: CGP_PIPELINE_VERSION,
    capability_profile: CGP_CAPABILITY_PROFILE,
    analysis: {
      scene: '雨夜都市霓虹街头',
      subject: '城市楼宇剪影、洋红/电青/琥珀霓虹招牌及湿润路面倒影',
      lighting: '低照度混合人工光源，色彩高饱和，暗部占比高',
      exposure_assessment: '夜景暗部氛围到位，局部霓虹灯核心接近高光上限',
      dynamic_range: '高对比夜景，点状强光源与深暗天空并存',
      dominant_colors: ['电光青', '港风洋红', '暖琥珀', '深夜蓝'],
      skin_tone_present: false,
      issues: ['高光灯牌容易溢出丢色', '建筑暗部细节略平'],
      aesthetic_notes: '极适合港风复古胶片、赛博冷青电影或高反差黑白纪实。',
    },
    recommendations: [
      makeRec({
        id: 'hk_neon_retro',
        name: '港风霓虹胶片',
        recommended: true,
        tags: ['最佳推荐', '港风', '王家卫氛围'],
        reason: '压制灯牌高光保留霓虹色彩，暗部注入幽微青绿调，还原 90 年代胶片夜景韵味。',
        description: '青绿阴影 + 温润洋红琥珀高光 + 细腻 800T 电影颗粒。',
        cautions: ['夜景颗粒在暗部较明显，可根据偏好下调 grain 至 15 以内'],
        intensity_default: 94,
        adjustments: {
          master_strength: 94,
          light: {
            exposure_ev: 0.1,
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
        },
      }),
      makeRec({
        id: 'cyber_blade_blue',
        name: '暗夜冷峻赛博',
        recommended: false,
        tags: ['暗黑电影', '冷峻', '高对比'],
        reason: '收紧暗部黑色阶并突出青红霓虹撞色，强化未来都市科技感。',
        description: '深邃夜色 + 锐利霓虹光晕 + 极致冷暖碰撞。',
        cautions: ['黑色色阶较深，建议打开阴影溢出提示确认路面倒影细节'],
        intensity_default: 92,
        adjustments: {
          master_strength: 92,
          light: {
            exposure_ev: -0.05,
            contrast: 24,
            highlights: -18,
            shadows: 8,
            whites: 10,
            blacks: -20,
          },
          color: { temperature: -16, tint: 6, vibrance: 22, saturation: 8 },
          hsl: {
            blue: { hue: -8, saturation: 20, lightness: -10 },
            aqua: { hue: 6, saturation: 24, lightness: 10 },
            magenta: { hue: 6, saturation: 22, lightness: 4 },
          },
          color_wheels: {
            shadows: { hue: 215, saturation: 26, luminance: -4 },
            highlights: { hue: 330, saturation: 12, luminance: 0 },
          },
          details: { sharpness: 20, vignette: -28, grain: 10 },
        },
      }),
      makeRec({
        id: 'noir_street_bw',
        name: '暗夜黑白纪实',
        recommended: false,
        tags: ['黑白', '纪实', '森山大道感'],
        reason: '剥离霓虹色彩干扰，以湿润路面的光影线条与硬朗银盐反差讲故事。',
        description: '高反差黑白光影 + 粗粝银盐颗粒。',
        cautions: ['可叠加内置 Silver Tri-X LUT 获得更强的暗房质感'],
        intensity_default: 100,
        adjustments: {
          light: {
            exposure_ev: 0.15,
            contrast: 34,
            highlights: -10,
            shadows: 12,
            whites: 18,
            blacks: -22,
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
          details: { sharpness: 22, vignette: -30, grain: 32, grain_size: 48 },
        },
      }),
    ],
  },

  portrait_studio_warm: {
    schema_version: CGP_SCHEMA_VERSION,
    pipeline_version: CGP_PIPELINE_VERSION,
    capability_profile: CGP_CAPABILITY_PROFILE,
    analysis: {
      scene: '午后暖阳室内人像/静物棚拍',
      subject: '暖肤色调主体、斜射窗光、室内绿植散景与浅色墙面',
      lighting: '柔和侧逆自然窗光，右侧带冷色天空补光，立体过渡自然',
      exposure_assessment: '曝光准确，高光柔和，整体画面偏温和中性',
      dynamic_range: '中等动态范围，层次平滑',
      dominant_colors: ['自然肤色暖橙', '米白墙面', '龟背竹深绿', '冷天蓝窗边'],
      skin_tone_present: true,
      issues: ['画面层次略显平淡', '肤色橙调与暖木色需避免过度偏黄'],
      aesthetic_notes: '适合保护肤色干净通透，搭配高级商业暖调、杂志胶片或北欧冷淡质感。',
    },
    recommendations: [
      makeRec({
        id: 'editorial_natural_portrait',
        name: '自然通透杂志人像',
        recommended: true,
        tags: ['最佳推荐', '人像肤色', '高级质感'],
        reason: '保持肤色红润干净不发黄，适度压沉绿植与木桌让主体光影更立体通透。',
        description: '利用 OKLab 自然饱和度与橙色微调精准保护肤色，营造温柔阳光杂志感。',
        cautions: ['肤色区域对橙色色相敏感，微调建议保持在 ±6 以内'],
        intensity_default: 95,
        adjustments: {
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
        },
      }),
      makeRec({
        id: 'nordic_minimal_cool',
        name: '北欧清冷极简',
        recommended: false,
        tags: ['北欧冷淡', '极简', '高级灰'],
        reason: '降低环境暖黄与绿色干扰，强调干净高级灰与通透冷调自然光。',
        description: '低饱和莫兰迪色系 + 清冷高光 + 细腻通透肤质。',
        cautions: ['若肤色显得偏苍白，可将色温回调至 -4 左右'],
        intensity_default: 90,
        adjustments: {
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
        },
      }),
      makeRec({
        id: 'warm_portra_film',
        name: '暖阳胶片 Portra',
        recommended: false,
        tags: ['胶片', '暖调', '柔美'],
        reason: '放大午后斜阳的奶油暖调与柔和胶片颗粒，赋予复古人像温度。',
        description: '奶油高光 + 温柔暖金中间调 + 柔和哑光暗部。',
        cautions: ['暖调明显，适合搭配轻度颗粒保留有机质感'],
        intensity_default: 92,
        adjustments: {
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
        },
      }),
    ],
  },
};

export interface BuiltInStylePack {
  id: string;
  name: string;
  subtitle: string;
  cgpDocument: CgpDocument;
}

export const BUILT_IN_STYLE_PACKS: BuiltInStylePack[] = [
  {
    id: 'seaside_golden_hour',
    name: '风光胶片',
    subtitle: '胶片 · 日系 · 青橙',
    cgpDocument: SAMPLE_CGP_DOCUMENTS.seaside_golden_hour,
  },
  {
    id: 'urban_neon_night',
    name: '港风夜景',
    subtitle: '霓虹 · 赛博 · 黑白',
    cgpDocument: SAMPLE_CGP_DOCUMENTS.urban_neon_night,
  },
  {
    id: 'portrait_studio_warm',
    name: '人像杂志',
    subtitle: '自然肤色 · 北欧 · Portra',
    cgpDocument: SAMPLE_CGP_DOCUMENTS.portrait_studio_warm,
  },
];

export const BUILT_IN_SAMPLES: BuiltInSample[] = [
  {
    id: 'seaside_golden_hour',
    name: '日落海滨',
    subtitle: '高光与海天层次测试',
    url: './samples/seaside_golden_hour.jpg',
    cgpDocument: SAMPLE_CGP_DOCUMENTS.seaside_golden_hour,
  },
  {
    id: 'urban_neon_night',
    name: '雨夜霓虹',
    subtitle: '港风夜景与冷暖碰撞',
    url: './samples/urban_neon_night.jpg',
    cgpDocument: SAMPLE_CGP_DOCUMENTS.urban_neon_night,
  },
  {
    id: 'portrait_studio_warm',
    name: '午后棚拍',
    subtitle: '肤色保护与室内窗光',
    url: './samples/portrait_studio_warm.jpg',
    cgpDocument: SAMPLE_CGP_DOCUMENTS.portrait_studio_warm,
  },
];
