import {
  CGP_CAPABILITY_PROFILE,
  CGP_PIPELINE_VERSION,
  CGP_SCHEMA_VERSION,
  GradingAdjustments,
  SourceContext,
} from '../cgp/types';
import { toSparseAdjustments } from '../cgp/defaults';

export type AiPromptMode =
  | 'smart_recommend'
  | 'custom_style'
  | 'reference_match'
  | 'iterative_refine';

export interface PromptBuildOptions {
  mode: AiPromptMode;
  styleRequest?: string;
  refineRequest?: string;
  currentAdjustments?: GradingAdjustments;
  sourceContext?: SourceContext;
  recommendationCount?: number;
  crossShotConsistency?: boolean;
}

export const STYLE_QUICK_CHIPS: string[] = [
  '胶片质感',
  '日系清透',
  '海边胶片',
  '电影青橙',
  '港风复古',
  '暗黑电影感',
  '北欧冷淡风',
  '自然人像',
  '黑白纪实',
  '高级商业摄影',
  '保持肤色自然，让天空更加通透',
];

export const REFINE_QUICK_CHIPS: string[] = [
  '整体再柔和一些',
  '天空太蓝了，自然一点',
  '人物肤色偏黄，更干净红润些',
  '保持现在的色调，但增加通透感',
  '降低电影效果的强度，更耐看',
  '高光压柔和一点，暗部多留些细节',
];

function formatSourceContext(ctx?: SourceContext): string {
  if (!ctx) return '';
  const parts: string[] = [];
  if (ctx.media_type === 'video') parts.push('素材类型：视频关键帧拼图（Contact Sheet）');
  if (ctx.width && ctx.height) parts.push(`分辨率 ${ctx.width}×${ctx.height}`);
  if (ctx.duration_sec) parts.push(`时长 ${ctx.duration_sec.toFixed(1)}s`);
  if (ctx.fps) parts.push(`帧率 ${Math.round(ctx.fps * 10) / 10}fps`);
  if (ctx.video_codec) parts.push(`视频编码 ${ctx.video_codec}`);
  if (ctx.audio_codec) parts.push(`音轨 ${ctx.audio_codec}`);
  if (ctx.input_profile && ctx.input_profile !== 'standard') {
    parts.push(`输入色彩配置 / Log：${ctx.input_profile}（引擎已内置精确 IDT 转换）`);
  }
  if (ctx.keyframe_count) {
    parts.push(`附带均匀抽取关键帧 ${ctx.keyframe_count} 张`);
  }
  if (ctx.color_space) parts.push(`色彩空间 ${ctx.color_space}`);
  if (ctx.camera_make || ctx.camera_model) {
    parts.push(`拍摄设备 ${[ctx.camera_make, ctx.camera_model].filter(Boolean).join(' ')}`);
  }
  if (ctx.has_hdr_gain_map) {
    parts.push('原图含 HDR Gain Map（当前在 SDR 管线预览，请特别注意保护高光平滑过渡）');
  }
  if (parts.length === 0) return '';
  return `\n【素材元信息（仅辅助判断，不会上传原图/原视频至服务器）】\n- ${parts.join('；')}\n`;
}

const CGP_ENGINE_SPEC_BLOCK = `
【调色引擎协议：Color Grading Protocol (CGP v${CGP_SCHEMA_VERSION}, profile: ${CGP_CAPABILITY_PROFILE})】
本引擎使用线性光 + OKLab 感知空间 + 浮点 GPU 管线，请**只输出引擎实际支持的以下字段**，且遵守**稀疏增量原则（仅输出非默认值的参数，为 0 或未改动的字段请省略以精简 JSON）**：

1. light（基础光影，线性/色调映射）：
   - exposure_ev: -4.0 .. +4.0（EV 曝光补偿，日常微调通常在 -0.6 .. +0.6）
   - contrast: -100 .. +100（以中灰为锚点的对比度）
   - highlights: -100 .. +100（高光压缩/提亮）
   - shadows: -100 .. +100（阴影提亮/压暗）
   - whites: -100 .. +100（白色色阶）
   - blacks: -100 .. +100（黑色色阶）
   - brilliance: -100 .. +100（智能鲜明度/中暗部通透）
   - fade: 0 .. 100（胶片黑位抬升/哑光感）
1b. tone（电影级影调与抗 Smart HDR 平坦感）：
   - filmic_shoulder: 0 .. 100（Filmic 高光肩部滚降与自然退饱和，柔化刺眼高光）
   - shadow_toe: 0 .. 100（自然暗部黑位扎根，修复手机 Smart HDR 暗部发灰平坦）
   - local_contrast: -100 .. +100（宽半径立体光影层次）
2. color（色彩与白平衡）：
   - temperature: -100 .. +100（相对色温：负偏冷蓝，正偏暖黄）
   - tint: -100 .. +100（相对色调：负偏绿，正偏洋红）
   - vibrance: -100 .. +100（OKLab 肤色保护自然饱和度）
   - saturation: -100 .. +100（全局饱和度，-100 为黑白）
3. hsl（8 色带独立混合器，每个色带可选 hue / saturation / lightness，范围 -100 .. +100）：
   - 色带名：red, orange, yellow, green, aqua, blue, purple, magenta
   - 提示：人物肤色主要落在 orange 与少量 red，请谨慎调节避免肤色发黄发绿。
4. curves（单调三次样条曲线，防过冲，控制点 [[x,y], ...] 范围 0..1，x 递增）：
   - 通道名：rgb, red, green, blue（仅需要定制色调曲线时输出）
5. color_wheels（Shadows / Midtones / Highlights / Global 色彩平衡）：
   - shadows / midtones / highlights / global: { hue: 0..360, saturation: 0..100, luminance: -100..100 }
   - blending: 0..100（默认 50），balance: -100..100（默认 0）
6. details（细节、空间卷积滤镜与胶片质感）：
   - sharpness: 0 .. 100（亮度反锐化 USM）
   - clarity: -100 .. +100（多 Pass 中频局部对比度，增强通透与立体感；负值柔化氛围）
   - texture: -100 .. +100（高频微纹理增强/柔化，人像磨皮可轻微负值，风光质感可正值）
   - dehaze: -100 .. +100（暗通道大气去雾：正值穿透雾霾提纯色彩，负值营造柔雾空气感）
   - denoise: 0 .. 100（保边双边滤波亮度降噪，夜景高 ISO 可用 15..45）
   - color_denoise: 0 .. 100（色度独立降噪，消除高感彩噪而不模糊细节）
   - anti_oversharpen: 0 .. 100（边缘感知去手机过度锐化硬边光晕，保持真实纹理）
   - bloom: 0 .. 100（光学柔焦高光晕染/微弱胶片光晕，人像与夜景可用 8..30）
   - vignette: -100 .. +100（负值暗角，正值亮角）
   - grain: 0 .. 100（胶片颗粒强度），grain_size: 0 .. 100（颗粒粗细，默认 35）
7. input_profile（可选，相机 Log / HDR 输入色彩转换 IDT，默认 "standard" 可省略）：
   - 可选："standard" | "rec709" | "apple_log" | "s_log3" | "c_log3" | "d_log_m" | "hlg" | "pq"
   - 提示：若素材已识别为 Log/HDR 或画面呈典型灰片特征，可指定对应 input_profile，再叠加温和的创意微调。
8. lut（可选，仅在明确需要内置 3D LUT 叠加时填写，否则省略）：
   - 内置 id 可选："kodak_coastal_2383" | "fuji_clean_air" | "cinematic_teal_amber" | "silver_tri_x"
   - 结构：{ "id": "...", "name": "...", "strength": 0..100, "input_space": "srgb" }
`.trim();

const OUTPUT_FORMAT_BLOCK = `
【严格输出格式要求】
- 请仅输出一个完整、合法的 JSON 对象（可用 \`\`\`json 代码块包裹），不要夹杂注释或尾逗号。
- 所有方案必须针对**当前这张原始照片的具体曝光、色温和色彩分布**量身定制，严禁套用千篇一律的模板数值。
- 若画面存在人物，请确保肤色自然健康，并在 cautions 中标出需要注意的画面细节。

JSON 结构模板：
\`\`\`json
{
  "schema_version": "${CGP_SCHEMA_VERSION}",
  "pipeline_version": "${CGP_PIPELINE_VERSION}",
  "capability_profile": "${CGP_CAPABILITY_PROFILE}",
  "analysis": {
    "scene": "场景描述",
    "subject": "画面主体",
    "lighting": "光线方向与性质",
    "exposure_assessment": "曝光评估",
    "dynamic_range": "动态范围评估",
    "dominant_colors": ["主色1", "主色2"],
    "skin_tone_present": false,
    "issues": ["原片存在的问题1", "问题2"],
    "aesthetic_notes": "适合的审美方向简析"
  },
  "recommendations": [
    {
      "id": "unique_snake_id",
      "name": "中文风格名",
      "recommended": true,
      "tags": ["最佳推荐", "风格标签"],
      "reason": "为什么适合当前这张照片",
      "description": "调色视觉效果描述",
      "cautions": ["需要注意的细节提示"],
      "intensity_default": 90,
      "adjustments": {
        "light": { "exposure_ev": -0.1, "highlights": -20, "shadows": 18 },
        "color": { "temperature": 6, "vibrance": 14 },
        "hsl": { "blue": { "hue": -8, "saturation": 10, "lightness": 6 } },
        "curves": { "rgb": [[0, 0.02], [0.25, 0.27], [0.5, 0.52], [0.75, 0.77], [1, 0.99]] },
        "details": { "sharpness": 10, "vignette": -10, "grain": 10 }
      }
    }
  ]
}
\`\`\`
`.trim();

/**
 * Builds a ready-to-copy multimodal AI prompt strictly synchronized with the Phase 1 engine.
 */
export function buildAiPrompt(options: PromptBuildOptions): string {
  const count = Math.min(5, Math.max(3, options.recommendationCount ?? 4));
  const ctxBlock = formatSourceContext(options.sourceContext);
  const isVideo = options.sourceContext?.media_type === 'video';
  const videoGuidance = isVideo
    ? [
        '【视频多帧与跨镜头色彩一致性要求】',
        '- 你看到的是一张由视频关键帧拼接而成的 Contact Sheet，代表整段视频随时间变化的光线与构图。',
        '- 请综合全部关键帧的亮度起伏、白平衡稳定度与肤色表现生成一套**全片通用、不会在亮暗镜头间引发闪烁或高光爆裂**的参数。',
        options.crossShotConsistency
          ? '- **跨镜头一致性优先**：请保持中性稳健的基调、温和的局部空间滤镜（clarity/dehaze 控制在适度区间）与可跨镜头复用的色轮/曲线关系。'
          : '- 请在 cautions 中特别指出不同时间戳画面可能存在的曝光或色温波动。',
        '',
      ].join('\n')
    : '';

  if (options.mode === 'smart_recommend') {
    return [
      '你是一名资深商业摄影师、电影调色师（Colorist）与数字影像色彩科学家。',
      isVideo
        ? '请仔细分析我提供的视频关键帧拼图（Contact Sheet），不要重绘画面内容，只需通过非破坏性调色参数为整段视频设计专业电影调色方案。'
        : '请仔细分析我提供的这张原始照片，不要重新绘制或修改画面内容，只需通过非破坏性调色参数为它设计专业调色方案。',
      ctxBlock,
      videoGuidance,
      '【分析维度】',
      '请全面评估：拍摄场景、画面主体、曝光情况、光线方向与强度、高光与阴影细节、色彩分布、白平衡、人物肤色（如有）、画面氛围、动态范围以及原片存在的具体问题。',
      '',
      `【推荐要求】请基于当前${isVideo ? '视频多帧' : '照片'}特点，给出 ${count} 套彼此有明显区分度的高品质自适应调色方案：`,
      '1. 最佳推荐方案（recommended: true，最契合当前画面的高级感主推方案）',
      '2. 自然优化方案（克制真实、校正曝光/白平衡/通透度）',
      '3. 胶片/情绪风格方案（如胶片质感、日系清透、港风等适配当前画面的艺术风格）',
      '4. 进阶创意方案（如电影冷暖对比、极简高级灰或黑白纪实等差异化选择）',
      '',
      CGP_ENGINE_SPEC_BLOCK,
      '',
      OUTPUT_FORMAT_BLOCK,
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (options.mode === 'custom_style') {
    const intent = (options.styleRequest || '胶片质感，画面通透自然').trim();
    return [
      '你是一名资深摄影与影视调色师（Colorist）。请结合我提供的原始素材与我的目标风格需求，生成自适应的非破坏性调色方案。',
      ctxBlock,
      videoGuidance,
      `【我的目标风格需求】\n「${intent}」`,
      '',
      '【任务要求】',
      '- 请先分析原始照片的光线、曝光、白平衡、主色与肤色情况，判断当前画面距离目标风格还差什么。',
      '- 生成 3 套不同演绎程度的方案：',
      '  1. 核心贴合方案（recommended: true，精准实现用户描述的风格，同时自然适配原片条件）',
      '  2. 克制自然版（保留更多原片真实感，更耐看）',
      '  3. 氛围强化版（风格张力更强，更有视觉情绪）',
      '',
      CGP_ENGINE_SPEC_BLOCK,
      '',
      OUTPUT_FORMAT_BLOCK,
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (options.mode === 'reference_match') {
    const extra = options.styleRequest?.trim()
      ? `\n补充偏好：${options.styleRequest.trim()}`
      : '';
    return [
      '你是一名专业电影调色师。我将向你提供【两张图片】：',
      '- 图 1（原图）：需要调色的原始照片。',
      '- 图 2（风格参考图）：我希望借鉴其色彩美学与明暗关系的参考照片。',
      ctxBlock,
      `【任务要求】${extra}`,
      '- 深入解构图 2（参考图）的色彩倾向、高光与阴影色偏、明暗反差、色调曲线、饱和度克制程度、胶片颗粒与整体氛围。',
      '- 对比图 1（原图）与图 2 的光线和色彩差异，为图 1 生成**真正适配图 1 画面条件**的 CGP 调色参数（不是机械复制像素，而是迁移色彩关系与氛围，若图 1 含人物需保证肤色自然）。',
      '- 生成 3 套方案：',
      '  1. 高保真参考匹配（recommended: true，精准复现参考图色彩关系与反差）',
      '  2. 柔和自然适配版（降低色偏侵入感，优先保证原图观感舒适）',
      '  3. 氛围增强版（进一步放大参考图的电影/胶片情绪）',
      '',
      CGP_ENGINE_SPEC_BLOCK,
      '',
      OUTPUT_FORMAT_BLOCK,
    ]
      .filter(Boolean)
      .join('\n');
  }

  // iterative_refine
  const feedback = (options.refineRequest || '整体再柔和通透一点，保持现有风格方向').trim();
  const sparseJson = options.currentAdjustments
    ? JSON.stringify(toSparseAdjustments(options.currentAdjustments), null, 2)
    : '{}';

  return [
    '你是一名资深调色师。请基于我当前的调色效果（图片中已包含原图与当前效果对比，或当前渲染图）和现有 CGP 参数，按我的修改意见进行**迭代微调**，不要推倒重来。',
    ctxBlock,
    `【我当前的稀疏 CGP 调色参数】\n\`\`\`json\n${sparseJson}\n\`\`\``,
    '',
    `【我的微调需求】\n「${feedback}」`,
    '',
    '【迭代要求】',
    '- 在保留当前方案整体风格方向的前提下，精准修正我指出的问题（例如局部色相、高光柔和度、肤色或饱和度）。',
    '- 输出 2–3 套微调方案：',
    '  1. 精准微调版（recommended: true，直接满足修改意见）',
    '  2. 进阶优化版（在满足修改意见的基础上，进一步微调光影层次）',
    '',
    CGP_ENGINE_SPEC_BLOCK,
    '',
    OUTPUT_FORMAT_BLOCK,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Generates an Open JSON Schema (Draft 2020-12) document describing CGP v1.0 for documentation & tooling.
 */
export function generateCgpJsonSchema(): Record<string, unknown> {
  const num = (minimum: number, maximum: number, def?: number) => ({
    type: 'number',
    minimum,
    maximum,
    ...(def !== undefined ? { default: def } : {}),
  });

  const hslBand = {
    type: 'object',
    additionalProperties: false,
    properties: {
      hue: num(-100, 100, 0),
      saturation: num(-100, 100, 0),
      lightness: num(-100, 100, 0),
    },
  };

  const curve = {
    type: 'array',
    minItems: 2,
    maxItems: 16,
    items: {
      type: 'array',
      prefixItems: [num(0, 1), num(0, 1)],
      minItems: 2,
      maxItems: 2,
    },
  };

  const wheel = {
    type: 'object',
    additionalProperties: false,
    properties: {
      hue: num(0, 360, 0),
      saturation: num(0, 100, 0),
      luminance: num(-100, 100, 0),
    },
  };

  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: `https://ai-color-grading-studio.local/schemas/cgp-${CGP_SCHEMA_VERSION}.schema.json`,
    title: `Color Grading Protocol (CGP) v${CGP_SCHEMA_VERSION}`,
    type: 'object',
    required: ['schema_version', 'recommendations'],
    properties: {
      schema_version: { type: 'string', const: CGP_SCHEMA_VERSION },
      pipeline_version: { type: 'string', default: CGP_PIPELINE_VERSION },
      capability_profile: { type: 'string', default: CGP_CAPABILITY_PROFILE },
      analysis: {
        type: 'object',
        properties: {
          scene: { type: 'string' },
          subject: { type: 'string' },
          lighting: { type: 'string' },
          exposure_assessment: { type: 'string' },
          dynamic_range: { type: 'string' },
          dominant_colors: { type: 'array', items: { type: 'string' } },
          skin_tone_present: { type: 'boolean' },
          issues: { type: 'array', items: { type: 'string' } },
          aesthetic_notes: { type: 'string' },
        },
      },
      recommendations: {
        type: 'array',
        minItems: 1,
        maxItems: 10,
        items: {
          type: 'object',
          required: ['id', 'name', 'adjustments'],
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            recommended: { type: 'boolean', default: false },
            tags: { type: 'array', items: { type: 'string' } },
            reason: { type: 'string' },
            description: { type: 'string' },
            cautions: { type: 'array', items: { type: 'string' } },
            intensity_default: num(0, 100, 100),
            adjustments: {
              type: 'object',
              properties: {
                master_strength: num(0, 100, 100),
                input_profile: {
                  type: 'string',
                  enum: ['standard', 'rec709', 'apple_log', 's_log3', 'c_log3', 'd_log_m', 'hlg', 'pq'],
                  default: 'standard',
                },
                light: {
                  type: 'object',
                  properties: {
                    exposure_ev: num(-4, 4, 0),
                    contrast: num(-100, 100, 0),
                    highlights: num(-100, 100, 0),
                    shadows: num(-100, 100, 0),
                    whites: num(-100, 100, 0),
                    blacks: num(-100, 100, 0),
                    brilliance: num(-100, 100, 0),
                    fade: num(0, 100, 0),
                  },
                },
                tone: {
                  type: 'object',
                  properties: {
                    filmic_shoulder: num(0, 100, 0),
                    shadow_toe: num(0, 100, 0),
                    local_contrast: num(-100, 100, 0),
                  },
                },
                color: {
                  type: 'object',
                  properties: {
                    temperature: num(-100, 100, 0),
                    tint: num(-100, 100, 0),
                    vibrance: num(-100, 100, 0),
                    saturation: num(-100, 100, 0),
                  },
                },
                hsl: {
                  type: 'object',
                  properties: {
                    red: hslBand,
                    orange: hslBand,
                    yellow: hslBand,
                    green: hslBand,
                    aqua: hslBand,
                    blue: hslBand,
                    purple: hslBand,
                    magenta: hslBand,
                  },
                },
                curves: {
                  type: 'object',
                  properties: {
                    rgb: curve,
                    red: curve,
                    green: curve,
                    blue: curve,
                  },
                },
                color_wheels: {
                  type: 'object',
                  properties: {
                    shadows: wheel,
                    midtones: wheel,
                    highlights: wheel,
                    global: wheel,
                    blending: num(0, 100, 50),
                    balance: num(-100, 100, 0),
                  },
                },
                details: {
                  type: 'object',
                  properties: {
                    sharpness: num(0, 100, 0),
                    clarity: num(-100, 100, 0),
                    texture: num(-100, 100, 0),
                    dehaze: num(-100, 100, 0),
                    denoise: num(0, 100, 0),
                    color_denoise: num(0, 100, 0),
                    anti_oversharpen: num(0, 100, 0),
                    bloom: num(0, 100, 0),
                    vignette: num(-100, 100, 0),
                    grain: num(0, 100, 0),
                    grain_size: num(0, 100, 35),
                  },
                },
                lut: {
                  oneOf: [
                    { type: 'null' },
                    {
                      type: 'object',
                      required: ['id', 'strength'],
                      properties: {
                        id: { type: 'string' },
                        name: { type: 'string' },
                        strength: num(0, 100, 100),
                        input_space: {
                          type: 'string',
                          enum: ['srgb', 'rec709', 'apple_log', 's_log3', 'c_log3', 'd_log_m'],
                        },
                      },
                    },
                  ],
                },
              },
            },
          },
        },
      },
    },
  };
}
