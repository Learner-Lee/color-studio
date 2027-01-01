import { InputColorProfile } from '../cgp/types';

export interface LogProfileMeta {
  id: InputColorProfile;
  shaderIndex: number;
  label: string;
  shortLabel: string;
  gamutLabel: string;
  isLogOrHdr: boolean;
  description: string;
  honestNotice?: string;
}

export const INPUT_COLOR_PROFILES: readonly LogProfileMeta[] = [
  {
    id: 'standard',
    shaderIndex: 0,
    label: '标准（自动 / sRGB）',
    shortLabel: '标准',
    gamutLabel: 'sRGB / 源色域',
    isLogOrHdr: false,
    description: '适用于普通照片与标准 SDR 视频（默认零色差直通）。',
  },
  {
    id: 'rec709',
    shaderIndex: 1,
    label: 'Rec.709 (BT.709)',
    shortLabel: 'Rec.709',
    gamutLabel: 'Rec.709',
    isLogOrHdr: false,
    description: '标准广播级 Rec.709 视频转换函数（BT.709 OETF 反演）。',
  },
  {
    id: 'apple_log',
    shaderIndex: 2,
    label: 'Apple Log (iPhone Pro)',
    shortLabel: 'Apple Log',
    gamutLabel: 'Rec.2020 → Rec.709',
    isLogOrHdr: true,
    description: '依据 Apple Log 官方白皮书反演至线性场景光并执行 Rec.2020→Rec.709 色域映射与高光滚降。',
  },
  {
    id: 's_log3',
    shaderIndex: 3,
    label: 'Sony S-Log3 (S-Gamut3.Cine)',
    shortLabel: 'S-Log3',
    gamutLabel: 'S-Gamut3.Cine → Rec.709',
    isLogOrHdr: true,
    description: '依据 Sony S-Log3 官方规范反演 18% 中灰（IRE 41%）并执行 S-Gamut3.Cine 色彩矩阵还原。',
  },
  {
    id: 'c_log3',
    shaderIndex: 4,
    label: 'Canon C-Log3 (Cinema Gamut)',
    shortLabel: 'C-Log3',
    gamutLabel: 'Cinema Gamut → Rec.709',
    isLogOrHdr: true,
    description: '依据 Canon Log 3 白皮书反演分段对数曲线并执行 Cinema Gamut 色彩矩阵还原。',
  },
  {
    id: 'd_log_m',
    shaderIndex: 5,
    label: 'DJI D-Log M',
    shortLabel: 'D-Log M',
    gamutLabel: 'Rec.709 Log',
    isLogOrHdr: true,
    description: '针对 DJI Mavic 3 / Osmo Pocket 3 / Action 系列的 10-bit 扁平对数还原曲线。',
  },
  {
    id: 'hlg',
    shaderIndex: 6,
    label: 'HLG (BT.2100 HDR → SDR)',
    shortLabel: 'HLG',
    gamutLabel: 'Rec.2020 → Rec.709',
    isLogOrHdr: true,
    description: 'ITU-R BT.2100 HLG 反演 + Rec.2020 色域转换与 SDR 色调映射。',
    honestNotice:
      '浏览器常规视频/画布输出为 8-bit SDR，本引擎将 HLG 实时 Tone Mapping 至标准 Rec.709 SDR，不覆盖原始 HDR 视频文件。',
  },
  {
    id: 'pq',
    shaderIndex: 7,
    label: 'PQ / ST 2084 (HDR10 → SDR)',
    shortLabel: 'PQ / HDR10',
    gamutLabel: 'Rec.2020 → Rec.709',
    isLogOrHdr: true,
    description: 'SMPTE ST 2084 PQ 反演（203-nit 漫反射白基准）+ Rec.2020→Rec.709 SDR 色调映射。',
    honestNotice:
      '浏览器常规视频/画布输出为 8-bit SDR，本引擎将 1000-nit PQ HDR 实时 Tone Mapping 至 SDR，原始 HDR 文件不被修改。',
  },
] as const;

export function getLogProfileMeta(id: InputColorProfile | undefined): LogProfileMeta {
  return INPUT_COLOR_PROFILES.find((p) => p.id === id) ?? INPUT_COLOR_PROFILES[0];
}

export function inputProfileToShaderIndex(id: InputColorProfile | undefined): number {
  return getLogProfileMeta(id).shaderIndex;
}

// ============================================================================
// Exact D65 Primary Conversion Matrices (all row sums === 1.0000000)
// ============================================================================

export function linearRec2020ToRec709(r: number, g: number, b: number): [number, number, number] {
  return [
    1.660491 * r - 0.5876411 * g - 0.0728499 * b,
    -0.1245505 * r + 1.1328999 * g - 0.0083494 * b,
    -0.0181508 * r - 0.1005789 * g + 1.1187297 * b,
  ];
}

export function linearSGamut3CineToRec709(r: number, g: number, b: number): [number, number, number] {
  return [
    1.6269474 * r - 0.5401385 * g - 0.0868089 * b,
    -0.1785155 * r + 1.4179409 * g - 0.2394254 * b,
    -0.0444361 * r - 0.19592 * g + 1.2403561 * b,
  ];
}

export function linearCinemaGamutToRec709(r: number, g: number, b: number): [number, number, number] {
  return [
    1.9238613 * r - 0.7987607 * g - 0.1251006 * b,
    -0.2043108 * r + 1.4958985 * g - 0.2915877 * b,
    -0.023685 * r - 0.420127 * g + 1.443812 * b,
  ];
}

// ============================================================================
// Exact Published Camera Log & ITU-R BT.2100 Transfer Functions (EOTF/Inv OETF)
// ============================================================================

/** ITU-R BT.709 Inverse OETF */
export function rec709ToLinear(x: number): number {
  const c = Math.max(0, x);
  return c < 0.081 ? c / 4.5 : Math.pow((c + 0.099) / 1.099, 1.0 / 0.45);
}

/** Apple Log Profile (Apple White Paper Sept 2023) -> Scene Linear Reflection R (18% gray at P≈0.4883) */
export function appleLogToLinear(p: number): number {
  const R_0 = -0.05641088;
  const c = 47.28711236;
  const beta = 0.00964052;
  const gamma = 0.08550479;
  const delta = 0.69336945;
  const P_t = 0.20846995; // c * (0.01 - R_0)^2
  if (p >= P_t) {
    return Math.pow(2.0, (p - delta) / gamma) - beta;
  }
  if (p >= 0) {
    return Math.sqrt(p / c) + R_0;
  }
  return R_0;
}

/** Sony S-Log3 (Sony Technical Summary) -> Scene Linear Reflection R (18% gray at code 420/1023≈0.4106) */
export function sLog3ToLinear(x: number): number {
  const cut = 171.2102946929 / 1023.0;
  if (x >= cut) {
    return Math.pow(10.0, (x * 1023.0 - 420.0) / 261.5) * 0.19 - 0.01;
  }
  return ((x * 1023.0 - 95.0) * 0.01125) / (171.2102946929 - 95.0);
}

/** Canon Log 3 (Canon White Paper) -> Scene Linear Reflection R (18% gray at code ≈0.3312) */
export function cLog3ToLinear(x: number): number {
  if (x < 0.09746547) {
    return -(Math.pow(10.0, (0.12783901 - x) / 0.36726845) - 1.0) / 14.98325;
  }
  if (x <= 0.15277891) {
    return (x - 0.12512219) / 1.9754798;
  }
  return (Math.pow(10.0, (x - 0.12267545) / 0.36726845) - 1.0) / 14.98325;
}

/** DJI D-Log M -> Scene Linear Reflection R (18% gray at code ≈0.3988) */
export function dLogMToLinear(x: number): number {
  if (x <= 0.14) {
    return (x - 0.0929) / 6.025;
  }
  return (Math.pow(10.0, (x - 0.584555) / 0.256663) - 0.0108) / 0.9892;
}

/** ITU-R BT.2100 HLG Inverse OETF -> Scene Linear [0..1] */
export function hlgToLinear(x: number): number {
  const c = Math.max(0, x);
  const a = 0.17883277;
  const b = 0.28466892;
  const k = 0.55991073;
  if (c <= 0.5) {
    return (c * c) / 3.0;
  }
  return (Math.exp((c - k) / a) + b) / 12.0;
}

/** SMPTE ST 2084 / BT.2100 PQ Inverse EOTF -> Display Linear normalized to 203-nit SDR white = 1.0 */
export function pqToLinearSdrRef(x: number): number {
  const c = Math.max(0, Math.min(1, x));
  const m1 = 0.1593017578125;
  const m2 = 78.84375;
  const c1 = 0.8359375;
  const c2 = 18.8515625;
  const c3 = 18.6875;
  const p = Math.pow(c, 1.0 / m2);
  const num = Math.max(p - c1, 0.0);
  const den = Math.max(c2 - c3 * p, 1e-6);
  const linear10k = Math.pow(num / den, 1.0 / m1);
  return linear10k * (10000.0 / 203.0);
}

/** Smooth ACES-inspired photographic highlight roll-off for Log / HDR scene-linear -> SDR linear [0..1] */
export function filmicToneMapChannel(x: number): number {
  const v = Math.max(0, x) * 0.78;
  const mapped = (v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14);
  return Math.max(0, Math.min(1, mapped));
}

/**
 * Full CPU reference IDT matching the exact GLSL & WGSL shaders.
 * Converts an encoded RGB triplet in [0, 1] under `profile` into display-referred Linear Rec.709/sRGB [0, 1].
 */
export function applyInputProfileIdtCpu(
  r: number,
  g: number,
  b: number,
  profile: InputColorProfile,
): [number, number, number] {
  if (profile === 'rec709') {
    return [rec709ToLinear(r), rec709ToLinear(g), rec709ToLinear(b)];
  }
  if (profile === 'apple_log') {
    const lr = Math.max(0, appleLogToLinear(r));
    const lg = Math.max(0, appleLogToLinear(g));
    const lb = Math.max(0, appleLogToLinear(b));
    const [m0, m1, m2] = linearRec2020ToRec709(lr, lg, lb);
    return [filmicToneMapChannel(m0), filmicToneMapChannel(m1), filmicToneMapChannel(m2)];
  }
  if (profile === 's_log3') {
    const lr = Math.max(0, sLog3ToLinear(r));
    const lg = Math.max(0, sLog3ToLinear(g));
    const lb = Math.max(0, sLog3ToLinear(b));
    const [m0, m1, m2] = linearSGamut3CineToRec709(lr, lg, lb);
    return [filmicToneMapChannel(m0), filmicToneMapChannel(m1), filmicToneMapChannel(m2)];
  }
  if (profile === 'c_log3') {
    const lr = Math.max(0, cLog3ToLinear(r));
    const lg = Math.max(0, cLog3ToLinear(g));
    const lb = Math.max(0, cLog3ToLinear(b));
    const [m0, m1, m2] = linearCinemaGamutToRec709(lr, lg, lb);
    return [filmicToneMapChannel(m0), filmicToneMapChannel(m1), filmicToneMapChannel(m2)];
  }
  if (profile === 'd_log_m') {
    const lr = Math.max(0, dLogMToLinear(r));
    const lg = Math.max(0, dLogMToLinear(g));
    const lb = Math.max(0, dLogMToLinear(b));
    return [filmicToneMapChannel(lr), filmicToneMapChannel(lg), filmicToneMapChannel(lb)];
  }
  if (profile === 'hlg') {
    let lr = hlgToLinear(r);
    let lg = hlgToLinear(g);
    let lb = hlgToLinear(b);
    // HLG OOTF system gamma 1.2 on Rec.2020 luminance
    const y = Math.max(1e-6, 0.2627 * lr + 0.678 * lg + 0.0593 * lb);
    const gain = Math.pow(y, 0.2) * 1.45;
    lr *= gain;
    lg *= gain;
    lb *= gain;
    const [m0, m1, m2] = linearRec2020ToRec709(lr, lg, lb);
    return [filmicToneMapChannel(m0), filmicToneMapChannel(m1), filmicToneMapChannel(m2)];
  }
  if (profile === 'pq') {
    const lr = pqToLinearSdrRef(r);
    const lg = pqToLinearSdrRef(g);
    const lb = pqToLinearSdrRef(b);
    const [m0, m1, m2] = linearRec2020ToRec709(lr, lg, lb);
    return [filmicToneMapChannel(m0), filmicToneMapChannel(m1), filmicToneMapChannel(m2)];
  }
  // 'standard' is handled directly by inputCS EOTF
  return [r, g, b];
}
