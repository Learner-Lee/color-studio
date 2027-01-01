import {
  CGP_CAPABILITY_PROFILE,
  CGP_PIPELINE_VERSION,
  CGP_SCHEMA_VERSION,
  CgpParseWarning,
  CURVE_CHANNEL_KEYS,
  CurvePoint,
  GradingAdjustments,
  HSL_COLOR_KEYS,
  ImageAnalysis,
  SourceContext,
  TransformAdjustments,
} from '../cgp/types';
import { cloneAdjustments, toSparseAdjustments } from '../cgp/defaults';
import { ParsedCubeLut } from '../color/cubeLut';
import { HistogramData } from '../engine/RenderBackend';
import { computeHistogramFromRgba } from '../engine/HistogramEngine';
import { WebGL2Backend } from '../engine/webgl2/WebGL2Backend';
import { QualityAuditIssue, QualityAuditReport } from './types';

export interface QualityAuditOptions {
  adjustments: GradingAdjustments;
  analysis?: ImageAnalysis | null;
  parseWarnings?: CgpParseWarning[];
  histogram?: HistogramData | null;
  mediaType?: 'photo' | 'video';
}

export interface AutoFixResult {
  fixed: GradingAdjustments;
  changes: string[];
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function checkCurveAnomalies(points: CurvePoint[]): {
  inverted: boolean;
  steepSlope: number;
  range: number;
} {
  if (!points || points.length < 2) {
    return { inverted: false, steepSlope: 1, range: 1 };
  }
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  let inverted = false;
  let maxSlope = 0;

  for (let i = 1; i < sorted.length; i++) {
    const dx = Math.max(0.01, sorted[i][0] - sorted[i - 1][0]);
    const dy = sorted[i][1] - sorted[i - 1][1];
    if (dy < -0.03) {
      inverted = true;
    }
    const slope = Math.abs(dy / dx);
    if (slope > maxSlope) maxSlope = slope;
  }

  const range = Math.abs(sorted[sorted.length - 1][1] - sorted[0][1]);
  return { inverted, steepSlope: maxSlope, range };
}

function regularizeCurve(points: CurvePoint[]): CurvePoint[] {
  if (!points || points.length < 2) {
    return [
      [0, 0],
      [1, 1],
    ];
  }
  const sorted = [...points]
    .map(([x, y]) => [clamp(x, 0, 1), clamp(y, 0, 1)] as CurvePoint)
    .sort((a, b) => a[0] - b[0]);

  const out: CurvePoint[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const [x, rawY] = sorted[i];
    if (i === 0) {
      out.push([Number(x.toFixed(3)), Number(clamp(rawY, 0, 0.18).toFixed(3))]);
      continue;
    }
    if (i === sorted.length - 1) {
      const prev = out[i - 1];
      out.push([Number(x.toFixed(3)), Number(clamp(rawY, Math.max(prev[1], 0.85), 1).toFixed(3))]);
      continue;
    }
    const prev = out[i - 1];
    const dx = Math.max(0.02, x - prev[0]);
    // Keep anomalous curves close to identity diagonal (|y - x| <= 0.15) and strictly monotonic
    const diagMin = Math.max(0, x - 0.15);
    const diagMax = Math.min(1, x + 0.15);
    const slopeMin = Math.max(prev[1], prev[1] + dx * 0.25);
    const slopeMax = Math.min(1, prev[1] + dx * 1.85);
    const low = Math.min(slopeMax, Math.max(diagMin, slopeMin));
    const high = Math.max(low, Math.min(diagMax, slopeMax));
    const safeY = clamp(rawY, low, high);
    out.push([Number(x.toFixed(3)), Number(safeY.toFixed(3))]);
  }

  // Ensure end anchor preserves healthy tonal span (>= 0.55)
  const first = out[0];
  const last = out[out.length - 1];
  if (last[1] - first[1] < 0.55) {
    out[0] = [first[0], Number(Math.min(first[1], 0.15).toFixed(3))];
    out[out.length - 1] = [last[0], Number(Math.max(last[1], 0.85).toFixed(3))];
  }
  return out;
}

/**
 * Inspects CGP grading parameters + optional live rendered histogram for exposure clipping,
 * oversaturation, skin-tone shifts, curve inversion/banding, spatial halos, and wheel casts.
 */
export function auditGradingQuality(options: QualityAuditOptions): QualityAuditReport {
  const { adjustments, analysis, parseWarnings = [], histogram = null, mediaType = 'photo' } = options;
  const issues: QualityAuditIssue[] = [];
  const isVideo = mediaType === 'video';
  const skinPresent = Boolean(analysis?.skin_tone_present);

  // 1. Extreme Exposure / Combined Highlight Push
  const exp = adjustments.light.exposure_ev;
  if (Math.abs(exp) > 1.8) {
    issues.push({
      id: 'exp_extreme',
      code: 'exposure_extreme',
      severity: Math.abs(exp) > 2.5 ? 'error' : 'warning',
      title: exp > 0 ? `曝光补偿过高 (${exp > 0 ? '+' : ''}${exp.toFixed(2)} EV)` : `曝光补偿过低 (${exp.toFixed(2)} EV)`,
      detail: '大幅曝光偏移容易导致高光溢出或暗部噪点激增，建议收窄至 ±1.5 EV 以内并配合高光/阴影微调。',
      affectedPath: 'light.exposure_ev',
      canAutoFix: true,
    });
  } else if (exp > 1.1 && adjustments.light.whites > 45 && adjustments.light.highlights > 35) {
    issues.push({
      id: 'exp_stack',
      code: 'exposure_extreme',
      severity: 'warning',
      title: '曝光、白场与高光叠加拉升过猛',
      detail: '同时大幅提升 exposure_ev、whites 与 highlights 极易导致天空或亮部纹理丢失。',
      affectedPath: 'light',
      canAutoFix: true,
    });
  }

  // 2. Live Rendered Histogram Highlight / Shadow Clipping
  if (histogram && histogram.totalPixels > 0) {
    const hiPct = histogram.highlightClippedRatio * 100;
    const shPct = histogram.shadowClippedRatio * 100;
    if (histogram.highlightClippedRatio > 0.08) {
      issues.push({
        id: 'hist_highlight_clip',
        code: 'highlight_clip',
        severity: histogram.highlightClippedRatio > 0.2 ? 'error' : 'warning',
        title: `高光溢出偏高（约 ${hiPct.toFixed(1)}% 像素触顶）`,
        detail: '画面亮部存在较多纯白裁剪区域，建议回调曝光、压低高光或白色色阶以找回层次。',
        affectedPath: 'light.highlights',
        canAutoFix: true,
      });
    }
    if (histogram.shadowClippedRatio > 0.12) {
      issues.push({
        id: 'hist_shadow_crush',
        code: 'shadow_crush',
        severity: histogram.shadowClippedRatio > 0.25 ? 'error' : 'warning',
        title: `暗部死黑偏多（约 ${shPct.toFixed(1)}% 像素触底）`,
        detail: '暗部细节出现大面积裁剪，建议适度提亮阴影或回调黑色色阶。',
        affectedPath: 'light.shadows',
        canAutoFix: true,
      });
    }
  }

  // 3. Oversaturation / Chromatic Clipping
  const { saturation, vibrance, temperature, tint } = adjustments.color;
  const extremeHslSatBands = HSL_COLOR_KEYS.filter((k) => adjustments.hsl[k].saturation >= 65);
  if (saturation > 55 || vibrance > 65 || saturation + vibrance > 90 || extremeHslSatBands.length >= 2) {
    issues.push({
      id: 'oversat',
      code: 'oversaturation',
      severity: saturation > 75 || saturation + vibrance > 115 ? 'error' : 'warning',
      title: '色彩饱和度偏高，存在色溢与色彩断层风险',
      detail: `当前 Saturation=${Math.round(saturation)}、Vibrance=${Math.round(vibrance)}${
        extremeHslSatBands.length > 0 ? `，且 HSL (${extremeHslSatBands.join('/')}) 饱和度偏高` : ''
      }，建议收敛以保持自然质感。`,
      affectedPath: 'color.saturation',
      canAutoFix: true,
    });
  }

  // 4. Skin-Tone Protection Audit
  const orange = adjustments.hsl.orange;
  const red = adjustments.hsl.red;
  const skinShiftHit =
    (skinPresent &&
      (Math.abs(orange.hue) > 18 ||
        orange.saturation > 30 ||
        Math.abs(temperature) > 42 ||
        Math.abs(tint) > 28)) ||
    Math.abs(orange.hue) > 35 ||
    (Math.abs(temperature) > 60 && Math.abs(tint) > 35) ||
    Math.abs(red.hue) > 45;

  if (skinShiftHit) {
    issues.push({
      id: 'skin_tone',
      code: 'skin_tone_risk',
      severity: skinPresent ? 'warning' : 'info',
      title: skinPresent ? '检测到人物肤色可能偏色' : '白平衡或橙红色相偏移较大',
      detail: `橙色色相=${Math.round(orange.hue)}、饱和度=${Math.round(orange.saturation)}，色温=${Math.round(
        temperature,
      )}、色调=${Math.round(tint)}；过大偏移容易导致人物肤色发黄、发绿或蜡像感。`,
      affectedPath: 'hsl.orange',
      canAutoFix: true,
    });
  }

  // 5. Curve Inversion / Extreme Slope / Collapsed Dynamic Range
  const badCurveChannels: string[] = [];
  let hasInvertedCurve = false;
  for (const ch of CURVE_CHANNEL_KEYS) {
    const res = checkCurveAnomalies(adjustments.curves[ch]);
    if (res.inverted || res.steepSlope > 3.2 || res.range < 0.35) {
      badCurveChannels.push(ch.toUpperCase());
      if (res.inverted) hasInvertedCurve = true;
    }
  }
  if (badCurveChannels.length > 0) {
    issues.push({
      id: 'curve_anomaly',
      code: 'curve_anomaly',
      severity: hasInvertedCurve ? 'error' : 'warning',
      title: hasInvertedCurve
        ? `曲线出现反相/倒置 (${badCurveChannels.join(', ')})`
        : `曲线斜率过陡或动态范围压缩过度 (${badCurveChannels.join(', ')})`,
      detail: '异常曲线容易产生色阶断层、负片效应或反差失衡，建议进行单调平滑规整。',
      affectedPath: 'curves',
      canAutoFix: true,
    });
  }

  // 6. Spatial Filter Halo / Video Shimmer Risk
  const clarityLimit = isVideo ? 45 : 65;
  const dehazeLimit = isVideo ? 40 : 60;
  const { clarity, dehaze, sharpness } = adjustments.details;
  if (clarity > clarityLimit || dehaze > dehazeLimit || sharpness > 75) {
    issues.push({
      id: 'spatial_halo',
      code: 'spatial_artifacts',
      severity: clarity > 80 || dehaze > 75 ? 'error' : 'warning',
      title: isVideo ? '局部空间滤镜偏强，视频易出现边缘闪烁/光晕' : '清晰度/去雾/锐化偏高，存在白边光晕风险',
      detail: `当前 Clarity=${Math.round(clarity)}、Dehaze=${Math.round(dehaze)}、Sharpness=${Math.round(
        sharpness,
      )}，建议适度收敛以维持自然过渡。`,
      affectedPath: 'details',
      canAutoFix: true,
    });
  }

  // 7. Extreme Color Wheel Cast
  const wheelZones = ['shadows', 'midtones', 'highlights', 'global'] as const;
  const extremeWheels = wheelZones.filter(
    (z) =>
      adjustments.color_wheels[z].saturation > 55 ||
      Math.abs(adjustments.color_wheels[z].luminance) > 55,
  );
  if (extremeWheels.length > 0) {
    issues.push({
      id: 'wheel_extreme',
      code: 'wheel_cast_extreme',
      severity: 'warning',
      title: `色轮色偏强度过高 (${extremeWheels.join(', ')})`,
      detail: '高饱和色轮容易让中性灰与高光明显染色，建议将色轮饱和度控制在 45 以内。',
      affectedPath: 'color_wheels',
      canAutoFix: true,
    });
  }

  // 8. CGP Parser Sanitization Warning Notice
  const clampWarnings = parseWarnings.filter(
    (w) => w.code === 'clamped' || w.code === 'curve_sanitized',
  );
  if (clampWarnings.length > 0) {
    issues.push({
      id: 'parse_sanitized',
      code: 'parse_clamped',
      severity: 'info',
      title: `AI 原始输出中有 ${clampWarnings.length} 项超界参数已被协议自动限幅`,
      detail: clampWarnings
        .slice(0, 2)
        .map((w) => w.message)
        .join('；'),
      affectedPath: 'cgp',
      canAutoFix: false,
    });
  }

  // Compute 0..100 score
  let penalty = 0;
  for (const issue of issues) {
    if (issue.severity === 'error') penalty += 26;
    else if (issue.severity === 'warning') penalty += 14;
    else penalty += 5;
  }
  const score = Math.max(0, Math.min(100, 100 - penalty));
  const hasError = issues.some((i) => i.severity === 'error');
  const hasWarning = issues.some((i) => i.severity === 'warning');
  const grade: QualityAuditReport['grade'] =
    hasError || score < 65 ? 'risk' : hasWarning || score < 88 ? 'caution' : 'pass';

  const summary =
    grade === 'pass'
      ? '参数分布稳健，曝光、色彩与曲线均处于安全专业区间。'
      : grade === 'caution'
        ? `检出 ${issues.length} 项潜在画面风险，可按需一键本地软修正或让 AI 迭代微调。`
        : `检出严重溢出或异常参数（共 ${issues.length} 项），强烈建议先执行一键软修正或 AI 纠偏。`;

  return {
    timestamp: Date.now(),
    score,
    grade,
    issues,
    summary,
    evaluatedWithHistogram: Boolean(histogram && histogram.totalPixels > 0),
  };
}

/**
 * Deterministically softens only the parameters flagged in a QualityAuditReport,
 * preserving the overall artistic intent while eliminating clipping/banding/skin-shift risks.
 */
export function autoFixGradingQuality(
  adjustments: GradingAdjustments,
  report: QualityAuditReport,
  options: { skinTonePresent?: boolean; mediaType?: 'photo' | 'video' } = {},
): AutoFixResult {
  const fixed = cloneAdjustments(adjustments);
  const changes: string[] = [];
  const codes = new Set(report.issues.map((i) => i.code));
  const isVideo = options.mediaType === 'video';

  if (codes.has('exposure_extreme')) {
    const prevExp = fixed.light.exposure_ev;
    fixed.light.exposure_ev = round1(clamp(prevExp, -1.5, 1.5));
    if (fixed.light.exposure_ev !== prevExp) {
      changes.push(`曝光由 ${prevExp.toFixed(2)} EV 收敛至 ${fixed.light.exposure_ev.toFixed(2)} EV`);
    }
    if (fixed.light.whites > 40 && fixed.light.exposure_ev > 0.8) {
      fixed.light.whites = Math.min(fixed.light.whites, 28);
      fixed.light.highlights = Math.min(fixed.light.highlights, 20);
      changes.push('缓和白场与高光叠加拉升');
    }
  }

  if (codes.has('highlight_clip')) {
    const severeHi = report.issues.some((i) => i.code === 'highlight_clip' && i.severity === 'error');
    if (severeHi) {
      fixed.light.exposure_ev = round1(Math.min(fixed.light.exposure_ev, 0.0));
      fixed.light.highlights = Math.round(clamp(Math.min(fixed.light.highlights - 35, -28), -85, -20));
      fixed.light.whites = Math.round(clamp(Math.min(fixed.light.whites - 30, -10), -70, -5));
    } else {
      if (fixed.light.exposure_ev > 0.2) {
        fixed.light.exposure_ev = round1(Math.max(-0.5, fixed.light.exposure_ev - 0.35));
      }
      fixed.light.highlights = Math.round(clamp(fixed.light.highlights - 22, -85, 20));
      fixed.light.whites = Math.round(clamp(fixed.light.whites - 18, -70, 25));
    }
    changes.push('压低曝光、高光与白场以回收过曝细节');
  }

  if (codes.has('shadow_crush')) {
    const severeSh = report.issues.some((i) => i.code === 'shadow_crush' && i.severity === 'error');
    if (severeSh) {
      fixed.light.exposure_ev = round1(Math.max(fixed.light.exposure_ev, -0.2));
      fixed.light.shadows = Math.round(clamp(Math.max(fixed.light.shadows + 30, 20), 15, 85));
      fixed.light.blacks = Math.round(clamp(Math.max(fixed.light.blacks + 20, 0), 0, 60));
    } else {
      if (fixed.light.exposure_ev < -0.2) {
        fixed.light.exposure_ev = round1(Math.min(0.5, fixed.light.exposure_ev + 0.3));
      }
      fixed.light.shadows = Math.round(clamp(fixed.light.shadows + 24, -20, 85));
      fixed.light.blacks = Math.round(clamp(fixed.light.blacks + 16, -25, 60));
    }
    changes.push('提亮阴影与黑位以找回暗部细节');
  }

  if (codes.has('oversaturation')) {
    const prevSat = fixed.color.saturation;
    const prevVib = fixed.color.vibrance;
    fixed.color.saturation = Math.round(clamp(fixed.color.saturation, -100, 42));
    fixed.color.vibrance = Math.round(clamp(fixed.color.vibrance, -100, 50));
    if (fixed.color.saturation + fixed.color.vibrance > 72) {
      const ratio = 72 / (fixed.color.saturation + fixed.color.vibrance);
      fixed.color.saturation = Math.round(fixed.color.saturation * ratio);
      fixed.color.vibrance = Math.round(fixed.color.vibrance * ratio);
    }
    for (const band of HSL_COLOR_KEYS) {
      if (fixed.hsl[band].saturation > 45) {
        fixed.hsl[band].saturation = 45;
      }
    }
    if (fixed.color.saturation !== prevSat || fixed.color.vibrance !== prevVib) {
      changes.push(
        `收敛饱和度 (${Math.round(prevSat)}→${fixed.color.saturation}) 与自然饱和度 (${Math.round(
          prevVib,
        )}→${fixed.color.vibrance})`,
      );
    } else {
      changes.push('收敛过高 HSL 色带饱和度至 45 以内');
    }
  }

  if (codes.has('skin_tone_risk')) {
    const hueLimit = options.skinTonePresent ? 14 : 24;
    const satLimit = options.skinTonePresent ? 24 : 36;
    fixed.hsl.orange.hue = Math.round(clamp(fixed.hsl.orange.hue, -hueLimit, hueLimit));
    fixed.hsl.orange.saturation = Math.round(clamp(fixed.hsl.orange.saturation, -35, satLimit));
    fixed.hsl.red.hue = Math.round(clamp(fixed.hsl.red.hue, -24, 24));
    fixed.color.temperature = Math.round(clamp(fixed.color.temperature, -38, 38));
    fixed.color.tint = Math.round(clamp(fixed.color.tint, -24, 24));
    changes.push('保护肤色区（收窄橙红色相、色温与色调偏移）');
  }

  if (codes.has('curve_anomaly')) {
    for (const ch of CURVE_CHANNEL_KEYS) {
      const check = checkCurveAnomalies(fixed.curves[ch]);
      if (check.inverted || check.steepSlope > 3.2 || check.range < 0.35) {
        fixed.curves[ch] = regularizeCurve(fixed.curves[ch]);
      }
    }
    changes.push('已对异常曲线执行单调平滑与斜率限幅规整');
  }

  if (codes.has('spatial_artifacts')) {
    const clarityMax = isVideo ? 36 : 52;
    const dehazeMax = isVideo ? 32 : 48;
    fixed.details.clarity = Math.round(clamp(fixed.details.clarity, -60, clarityMax));
    fixed.details.dehaze = Math.round(clamp(fixed.details.dehaze, -50, dehazeMax));
    fixed.details.sharpness = Math.round(clamp(fixed.details.sharpness, 0, 62));
    changes.push('收敛清晰度/去雾/锐化强度，消除边缘光晕');
  }

  if (codes.has('wheel_cast_extreme')) {
    for (const z of ['shadows', 'midtones', 'highlights', 'global'] as const) {
      fixed.color_wheels[z].saturation = Math.round(
        clamp(fixed.color_wheels[z].saturation, 0, 42),
      );
      fixed.color_wheels[z].luminance = Math.round(
        clamp(fixed.color_wheels[z].luminance, -40, 40),
      );
    }
    changes.push('缓和极端色轮染色与亮度偏移');
  }

  return { fixed, changes };
}

/**
 * Builds a concise follow-up BYOK prompt asking the AI to correct specifically detected defects
 * while preserving the intended aesthetic mood.
 */
export function buildQualityCorrectionPrompt(
  adjustments: GradingAdjustments,
  report: QualityAuditReport,
  sourceContext?: SourceContext,
): string {
  const sparseJson = JSON.stringify(toSparseAdjustments(adjustments), null, 2);
  const issueLines = report.issues
    .map((issue, idx) => `${idx + 1}. [${issue.severity.toUpperCase()}] ${issue.title} — ${issue.detail}`)
    .join('\n');

  const mediaHint =
    sourceContext?.media_type === 'video'
      ? '（当前素材为视频，请兼顾跨镜头稳定性与温和空间滤镜）'
      : '';

  return [
    `你是一名资深数字影像调色师（Colorist）。本地 GPU 渲染引擎与直方图质检模块对上一轮调色参数进行了客观检测${mediaHint}，发现以下质量风险：`,
    '',
    '【检出的画质与参数风险】',
    issueLines || '1. 请整体复核曝光、高光、饱和度与肤色自然度。',
    '',
    '【当前待纠偏的稀疏 CGP 参数】',
    `\`\`\`json\n${sparseJson}\n\`\`\``,
    '',
    '【纠偏任务要求】',
    '- 保留现有审美基调与风格氛围，**针对性修复上述高光过曝、暗部死黑、色溢、肤色偏移或曲线异常问题**。',
    `- 请输出合法的 CGP v${CGP_SCHEMA_VERSION}（pipeline ${CGP_PIPELINE_VERSION} / ${CGP_CAPABILITY_PROFILE}）JSON，包含 2 套纠偏方案：`,
    '  1. 稳健纠偏推荐版（recommended: true，消除裁剪与偏色风险同时保持风格）',
    '  2. 自然克制版（进一步提升耐看度与动态范围安全余量）',
    '- 仅输出一个完整合法的 JSON 对象（可用 ```json 包裹），不得包含尾逗号或注释。',
  ].join('\n');
}

/**
 * Quickly renders a tiny offscreen GPU pass (<=256px) to inspect real rendered clipping stats
 * immediately after BYOK returns a recommendation. Falls back safely to null if WebGL2 is unavailable.
 */
export function computeQuickHistogramForAdjustments(
  source: HTMLCanvasElement | HTMLVideoElement,
  sourceWidth: number,
  sourceHeight: number,
  adjustments: GradingAdjustments,
  transform: TransformAdjustments,
  lut: ParsedCubeLut | null,
): HistogramData | null {
  try {
    const longest = Math.max(1, sourceWidth, sourceHeight);
    const scale = Math.min(1, 256 / longest);
    const w = Math.max(16, Math.round(sourceWidth * scale));
    const h = Math.max(16, Math.round(sourceHeight * scale));
    const glCanvas = document.createElement('canvas');
    glCanvas.width = w;
    glCanvas.height = h;
    const backend = new WebGL2Backend(glCanvas);
    try {
      backend.setSourceImage(source, sourceWidth, sourceHeight, 'srgb');
      backend.setLut(lut);
      const rgba = backend.renderToPixels(
        adjustments,
        transform,
        {
          u0: 0,
          v0: 0,
          uSize: 1,
          vSize: 1,
          pixelWidth: w,
          pixelHeight: h,
          fullOutputWidth: w,
          fullOutputHeight: h,
        },
        lut,
      );
      return computeHistogramFromRgba(rgba, w * h);
    } finally {
      backend.dispose();
      glCanvas.width = 0;
      glCanvas.height = 0;
    }
  } catch {
    return null;
  }
}
