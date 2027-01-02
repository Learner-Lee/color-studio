export const VERTEX_SHADER_SRC = `#version 300 es
precision highp float;

in vec2 aPos;
uniform float uFlipOutputY;
uniform vec4 uTileRect; // (u0, v0, uSize, vSize) in output cropped UV space

out vec2 vLocalUv;   // [0..1] in current canvas/tile (0,0 = top-left)
out vec2 vOutputUv;  // [0..1] in full cropped output image (0,0 = top-left)

void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
  float u = aPos.x * 0.5 + 0.5;
  float v = uFlipOutputY > 0.5
    ? (aPos.y * 0.5 + 0.5)
    : (0.5 - aPos.y * 0.5);
  vLocalUv = vec2(u, v);
  vOutputUv = uTileRect.xy + vLocalUv * uTileRect.zw;
}
`;

export const FBO_QUAD_VS = `#version 300 es
precision highp float;

in vec2 aPos;
uniform float uFlipOutputY;
uniform vec4 uTileRect;

out vec2 vUv;       // [0..1] texture sampling coordinates for FBOs (0,0 = bottom-left in FBO)
out vec2 vOutputUv; // [0..1] global cropped output coordinates (0,0 = top-left)

void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
  float u = aPos.x * 0.5 + 0.5;
  float vTex = uFlipOutputY > 0.5
    ? (aPos.y * 0.5 + 0.5)
    : (aPos.y * 0.5 + 0.5);
  vUv = vec2(u, vTex);
  float vOut = uFlipOutputY > 0.5
    ? (aPos.y * 0.5 + 0.5)
    : (0.5 - aPos.y * 0.5);
  vOutputUv = uTileRect.xy + vec2(u, vOut) * uTileRect.zw;
}
`;

/**
 * Main GPU color grading shader (CGP v1.1 / Phase 2):
 * - Supports single-pass complete output (when spatial filters are 0 -> exact mathematical identity!)
 * - Supports Pass 1 output (uStageMode == 1: stops before spatial/vignette/grain so multi-pass FBOs run on graded image)
 * - Supports Adobe RGB (1998) / Display P3 / sRGB input & soft-proofing + out-of-gamut warning
 */
export const FRAGMENT_SHADER_SRC = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;

in vec2 vLocalUv;
in vec2 vOutputUv;

uniform sampler2D uSourceTex;
uniform sampler2D uCurveTex; // 256x1 RGBA32F (R, G, B, Master)
uniform sampler3D uLutTex;   // NxNxN RGBA32F

// Geometry & Transform
uniform vec2 uSourceSize;      // (srcW, srcH)
uniform vec2 uFullOutputSize;  // Full target cropped output dimensions
uniform vec4 uCropRect;        // (x, y, w, h) in rotated normalized coords
uniform int uRotateSteps;      // 0, 1 (90 CW), 2 (180), 3 (270 CW)
uniform vec2 uFlip;            // (flipH, flipV) 0 or 1
uniform float uStraightenRad;  // radians
uniform float uStraightenScale;// exact inscribed zoom factor
uniform float uRotatedAspect;  // rotatedW / rotatedH

// Color Management (Phase 2 & Phase 3 Log/HDR IDT)
uniform int uInputColorSpace;  // 0 = sRGB, 1 = Display P3, 2 = Adobe RGB
uniform int uOutputColorSpace; // 0 = sRGB, 1 = Display P3, 2 = Adobe RGB
uniform int uSoftProofMode;    // 0 = Off, 1 = sRGB, 2 = Display P3, 3 = Adobe RGB
uniform float uShowGamutWarning;
uniform int uInputProfile;     // 0=standard, 1=rec709, 2=apple_log, 3=s_log3, 4=c_log3, 5=d_log_m, 6=hlg, 7=pq

// Pipeline Stage Control
uniform int uStageMode; // 0 = Complete single-pass, 1 = Pass 1 only (stops after 3D LUT, before spatial/grain)

// Light (CGP v1.1 / LUMA v4.0 Optical Tone)
uniform float uMasterStrength; // 0..1
uniform float uExposureEv;     // -4..4
uniform float uContrast;       // -1..1
uniform float uHighlights;     // -1..1
uniform float uShadows;        // -1..1
uniform float uWhites;         // -1..1
uniform float uBlacks;         // -1..1
uniform float uBrilliance;     // -1..1
uniform float uFade;           // 0..1
uniform float uFilmicShoulder; // 0..1 (Filmic highlight roll-off + natural desaturation)
uniform float uShadowToe;      // 0..1 (Natural black toe anchoring)

// Color (CGP v1.1)
uniform float uTemperature;    // -1..1
uniform float uTint;           // -1..1
uniform float uVibrance;       // -1..1
uniform float uSaturation;     // -1..1

// 8-band HSL (packed as 8 vec3: hue, sat, light in -1..1)
uniform float uHasHsl;
uniform vec3 uHsl[8];

// Curves
uniform float uHasCurves;

// Color Wheels (shadows, midtones, highlights, global)
uniform float uHasWheels;
uniform vec4 uWheelShadows;
uniform vec4 uWheelMidtones;
uniform vec4 uWheelHighlights;
uniform vec4 uWheelGlobal;
uniform float uWheelBlending;  // 0..1
uniform float uWheelBalance;   // -1..1

// 3D LUT
uniform float uHasLut;
uniform float uLutSize;
uniform float uLutStrength;    // 0..1
uniform vec3 uLutDomainMin;
uniform vec3 uLutDomainMax;

// Details (single-pass items)
uniform float uSharpness;      // 0..1
uniform float uVignette;       // -1..1
uniform float uGrain;          // 0..1
uniform float uGrainSize;      // 0..1

// Preview overlays (always 0 during export)
uniform float uBypassGrade;    // 1.0 = show transformed original
uniform float uShowClipping;   // 1.0 = red highlight / blue shadow zebra

out vec4 fragColor;

// --- Exact IEC 61966-2-1 sRGB EOTF / OETF ---
vec3 srgbToLinear(vec3 c) {
  vec3 low = c / 12.92;
  vec3 high = pow(max((c + 0.055) / 1.055, vec3(0.0)), vec3(2.4));
  return mix(high, low, lessThanEqual(c, vec3(0.04045)));
}

vec3 linearToSrgb(vec3 c) {
  vec3 safe = max(c, vec3(0.0));
  vec3 low = safe * 12.92;
  vec3 high = 1.055 * pow(safe, vec3(1.0 / 2.4)) - 0.055;
  return mix(high, low, lessThanEqual(safe, vec3(0.0031308)));
}

// --- Exact Adobe RGB (1998) & Display P3 Color Management ---
const float ADOBE_GAMMA = 2.19921875; // 563 / 256

vec3 adobeToLinear(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(ADOBE_GAMMA));
}

vec3 linearToAdobe(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(1.0 / ADOBE_GAMMA));
}

vec3 linearAdobeToSrgb(vec3 c) {
  return vec3(
    1.3983557 * c.r - 0.3983557 * c.g,
    c.g,
    -0.0429290 * c.g + 1.0429290 * c.b
  );
}

vec3 linearSrgbToAdobe(vec3 c) {
  return vec3(
    0.7151256 * c.r + 0.2848744 * c.g,
    c.g,
    0.0411619 * c.g + 0.9588381 * c.b
  );
}

vec3 linearP3ToSrgb(vec3 c) {
  return vec3(
    1.2249401763 * c.r - 0.2249401763 * c.g,
    -0.0420569547 * c.r + 1.0420569547 * c.g,
    -0.0196375546 * c.r - 0.0786360456 * c.g + 1.0982736002 * c.b
  );
}

vec3 linearSrgbToP3(vec3 c) {
  return vec3(
    0.8224619687 * c.r + 0.1775380313 * c.g,
    0.0331941989 * c.r + 0.9668058011 * c.g,
    0.0170826307 * c.r + 0.0723974407 * c.g + 0.9105199286 * c.b
  );
}

// --- Phase 3: Camera Log & HDR Input Device Transforms (IDT) ---
vec3 linearRec2020ToRec709(vec3 c) {
  return vec3(
    1.6604910 * c.r - 0.5876411 * c.g - 0.0728499 * c.b,
    -0.1245505 * c.r + 1.1328999 * c.g - 0.0083494 * c.b,
    -0.0181508 * c.r - 0.1005789 * c.g + 1.1187297 * c.b
  );
}

vec3 linearSGamut3CineToRec709(vec3 c) {
  return vec3(
    1.6269474 * c.r - 0.5401385 * c.g - 0.0868089 * c.b,
    -0.1785155 * c.r + 1.4179409 * c.g - 0.2394254 * c.b,
    -0.0444361 * c.r - 0.1959200 * c.g + 1.2403561 * c.b
  );
}

vec3 linearCinemaGamutToRec709(vec3 c) {
  return vec3(
    1.9238613 * c.r - 0.7987607 * c.g - 0.1251006 * c.b,
    -0.2043108 * c.r + 1.4958985 * c.g - 0.2915877 * c.b,
    -0.0236850 * c.r - 0.4201270 * c.g + 1.4438120 * c.b
  );
}

float rec709ToLinear1(float x) {
  float c = max(0.0, x);
  return c < 0.081 ? c / 4.5 : pow((c + 0.099) / 1.099, 1.0 / 0.45);
}

float appleLogToLinear1(float p) {
  if (p >= 0.20846995) return exp2((p - 0.69336945) / 0.08550479) - 0.00964052;
  if (p >= 0.0) return sqrt(p / 47.28711236) - 0.05641088;
  return -0.05641088;
}

float sLog3ToLinear1(float x) {
  float cut = 171.2102946929 / 1023.0;
  if (x >= cut) return pow(10.0, (x * 1023.0 - 420.0) / 261.5) * 0.19 - 0.01;
  return (x * 1023.0 - 95.0) * 0.01125 / (171.2102946929 - 95.0);
}

float cLog3ToLinear1(float x) {
  if (x < 0.09746547) return -(pow(10.0, (0.12783901 - x) / 0.36726845) - 1.0) / 14.98325;
  if (x <= 0.15277891) return (x - 0.12512219) / 1.9754798;
  return (pow(10.0, (x - 0.12267545) / 0.36726845) - 1.0) / 14.98325;
}

float dLogMToLinear1(float x) {
  if (x <= 0.14) return (x - 0.0929) / 6.025;
  return (pow(10.0, (x - 0.584555) / 0.256663) - 0.0108) / 0.9892;
}

float hlgToLinear1(float x) {
  float c = max(0.0, x);
  if (c <= 0.5) return (c * c) / 3.0;
  return (exp((c - 0.55991073) / 0.17883277) + 0.28466892) / 12.0;
}

float pqToLinearSdrRef1(float x) {
  float c = clamp(x, 0.0, 1.0);
  float p = pow(c, 1.0 / 78.84375);
  float num = max(p - 0.8359375, 0.0);
  float den = max(18.8515625 - 18.6875 * p, 1e-6);
  return pow(num / den, 1.0 / 0.1593017578125) * (10000.0 / 203.0);
}

vec3 filmicToneMap(vec3 c) {
  vec3 v = max(c, vec3(0.0)) * 0.78;
  return clamp((v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14), 0.0, 1.0);
}

vec3 applyInputProfileIdt(vec3 enc, int profile) {
  if (profile == 1) {
    return vec3(rec709ToLinear1(enc.r), rec709ToLinear1(enc.g), rec709ToLinear1(enc.b));
  } else if (profile == 2) {
    vec3 lin = max(vec3(appleLogToLinear1(enc.r), appleLogToLinear1(enc.g), appleLogToLinear1(enc.b)), vec3(0.0));
    return filmicToneMap(linearRec2020ToRec709(lin));
  } else if (profile == 3) {
    vec3 lin = max(vec3(sLog3ToLinear1(enc.r), sLog3ToLinear1(enc.g), sLog3ToLinear1(enc.b)), vec3(0.0));
    return filmicToneMap(linearSGamut3CineToRec709(lin));
  } else if (profile == 4) {
    vec3 lin = max(vec3(cLog3ToLinear1(enc.r), cLog3ToLinear1(enc.g), cLog3ToLinear1(enc.b)), vec3(0.0));
    return filmicToneMap(linearCinemaGamutToRec709(lin));
  } else if (profile == 5) {
    vec3 lin = max(vec3(dLogMToLinear1(enc.r), dLogMToLinear1(enc.g), dLogMToLinear1(enc.b)), vec3(0.0));
    return filmicToneMap(lin);
  } else if (profile == 6) {
    vec3 lin = vec3(hlgToLinear1(enc.r), hlgToLinear1(enc.g), hlgToLinear1(enc.b));
    float y = max(1e-6, dot(lin, vec3(0.2627, 0.6780, 0.0593)));
    lin *= pow(y, 0.2) * 1.45;
    return filmicToneMap(linearRec2020ToRec709(lin));
  } else if (profile == 7) {
    vec3 lin = vec3(pqToLinearSdrRef1(enc.r), pqToLinearSdrRef1(enc.g), pqToLinearSdrRef1(enc.b));
    return filmicToneMap(linearRec2020ToRec709(lin));
  }
  return uInputColorSpace == 2 ? adobeToLinear(enc) : srgbToLinear(enc);
}

float luma709(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

// --- Transform UV mapping (output cropped UV -> source texture UV) ---
vec2 mapOutputToSourceUv(vec2 outUv) {
  vec2 rotUv = uCropRect.xy + outUv * uCropRect.zw;

  if (abs(uStraightenRad) > 1e-5) {
    vec2 centered = rotUv - 0.5;
    centered.x *= uRotatedAspect;
    float cs = cos(-uStraightenRad);
    float sn = sin(-uStraightenRad);
    vec2 r = vec2(centered.x * cs - centered.y * sn, centered.x * sn + centered.y * cs);
    r /= uStraightenScale;
    r.x /= uRotatedAspect;
    rotUv = r + 0.5;
  }

  if (uFlip.x > 0.5) rotUv.x = 1.0 - rotUv.x;
  if (uFlip.y > 0.5) rotUv.y = 1.0 - rotUv.y;

  if (uRotateSteps == 1) {
    return vec2(rotUv.y, 1.0 - rotUv.x);
  } else if (uRotateSteps == 2) {
    return vec2(1.0 - rotUv.x, 1.0 - rotUv.y);
  } else if (uRotateSteps == 3) {
    return vec2(1.0 - rotUv.y, rotUv.x);
  }
  return rotUv;
}

// --- OKLab conversions (Björn Ottosson exact matrices) ---
vec3 linearSrgbToOklab(vec3 c) {
  float l = 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b;
  float m = 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b;
  float s = 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b;

  float l_ = pow(max(l, 0.0), 1.0 / 3.0);
  float m_ = pow(max(m, 0.0), 1.0 / 3.0);
  float s_ = pow(max(s, 0.0), 1.0 / 3.0);

  return vec3(
    0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
  );
}

vec3 oklabToLinearSrgb(vec3 lab) {
  float l_ = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z;
  float m_ = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z;
  float s_ = lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z;

  float l = l_ * l_ * l_;
  float m = m_ * m_ * m_;
  float s = s_ * s_ * s_;

  return vec3(
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  );
}

vec3 rgbToHsl(vec3 c) {
  float maxC = max(max(c.r, c.g), c.b);
  float minC = min(min(c.r, c.g), c.b);
  float l = 0.5 * (maxC + minC);
  float d = maxC - minC;
  if (d < 1e-6) return vec3(0.0, 0.0, l);
  float s = l > 0.5 ? d / max(1e-6, 2.0 - maxC - minC) : d / max(1e-6, maxC + minC);
  float h = 0.0;
  if (maxC == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
  else if (maxC == c.g) h = (c.b - c.r) / d + 2.0;
  else h = (c.r - c.g) / d + 4.0;
  return vec3(h / 6.0, s, l);
}

float hueToRgb(float p, float q, float t) {
  if (t < 0.0) t += 1.0;
  if (t > 1.0) t -= 1.0;
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}

vec3 hslToRgb(vec3 hsl) {
  float h = fract(hsl.x);
  float s = clamp(hsl.y, 0.0, 1.0);
  float l = clamp(hsl.z, 0.0, 1.0);
  if (s < 1e-6) return vec3(l);
  float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
  float p = 2.0 * l - q;
  return vec3(hueToRgb(p, q, h + 1.0 / 3.0), hueToRgb(p, q, h), hueToRgb(p, q, h - 1.0 / 3.0));
}

float hueBandWeight(float hueDeg, float centerDeg, float halfWidthDeg) {
  float diff = abs(hueDeg - centerDeg);
  diff = min(diff, 360.0 - diff);
  if (diff >= halfWidthDeg) return 0.0;
  return 0.5 + 0.5 * cos(3.14159265 * diff / halfWidthDeg);
}

vec4 sampleCurveTex(float x) {
  float coord = clamp(x, 0.0, 1.0) * 255.0;
  int i0 = int(floor(coord));
  int i1 = min(255, i0 + 1);
  float f = coord - float(i0);
  vec4 c0 = texelFetch(uCurveTex, ivec2(i0, 0), 0);
  vec4 c1 = texelFetch(uCurveTex, ivec2(i1, 0), 0);
  return mix(c0, c1, f);
}

vec3 sampleLutTetrahedral(vec3 rgb) {
  vec3 norm = clamp((rgb - uLutDomainMin) / max(vec3(1e-6), uLutDomainMax - uLutDomainMin), 0.0, 1.0);
  float maxIdx = uLutSize - 1.0;
  vec3 coord = norm * maxIdx;
  ivec3 i0 = ivec3(floor(coord));
  ivec3 i1 = min(ivec3(int(maxIdx)), i0 + ivec3(1));
  vec3 f = coord - vec3(i0);

  vec3 c000 = texelFetch(uLutTex, i0, 0).rgb;
  vec3 c111 = texelFetch(uLutTex, i1, 0).rgb;
  vec3 cA, cB;
  float w0, wA, wB, w1;

  if (f.r >= f.g) {
    if (f.g >= f.b) {
      cA = texelFetch(uLutTex, ivec3(i1.r, i0.g, i0.b), 0).rgb;
      cB = texelFetch(uLutTex, ivec3(i1.r, i1.g, i0.b), 0).rgb;
      w0 = 1.0 - f.r; wA = f.r - f.g; wB = f.g - f.b; w1 = f.b;
    } else if (f.r >= f.b) {
      cA = texelFetch(uLutTex, ivec3(i1.r, i0.g, i0.b), 0).rgb;
      cB = texelFetch(uLutTex, ivec3(i1.r, i0.g, i1.b), 0).rgb;
      w0 = 1.0 - f.r; wA = f.r - f.b; wB = f.b - f.g; w1 = f.g;
    } else {
      cA = texelFetch(uLutTex, ivec3(i0.r, i0.g, i1.b), 0).rgb;
      cB = texelFetch(uLutTex, ivec3(i1.r, i0.g, i1.b), 0).rgb;
      w0 = 1.0 - f.b; wA = f.b - f.r; wB = f.r - f.g; w1 = f.g;
    }
  } else {
    if (f.b >= f.g) {
      cA = texelFetch(uLutTex, ivec3(i0.r, i0.g, i1.b), 0).rgb;
      cB = texelFetch(uLutTex, ivec3(i0.r, i1.g, i1.b), 0).rgb;
      w0 = 1.0 - f.b; wA = f.b - f.g; wB = f.g - f.r; w1 = f.r;
    } else if (f.b >= f.r) {
      cA = texelFetch(uLutTex, ivec3(i0.r, i1.g, i0.b), 0).rgb;
      cB = texelFetch(uLutTex, ivec3(i0.r, i1.g, i1.b), 0).rgb;
      w0 = 1.0 - f.g; wA = f.g - f.b; wB = f.b - f.r; w1 = f.r;
    } else {
      cA = texelFetch(uLutTex, ivec3(i0.r, i1.g, i0.b), 0).rgb;
      cB = texelFetch(uLutTex, ivec3(i1.r, i1.g, i0.b), 0).rgb;
      w0 = 1.0 - f.g; wA = f.g - f.r; wB = f.r - f.b; w1 = f.b;
    }
  }

  return w0 * c000 + wA * cA + wB * cB + w1 * c111;
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
    mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

vec3 softGamutCompressLinear(vec3 c) {
  if (all(greaterThanEqual(c, vec3(0.0))) && all(lessThanEqual(c, vec3(1.0)))) {
    return c;
  }
  vec3 lab = linearSrgbToOklab(c);
  if (lab.x <= 0.0) return vec3(0.0);
  if (lab.x >= 1.0) return vec3(1.0);
  float lo = 0.0;
  float hi = 1.0;
  for (int i = 0; i < 8; i++) {
    float mid = 0.5 * (lo + hi);
    vec3 rgb = oklabToLinearSrgb(vec3(lab.x, lab.y * mid, lab.z * mid));
    if (all(greaterThanEqual(rgb, vec3(0.0))) && all(lessThanEqual(rgb, vec3(1.0)))) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return clamp(oklabToLinearSrgb(vec3(lab.x, lab.y * lo, lab.z * lo)), 0.0, 1.0);
}

vec3 workingToLinearSrgb(vec3 workingColor) {
  vec3 linWork = uInputColorSpace == 2 ? adobeToLinear(workingColor) : srgbToLinear(workingColor);
  if (uInputColorSpace == 1) return linearP3ToSrgb(linWork);
  if (uInputColorSpace == 2) return linearAdobeToSrgb(linWork);
  return linWork;
}

vec3 linearSrgbToWorking(vec3 linSrgb) {
  if (uInputColorSpace == 1) return clamp(linearToSrgb(softGamutCompressLinear(linearSrgbToP3(linSrgb))), 0.0, 1.0);
  if (uInputColorSpace == 2) return clamp(linearToAdobe(softGamutCompressLinear(linearSrgbToAdobe(linSrgb))), 0.0, 1.0);
  return clamp(linearToSrgb(softGamutCompressLinear(linSrgb)), 0.0, 1.0);
}

vec3 applyOutputAndProof(vec3 workingColor, out bool outOfGamut) {
  outOfGamut = false;
  // Convert working color to target space only when input != output or soft-proofing is enabled
  if (uSoftProofMode > 0) {
    vec3 linSrgb = workingToLinearSrgb(workingColor);

    // Transform into soft-proof target gamut and check boundary
    vec3 targetLin = linSrgb;
    if (uSoftProofMode == 2) targetLin = linearSrgbToP3(linSrgb);
    else if (uSoftProofMode == 3) targetLin = linearSrgbToAdobe(linSrgb);

    if (any(lessThan(targetLin, vec3(-0.002))) || any(greaterThan(targetLin, vec3(1.002)))) {
      outOfGamut = true;
    }
    vec3 compressedTarget = softGamutCompressLinear(targetLin);
    // Round-trip compressed gamut back to display working space
    vec3 backSrgb = compressedTarget;
    if (uSoftProofMode == 2) backSrgb = linearP3ToSrgb(compressedTarget);
    else if (uSoftProofMode == 3) backSrgb = linearAdobeToSrgb(compressedTarget);

    if (uOutputColorSpace == 1) return clamp(linearToSrgb(softGamutCompressLinear(linearSrgbToP3(backSrgb))), 0.0, 1.0);
    if (uOutputColorSpace == 2) return clamp(linearToAdobe(softGamutCompressLinear(linearSrgbToAdobe(backSrgb))), 0.0, 1.0);
    return clamp(linearToSrgb(softGamutCompressLinear(backSrgb)), 0.0, 1.0);
  }

  if (uInputColorSpace == uOutputColorSpace) {
    return clamp(workingColor, 0.0, 1.0);
  }

  // Hue-preserving perceptual soft gamut mapping when converting across spaces (e.g. Display P3 -> sRGB)
  vec3 linSrgb = workingToLinearSrgb(workingColor);
  if (uOutputColorSpace == 1) return clamp(linearToSrgb(softGamutCompressLinear(linearSrgbToP3(linSrgb))), 0.0, 1.0);
  if (uOutputColorSpace == 2) return clamp(linearToAdobe(softGamutCompressLinear(linearSrgbToAdobe(linSrgb))), 0.0, 1.0);
  return clamp(linearToSrgb(softGamutCompressLinear(linSrgb)), 0.0, 1.0);
}

void main() {
  vec2 srcUv = mapOutputToSourceUv(vOutputUv);
  vec4 sampled = texture(uSourceTex, clamp(srcUv, vec2(0.0), vec2(1.0)));
  vec3 origSrgb = sampled.rgb;

  if (uBypassGrade > 0.5) {
    bool oog = false;
    vec3 outCol = applyOutputAndProof(origSrgb, oog);
    fragColor = vec4(outCol, sampled.a);
    return;
  }

  // Stage 1 & 2: Linear Working Space (including Phase 3 Camera Log / HDR IDT & LUMA Filmic Tone)
  bool hasLinearOps =
    uInputProfile > 0 ||
    abs(uExposureEv) > 1e-4 ||
    abs(uTemperature) > 1e-4 ||
    abs(uTint) > 1e-4 ||
    abs(uHighlights) > 1e-4 ||
    abs(uShadows) > 1e-4 ||
    abs(uWhites) > 1e-4 ||
    abs(uBlacks) > 1e-4 ||
    abs(uBrilliance) > 1e-4 ||
    uFilmicShoulder > 1e-4 ||
    uShadowToe > 1e-4;

  vec3 srgb = origSrgb;

  if (hasLinearOps) {
    vec3 lin = uInputProfile > 0
      ? applyInputProfileIdt(origSrgb, uInputProfile)
      : (uInputColorSpace == 2 ? adobeToLinear(origSrgb) : srgbToLinear(origSrgb));

    if (abs(uExposureEv) > 1e-4) {
      lin *= exp2(uExposureEv);
    }

    if (abs(uTemperature) > 1e-4 || abs(uTint) > 1e-4) {
      vec3 wbGain = vec3(
        exp(uTemperature * 0.35 + uTint * 0.12),
        exp(-uTint * 0.24),
        exp(-uTemperature * 0.35 + uTint * 0.12)
      );
      lin *= wbGain / max(luma709(wbGain), 1e-4);
    }

    float yLin = max(luma709(lin), 0.0);
    float yPer = pow(clamp(yLin, 0.0, 4.0), 1.0 / 2.2);
    float targetY = yPer;

    if (abs(uShadows) > 1e-4) {
      float shadowMask = pow(1.0 - smoothstep(0.0, 0.65, yPer), 1.6);
      float shDelta = uShadows >= 0.0
        ? uShadows * 0.42 * shadowMask * (0.25 + yPer)
        : uShadows * 0.48 * shadowMask * yPer;
      targetY += shDelta;
    }

    if (abs(uHighlights) > 1e-4) {
      float hiMask = pow(smoothstep(0.32, 1.0, min(yPer, 1.2)), 1.5);
      float hiDelta = uHighlights >= 0.0
        ? uHighlights * 0.30 * hiMask * max(0.05, 1.15 - yPer)
        : uHighlights * 0.45 * hiMask * yPer;
      targetY += hiDelta;
    }

    if (abs(uWhites) > 1e-4) {
      float wMask = smoothstep(0.55, 1.0, min(yPer, 1.2));
      targetY += uWhites * 0.26 * wMask;
    }

    if (abs(uBlacks) > 1e-4) {
      float bMask = 1.0 - smoothstep(0.0, 0.42, yPer);
      targetY += uBlacks * 0.22 * bMask;
    }

    if (abs(uBrilliance) > 1e-4) {
      float midShadow = sin(clamp(yPer, 0.0, 1.0) * 3.14159265) * (1.0 - 0.55 * clamp(yPer, 0.0, 1.0));
      float peakProtect = smoothstep(0.68, 1.05, yPer);
      targetY += uBrilliance * (0.28 * midShadow - 0.14 * peakProtect);
    }

    if (uShadowToe > 1e-4 && targetY > 0.0 && targetY < 0.45) {
      float uToe = clamp(targetY / 0.45, 0.0, 1.0);
      float toeWeight = pow(1.0 - uToe, 1.35);
      targetY = max(0.0, targetY * (1.0 - uShadowToe * 0.48 * toeWeight));
    }

    targetY = max(targetY, 0.0);
    float newYLin = pow(targetY, 2.2);
    if (yLin > 1e-5) {
      lin *= newYLin / yLin;
    } else if (newYLin > 1e-5) {
      lin += vec3(newYLin);
    }

    if (uFilmicShoulder > 1e-4) {
      float fy = max(luma709(lin), 0.0);
      float driver = max(fy, max(max(lin.r, lin.g), lin.b));
      float knee = 0.42;
      if (driver > knee) {
        float excess = driver - knee;
        float maxRoll = 1.0 - knee;
        float k = uFilmicShoulder * 1.35;
        float targetDriver = knee + (maxRoll * excess) / (maxRoll + excess * k);
        lin *= targetDriver / max(driver, 1e-6);
        float newY = max(luma709(lin), 0.0);
        float desatT = clamp((targetDriver - 0.55) / 0.45, 0.0, 1.0);
        float desat = desatT * desatT * uFilmicShoulder * 0.42;
        lin = mix(lin, vec3(newY), desat);
      }
    }

    vec3 softLin = lin;
    if (max(max(lin.r, lin.g), lin.b) > 1.0) {
      vec3 over = max(lin - vec3(1.0), vec3(0.0));
      softLin = min(lin, vec3(1.0)) + over / (vec3(1.0) + over * 2.5);
    }
    srgb = clamp(uInputColorSpace == 2 ? linearToAdobe(softLin) : linearToSrgb(softLin), 0.0, 1.0);
  }

  // Stage 3: Perceptual Contrast & Film Fade
  if (abs(uContrast) > 1e-4) {
    float c = uContrast;
    vec3 centered = srgb - 0.5;
    if (c > 0.0) {
      float k = 1.0 + c * 0.85;
      vec3 sCurve = srgb * srgb * (3.0 - 2.0 * srgb);
      srgb = mix(srgb, sCurve, c * 0.65);
      srgb = clamp(0.5 + (srgb - 0.5) * (1.0 + c * 0.25), 0.0, 1.0);
      srgb = clamp(mix(srgb, 0.5 + centered * k, 0.25), 0.0, 1.0);
    } else {
      float k = 1.0 + c * 0.58;
      srgb = clamp(0.5 + centered * k, 0.0, 1.0);
    }
  }

  if (uFade > 1e-4) {
    float floorLift = uFade * 0.22;
    srgb = srgb * (1.0 - floorLift) + floorLift;
  }

  // Stage 4: OKLab Perceptual Vibrance (Skin-Protected, Wide-Gamut Aware) & Saturation
  if (abs(uVibrance) > 1e-4 || abs(uSaturation) > 1e-4) {
    vec3 linColor = workingToLinearSrgb(srgb);
    vec3 lab = linearSrgbToOklab(linColor);
    float chroma = length(lab.yz);
    float hueRad = atan(lab.z, lab.y);
    float chromaScale = 1.0;

    if (abs(uVibrance) > 1e-4) {
      float lowSatWeight = 1.0 - smoothstep(0.06, 0.24, chroma);
      float skinDist = abs(hueRad - 0.78);
      float skinProtect = 1.0 - 0.68 * (1.0 - smoothstep(0.15, 0.52, skinDist));
      float vibWeight = uVibrance >= 0.0 ? lowSatWeight * skinProtect : (0.5 + 0.5 * lowSatWeight);
      chromaScale *= max(0.0, 1.0 + uVibrance * 0.78 * vibWeight);
    }

    if (abs(uSaturation) > 1e-4) {
      chromaScale *= max(0.0, 1.0 + uSaturation);
    }

    lab.yz *= chromaScale;
    srgb = linearSrgbToWorking(oklabToLinearSrgb(lab));
  }

  // Stage 5: 8-Band HSL Color Mixer
  if (uHasHsl > 0.5) {
    vec3 hsl = rgbToHsl(srgb);
    float hueDeg = hsl.x * 360.0;
    float chromaGate = smoothstep(0.02, 0.14, hsl.y);

    if (chromaGate > 1e-4) {
      const float centers[8] = float[8](0.0, 30.0, 60.0, 120.0, 180.0, 235.0, 280.0, 325.0);
      const float widths[8]  = float[8](34.0, 30.0, 36.0, 56.0, 54.0, 50.0, 44.0, 42.0);
      float dHue = 0.0, dSat = 0.0, dLight = 0.0;

      for (int i = 0; i < 8; i++) {
        float w = hueBandWeight(hueDeg, centers[i], widths[i]);
        if (w > 1e-4) {
          dHue += w * uHsl[i].x;
          dSat += w * uHsl[i].y;
          dLight += w * uHsl[i].z;
        }
      }

      hsl.x = fract(hsl.x + (dHue * 32.0 / 360.0) * chromaGate);
      hsl.y = clamp(hsl.y * max(0.0, 1.0 + dSat * chromaGate), 0.0, 1.0);
      float lumTaper = 1.0 - abs(hsl.z * 2.0 - 1.0);
      hsl.z = clamp(hsl.z + dLight * 0.28 * chromaGate * (0.25 + 0.75 * lumTaper), 0.0, 1.0);
      srgb = clamp(hslToRgb(hsl), 0.0, 1.0);
    }
  }

  // Stage 6: 4-Zone Color Wheels
  if (uHasWheels > 0.5) {
    float y = luma709(srgb);
    float pivot = clamp(0.5 + uWheelBalance * 0.28, 0.15, 0.85);
    float blendExp = mix(2.4, 0.85, uWheelBlending);

    float wShadows = pow(clamp(1.0 - y / max(pivot, 0.05), 0.0, 1.0), blendExp);
    float wHighlights = pow(clamp((y - pivot) / max(1.0 - pivot, 0.05), 0.0, 1.0), blendExp);
    float wMidtones = max(0.0, 1.0 - wShadows - wHighlights);

    vec3 tintDelta =
      uWheelShadows.rgb * wShadows * 0.34 +
      uWheelMidtones.rgb * wMidtones * 0.32 +
      uWheelHighlights.rgb * wHighlights * 0.34 +
      uWheelGlobal.rgb * 0.28;

    float lumDelta =
      uWheelShadows.a * wShadows * 0.22 +
      uWheelMidtones.a * wMidtones * 0.20 +
      uWheelHighlights.a * wHighlights * 0.22 +
      uWheelGlobal.a * 0.25;

    srgb = clamp(srgb + tintDelta + vec3(lumDelta), 0.0, 1.0);
  }

  // Stage 7: 1D Monotone Cubic Curves
  if (uHasCurves > 0.5) {
    vec3 masterMapped = vec3(
      sampleCurveTex(srgb.r).a,
      sampleCurveTex(srgb.g).a,
      sampleCurveTex(srgb.b).a
    );
    srgb = vec3(
      sampleCurveTex(masterMapped.r).r,
      sampleCurveTex(masterMapped.g).g,
      sampleCurveTex(masterMapped.b).b
    );
  }

  // Stage 8: 3D LUT (Tetrahedral Interpolation)
  if (uHasLut > 0.5 && uLutStrength > 1e-4) {
    vec3 lutColor = sampleLutTetrahedral(srgb);
    srgb = mix(srgb, clamp(lutColor, 0.0, 1.0), uLutStrength);
  }

  // If multi-pass spatial pipeline is active, output Pass 1 intermediate result here!
  if (uStageMode == 1) {
    fragColor = vec4(clamp(srgb, 0.0, 1.0), sampled.a);
    return;
  }

  // Stage 9 (Single-Pass): Sharpness, Vignette, Grain
  if (uSharpness > 1e-4) {
    float refScale = max(1.0, max(uSourceSize.x, uSourceSize.y) / 1600.0);
    vec2 stepUv = (vec2(1.0) / max(uSourceSize, vec2(1.0))) * refScale;

    float cY = luma709(origSrgb);
    float n1 = luma709(texture(uSourceTex, clamp(srcUv + vec2(stepUv.x, 0.0), 0.0, 1.0)).rgb);
    float n2 = luma709(texture(uSourceTex, clamp(srcUv - vec2(stepUv.x, 0.0), 0.0, 1.0)).rgb);
    float n3 = luma709(texture(uSourceTex, clamp(srcUv + vec2(0.0, stepUv.y), 0.0, 1.0)).rgb);
    float n4 = luma709(texture(uSourceTex, clamp(srcUv - vec2(0.0, stepUv.y), 0.0, 1.0)).rgb);
    float detail = cY - 0.25 * (n1 + n2 + n3 + n4);
    float sharpDelta = clamp(detail * (uSharpness * 1.15), -0.18, 0.18);
    srgb = clamp(srgb + vec3(sharpDelta), 0.0, 1.0);
  }

  if (abs(uVignette) > 1e-4) {
    vec2 centered = (vOutputUv - 0.5) * 2.0;
    float outAspect = uFullOutputSize.x / max(uFullOutputSize.y, 1.0);
    vec2 vigCoord = vec2(centered.x * mix(1.0, outAspect, 0.35), centered.y * mix(1.0, 1.0 / outAspect, 0.35));
    float falloff = smoothstep(0.45, 1.52, length(vigCoord));
    if (uVignette < 0.0) {
      srgb *= max(0.0, 1.0 + uVignette * 0.78 * falloff);
    } else {
      srgb = mix(srgb, vec3(1.0), uVignette * 0.58 * falloff);
    }
  }

  if (uGrain > 1e-4) {
    float outAspect = uFullOutputSize.x / max(uFullOutputSize.y, 1.0);
    float baseFreq = mix(780.0, 210.0, uGrainSize);
    vec2 grainCoord = vec2(vOutputUv.x * outAspect, vOutputUv.y) * baseFreq;
    float organic = ((valueNoise(grainCoord) - 0.5) * 0.68 + (valueNoise(grainCoord * 0.48 + vec2(17.3, 41.9)) - 0.5) * 0.32) * 2.0;
    float midMask = 0.25 + 0.75 * sin(clamp(luma709(srgb), 0.0, 1.0) * 3.14159265);
    srgb = clamp(srgb + vec3(organic * uGrain * 0.135 * midMask), 0.0, 1.0);
  }

  // Stage 10: Master Strength + Output Space / Soft Proofing
  vec3 blended = mix(origSrgb, srgb, clamp(uMasterStrength, 0.0, 1.0));
  bool outOfGamut = false;
  vec3 finalColor = applyOutputAndProof(blended, outOfGamut);

  if (uShowGamutWarning > 0.5 && outOfGamut) {
    float stripe = step(0.5, fract((gl_FragCoord.x - gl_FragCoord.y) * 0.125));
    finalColor = mix(finalColor, vec3(0.95, 0.2, 0.85), 0.42 + 0.38 * stripe);
  }

  if (uShowClipping > 0.5) {
    float stripe = step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y) * 0.125));
    if (finalColor.r >= 0.996 || finalColor.g >= 0.996 || finalColor.b >= 0.996) {
      finalColor = mix(finalColor, vec3(1.0, 0.16, 0.16), 0.45 + 0.45 * stripe);
    } else if (finalColor.r <= 0.004 && finalColor.g <= 0.004 && finalColor.b <= 0.004) {
      finalColor = mix(finalColor, vec3(0.15, 0.45, 1.0), 0.45 + 0.45 * stripe);
    }
  }

  fragColor = vec4(clamp(finalColor, 0.0, 1.0), sampled.a);
}
`;

/**
 * Multi-Pass Spatial Pass 2A: Edge-Preserving Bilateral Denoise (5x5 spatial x color-range Gaussian)
 */
export const BILATERAL_DENOISE_FS = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uInputTex;
uniform vec2 uTexelStep;       // (1/w, 1/h) * refScale
uniform float uDenoise;        // 0..1 luminance bilateral denoise
uniform float uColorDenoise;   // 0..1 chrominance-only color noise reduction

out vec4 fragColor;

float luma709(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

void main() {
  vec4 centerSample = texture(uInputTex, vUv);
  if (uDenoise <= 1e-4 && uColorDenoise <= 1e-4) {
    fragColor = centerSample;
    return;
  }

  vec3 center = centerSample.rgb;
  float centerY = luma709(center);
  float sigmaSpace = mix(1.0, 2.2, max(uDenoise, uColorDenoise));
  float sigmaRange = mix(0.035, 0.22, uDenoise);
  float sigmaChromaY = mix(0.045, 0.16, uColorDenoise);
  float inv2Space = 1.0 / (2.0 * sigmaSpace * sigmaSpace);
  float inv2Range = 1.0 / (2.0 * sigmaRange * sigmaRange);
  float inv2ChromaY = 1.0 / (2.0 * sigmaChromaY * sigmaChromaY);

  vec3 sum = vec3(0.0);
  float wSum = 0.0;
  vec3 chromaSum = vec3(0.0);
  float cwSum = 0.0;

  for (int dy = -2; dy <= 2; dy++) {
    for (int dx = -2; dx <= 2; dx++) {
      vec2 offset = vec2(float(dx), float(dy)) * uTexelStep;
      vec3 c = texture(uInputTex, clamp(vUv + offset, vec2(0.0), vec2(1.0))).rgb;
      float dSpace2 = float(dx * dx + dy * dy);
      if (uDenoise > 1e-4) {
        vec3 diff = c - center;
        float dRange2 = dot(diff, diff);
        float w = exp(-dSpace2 * inv2Space - dRange2 * inv2Range);
        sum += c * w;
        wSum += w;
      }
      if (uColorDenoise > 1e-4) {
        float cy = luma709(c);
        float dy2 = (cy - centerY) * (cy - centerY);
        float cw = exp(-dSpace2 * inv2Space - dy2 * inv2ChromaY);
        chromaSum += (c - vec3(cy)) * cw;
        cwSum += cw;
      }
    }
  }

  vec3 result = center;
  if (uDenoise > 1e-4) {
    vec3 denoised = sum / max(wSum, 1e-5);
    result = mix(result, denoised, clamp(uDenoise * 0.92, 0.0, 0.95));
  }
  if (uColorDenoise > 1e-4) {
    float resY = luma709(result);
    vec3 smoothChroma = chromaSum / max(cwSum, 1e-5);
    vec3 colorCleaned = clamp(vec3(resY) + smoothChroma, 0.0, 1.0);
    result = mix(result, colorCleaned, clamp(uColorDenoise * 0.92, 0.0, 0.95));
  }
  fragColor = vec4(result, centerSample.a);
}
`;

/**
 * Multi-Pass Spatial Pass 2B: 9-tap Separable Gaussian Blur
 * Also supports optional bright-highlight extraction (uExtractBright > 0.5) for optical Bloom / Halation!
 */
export const SEPARABLE_BLUR_FS = `#version 300 es
precision highp float;

in vec2 vUv;
uniform sampler2D uInputTex;
uniform vec2 uDirectionStep; // (stepX, 0) or (0, stepY)
uniform float uExtractBright; // 1.0 = extract bright highlights before horizontal blur

out vec4 fragColor;

vec4 sampleTap(vec2 uv) {
  vec4 s = texture(uInputTex, clamp(uv, vec2(0.0), vec2(1.0)));
  if (uExtractBright > 0.5) {
    float y = dot(s.rgb, vec3(0.2126, 0.7152, 0.0722));
    float mask = smoothstep(0.66, 0.98, y);
    return vec4(s.rgb * mask * mask, s.a);
  }
  return s;
}

void main() {
  const float weights[5] = float[5](0.227027027, 0.194594595, 0.121621622, 0.054054054, 0.016216216);
  vec4 acc = sampleTap(vUv) * weights[0];
  for (int i = 1; i <= 4; i++) {
    vec2 off = uDirectionStep * float(i);
    acc += sampleTap(vUv + off) * weights[i];
    acc += sampleTap(vUv - off) * weights[i];
  }
  fragColor = acc;
}
`;

/**
 * Multi-Pass Spatial Pass 3: Final Spatial Composite
 * Combines Pass 1 graded + Bilateral Denoise + Frequency-Separated Texture & Clarity
 * + Dark-Channel Prior Dehaze + Sharpness + Vignette + Grain + Master Strength + Proof/Clipping!
 */
export const SPATIAL_COMPOSITE_FS = `#version 300 es
precision highp float;
precision highp int;

in vec2 vUv;
in vec2 vOutputUv;

uniform sampler2D uOrigTex;     // Untouched transformed original (for Master Strength blend)
uniform sampler2D uBaseTex;     // Graded (and denoised) image
uniform sampler2D uFineBlurTex; // Small-sigma Gaussian blur (Texture & Anti-Oversharpen)
uniform sampler2D uWideBlurTex; // Medium-sigma Gaussian blur (Clarity & Local Contrast)
uniform sampler2D uBloomTex;    // Wide bright-pass Gaussian glow (Optical Bloom / Halation)

uniform vec2 uTexSize;          // Current FBO dimensions
uniform vec2 uFullOutputSize;   // Full output dimensions
uniform float uRefScale;        // max(1.0, max(fullW, fullH) / 1600.0)

uniform float uClarity;         // -1..1
uniform float uTexture;         // -1..1
uniform float uDehaze;          // -1..1
uniform float uLocalContrast;   // -1..1
uniform float uAntiOversharpen; // 0..1
uniform float uBloom;           // 0..1
uniform float uSharpness;       // 0..1
uniform float uVignette;        // -1..1
uniform float uGrain;           // 0..1
uniform float uGrainSize;       // 0..1
uniform float uMasterStrength;  // 0..1

uniform int uInputColorSpace;
uniform int uOutputColorSpace;
uniform int uSoftProofMode;
uniform float uShowGamutWarning;
uniform float uShowClipping;

out vec4 fragColor;

float luma709(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

vec3 srgbToLinear(vec3 c) {
  vec3 low = c / 12.92;
  vec3 high = pow(max((c + 0.055) / 1.055, vec3(0.0)), vec3(2.4));
  return mix(high, low, lessThanEqual(c, vec3(0.04045)));
}

vec3 linearToSrgb(vec3 c) {
  vec3 safe = max(c, vec3(0.0));
  vec3 low = safe * 12.92;
  vec3 high = 1.055 * pow(safe, vec3(1.0 / 2.4)) - 0.055;
  return mix(high, low, lessThanEqual(safe, vec3(0.0031308)));
}

const float ADOBE_GAMMA = 2.19921875;
vec3 adobeToLinear(vec3 c) { return pow(max(c, vec3(0.0)), vec3(ADOBE_GAMMA)); }
vec3 linearToAdobe(vec3 c) { return pow(max(c, vec3(0.0)), vec3(1.0 / ADOBE_GAMMA)); }
vec3 linearAdobeToSrgb(vec3 c) { return vec3(1.3983557 * c.r - 0.3983557 * c.g, c.g, -0.0429290 * c.g + 1.0429290 * c.b); }
vec3 linearSrgbToAdobe(vec3 c) { return vec3(0.7151256 * c.r + 0.2848744 * c.g, c.g, 0.0411619 * c.g + 0.9588381 * c.b); }
vec3 linearP3ToSrgb(vec3 c) { return vec3(1.2249401763 * c.r - 0.2249401763 * c.g, -0.0420569547 * c.r + 1.0420569547 * c.g, -0.0196375546 * c.r - 0.0786360456 * c.g + 1.0982736002 * c.b); }
vec3 linearSrgbToP3(vec3 c) { return vec3(0.8224619687 * c.r + 0.1775380313 * c.g, 0.0331941989 * c.r + 0.9668058011 * c.g, 0.0170826307 * c.r + 0.0723974407 * c.g + 0.9105199286 * c.b); }

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
    mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

vec3 linearSrgbToOklabComp(vec3 c) {
  float l = 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b;
  float m = 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b;
  float s = 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b;
  float l_ = pow(max(l, 0.0), 1.0 / 3.0);
  float m_ = pow(max(m, 0.0), 1.0 / 3.0);
  float s_ = pow(max(s, 0.0), 1.0 / 3.0);
  return vec3(
    0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
  );
}
vec3 oklabToLinearSrgbComp(vec3 lab) {
  float l_ = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z;
  float m_ = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z;
  float s_ = lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z;
  float l = l_ * l_ * l_;
  float m = m_ * m_ * m_;
  float s = s_ * s_ * s_;
  return vec3(
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  );
}
vec3 softGamutCompressLinear(vec3 c) {
  if (all(greaterThanEqual(c, vec3(0.0))) && all(lessThanEqual(c, vec3(1.0)))) return c;
  vec3 lab = linearSrgbToOklabComp(c);
  if (lab.x <= 0.0) return vec3(0.0);
  if (lab.x >= 1.0) return vec3(1.0);
  float lo = 0.0;
  float hi = 1.0;
  for (int i = 0; i < 8; i++) {
    float mid = 0.5 * (lo + hi);
    vec3 rgb = oklabToLinearSrgbComp(vec3(lab.x, lab.y * mid, lab.z * mid));
    if (all(greaterThanEqual(rgb, vec3(0.0))) && all(lessThanEqual(rgb, vec3(1.0)))) lo = mid;
    else hi = mid;
  }
  return clamp(oklabToLinearSrgbComp(vec3(lab.x, lab.y * lo, lab.z * lo)), 0.0, 1.0);
}

vec3 applyOutputAndProof(vec3 workingColor, out bool outOfGamut) {
  outOfGamut = false;
  if (uSoftProofMode > 0) {
    vec3 linWork = uInputColorSpace == 2 ? adobeToLinear(workingColor) : srgbToLinear(workingColor);
    vec3 linSrgb = linWork;
    if (uInputColorSpace == 1) linSrgb = linearP3ToSrgb(linWork);
    else if (uInputColorSpace == 2) linSrgb = linearAdobeToSrgb(linWork);

    vec3 targetLin = linSrgb;
    if (uSoftProofMode == 2) targetLin = linearSrgbToP3(linSrgb);
    else if (uSoftProofMode == 3) targetLin = linearSrgbToAdobe(linSrgb);

    if (any(lessThan(targetLin, vec3(-0.002))) || any(greaterThan(targetLin, vec3(1.002)))) {
      outOfGamut = true;
    }
    vec3 clippedTarget = softGamutCompressLinear(targetLin);
    vec3 backSrgb = clippedTarget;
    if (uSoftProofMode == 2) backSrgb = linearP3ToSrgb(clippedTarget);
    else if (uSoftProofMode == 3) backSrgb = linearAdobeToSrgb(clippedTarget);

    if (uOutputColorSpace == 1) return clamp(linearToSrgb(softGamutCompressLinear(linearSrgbToP3(backSrgb))), 0.0, 1.0);
    if (uOutputColorSpace == 2) return clamp(linearToAdobe(softGamutCompressLinear(linearSrgbToAdobe(backSrgb))), 0.0, 1.0);
    return clamp(linearToSrgb(softGamutCompressLinear(backSrgb)), 0.0, 1.0);
  }

  if (uInputColorSpace == uOutputColorSpace) return clamp(workingColor, 0.0, 1.0);

  vec3 linIn = uInputColorSpace == 2 ? adobeToLinear(workingColor) : srgbToLinear(workingColor);
  vec3 linSrgb = linIn;
  if (uInputColorSpace == 1) linSrgb = linearP3ToSrgb(linIn);
  else if (uInputColorSpace == 2) linSrgb = linearAdobeToSrgb(linIn);

  if (uOutputColorSpace == 1) return clamp(linearToSrgb(softGamutCompressLinear(linearSrgbToP3(linSrgb))), 0.0, 1.0);
  if (uOutputColorSpace == 2) return clamp(linearToAdobe(softGamutCompressLinear(linearSrgbToAdobe(linSrgb))), 0.0, 1.0);
  return clamp(linearToSrgb(softGamutCompressLinear(linSrgb)), 0.0, 1.0);
}

void main() {
  vec4 origSample = texture(uOrigTex, vUv);
  vec4 baseSample = texture(uBaseTex, vUv);
  vec3 col = baseSample.rgb;

  // 1) Dark-Channel Prior Atmospheric Dehaze (5x5 local dark-channel patch)
  if (abs(uDehaze) > 1e-4) {
    vec3 airlight = vec3(0.95, 0.96, 0.98);
    if (uDehaze > 0.0) {
      vec2 stepUv = (vec2(1.0) / max(uTexSize, vec2(1.0))) * (2.2 * uRefScale);
      float darkMin = 1.0;
      for (int dy = -2; dy <= 2; dy++) {
        for (int dx = -2; dx <= 2; dx++) {
          vec3 s = texture(uBaseTex, clamp(vUv + vec2(float(dx), float(dy)) * stepUv, vec2(0.0), vec2(1.0))).rgb;
          float chMin = min(min(s.r / airlight.r, s.g / airlight.g), s.b / airlight.b);
          darkMin = min(darkMin, chMin);
        }
      }
      float omega = clamp(uDehaze * 0.72, 0.0, 0.75);
      float transmission = max(0.28, 1.0 - omega * darkMin);
      vec3 recovered = clamp((col - airlight) / transmission + airlight, 0.0, 1.0);
      // Gentle saturation & contrast synergy
      col = mix(col, recovered, clamp(uDehaze * 0.85, 0.0, 0.9));
    } else {
      float hazeAmt = abs(uDehaze) * 0.52;
      float yH = luma709(col);
      col = mix(col, airlight, hazeAmt * (0.85 - 0.35 * yH));
    }
  }

  // 2) Multi-Scale Frequency Separation: Anti-Oversharpen, Texture, Clarity & Macro Local Contrast
  if (
    abs(uTexture) > 1e-4 ||
    abs(uClarity) > 1e-4 ||
    abs(uLocalContrast) > 1e-4 ||
    uAntiOversharpen > 1e-4
  ) {
    vec3 fineCol = texture(uFineBlurTex, vUv).rgb;
    vec3 wideCol = texture(uWideBlurTex, vUv).rgb;

    float baseY = luma709(col);
    float fineY = luma709(fineCol);
    float wideY = luma709(wideCol);

    // Midtone bell weight prevents blowing out speculars or crushing deep shadows
    float midWeight = 0.2 + 0.8 * sin(clamp(baseY, 0.0, 1.0) * 3.14159265);

    // Edge-aware Anti-Oversharpen: softly attenuates steep smartphone halo ringing above 0.014 threshold
    // while leaving subtle skin pores & genuine low-amplitude texture intact
    if (uAntiOversharpen > 1e-4) {
      float hf = baseY - fineY;
      float excessRing = max(0.0, abs(hf) - 0.014);
      float damp = sign(hf) * min(excessRing * 0.72, 0.14) * uAntiOversharpen;
      col = clamp(col - vec3(damp), 0.0, 1.0);
      baseY = luma709(col);
    }

    if (abs(uTexture) > 1e-4) {
      float hiFreq = baseY - fineY;
      float texDelta = clamp(hiFreq * uTexture * 1.45, -0.22, 0.22) * (0.35 + 0.65 * midWeight);
      col = clamp(col + vec3(texDelta), 0.0, 1.0);
    }

    if (abs(uClarity) > 1e-4) {
      float midFreq = fineY - wideY;
      float clarDelta = clamp(midFreq * uClarity * 1.65, -0.28, 0.28) * midWeight;
      col = clamp(col + vec3(clarDelta), 0.0, 1.0);
    }

    if (abs(uLocalContrast) > 1e-4) {
      float macroDiff = baseY - wideY;
      float lcDelta = clamp(macroDiff * uLocalContrast * 0.85, -0.22, 0.22) * midWeight;
      col = clamp(col + vec3(lcDelta), 0.0, 1.0);
    }
  }

  // 2B) Optical Highlight Bloom / Subtle Film Halation
  if (uBloom > 1e-4) {
    vec3 bloomCol = texture(uBloomTex, vUv).rgb;
    vec3 glow = bloomCol * vec3(1.04, 1.0, 0.94) * (uBloom * 0.55);
    col = clamp(col + glow * (vec3(1.0) - col * 0.85), 0.0, 1.0);
  }

  // 3) Luminance Sharpness (USM)
  if (uSharpness > 1e-4) {
    vec2 stepUv = (vec2(1.0) / max(uTexSize, vec2(1.0))) * uRefScale;
    float cY = luma709(col);
    float n1 = luma709(texture(uBaseTex, clamp(vUv + vec2(stepUv.x, 0.0), 0.0, 1.0)).rgb);
    float n2 = luma709(texture(uBaseTex, clamp(vUv - vec2(stepUv.x, 0.0), 0.0, 1.0)).rgb);
    float n3 = luma709(texture(uBaseTex, clamp(vUv + vec2(0.0, stepUv.y), 0.0, 1.0)).rgb);
    float n4 = luma709(texture(uBaseTex, clamp(vUv - vec2(0.0, stepUv.y), 0.0, 1.0)).rgb);
    float sharpDelta = clamp((cY - 0.25 * (n1 + n2 + n3 + n4)) * (uSharpness * 1.15), -0.18, 0.18);
    col = clamp(col + vec3(sharpDelta), 0.0, 1.0);
  }

  // 4) Vignette
  if (abs(uVignette) > 1e-4) {
    vec2 centered = (vOutputUv - 0.5) * 2.0;
    float outAspect = uFullOutputSize.x / max(uFullOutputSize.y, 1.0);
    vec2 vigCoord = vec2(centered.x * mix(1.0, outAspect, 0.35), centered.y * mix(1.0, 1.0 / outAspect, 0.35));
    float falloff = smoothstep(0.45, 1.52, length(vigCoord));
    if (uVignette < 0.0) {
      col *= max(0.0, 1.0 + uVignette * 0.78 * falloff);
    } else {
      col = mix(col, vec3(1.0), uVignette * 0.58 * falloff);
    }
  }

  // 5) Resolution-Independent Grain
  if (uGrain > 1e-4) {
    float outAspect = uFullOutputSize.x / max(uFullOutputSize.y, 1.0);
    float baseFreq = mix(780.0, 210.0, uGrainSize);
    vec2 grainCoord = vec2(vOutputUv.x * outAspect, vOutputUv.y) * baseFreq;
    float organic = ((valueNoise(grainCoord) - 0.5) * 0.68 + (valueNoise(grainCoord * 0.48 + vec2(17.3, 41.9)) - 0.5) * 0.32) * 2.0;
    float midMask = 0.25 + 0.75 * sin(clamp(luma709(col), 0.0, 1.0) * 3.14159265);
    col = clamp(col + vec3(organic * uGrain * 0.135 * midMask), 0.0, 1.0);
  }

  // 6) Master Strength + Output / Soft Proofing / Clipping
  vec3 blended = mix(origSample.rgb, col, clamp(uMasterStrength, 0.0, 1.0));
  bool outOfGamut = false;
  vec3 finalColor = applyOutputAndProof(blended, outOfGamut);

  if (uShowGamutWarning > 0.5 && outOfGamut) {
    float stripe = step(0.5, fract((gl_FragCoord.x - gl_FragCoord.y) * 0.125));
    finalColor = mix(finalColor, vec3(0.95, 0.2, 0.85), 0.42 + 0.38 * stripe);
  }

  if (uShowClipping > 0.5) {
    float stripe = step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y) * 0.125));
    if (finalColor.r >= 0.996 || finalColor.g >= 0.996 || finalColor.b >= 0.996) {
      finalColor = mix(finalColor, vec3(1.0, 0.16, 0.16), 0.45 + 0.45 * stripe);
    } else if (finalColor.r <= 0.004 && finalColor.g <= 0.004 && finalColor.b <= 0.004) {
      finalColor = mix(finalColor, vec3(0.15, 0.45, 1.0), 0.45 + 0.45 * stripe);
    }
  }

  fragColor = vec4(clamp(finalColor, 0.0, 1.0), baseSample.a);
}
`;
