export const CGP_SCHEMA_VERSION = '1.2.0' as const;
export const CGP_PIPELINE_VERSION = '3.0' as const;
export const CGP_CAPABILITY_PROFILE = 'phase3-photo-video-v3' as const;

export type InputColorProfile =
  | 'standard'
  | 'rec709'
  | 'apple_log'
  | 's_log3'
  | 'c_log3'
  | 'd_log_m'
  | 'hlg'
  | 'pq';

export const INPUT_COLOR_PROFILE_KEYS: readonly InputColorProfile[] = [
  'standard',
  'rec709',
  'apple_log',
  's_log3',
  'c_log3',
  'd_log_m',
  'hlg',
  'pq',
] as const;

export type HslColorKey =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'aqua'
  | 'blue'
  | 'purple'
  | 'magenta';

export const HSL_COLOR_KEYS: readonly HslColorKey[] = [
  'red',
  'orange',
  'yellow',
  'green',
  'aqua',
  'blue',
  'purple',
  'magenta',
] as const;

export type CurveChannelKey = 'rgb' | 'red' | 'green' | 'blue';
export const CURVE_CHANNEL_KEYS: readonly CurveChannelKey[] = [
  'rgb',
  'red',
  'green',
  'blue',
] as const;

export type CurvePoint = [number, number];

export interface LightAdjustments {
  exposure_ev: number; // -4.0 .. +4.0 EV
  contrast: number; // -100 .. +100
  highlights: number; // -100 .. +100
  shadows: number; // -100 .. +100
  whites: number; // -100 .. +100
  blacks: number; // -100 .. +100
  brilliance: number; // -100 .. +100
  fade: number; // 0 .. 100
}

export interface ColorAdjustments {
  temperature: number; // -100 .. +100 (cool to warm)
  tint: number; // -100 .. +100 (green to magenta)
  vibrance: number; // -100 .. +100 (skin-protected perceptual saturation)
  saturation: number; // -100 .. +100
}

export interface HslBandAdjustment {
  hue: number; // -100 .. +100
  saturation: number; // -100 .. +100
  lightness: number; // -100 .. +100
}

export type HslAdjustments = Record<HslColorKey, HslBandAdjustment>;

export interface CurvesAdjustments {
  rgb: CurvePoint[];
  red: CurvePoint[];
  green: CurvePoint[];
  blue: CurvePoint[];
}

export interface ColorWheelValue {
  hue: number; // 0 .. 360 degrees
  saturation: number; // 0 .. 100
  luminance: number; // -100 .. +100
}

export interface ColorWheelsAdjustments {
  shadows: ColorWheelValue;
  midtones: ColorWheelValue;
  highlights: ColorWheelValue;
  global: ColorWheelValue;
  blending: number; // 0 .. 100
  balance: number; // -100 .. +100
}

export interface DetailsAdjustments {
  sharpness: number; // 0 .. 100
  clarity: number; // -100 .. +100 (multi-pass mid-frequency local contrast)
  texture: number; // -100 .. +100 (multi-pass high-frequency surface detail)
  dehaze: number; // -100 .. +100 (dark-channel atmospheric haze removal/addition)
  denoise: number; // 0 .. 100 (edge-preserving bilateral denoise)
  vignette: number; // -100 .. +100 (negative = dark vignette, positive = bright edge)
  grain: number; // 0 .. 100
  grain_size: number; // 0 .. 100
}

export type LutInputSpace =
  | 'srgb'
  | 'rec709'
  | 'apple_log'
  | 's_log3'
  | 'c_log3'
  | 'd_log_m';

export interface LutAdjustment {
  id: string;
  name: string;
  strength: number; // 0 .. 100
  input_space: LutInputSpace;
}

export interface GradingAdjustments {
  master_strength: number; // 0 .. 100
  input_profile: InputColorProfile;
  light: LightAdjustments;
  color: ColorAdjustments;
  hsl: HslAdjustments;
  curves: CurvesAdjustments;
  color_wheels: ColorWheelsAdjustments;
  details: DetailsAdjustments;
  lut: LutAdjustment | null;
}

export interface PartialGradingAdjustments {
  master_strength?: number;
  input_profile?: InputColorProfile;
  light?: Partial<LightAdjustments>;
  color?: Partial<ColorAdjustments>;
  hsl?: Partial<Record<HslColorKey, Partial<HslBandAdjustment>>>;
  curves?: Partial<CurvesAdjustments>;
  color_wheels?: {
    shadows?: Partial<ColorWheelValue>;
    midtones?: Partial<ColorWheelValue>;
    highlights?: Partial<ColorWheelValue>;
    global?: Partial<ColorWheelValue>;
    blending?: number;
    balance?: number;
  };
  details?: Partial<DetailsAdjustments>;
  lut?: LutAdjustment | null;
}

export type AspectRatioPreset =
  | 'free'
  | 'original'
  | '1:1'
  | '4:5'
  | '3:4'
  | '4:3'
  | '3:2'
  | '2:3'
  | '16:9'
  | '9:16';

export interface CropRect {
  x: number; // 0 .. 1
  y: number; // 0 .. 1
  width: number; // 0.05 .. 1
  height: number; // 0.05 .. 1
}

export interface TransformAdjustments {
  rotate_deg: 0 | 90 | 180 | 270;
  straighten_deg: number; // -45 .. +45
  flip_h: boolean;
  flip_v: boolean;
  crop: CropRect;
  aspect_ratio: AspectRatioPreset;
}

export interface SourceContext {
  color_space?: string;
  width?: number;
  height?: number;
  camera_make?: string;
  camera_model?: string;
  has_hdr_gain_map?: boolean;
  media_type?: 'photo' | 'video';
  duration_sec?: number;
  fps?: number;
  video_codec?: string;
  audio_codec?: string;
  input_profile?: InputColorProfile;
  keyframe_count?: number;
}

export interface ImageAnalysis {
  scene: string;
  subject: string;
  lighting: string;
  exposure_assessment: string;
  dynamic_range: string;
  dominant_colors: string[];
  skin_tone_present: boolean;
  issues: string[];
  aesthetic_notes: string;
}

export interface GradingRecommendation {
  id: string;
  name: string;
  recommended: boolean;
  tags: string[];
  reason: string;
  description: string;
  cautions: string[];
  intensity_default: number;
  adjustments: GradingAdjustments;
}

export interface CgpDocument {
  schema_version: string;
  pipeline_version: string;
  capability_profile: string;
  source_context?: SourceContext;
  analysis: ImageAnalysis;
  recommendations: GradingRecommendation[];
}

export interface CgpParseWarning {
  path: string;
  code: 'clamped' | 'alias' | 'ignored' | 'repaired' | 'curve_sanitized' | 'version';
  message: string;
}

export type CgpParseResult =
  | {
      ok: true;
      document: CgpDocument;
      warnings: CgpParseWarning[];
      mode: 'document' | 'single_recommendation' | 'raw_adjustments';
    }
  | {
      ok: false;
      error: string;
      details: string[];
    };

export interface ParameterRangeSpec {
  min: number;
  max: number;
  default: number;
  step: number;
  unit: string;
}
