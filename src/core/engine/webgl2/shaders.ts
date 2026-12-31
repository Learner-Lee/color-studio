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

// Light (CGP v1.0)
uniform float uMasterStrength; // 0..1
uniform float uExposureEv;     // -4..4
uniform float uContrast;       // -1..1
uniform float uHighlights;     // -1..1
uniform float uShadows;        // -1..1
uniform float uWhites;         // -1..1
uniform float uBlacks;         // -1..1
uniform float uBrilliance;     // -1..1
uniform float uFade;           // 0..1

// Color (CGP v1.0)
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
// Each vec4 = (tintR, tintG, tintB, luminanceOffset)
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

// Details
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

float luma709(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

// --- Transform UV mapping (output cropped UV -> source texture UV) ---
vec2 mapOutputToSourceUv(vec2 outUv) {
  vec2 rotUv = uCropRect.xy + outUv * uCropRect.zw;

  // Apply straighten rotation around rotated image center with exact inscribed scale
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

  // Flip
  if (uFlip.x > 0.5) rotUv.x = 1.0 - rotUv.x;
  if (uFlip.y > 0.5) rotUv.y = 1.0 - rotUv.y;

  // 90-degree clockwise steps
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

// --- RGB <-> HSL for 8-band HSL Mixer ---
vec3 rgbToHsl(vec3 c) {
  float maxC = max(max(c.r, c.g), c.b);
  float minC = min(min(c.r, c.g), c.b);
  float l = 0.5 * (maxC + minC);
  float d = maxC - minC;
  if (d < 1e-6) {
    return vec3(0.0, 0.0, l);
  }
  float s = l > 0.5 ? d / max(1e-6, 2.0 - maxC - minC) : d / max(1e-6, maxC + minC);
  float h = 0.0;
  if (maxC == c.r) {
    h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
  } else if (maxC == c.g) {
    h = (c.b - c.r) / d + 2.0;
  } else {
    h = (c.r - c.g) / d + 4.0;
  }
  h /= 6.0;
  return vec3(h, s, l);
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
  return vec3(
    hueToRgb(p, q, h + 1.0 / 3.0),
    hueToRgb(p, q, h),
    hueToRgb(p, q, h - 1.0 / 3.0)
  );
}

// Raised cosine smooth hue window (hueDeg & center in [0..360))
float hueBandWeight(float hueDeg, float centerDeg, float halfWidthDeg) {
  float diff = abs(hueDeg - centerDeg);
  diff = min(diff, 360.0 - diff);
  if (diff >= halfWidthDeg) return 0.0;
  return 0.5 + 0.5 * cos(3.14159265 * diff / halfWidthDeg);
}

// --- Manual linear interpolation on RGBA32F 256x1 Curve Texture via texelFetch ---
vec4 sampleCurveTex(float x) {
  float coord = clamp(x, 0.0, 1.0) * 255.0;
  int i0 = int(floor(coord));
  int i1 = min(255, i0 + 1);
  float f = coord - float(i0);
  vec4 c0 = texelFetch(uCurveTex, ivec2(i0, 0), 0);
  vec4 c1 = texelFetch(uCurveTex, ivec2(i1, 0), 0);
  return mix(c0, c1, f);
}

// --- Exact 6-Simplex Tetrahedral Interpolation on 3D LUT via texelFetch ---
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

// --- Resolution-independent organic film grain ---
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

void main() {
  vec2 srcUv = mapOutputToSourceUv(vOutputUv);
  vec4 sampled = texture(uSourceTex, clamp(srcUv, vec2(0.0), vec2(1.0)));
  vec3 origSrgb = sampled.rgb;

  if (uBypassGrade > 0.5) {
    fragColor = vec4(origSrgb, sampled.a);
    return;
  }

  // =========================================================================
  // STAGE 1 & 2: Linear Working Space (Exposure, White Balance, Tone Recovery)
  // =========================================================================
  bool hasLinearOps =
    abs(uExposureEv) > 1e-4 ||
    abs(uTemperature) > 1e-4 ||
    abs(uTint) > 1e-4 ||
    abs(uHighlights) > 1e-4 ||
    abs(uShadows) > 1e-4 ||
    abs(uWhites) > 1e-4 ||
    abs(uBlacks) > 1e-4 ||
    abs(uBrilliance) > 1e-4;

  vec3 srgb = origSrgb;

  if (hasLinearOps) {
    vec3 lin = srgbToLinear(origSrgb);

    // Exposure (EV)
    if (abs(uExposureEv) > 1e-4) {
      lin *= exp2(uExposureEv);
    }

    // White Balance (luminance-normalized linear chromatic balance)
    if (abs(uTemperature) > 1e-4 || abs(uTint) > 1e-4) {
      vec3 wbGain = vec3(
        exp(uTemperature * 0.35 + uTint * 0.12),
        exp(-uTint * 0.24),
        exp(-uTemperature * 0.35 + uTint * 0.12)
      );
      float normLuma = luma709(wbGain);
      lin *= wbGain / max(normLuma, 1e-4);
    }

    // Tone recovery in smooth perceptual-weighted luminance ratio (preserves hue)
    float yLin = max(luma709(lin), 0.0);
    float yPer = pow(clamp(yLin, 0.0, 4.0), 1.0 / 2.2);
    float targetY = yPer;

    // Shadows (targets low-mid tones smoothly)
    if (abs(uShadows) > 1e-4) {
      float shadowMask = pow(1.0 - smoothstep(0.0, 0.65, yPer), 1.6);
      float shDelta = uShadows >= 0.0
        ? uShadows * 0.42 * shadowMask * (0.25 + yPer)
        : uShadows * 0.48 * shadowMask * yPer;
      targetY += shDelta;
    }

    // Highlights (targets upper tones smoothly)
    if (abs(uHighlights) > 1e-4) {
      float hiMask = pow(smoothstep(0.32, 1.0, min(yPer, 1.2)), 1.5);
      float hiDelta = uHighlights >= 0.0
        ? uHighlights * 0.30 * hiMask * max(0.05, 1.15 - yPer)
        : uHighlights * 0.45 * hiMask * yPer;
      targetY += hiDelta;
    }

    // Whites (upper endpoint shoulder)
    if (abs(uWhites) > 1e-4) {
      float wMask = smoothstep(0.55, 1.0, min(yPer, 1.2));
      targetY += uWhites * 0.26 * wMask;
    }

    // Blacks (lower endpoint toe)
    if (abs(uBlacks) > 1e-4) {
      float bMask = 1.0 - smoothstep(0.0, 0.42, yPer);
      targetY += uBlacks * 0.22 * bMask;
    }

    // Brilliance (smart dynamic range compression / expansion)
    if (abs(uBrilliance) > 1e-4) {
      float midShadow = sin(clamp(yPer, 0.0, 1.0) * 3.14159265) * (1.0 - 0.55 * clamp(yPer, 0.0, 1.0));
      float peakProtect = smoothstep(0.68, 1.05, yPer);
      targetY += uBrilliance * (0.28 * midShadow - 0.14 * peakProtect);
    }

    targetY = max(targetY, 0.0);
    float newYLin = pow(targetY, 2.2);
    if (yLin > 1e-5) {
      float ratio = newYLin / yLin;
      lin *= ratio;
    } else if (newYLin > 1e-5) {
      lin += vec3(newYLin);
    }

    // Soft highlight roll-off above 1.0 so bright exposures stay filmic instead of harsh-clipping
    vec3 softLin = lin;
    if (max(max(lin.r, lin.g), lin.b) > 1.0) {
      vec3 over = max(lin - vec3(1.0), vec3(0.0));
      softLin = min(lin, vec3(1.0)) + over / (vec3(1.0) + over * 2.5);
    }
    srgb = clamp(linearToSrgb(softLin), 0.0, 1.0);
  }

  // =========================================================================
  // STAGE 3: Perceptual Contrast & Film Fade
  // =========================================================================
  if (abs(uContrast) > 1e-4) {
    // Smooth mid-gray anchored S-curve contrast
    float c = uContrast;
    vec3 centered = srgb - 0.5;
    if (c > 0.0) {
      float k = 1.0 + c * 0.85;
      // Smooth Hermite blend for filmic toe/shoulder
      vec3 sCurve = srgb * srgb * (3.0 - 2.0 * srgb);
      srgb = mix(srgb, sCurve, c * 0.65);
      srgb = clamp(0.5 + (srgb - 0.5) * (1.0 + c * 0.25), 0.0, 1.0);
      srgb = clamp(mix(srgb, 0.5 + centered * k, 0.25), 0.0, 1.0);
    } else {
      float k = 1.0 + c * 0.58; // c in [-1, 0) -> k in [0.42, 1.0)
      srgb = clamp(0.5 + centered * k, 0.0, 1.0);
    }
  }

  if (uFade > 1e-4) {
    float floorLift = uFade * 0.22;
    srgb = srgb * (1.0 - floorLift) + floorLift;
  }

  // =========================================================================
  // STAGE 4: OKLab Perceptual Vibrance (Skin-Protected) & Saturation
  // =========================================================================
  if (abs(uVibrance) > 1e-4 || abs(uSaturation) > 1e-4) {
    vec3 linColor = srgbToLinear(srgb);
    vec3 lab = linearSrgbToOklab(linColor);
    float chroma = length(lab.yz);
    float hueRad = atan(lab.z, lab.y); // radians in [-pi, pi]

    float chromaScale = 1.0;

    if (abs(uVibrance) > 1e-4) {
      // Protect already saturated colors and human skin tones (~0.55..1.05 rad in OKLab)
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
    srgb = clamp(linearToSrgb(oklabToLinearSrgb(lab)), 0.0, 1.0);
  }

  // =========================================================================
  // STAGE 5: 8-Band HSL Color Mixer
  // =========================================================================
  if (uHasHsl > 0.5) {
    vec3 hsl = rgbToHsl(srgb);
    float hueDeg = hsl.x * 360.0;
    float chromaGate = smoothstep(0.02, 0.14, hsl.y);

    if (chromaGate > 1e-4) {
      const float centers[8] = float[8](0.0, 30.0, 60.0, 120.0, 180.0, 235.0, 280.0, 325.0);
      const float widths[8]  = float[8](34.0, 30.0, 36.0, 56.0, 54.0, 50.0, 44.0, 42.0);

      float dHue = 0.0;
      float dSat = 0.0;
      float dLight = 0.0;

      for (int i = 0; i < 8; i++) {
        float w = hueBandWeight(hueDeg, centers[i], widths[i]);
        if (w > 1e-4) {
          dHue += w * uHsl[i].x;
          dSat += w * uHsl[i].y;
          dLight += w * uHsl[i].z;
        }
      }

      // Hue shift up to +/- 32 degrees per band
      hsl.x = fract(hsl.x + (dHue * 32.0 / 360.0) * chromaGate);
      // Saturation scaling
      hsl.y = clamp(hsl.y * max(0.0, 1.0 + dSat * chromaGate), 0.0, 1.0);
      // Lightness modulation (tapered near 0 & 1 to prevent washing out blacks/whites)
      float lumTaper = 1.0 - abs(hsl.z * 2.0 - 1.0);
      hsl.z = clamp(hsl.z + dLight * 0.28 * chromaGate * (0.25 + 0.75 * lumTaper), 0.0, 1.0);

      srgb = clamp(hslToRgb(hsl), 0.0, 1.0);
    }
  }

  // =========================================================================
  // STAGE 6: 4-Zone Color Wheels (Shadows / Midtones / Highlights / Global)
  // =========================================================================
  if (uHasWheels > 0.5) {
    float y = luma709(srgb);
    float pivot = clamp(0.5 + uWheelBalance * 0.28, 0.15, 0.85);
    float blendExp = mix(2.4, 0.85, uWheelBlending);

    float wShadows = pow(clamp(1.0 - y / max(pivot, 0.05), 0.0, 1.0), blendExp);
    float wHighlights = pow(clamp((y - pivot) / max(1.0 - pivot, 0.05), 0.0, 1.0), blendExp);
    float wMidtones = max(0.0, 1.0 - wShadows - wHighlights);

    // Chromatic tint offsets (scaled delicately so 100% stays photographic)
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

  // =========================================================================
  // STAGE 7: 1D Monotone Cubic Curves (Master RGB -> Individual R, G, B)
  // =========================================================================
  if (uHasCurves > 0.5) {
    // Master RGB curve (stored in alpha channel of uCurveTex)
    vec3 masterMapped = vec3(
      sampleCurveTex(srgb.r).a,
      sampleCurveTex(srgb.g).a,
      sampleCurveTex(srgb.b).a
    );
    // Per-channel curves (stored in R, G, B of uCurveTex)
    srgb = vec3(
      sampleCurveTex(masterMapped.r).r,
      sampleCurveTex(masterMapped.g).g,
      sampleCurveTex(masterMapped.b).b
    );
  }

  // =========================================================================
  // STAGE 8: 3D LUT (Tetrahedral Interpolation)
  // =========================================================================
  if (uHasLut > 0.5 && uLutStrength > 1e-4) {
    vec3 lutColor = sampleLutTetrahedral(srgb);
    srgb = mix(srgb, clamp(lutColor, 0.0, 1.0), uLutStrength);
  }

  // =========================================================================
  // STAGE 9: Details (Luminance Sharpness, Vignette, Resolution-Independent Grain)
  // =========================================================================
  if (uSharpness > 1e-4) {
    // Scale-calibrated luminance USM so preview and full-res export match perceptually
    float refScale = max(1.0, max(uSourceSize.x, uSourceSize.y) / 1600.0);
    vec2 stepUv = (vec2(1.0) / max(uSourceSize, vec2(1.0))) * refScale;

    float cY = luma709(origSrgb);
    float n1 = luma709(texture(uSourceTex, clamp(srcUv + vec2(stepUv.x, 0.0), 0.0, 1.0)).rgb);
    float n2 = luma709(texture(uSourceTex, clamp(srcUv - vec2(stepUv.x, 0.0), 0.0, 1.0)).rgb);
    float n3 = luma709(texture(uSourceTex, clamp(srcUv + vec2(0.0, stepUv.y), 0.0, 1.0)).rgb);
    float n4 = luma709(texture(uSourceTex, clamp(srcUv - vec2(0.0, stepUv.y), 0.0, 1.0)).rgb);
    float blurY = 0.25 * (n1 + n2 + n3 + n4);
    float detail = cY - blurY;

    // Anti-halo soft clamp on high-contrast edges
    float amount = uSharpness * 1.15;
    float sharpDelta = clamp(detail * amount, -0.18, 0.18);
    srgb = clamp(srgb + vec3(sharpDelta), 0.0, 1.0);
  }

  if (abs(uVignette) > 1e-4) {
    vec2 centered = (vOutputUv - 0.5) * 2.0;
    float outAspect = uFullOutputSize.x / max(uFullOutputSize.y, 1.0);
    // Gentle aspect balancing so portrait & landscape vignettes both feel elliptical-natural
    vec2 vigCoord = vec2(centered.x * mix(1.0, outAspect, 0.35), centered.y * mix(1.0, 1.0 / outAspect, 0.35));
    float dist = length(vigCoord);
    float falloff = smoothstep(0.45, 1.52, dist);
    if (uVignette < 0.0) {
      float darken = 1.0 + uVignette * 0.78 * falloff;
      srgb *= max(0.0, darken);
    } else {
      srgb = mix(srgb, vec3(1.0), uVignette * 0.58 * falloff);
    }
  }

  if (uGrain > 1e-4) {
    // Resolution-independent virtual grain grid anchored to output aspect ratio
    float outAspect = uFullOutputSize.x / max(uFullOutputSize.y, 1.0);
    float baseFreq = mix(780.0, 210.0, uGrainSize);
    vec2 grainCoord = vec2(vOutputUv.x * outAspect, vOutputUv.y) * baseFreq;
    float nFine = valueNoise(grainCoord) - 0.5;
    float nCoarse = valueNoise(grainCoord * 0.48 + vec2(17.3, 41.9)) - 0.5;
    float organic = (nFine * 0.68 + nCoarse * 0.32) * 2.0;

    // Real film grain peaks in midtones and rolls off in deep blacks / bright speculars
    float yG = luma709(srgb);
    float midMask = 0.25 + 0.75 * sin(clamp(yG, 0.0, 1.0) * 3.14159265);
    float strength = uGrain * 0.135 * midMask;
    srgb = clamp(srgb + vec3(organic * strength), 0.0, 1.0);
  }

  // =========================================================================
  // STAGE 10: Master Strength Blend
  // =========================================================================
  vec3 finalColor = mix(origSrgb, srgb, clamp(uMasterStrength, 0.0, 1.0));

  // =========================================================================
  // PREVIEW-ONLY: Highlight / Shadow Clipping Zebra Overlay
  // =========================================================================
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
