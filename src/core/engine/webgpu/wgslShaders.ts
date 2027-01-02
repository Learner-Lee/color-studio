/**
 * WGSL Shader Suite for WebGPU Progressive Enhancement Backend.
 * Mirrors the exact mathematical pipeline of src/core/engine/webgl2/shaders.ts
 * so WebGPU and WebGL 2.0 produce consistent pixels across devices.
 */

export const MAIN_WGSL = /* wgsl */ `
struct GradingUniforms {
  tileRect: vec4<f32>,         // (u0, v0, uSize, vSize)
  cropRect: vec4<f32>,         // (x, y, w, h)
  sourceAndOutSize: vec4<f32>, // (srcW, srcH, fullOutW, fullOutH)
  geomA: vec4<f32>,            // (rotateSteps, flipH, flipV, flipOutputY)
  geomB: vec4<f32>,            // (straightenRad, straightenScale, rotatedAspect, stageMode)
  colorMgmt: vec4<f32>,        // (inputCS, outputCS, softProof, showGamutWarning)
  lightA: vec4<f32>,           // (masterStrength, exposureEv, contrast, highlights)
  lightB: vec4<f32>,           // (shadows, whites, blacks, brilliance)
  colorA: vec4<f32>,           // (fade, temperature, tint, vibrance)
  colorB: vec4<f32>,           // (saturation, hasHsl, hasCurves, hasWheels)
  hsl: array<vec4<f32>, 8>,    // (hue, sat, light, 0) per 8 bands
  wheelShadows: vec4<f32>,     // (tintR, tintG, tintB, lum)
  wheelMidtones: vec4<f32>,
  wheelHighlights: vec4<f32>,
  wheelGlobal: vec4<f32>,
  wheelMeta: vec4<f32>,        // (blending, balance, hasLut, lutSize)
  lutMeta: vec4<f32>,          // (lutStrength, bypassGrade, showClipping, sharpness)
  lutDomainMin: vec4<f32>,     // (r, g, b, vignette)
  lutDomainMax: vec4<f32>,     // (r, g, b, grain)
  extra: vec4<f32>,            // (grainSize, inputProfile, filmicShoulder, shadowToe)
};

@group(0) @binding(0) var<uniform> u: GradingUniforms;
@group(0) @binding(1) var uSampler: sampler;
@group(0) @binding(2) var uSourceTex: texture_2d<f32>;
@group(0) @binding(3) var uCurveTex: texture_2d<f32>;
@group(0) @binding(4) var uLutTex: texture_3d<f32>;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) localUv: vec2<f32>,
  @location(1) outputUv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) idx: u32) -> VsOut {
  var positions = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 1.0, -1.0),
    vec2<f32>(-1.0,  1.0),
    vec2<f32>(-1.0,  1.0),
    vec2<f32>( 1.0, -1.0),
    vec2<f32>( 1.0,  1.0)
  );
  let p = positions[idx];
  var out: VsOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  // In WebGPU NDC: y=+1 is top (row 0 in texture & canvas), y=-1 is bottom
  let uvx = p.x * 0.5 + 0.5;
  let uvy = 0.5 - p.y * 0.5;
  out.localUv = vec2<f32>(uvx, uvy);
  out.outputUv = u.tileRect.xy + out.localUv * u.tileRect.zw;
  return out;
}

fn srgbToLinear(c: vec3<f32>) -> vec3<f32> {
  let low = c / 12.92;
  let high = pow(max((c + vec3<f32>(0.055)) / 1.055, vec3<f32>(0.0)), vec3<f32>(2.4));
  return select(high, low, c <= vec3<f32>(0.04045));
}

fn linearToSrgb(c: vec3<f32>) -> vec3<f32> {
  let safe = max(c, vec3<f32>(0.0));
  let low = safe * 12.92;
  let high = 1.055 * pow(safe, vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055);
  return select(high, low, safe <= vec3<f32>(0.0031308));
}

const ADOBE_GAMMA: f32 = 2.19921875;

fn adobeToLinear(c: vec3<f32>) -> vec3<f32> {
  return pow(max(c, vec3<f32>(0.0)), vec3<f32>(ADOBE_GAMMA));
}

fn linearToAdobe(c: vec3<f32>) -> vec3<f32> {
  return pow(max(c, vec3<f32>(0.0)), vec3<f32>(1.0 / ADOBE_GAMMA));
}

fn linearAdobeToSrgb(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(1.3983557 * c.r - 0.3983557 * c.g, c.g, -0.0429290 * c.g + 1.0429290 * c.b);
}

fn linearSrgbToAdobe(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(0.7151256 * c.r + 0.2848744 * c.g, c.g, 0.0411619 * c.g + 0.9588381 * c.b);
}

fn linearP3ToSrgb(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(
    1.2249401763 * c.r - 0.2249401763 * c.g,
    -0.0420569547 * c.r + 1.0420569547 * c.g,
    -0.0196375546 * c.r - 0.0786360456 * c.g + 1.0982736002 * c.b
  );
}

fn linearSrgbToP3(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(
    0.8224619687 * c.r + 0.1775380313 * c.g,
    0.0331941989 * c.r + 0.9668058011 * c.g,
    0.0170826307 * c.r + 0.0723974407 * c.g + 0.9105199286 * c.b
  );
}

fn linearRec2020ToRec709(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(
    1.6604910 * c.r - 0.5876411 * c.g - 0.0728499 * c.b,
    -0.1245505 * c.r + 1.1328999 * c.g - 0.0083494 * c.b,
    -0.0181508 * c.r - 0.1005789 * c.g + 1.1187297 * c.b
  );
}

fn linearSGamut3CineToRec709(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(
    1.6269474 * c.r - 0.5401385 * c.g - 0.0868089 * c.b,
    -0.1785155 * c.r + 1.4179409 * c.g - 0.2394254 * c.b,
    -0.0444361 * c.r - 0.1959200 * c.g + 1.2403561 * c.b
  );
}

fn linearCinemaGamutToRec709(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(
    1.9238613 * c.r - 0.7987607 * c.g - 0.1251006 * c.b,
    -0.2043108 * c.r + 1.4958985 * c.g - 0.2915877 * c.b,
    -0.0236850 * c.r - 0.4201270 * c.g + 1.4438120 * c.b
  );
}

fn rec709ToLinear1(x: f32) -> f32 {
  let c = max(0.0, x);
  return select(pow((c + 0.099) / 1.099, 1.0 / 0.45), c / 4.5, c < 0.081);
}

fn appleLogToLinear1(p: f32) -> f32 {
  if (p >= 0.20846995) { return exp2((p - 0.69336945) / 0.08550479) - 0.00964052; }
  if (p >= 0.0) { return sqrt(p / 47.28711236) - 0.05641088; }
  return -0.05641088;
}

fn sLog3ToLinear1(x: f32) -> f32 {
  let cut = 171.2102946929 / 1023.0;
  if (x >= cut) { return pow(10.0, (x * 1023.0 - 420.0) / 261.5) * 0.19 - 0.01; }
  return (x * 1023.0 - 95.0) * 0.01125 / (171.2102946929 - 95.0);
}

fn cLog3ToLinear1(x: f32) -> f32 {
  if (x < 0.09746547) { return -(pow(10.0, (0.12783901 - x) / 0.36726845) - 1.0) / 14.98325; }
  if (x <= 0.15277891) { return (x - 0.12512219) / 1.9754798; }
  return (pow(10.0, (x - 0.12267545) / 0.36726845) - 1.0) / 14.98325;
}

fn dLogMToLinear1(x: f32) -> f32 {
  if (x <= 0.14) { return (x - 0.0929) / 6.025; }
  return (pow(10.0, (x - 0.584555) / 0.256663) - 0.0108) / 0.9892;
}

fn hlgToLinear1(x: f32) -> f32 {
  let c = max(0.0, x);
  if (c <= 0.5) { return (c * c) / 3.0; }
  return (exp((c - 0.55991073) / 0.17883277) + 0.28466892) / 12.0;
}

fn pqToLinearSdrRef1(x: f32) -> f32 {
  let c = clamp(x, 0.0, 1.0);
  let p = pow(c, 1.0 / 78.84375);
  let num = max(p - 0.8359375, 0.0);
  let den = max(18.8515625 - 18.6875 * p, 1e-6);
  return pow(num / den, 1.0 / 0.1593017578125) * (10000.0 / 203.0);
}

fn filmicToneMap(c: vec3<f32>) -> vec3<f32> {
  let v = max(c, vec3<f32>(0.0)) * 0.78;
  return clamp((v * (2.51 * v + vec3<f32>(0.03))) / (v * (2.43 * v + vec3<f32>(0.59)) + vec3<f32>(0.14)), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn applyInputProfileIdt(enc: vec3<f32>, profile: i32, inCS: i32) -> vec3<f32> {
  if (profile == 1) {
    return vec3<f32>(rec709ToLinear1(enc.r), rec709ToLinear1(enc.g), rec709ToLinear1(enc.b));
  } else if (profile == 2) {
    let lin = max(vec3<f32>(appleLogToLinear1(enc.r), appleLogToLinear1(enc.g), appleLogToLinear1(enc.b)), vec3<f32>(0.0));
    return filmicToneMap(linearRec2020ToRec709(lin));
  } else if (profile == 3) {
    let lin = max(vec3<f32>(sLog3ToLinear1(enc.r), sLog3ToLinear1(enc.g), sLog3ToLinear1(enc.b)), vec3<f32>(0.0));
    return filmicToneMap(linearSGamut3CineToRec709(lin));
  } else if (profile == 4) {
    let lin = max(vec3<f32>(cLog3ToLinear1(enc.r), cLog3ToLinear1(enc.g), cLog3ToLinear1(enc.b)), vec3<f32>(0.0));
    return filmicToneMap(linearCinemaGamutToRec709(lin));
  } else if (profile == 5) {
    let lin = max(vec3<f32>(dLogMToLinear1(enc.r), dLogMToLinear1(enc.g), dLogMToLinear1(enc.b)), vec3<f32>(0.0));
    return filmicToneMap(lin);
  } else if (profile == 6) {
    var lin = vec3<f32>(hlgToLinear1(enc.r), hlgToLinear1(enc.g), hlgToLinear1(enc.b));
    let y = max(1e-6, dot(lin, vec3<f32>(0.2627, 0.6780, 0.0593)));
    lin *= pow(y, 0.2) * 1.45;
    return filmicToneMap(linearRec2020ToRec709(lin));
  } else if (profile == 7) {
    let lin = vec3<f32>(pqToLinearSdrRef1(enc.r), pqToLinearSdrRef1(enc.g), pqToLinearSdrRef1(enc.b));
    return filmicToneMap(linearRec2020ToRec709(lin));
  }
  return select(srgbToLinear(enc), adobeToLinear(enc), inCS == 2);
}

fn luma709(c: vec3<f32>) -> f32 {
  return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn mapOutputToSourceUv(outUv: vec2<f32>) -> vec2<f32> {
  var rotUv = u.cropRect.xy + outUv * u.cropRect.zw;
  let straightenRad = u.geomB.x;
  let straightenScale = u.geomB.y;
  let rotatedAspect = u.geomB.z;

  if (abs(straightenRad) > 1e-5) {
    var centered = rotUv - vec2<f32>(0.5);
    centered.x *= rotatedAspect;
    let cs = cos(-straightenRad);
    let sn = sin(-straightenRad);
    var r = vec2<f32>(centered.x * cs - centered.y * sn, centered.x * sn + centered.y * cs);
    r /= straightenScale;
    r.x /= rotatedAspect;
    rotUv = r + vec2<f32>(0.5);
  }

  if (u.geomA.y > 0.5) { rotUv.x = 1.0 - rotUv.x; }
  if (u.geomA.z > 0.5) { rotUv.y = 1.0 - rotUv.y; }

  let steps = i32(round(u.geomA.x));
  if (steps == 1) { return vec2<f32>(rotUv.y, 1.0 - rotUv.x); }
  if (steps == 2) { return vec2<f32>(1.0 - rotUv.x, 1.0 - rotUv.y); }
  if (steps == 3) { return vec2<f32>(1.0 - rotUv.y, rotUv.x); }
  return rotUv;
}

fn linearSrgbToOklab(c: vec3<f32>) -> vec3<f32> {
  let l = 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b;
  let m = 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b;
  let s = 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b;

  let l_ = pow(max(l, 0.0), 1.0 / 3.0);
  let m_ = pow(max(m, 0.0), 1.0 / 3.0);
  let s_ = pow(max(s, 0.0), 1.0 / 3.0);

  return vec3<f32>(
    0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
  );
}

fn oklabToLinearSrgb(lab: vec3<f32>) -> vec3<f32> {
  let l_ = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z;
  let m_ = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z;
  let s_ = lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z;

  let l = l_ * l_ * l_;
  let m = m_ * m_ * m_;
  let s = s_ * s_ * s_;

  return vec3<f32>(
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  );
}

fn rgbToHsl(c: vec3<f32>) -> vec3<f32> {
  let maxC = max(max(c.r, c.g), c.b);
  let minC = min(min(c.r, c.g), c.b);
  let l = 0.5 * (maxC + minC);
  let d = maxC - minC;
  if (d < 1e-6) { return vec3<f32>(0.0, 0.0, l); }
  let s = select(d / max(1e-6, maxC + minC), d / max(1e-6, 2.0 - maxC - minC), l > 0.5);
  var h = 0.0;
  if (maxC == c.r) {
    h = (c.g - c.b) / d + select(0.0, 6.0, c.g < c.b);
  } else if (maxC == c.g) {
    h = (c.b - c.r) / d + 2.0;
  } else {
    h = (c.r - c.g) / d + 4.0;
  }
  return vec3<f32>(h / 6.0, s, l);
}

fn hueToRgb(p: f32, q: f32, tIn: f32) -> f32 {
  var t = tIn;
  if (t < 0.0) { t += 1.0; }
  if (t > 1.0) { t -= 1.0; }
  if (t < 1.0 / 6.0) { return p + (q - p) * 6.0 * t; }
  if (t < 0.5) { return q; }
  if (t < 2.0 / 3.0) { return p + (q - p) * (2.0 / 3.0 - t) * 6.0; }
  return p;
}

fn hslToRgb(hsl: vec3<f32>) -> vec3<f32> {
  let h = fract(hsl.x);
  let s = clamp(hsl.y, 0.0, 1.0);
  let l = clamp(hsl.z, 0.0, 1.0);
  if (s < 1e-6) { return vec3<f32>(l); }
  let q = select(l + s - l * s, l * (1.0 + s), l < 0.5);
  let p = 2.0 * l - q;
  return vec3<f32>(
    hueToRgb(p, q, h + 1.0 / 3.0),
    hueToRgb(p, q, h),
    hueToRgb(p, q, h - 1.0 / 3.0)
  );
}

fn hueBandWeight(hueDeg: f32, centerDeg: f32, halfWidthDeg: f32) -> f32 {
  var diff = abs(hueDeg - centerDeg);
  diff = min(diff, 360.0 - diff);
  if (diff >= halfWidthDeg) { return 0.0; }
  return 0.5 + 0.5 * cos(3.14159265 * diff / halfWidthDeg);
}

fn sampleCurveTex(x: f32) -> vec4<f32> {
  let coord = clamp(x, 0.0, 1.0) * 255.0;
  let i0 = i32(floor(coord));
  let i1 = min(255, i0 + 1);
  let f = coord - f32(i0);
  let c0 = textureLoad(uCurveTex, vec2<i32>(i0, 0), 0);
  let c1 = textureLoad(uCurveTex, vec2<i32>(i1, 0), 0);
  return mix(c0, c1, f);
}

fn sampleLutTetrahedral(rgb: vec3<f32>) -> vec3<f32> {
  let dMin = u.lutDomainMin.xyz;
  let dMax = u.lutDomainMax.xyz;
  let norm = clamp((rgb - dMin) / max(vec3<f32>(1e-6), dMax - dMin), vec3<f32>(0.0), vec3<f32>(1.0));
  let maxIdx = u.wheelMeta.w - 1.0;
  let coord = norm * maxIdx;
  let i0 = vec3<i32>(floor(coord));
  let i1 = min(vec3<i32>(i32(maxIdx)), i0 + vec3<i32>(1));
  let f = coord - vec3<f32>(i0);

  let c000 = textureLoad(uLutTex, i0, 0).rgb;
  let c111 = textureLoad(uLutTex, i1, 0).rgb;
  var cA = vec3<f32>(0.0);
  var cB = vec3<f32>(0.0);
  var w0 = 0.0; var wA = 0.0; var wB = 0.0; var w1 = 0.0;

  if (f.r >= f.g) {
    if (f.g >= f.b) {
      cA = textureLoad(uLutTex, vec3<i32>(i1.r, i0.g, i0.b), 0).rgb;
      cB = textureLoad(uLutTex, vec3<i32>(i1.r, i1.g, i0.b), 0).rgb;
      w0 = 1.0 - f.r; wA = f.r - f.g; wB = f.g - f.b; w1 = f.b;
    } else if (f.r >= f.b) {
      cA = textureLoad(uLutTex, vec3<i32>(i1.r, i0.g, i0.b), 0).rgb;
      cB = textureLoad(uLutTex, vec3<i32>(i1.r, i0.g, i1.b), 0).rgb;
      w0 = 1.0 - f.r; wA = f.r - f.b; wB = f.b - f.g; w1 = f.g;
    } else {
      cA = textureLoad(uLutTex, vec3<i32>(i0.r, i0.g, i1.b), 0).rgb;
      cB = textureLoad(uLutTex, vec3<i32>(i1.r, i0.g, i1.b), 0).rgb;
      w0 = 1.0 - f.b; wA = f.b - f.r; wB = f.r - f.g; w1 = f.g;
    }
  } else {
    if (f.b >= f.g) {
      cA = textureLoad(uLutTex, vec3<i32>(i0.r, i0.g, i1.b), 0).rgb;
      cB = textureLoad(uLutTex, vec3<i32>(i0.r, i1.g, i1.b), 0).rgb;
      w0 = 1.0 - f.b; wA = f.b - f.g; wB = f.g - f.r; w1 = f.r;
    } else if (f.b >= f.r) {
      cA = textureLoad(uLutTex, vec3<i32>(i0.r, i1.g, i0.b), 0).rgb;
      cB = textureLoad(uLutTex, vec3<i32>(i0.r, i1.g, i1.b), 0).rgb;
      w0 = 1.0 - f.g; wA = f.g - f.b; wB = f.b - f.r; w1 = f.r;
    } else {
      cA = textureLoad(uLutTex, vec3<i32>(i0.r, i1.g, i0.b), 0).rgb;
      cB = textureLoad(uLutTex, vec3<i32>(i1.r, i1.g, i0.b), 0).rgb;
      w0 = 1.0 - f.g; wA = f.g - f.r; wB = f.r - f.b; w1 = f.b;
    }
  }
  return w0 * c000 + wA * cA + wB * cB + w1 * c111;
}

fn hash12(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + vec3<f32>(33.33));
  return fract((p3.x + p3.y) * p3.z);
}

fn valueNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u2 = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash12(i), hash12(i + vec2<f32>(1.0, 0.0)), u2.x),
    mix(hash12(i + vec2<f32>(0.0, 1.0)), hash12(i + vec2<f32>(1.0, 1.0)), u2.x),
    u2.y
  );
}

fn softGamutCompressLinear(c: vec3<f32>) -> vec3<f32> {
  if (all(c >= vec3<f32>(0.0)) && all(c <= vec3<f32>(1.0))) { return c; }
  let lab = linearSrgbToOklab(c);
  if (lab.x <= 0.0) { return vec3<f32>(0.0); }
  if (lab.x >= 1.0) { return vec3<f32>(1.0); }
  var lo = 0.0;
  var hi = 1.0;
  for (var i = 0; i < 8; i++) {
    let mid = 0.5 * (lo + hi);
    let rgb = oklabToLinearSrgb(vec3<f32>(lab.x, lab.y * mid, lab.z * mid));
    if (all(rgb >= vec3<f32>(0.0)) && all(rgb <= vec3<f32>(1.0))) { lo = mid; }
    else { hi = mid; }
  }
  return clamp(oklabToLinearSrgb(vec3<f32>(lab.x, lab.y * lo, lab.z * lo)), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn workingToLinearSrgb(workingColor: vec3<f32>, inCS: i32) -> vec3<f32> {
  let linWork = select(srgbToLinear(workingColor), adobeToLinear(workingColor), inCS == 2);
  if (inCS == 1) { return linearP3ToSrgb(linWork); }
  if (inCS == 2) { return linearAdobeToSrgb(linWork); }
  return linWork;
}

fn linearSrgbToWorking(linSrgb: vec3<f32>, inCS: i32) -> vec3<f32> {
  if (inCS == 1) { return clamp(linearToSrgb(softGamutCompressLinear(linearSrgbToP3(linSrgb))), vec3<f32>(0.0), vec3<f32>(1.0)); }
  if (inCS == 2) { return clamp(linearToAdobe(softGamutCompressLinear(linearSrgbToAdobe(linSrgb))), vec3<f32>(0.0), vec3<f32>(1.0)); }
  return clamp(linearToSrgb(softGamutCompressLinear(linSrgb)), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn applyOutputAndProof(workingColor: vec3<f32>, outOfGamut: ptr<function, bool>) -> vec3<f32> {
  *outOfGamut = false;
  let inCS = i32(round(u.colorMgmt.x));
  let outCS = i32(round(u.colorMgmt.y));
  let proof = i32(round(u.colorMgmt.z));

  if (proof > 0) {
    let linSrgb = workingToLinearSrgb(workingColor, inCS);

    var targetLin = linSrgb;
    if (proof == 2) { targetLin = linearSrgbToP3(linSrgb); }
    else if (proof == 3) { targetLin = linearSrgbToAdobe(linSrgb); }

    if (any(targetLin < vec3<f32>(-0.002)) || any(targetLin > vec3<f32>(1.002))) {
      *outOfGamut = true;
    }
    let clipped = softGamutCompressLinear(targetLin);
    var backSrgb = clipped;
    if (proof == 2) { backSrgb = linearP3ToSrgb(clipped); }
    else if (proof == 3) { backSrgb = linearAdobeToSrgb(clipped); }

    if (outCS == 1) { return clamp(linearToSrgb(softGamutCompressLinear(linearSrgbToP3(backSrgb))), vec3<f32>(0.0), vec3<f32>(1.0)); }
    if (outCS == 2) { return clamp(linearToAdobe(softGamutCompressLinear(linearSrgbToAdobe(backSrgb))), vec3<f32>(0.0), vec3<f32>(1.0)); }
    return clamp(linearToSrgb(softGamutCompressLinear(backSrgb)), vec3<f32>(0.0), vec3<f32>(1.0));
  }

  if (inCS == outCS) { return clamp(workingColor, vec3<f32>(0.0), vec3<f32>(1.0)); }

  let linSrgb = workingToLinearSrgb(workingColor, inCS);
  if (outCS == 1) { return clamp(linearToSrgb(softGamutCompressLinear(linearSrgbToP3(linSrgb))), vec3<f32>(0.0), vec3<f32>(1.0)); }
  if (outCS == 2) { return clamp(linearToAdobe(softGamutCompressLinear(linearSrgbToAdobe(linSrgb))), vec3<f32>(0.0), vec3<f32>(1.0)); }
  return clamp(linearToSrgb(softGamutCompressLinear(linSrgb)), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
  let srcUv = mapOutputToSourceUv(in.outputUv);
  let sampled = textureSampleLevel(uSourceTex, uSampler, clamp(srcUv, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  let origSrgb = sampled.rgb;

  if (u.lutMeta.y > 0.5) {
    var oog = false;
    let outCol = applyOutputAndProof(origSrgb, &oog);
    return vec4<f32>(outCol, sampled.a);
  }

  let inCS = i32(round(u.colorMgmt.x));
  let inputProfile = i32(round(u.extra.y));
  let filmicShoulder = u.extra.z;
  let shadowToe = u.extra.w;
  let exposureEv = u.lightA.y;
  let contrast = u.lightA.z;
  let highlights = u.lightA.w;
  let shadows = u.lightB.x;
  let whites = u.lightB.y;
  let blacks = u.lightB.z;
  let brilliance = u.lightB.w;
  let fade = u.colorA.x;
  let temperature = u.colorA.y;
  let tint = u.colorA.z;
  let vibrance = u.colorA.w;
  let saturation = u.colorB.x;

  let hasLinearOps =
    inputProfile > 0 ||
    abs(exposureEv) > 1e-4 || abs(temperature) > 1e-4 || abs(tint) > 1e-4 ||
    abs(highlights) > 1e-4 || abs(shadows) > 1e-4 || abs(whites) > 1e-4 ||
    abs(blacks) > 1e-4 || abs(brilliance) > 1e-4 ||
    filmicShoulder > 1e-4 || shadowToe > 1e-4;

  var srgb = origSrgb;

  if (hasLinearOps) {
    var lin = select(
      select(srgbToLinear(origSrgb), adobeToLinear(origSrgb), inCS == 2),
      applyInputProfileIdt(origSrgb, inputProfile, inCS),
      inputProfile > 0
    );

    if (abs(exposureEv) > 1e-4) {
      lin *= exp2(exposureEv);
    }
    if (abs(temperature) > 1e-4 || abs(tint) > 1e-4) {
      let wbGain = vec3<f32>(
        exp(temperature * 0.35 + tint * 0.12),
        exp(-tint * 0.24),
        exp(-temperature * 0.35 + tint * 0.12)
      );
      lin *= wbGain / max(luma709(wbGain), 1e-4);
    }

    let yLin = max(luma709(lin), 0.0);
    let yPer = pow(clamp(yLin, 0.0, 4.0), 1.0 / 2.2);
    var targetY = yPer;

    if (abs(shadows) > 1e-4) {
      let shadowMask = pow(1.0 - smoothstep(0.0, 0.65, yPer), 1.6);
      let shDelta = select(shadows * 0.48 * shadowMask * yPer, shadows * 0.42 * shadowMask * (0.25 + yPer), shadows >= 0.0);
      targetY += shDelta;
    }
    if (abs(highlights) > 1e-4) {
      let hiMask = pow(smoothstep(0.32, 1.0, min(yPer, 1.2)), 1.5);
      let hiDelta = select(highlights * 0.45 * hiMask * yPer, highlights * 0.30 * hiMask * max(0.05, 1.15 - yPer), highlights >= 0.0);
      targetY += hiDelta;
    }
    if (abs(whites) > 1e-4) {
      targetY += whites * 0.26 * smoothstep(0.55, 1.0, min(yPer, 1.2));
    }
    if (abs(blacks) > 1e-4) {
      targetY += blacks * 0.22 * (1.0 - smoothstep(0.0, 0.42, yPer));
    }
    if (abs(brilliance) > 1e-4) {
      let midShadow = sin(clamp(yPer, 0.0, 1.0) * 3.14159265) * (1.0 - 0.55 * clamp(yPer, 0.0, 1.0));
      let peakProtect = smoothstep(0.68, 1.05, yPer);
      targetY += brilliance * (0.28 * midShadow - 0.14 * peakProtect);
    }
    if (shadowToe > 1e-4 && targetY > 0.0 && targetY < 0.45) {
      let uToe = clamp(targetY / 0.45, 0.0, 1.0);
      let toeWeight = pow(1.0 - uToe, 1.35);
      targetY = max(0.0, targetY * (1.0 - shadowToe * 0.48 * toeWeight));
    }

    targetY = max(targetY, 0.0);
    let newYLin = pow(targetY, 2.2);
    if (yLin > 1e-5) {
      lin *= newYLin / yLin;
    } else if (newYLin > 1e-5) {
      lin += vec3<f32>(newYLin);
    }

    if (filmicShoulder > 1e-4) {
      let fy = max(luma709(lin), 0.0);
      let driver = max(fy, max(max(lin.r, lin.g), lin.b));
      let knee = 0.42;
      if (driver > knee) {
        let excess = driver - knee;
        let maxRoll = 1.0 - knee;
        let k = filmicShoulder * 1.35;
        let targetDriver = knee + (maxRoll * excess) / (maxRoll + excess * k);
        lin *= targetDriver / max(driver, 1e-6);
        let newY = max(luma709(lin), 0.0);
        let desatT = clamp((targetDriver - 0.55) / 0.45, 0.0, 1.0);
        let desat = desatT * desatT * filmicShoulder * 0.42;
        lin = mix(lin, vec3<f32>(newY), desat);
      }
    }

    var softLin = lin;
    if (max(max(lin.r, lin.g), lin.b) > 1.0) {
      let over = max(lin - vec3<f32>(1.0), vec3<f32>(0.0));
      softLin = min(lin, vec3<f32>(1.0)) + over / (vec3<f32>(1.0) + over * 2.5);
    }
    srgb = clamp(select(linearToSrgb(softLin), linearToAdobe(softLin), inCS == 2), vec3<f32>(0.0), vec3<f32>(1.0));
  }

  if (abs(contrast) > 1e-4) {
    let centered = srgb - vec3<f32>(0.5);
    if (contrast > 0.0) {
      let k = 1.0 + contrast * 0.85;
      let sCurve = srgb * srgb * (vec3<f32>(3.0) - 2.0 * srgb);
      srgb = mix(srgb, sCurve, contrast * 0.65);
      srgb = clamp(vec3<f32>(0.5) + (srgb - vec3<f32>(0.5)) * (1.0 + contrast * 0.25), vec3<f32>(0.0), vec3<f32>(1.0));
      srgb = clamp(mix(srgb, vec3<f32>(0.5) + centered * k, 0.25), vec3<f32>(0.0), vec3<f32>(1.0));
    } else {
      let k = 1.0 + contrast * 0.58;
      srgb = clamp(vec3<f32>(0.5) + centered * k, vec3<f32>(0.0), vec3<f32>(1.0));
    }
  }

  if (fade > 1e-4) {
    let floorLift = fade * 0.22;
    srgb = srgb * (1.0 - floorLift) + vec3<f32>(floorLift);
  }

  if (abs(vibrance) > 1e-4 || abs(saturation) > 1e-4) {
    var lab = linearSrgbToOklab(workingToLinearSrgb(srgb, inCS));
    let chroma = length(lab.yz);
    let hueRad = atan2(lab.z, lab.y);
    var chromaScale = 1.0;

    if (abs(vibrance) > 1e-4) {
      let lowSatWeight = 1.0 - smoothstep(0.06, 0.24, chroma);
      let skinDist = abs(hueRad - 0.78);
      let skinProtect = 1.0 - 0.68 * (1.0 - smoothstep(0.15, 0.52, skinDist));
      let vibWeight = select(0.5 + 0.5 * lowSatWeight, lowSatWeight * skinProtect, vibrance >= 0.0);
      chromaScale *= max(0.0, 1.0 + vibrance * 0.78 * vibWeight);
    }
    if (abs(saturation) > 1e-4) {
      chromaScale *= max(0.0, 1.0 + saturation);
    }
    lab.y *= chromaScale;
    lab.z *= chromaScale;
    srgb = linearSrgbToWorking(oklabToLinearSrgb(lab), inCS);
  }

  if (u.colorB.y > 0.5) {
    var hsl = rgbToHsl(srgb);
    let hueDeg = hsl.x * 360.0;
    let chromaGate = smoothstep(0.02, 0.14, hsl.y);
    if (chromaGate > 1e-4) {
      var centers = array<f32, 8>(0.0, 30.0, 60.0, 120.0, 180.0, 235.0, 280.0, 325.0);
      var widths  = array<f32, 8>(34.0, 30.0, 36.0, 56.0, 54.0, 50.0, 44.0, 42.0);
      var dHue = 0.0; var dSat = 0.0; var dLight = 0.0;
      for (var i = 0; i < 8; i++) {
        let w = hueBandWeight(hueDeg, centers[i], widths[i]);
        if (w > 1e-4) {
          dHue += w * u.hsl[i].x;
          dSat += w * u.hsl[i].y;
          dLight += w * u.hsl[i].z;
        }
      }
      hsl.x = fract(hsl.x + (dHue * 32.0 / 360.0) * chromaGate);
      hsl.y = clamp(hsl.y * max(0.0, 1.0 + dSat * chromaGate), 0.0, 1.0);
      let lumTaper = 1.0 - abs(hsl.z * 2.0 - 1.0);
      hsl.z = clamp(hsl.z + dLight * 0.28 * chromaGate * (0.25 + 0.75 * lumTaper), 0.0, 1.0);
      srgb = clamp(hslToRgb(hsl), vec3<f32>(0.0), vec3<f32>(1.0));
    }
  }

  if (u.colorB.w > 0.5) {
    let y = luma709(srgb);
    let pivot = clamp(0.5 + u.wheelMeta.y * 0.28, 0.15, 0.85);
    let blendExp = mix(2.4, 0.85, u.wheelMeta.x);
    let wShadows = pow(clamp(1.0 - y / max(pivot, 0.05), 0.0, 1.0), blendExp);
    let wHighlights = pow(clamp((y - pivot) / max(1.0 - pivot, 0.05), 0.0, 1.0), blendExp);
    let wMidtones = max(0.0, 1.0 - wShadows - wHighlights);

    let tintDelta =
      u.wheelShadows.rgb * wShadows * 0.34 +
      u.wheelMidtones.rgb * wMidtones * 0.32 +
      u.wheelHighlights.rgb * wHighlights * 0.34 +
      u.wheelGlobal.rgb * 0.28;

    let lumDelta =
      u.wheelShadows.a * wShadows * 0.22 +
      u.wheelMidtones.a * wMidtones * 0.20 +
      u.wheelHighlights.a * wHighlights * 0.22 +
      u.wheelGlobal.a * 0.25;

    srgb = clamp(srgb + tintDelta + vec3<f32>(lumDelta), vec3<f32>(0.0), vec3<f32>(1.0));
  }

  if (u.colorB.z > 0.5) {
    let masterMapped = vec3<f32>(
      sampleCurveTex(srgb.r).a,
      sampleCurveTex(srgb.g).a,
      sampleCurveTex(srgb.b).a
    );
    srgb = vec3<f32>(
      sampleCurveTex(masterMapped.r).r,
      sampleCurveTex(masterMapped.g).g,
      sampleCurveTex(masterMapped.b).b
    );
  }

  if (u.wheelMeta.z > 0.5 && u.lutMeta.x > 1e-4) {
    let lutColor = sampleLutTetrahedral(srgb);
    srgb = mix(srgb, clamp(lutColor, vec3<f32>(0.0), vec3<f32>(1.0)), u.lutMeta.x);
  }

  // Pass 1 intermediate stop for multi-pass spatial convolution
  if (i32(round(u.geomB.w)) == 1) {
    return vec4<f32>(clamp(srgb, vec3<f32>(0.0), vec3<f32>(1.0)), sampled.a);
  }

  // Single-pass details
  let sharpness = u.lutMeta.w;
  if (sharpness > 1e-4) {
    let srcSize = u.sourceAndOutSize.xy;
    let refScale = max(1.0, max(srcSize.x, srcSize.y) / 1600.0);
    let stepUv = (vec2<f32>(1.0) / max(srcSize, vec2<f32>(1.0))) * refScale;
    let cY = luma709(origSrgb);
    let n1 = luma709(textureSampleLevel(uSourceTex, uSampler, clamp(srcUv + vec2<f32>(stepUv.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb);
    let n2 = luma709(textureSampleLevel(uSourceTex, uSampler, clamp(srcUv - vec2<f32>(stepUv.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb);
    let n3 = luma709(textureSampleLevel(uSourceTex, uSampler, clamp(srcUv + vec2<f32>(0.0, stepUv.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb);
    let n4 = luma709(textureSampleLevel(uSourceTex, uSampler, clamp(srcUv - vec2<f32>(0.0, stepUv.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb);
    let sharpDelta = clamp((cY - 0.25 * (n1 + n2 + n3 + n4)) * (sharpness * 1.15), -0.18, 0.18);
    srgb = clamp(srgb + vec3<f32>(sharpDelta), vec3<f32>(0.0), vec3<f32>(1.0));
  }

  let vignette = u.lutDomainMin.w;
  if (abs(vignette) > 1e-4) {
    let centered = (in.outputUv - vec2<f32>(0.5)) * 2.0;
    let outAspect = u.sourceAndOutSize.z / max(u.sourceAndOutSize.w, 1.0);
    let vigCoord = vec2<f32>(centered.x * mix(1.0, outAspect, 0.35), centered.y * mix(1.0, 1.0 / outAspect, 0.35));
    let falloff = smoothstep(0.45, 1.52, length(vigCoord));
    if (vignette < 0.0) {
      srgb *= max(0.0, 1.0 + vignette * 0.78 * falloff);
    } else {
      srgb = mix(srgb, vec3<f32>(1.0), vignette * 0.58 * falloff);
    }
  }

  let grain = u.lutDomainMax.w;
  if (grain > 1e-4) {
    let outAspect = u.sourceAndOutSize.z / max(u.sourceAndOutSize.w, 1.0);
    let baseFreq = mix(780.0, 210.0, u.extra.x);
    let grainCoord = vec2<f32>(in.outputUv.x * outAspect, in.outputUv.y) * baseFreq;
    let organic = ((valueNoise(grainCoord) - 0.5) * 0.68 + (valueNoise(grainCoord * 0.48 + vec2<f32>(17.3, 41.9)) - 0.5) * 0.32) * 2.0;
    let midMask = 0.25 + 0.75 * sin(clamp(luma709(srgb), 0.0, 1.0) * 3.14159265);
    srgb = clamp(srgb + vec3<f32>(organic * grain * 0.135 * midMask), vec3<f32>(0.0), vec3<f32>(1.0));
  }

  let blended = mix(origSrgb, srgb, clamp(u.lightA.x, 0.0, 1.0));
  var outOfGamut = false;
  var finalColor = applyOutputAndProof(blended, &outOfGamut);

  if (u.colorMgmt.w > 0.5 && outOfGamut) {
    let stripe = step(0.5, fract((in.pos.x - in.pos.y) * 0.125));
    finalColor = mix(finalColor, vec3<f32>(0.95, 0.2, 0.85), 0.42 + 0.38 * stripe);
  }
  if (u.lutMeta.z > 0.5) {
    let stripe = step(0.5, fract((in.pos.x + in.pos.y) * 0.125));
    if (finalColor.r >= 0.996 || finalColor.g >= 0.996 || finalColor.b >= 0.996) {
      finalColor = mix(finalColor, vec3<f32>(1.0, 0.16, 0.16), 0.45 + 0.45 * stripe);
    } else if (finalColor.r <= 0.004 && finalColor.g <= 0.004 && finalColor.b <= 0.004) {
      finalColor = mix(finalColor, vec3<f32>(0.15, 0.45, 1.0), 0.45 + 0.45 * stripe);
    }
  }

  return vec4<f32>(clamp(finalColor, vec3<f32>(0.0), vec3<f32>(1.0)), sampled.a);
}
`;

export const BILATERAL_DENOISE_WGSL = /* wgsl */ `
struct DenoiseUniforms {
  texelStep: vec2<f32>,
  denoise: f32,
  colorDenoise: f32,
};

@group(0) @binding(0) var<uniform> u: DenoiseUniforms;
@group(0) @binding(1) var uSampler: sampler;
@group(0) @binding(2) var uInputTex: texture_2d<f32>;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) idx: u32) -> VsOut {
  var positions = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(-1.0, 1.0),
    vec2<f32>(-1.0,  1.0), vec2<f32>(1.0, -1.0), vec2<f32>( 1.0, 1.0)
  );
  let p = positions[idx];
  var out: VsOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

fn luma709d(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
  let centerSample = textureSampleLevel(uInputTex, uSampler, in.uv, 0.0);
  if (u.denoise <= 1e-4 && u.colorDenoise <= 1e-4) { return centerSample; }

  let center = centerSample.rgb;
  let centerY = luma709d(center);
  let sigmaSpace = mix(1.0, 2.2, max(u.denoise, u.colorDenoise));
  let sigmaRange = mix(0.035, 0.22, u.denoise);
  let sigmaChromaY = mix(0.045, 0.16, u.colorDenoise);
  let inv2Space = 1.0 / (2.0 * sigmaSpace * sigmaSpace);
  let inv2Range = 1.0 / (2.0 * sigmaRange * sigmaRange);
  let inv2ChromaY = 1.0 / (2.0 * sigmaChromaY * sigmaChromaY);

  var sum = vec3<f32>(0.0);
  var wSum = 0.0;
  var chromaSum = vec3<f32>(0.0);
  var cwSum = 0.0;
  for (var dy = -2; dy <= 2; dy++) {
    for (var dx = -2; dx <= 2; dx++) {
      let off = vec2<f32>(f32(dx), f32(dy)) * u.texelStep;
      let c = textureSampleLevel(uInputTex, uSampler, clamp(in.uv + off, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
      let dSpace2 = f32(dx * dx + dy * dy);
      if (u.denoise > 1e-4) {
        let diff = c - center;
        let dRange2 = dot(diff, diff);
        let w = exp(-dSpace2 * inv2Space - dRange2 * inv2Range);
        sum += c * w;
        wSum += w;
      }
      if (u.colorDenoise > 1e-4) {
        let cy = luma709d(c);
        let dy2 = (cy - centerY) * (cy - centerY);
        let cw = exp(-dSpace2 * inv2Space - dy2 * inv2ChromaY);
        chromaSum += (c - vec3<f32>(cy)) * cw;
        cwSum += cw;
      }
    }
  }
  var result = center;
  if (u.denoise > 1e-4) {
    let denoised = sum / max(wSum, 1e-5);
    result = mix(result, denoised, clamp(u.denoise * 0.92, 0.0, 0.95));
  }
  if (u.colorDenoise > 1e-4) {
    let resY = luma709d(result);
    let smoothChroma = chromaSum / max(cwSum, 1e-5);
    let colorCleaned = clamp(vec3<f32>(resY) + smoothChroma, vec3<f32>(0.0), vec3<f32>(1.0));
    result = mix(result, colorCleaned, clamp(u.colorDenoise * 0.92, 0.0, 0.95));
  }
  return vec4<f32>(result, centerSample.a);
}
`;

export const SEPARABLE_BLUR_WGSL = /* wgsl */ `
struct BlurUniforms {
  directionStep: vec2<f32>,
  extractBright: f32,
  _pad: f32,
};

@group(0) @binding(0) var<uniform> u: BlurUniforms;
@group(0) @binding(1) var uSampler: sampler;
@group(0) @binding(2) var uInputTex: texture_2d<f32>;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) idx: u32) -> VsOut {
  var positions = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(-1.0, 1.0),
    vec2<f32>(-1.0,  1.0), vec2<f32>(1.0, -1.0), vec2<f32>( 1.0, 1.0)
  );
  let p = positions[idx];
  var out: VsOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

fn sampleTap(uv: vec2<f32>) -> vec4<f32> {
  let s = textureSampleLevel(uInputTex, uSampler, clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
  if (u.extractBright > 0.5) {
    let y = dot(s.rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
    let mask = smoothstep(0.66, 0.98, y);
    return vec4<f32>(s.rgb * mask * mask, s.a);
  }
  return s;
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
  var weights = array<f32, 5>(0.227027027, 0.194594595, 0.121621622, 0.054054054, 0.016216216);
  var acc = sampleTap(in.uv) * weights[0];
  for (var i = 1; i <= 4; i++) {
    let off = u.directionStep * f32(i);
    acc += sampleTap(in.uv + off) * weights[i];
    acc += sampleTap(in.uv - off) * weights[i];
  }
  return acc;
}
`;

export const SPATIAL_COMPOSITE_WGSL = /* wgsl */ `
struct CompositeUniforms {
  tileRect: vec4<f32>,
  sizes: vec4<f32>,     // (texW, texH, fullOutW, fullOutH)
  spatialA: vec4<f32>,  // (clarity, texture, dehaze, refScale)
  spatialB: vec4<f32>,  // (sharpness, vignette, grain, grainSize)
  colorMgmt: vec4<f32>, // (inputCS, outputCS, softProof, showGamutWarning)
  flags: vec4<f32>,     // (masterStrength, showClipping, localContrast, antiOversharpen)
  optical: vec4<f32>,   // (bloom, 0, 0, 0)
};

@group(0) @binding(0) var<uniform> u: CompositeUniforms;
@group(0) @binding(1) var uSampler: sampler;
@group(0) @binding(2) var uOrigTex: texture_2d<f32>;
@group(0) @binding(3) var uBaseTex: texture_2d<f32>;
@group(0) @binding(4) var uFineBlurTex: texture_2d<f32>;
@group(0) @binding(5) var uWideBlurTex: texture_2d<f32>;
@group(0) @binding(6) var uBloomTex: texture_2d<f32>;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) outputUv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) idx: u32) -> VsOut {
  var positions = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(-1.0, 1.0),
    vec2<f32>(-1.0,  1.0), vec2<f32>(1.0, -1.0), vec2<f32>( 1.0, 1.0)
  );
  let p = positions[idx];
  var out: VsOut;
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  out.outputUv = u.tileRect.xy + out.uv * u.tileRect.zw;
  return out;
}

fn luma709(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }
fn srgbToLinear(c: vec3<f32>) -> vec3<f32> {
  return select(pow(max((c + vec3<f32>(0.055)) / 1.055, vec3<f32>(0.0)), vec3<f32>(2.4)), c / 12.92, c <= vec3<f32>(0.04045));
}
fn linearToSrgb(c: vec3<f32>) -> vec3<f32> {
  let safe = max(c, vec3<f32>(0.0));
  return select(1.055 * pow(safe, vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055), safe * 12.92, safe <= vec3<f32>(0.0031308));
}
const ADOBE_GAMMA: f32 = 2.19921875;
fn adobeToLinear(c: vec3<f32>) -> vec3<f32> { return pow(max(c, vec3<f32>(0.0)), vec3<f32>(ADOBE_GAMMA)); }
fn linearToAdobe(c: vec3<f32>) -> vec3<f32> { return pow(max(c, vec3<f32>(0.0)), vec3<f32>(1.0 / ADOBE_GAMMA)); }
fn linearAdobeToSrgb(c: vec3<f32>) -> vec3<f32> { return vec3<f32>(1.3983557 * c.r - 0.3983557 * c.g, c.g, -0.0429290 * c.g + 1.0429290 * c.b); }
fn linearSrgbToAdobe(c: vec3<f32>) -> vec3<f32> { return vec3<f32>(0.7151256 * c.r + 0.2848744 * c.g, c.g, 0.0411619 * c.g + 0.9588381 * c.b); }
fn linearP3ToSrgb(c: vec3<f32>) -> vec3<f32> { return vec3<f32>(1.2249401763 * c.r - 0.2249401763 * c.g, -0.0420569547 * c.r + 1.0420569547 * c.g, -0.0196375546 * c.r - 0.0786360456 * c.g + 1.0982736002 * c.b); }
fn linearSrgbToP3(c: vec3<f32>) -> vec3<f32> { return vec3<f32>(0.8224619687 * c.r + 0.1775380313 * c.g, 0.0331941989 * c.r + 0.9668058011 * c.g, 0.0170826307 * c.r + 0.0723974407 * c.g + 0.9105199286 * c.b); }

fn hash12(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + vec3<f32>(33.33));
  return fract((p3.x + p3.y) * p3.z);
}
fn valueNoise(p: vec2<f32>) -> f32 {
  let i = floor(p); let f = fract(p); let u2 = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2<f32>(1.0, 0.0)), u2.x), mix(hash12(i + vec2<f32>(0.0, 1.0)), hash12(i + vec2<f32>(1.0, 1.0)), u2.x), u2.y);
}

fn linearSrgbToOklabComp(c: vec3<f32>) -> vec3<f32> {
  let l = 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b;
  let m = 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b;
  let s = 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b;
  let l_ = pow(max(l, 0.0), 1.0 / 3.0);
  let m_ = pow(max(m, 0.0), 1.0 / 3.0);
  let s_ = pow(max(s, 0.0), 1.0 / 3.0);
  return vec3<f32>(
    0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
  );
}
fn oklabToLinearSrgbComp(lab: vec3<f32>) -> vec3<f32> {
  let l_ = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z;
  let m_ = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z;
  let s_ = lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z;
  let l = l_ * l_ * l_;
  let m = m_ * m_ * m_;
  let s = s_ * s_ * s_;
  return vec3<f32>(
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  );
}
fn softGamutCompressLinear(c: vec3<f32>) -> vec3<f32> {
  if (all(c >= vec3<f32>(0.0)) && all(c <= vec3<f32>(1.0))) { return c; }
  let lab = linearSrgbToOklabComp(c);
  if (lab.x <= 0.0) { return vec3<f32>(0.0); }
  if (lab.x >= 1.0) { return vec3<f32>(1.0); }
  var lo = 0.0;
  var hi = 1.0;
  for (var i = 0; i < 8; i++) {
    let mid = 0.5 * (lo + hi);
    let rgb = oklabToLinearSrgbComp(vec3<f32>(lab.x, lab.y * mid, lab.z * mid));
    if (all(rgb >= vec3<f32>(0.0)) && all(rgb <= vec3<f32>(1.0))) { lo = mid; }
    else { hi = mid; }
  }
  return clamp(oklabToLinearSrgbComp(vec3<f32>(lab.x, lab.y * lo, lab.z * lo)), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn applyOutputAndProof(workingColor: vec3<f32>, outOfGamut: ptr<function, bool>) -> vec3<f32> {
  *outOfGamut = false;
  let inCS = i32(round(u.colorMgmt.x));
  let outCS = i32(round(u.colorMgmt.y));
  let proof = i32(round(u.colorMgmt.z));
  if (proof > 0) {
    let linWork = select(srgbToLinear(workingColor), adobeToLinear(workingColor), inCS == 2);
    var linSrgb = linWork;
    if (inCS == 1) { linSrgb = linearP3ToSrgb(linWork); } else if (inCS == 2) { linSrgb = linearAdobeToSrgb(linWork); }
    var targetLin = linSrgb;
    if (proof == 2) { targetLin = linearSrgbToP3(linSrgb); } else if (proof == 3) { targetLin = linearSrgbToAdobe(linSrgb); }
    if (any(targetLin < vec3<f32>(-0.002)) || any(targetLin > vec3<f32>(1.002))) { *outOfGamut = true; }
    let clipped = softGamutCompressLinear(targetLin);
    var backSrgb = clipped;
    if (proof == 2) { backSrgb = linearP3ToSrgb(clipped); } else if (proof == 3) { backSrgb = linearAdobeToSrgb(clipped); }
    if (outCS == 1) { return clamp(linearToSrgb(softGamutCompressLinear(linearSrgbToP3(backSrgb))), vec3<f32>(0.0), vec3<f32>(1.0)); }
    if (outCS == 2) { return clamp(linearToAdobe(softGamutCompressLinear(linearSrgbToAdobe(backSrgb))), vec3<f32>(0.0), vec3<f32>(1.0)); }
    return clamp(linearToSrgb(softGamutCompressLinear(backSrgb)), vec3<f32>(0.0), vec3<f32>(1.0));
  }
  if (inCS == outCS) { return clamp(workingColor, vec3<f32>(0.0), vec3<f32>(1.0)); }
  let linIn = select(srgbToLinear(workingColor), adobeToLinear(workingColor), inCS == 2);
  var linSrgb = linIn;
  if (inCS == 1) { linSrgb = linearP3ToSrgb(linIn); } else if (inCS == 2) { linSrgb = linearAdobeToSrgb(linIn); }
  if (outCS == 1) { return clamp(linearToSrgb(softGamutCompressLinear(linearSrgbToP3(linSrgb))), vec3<f32>(0.0), vec3<f32>(1.0)); }
  if (outCS == 2) { return clamp(linearToAdobe(softGamutCompressLinear(linearSrgbToAdobe(linSrgb))), vec3<f32>(0.0), vec3<f32>(1.0)); }
  return clamp(linearToSrgb(softGamutCompressLinear(linSrgb)), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
  let origSample = textureSampleLevel(uOrigTex, uSampler, in.uv, 0.0);
  let baseSample = textureSampleLevel(uBaseTex, uSampler, in.uv, 0.0);
  var col = baseSample.rgb;

  let clarity = u.spatialA.x;
  let texAmt = u.spatialA.y;
  let dehaze = u.spatialA.z;
  let refScale = u.spatialA.w;

  if (abs(dehaze) > 1e-4) {
    let airlight = vec3<f32>(0.95, 0.96, 0.98);
    if (dehaze > 0.0) {
      let stepUv = (vec2<f32>(1.0) / max(u.sizes.xy, vec2<f32>(1.0))) * (2.2 * refScale);
      var darkMin = 1.0;
      for (var dy = -2; dy <= 2; dy++) {
        for (var dx = -2; dx <= 2; dx++) {
          let s = textureSampleLevel(uBaseTex, uSampler, clamp(in.uv + vec2<f32>(f32(dx), f32(dy)) * stepUv, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
          let chMin = min(min(s.r / airlight.r, s.g / airlight.g), s.b / airlight.b);
          darkMin = min(darkMin, chMin);
        }
      }
      let omega = clamp(dehaze * 0.72, 0.0, 0.75);
      let transmission = max(0.28, 1.0 - omega * darkMin);
      let recovered = clamp((col - airlight) / transmission + airlight, vec3<f32>(0.0), vec3<f32>(1.0));
      col = mix(col, recovered, clamp(dehaze * 0.85, 0.0, 0.9));
    } else {
      let hazeAmt = abs(dehaze) * 0.52;
      col = mix(col, airlight, hazeAmt * (0.85 - 0.35 * luma709(col)));
    }
  }

  let localContrast = u.flags.z;
  let antiOversharpen = u.flags.w;
  let bloomAmt = u.optical.x;

  if (abs(texAmt) > 1e-4 || abs(clarity) > 1e-4 || abs(localContrast) > 1e-4 || antiOversharpen > 1e-4) {
    let fineY = luma709(textureSampleLevel(uFineBlurTex, uSampler, in.uv, 0.0).rgb);
    let wideY = luma709(textureSampleLevel(uWideBlurTex, uSampler, in.uv, 0.0).rgb);
    var baseY = luma709(col);
    let midWeight = 0.2 + 0.8 * sin(clamp(baseY, 0.0, 1.0) * 3.14159265);
    if (antiOversharpen > 1e-4) {
      let hf = baseY - fineY;
      let excessRing = max(0.0, abs(hf) - 0.014);
      let damp = sign(hf) * min(excessRing * 0.72, 0.14) * antiOversharpen;
      col = clamp(col - vec3<f32>(damp), vec3<f32>(0.0), vec3<f32>(1.0));
      baseY = luma709(col);
    }
    if (abs(texAmt) > 1e-4) {
      let texDelta = clamp((baseY - fineY) * texAmt * 1.45, -0.22, 0.22) * (0.35 + 0.65 * midWeight);
      col = clamp(col + vec3<f32>(texDelta), vec3<f32>(0.0), vec3<f32>(1.0));
    }
    if (abs(clarity) > 1e-4) {
      let clarDelta = clamp((fineY - wideY) * clarity * 1.65, -0.28, 0.28) * midWeight;
      col = clamp(col + vec3<f32>(clarDelta), vec3<f32>(0.0), vec3<f32>(1.0));
    }
    if (abs(localContrast) > 1e-4) {
      let lcDelta = clamp((baseY - wideY) * localContrast * 0.85, -0.22, 0.22) * midWeight;
      col = clamp(col + vec3<f32>(lcDelta), vec3<f32>(0.0), vec3<f32>(1.0));
    }
  }

  if (bloomAmt > 1e-4) {
    let bloomCol = textureSampleLevel(uBloomTex, uSampler, in.uv, 0.0).rgb;
    let glow = bloomCol * vec3<f32>(1.04, 1.0, 0.94) * (bloomAmt * 0.55);
    col = clamp(col + glow * (vec3<f32>(1.0) - col * 0.85), vec3<f32>(0.0), vec3<f32>(1.0));
  }

  let sharpness = u.spatialB.x;
  if (sharpness > 1e-4) {
    let stepUv = (vec2<f32>(1.0) / max(u.sizes.xy, vec2<f32>(1.0))) * refScale;
    let cY = luma709(col);
    let n1 = luma709(textureSampleLevel(uBaseTex, uSampler, clamp(in.uv + vec2<f32>(stepUv.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb);
    let n2 = luma709(textureSampleLevel(uBaseTex, uSampler, clamp(in.uv - vec2<f32>(stepUv.x, 0.0), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb);
    let n3 = luma709(textureSampleLevel(uBaseTex, uSampler, clamp(in.uv + vec2<f32>(0.0, stepUv.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb);
    let n4 = luma709(textureSampleLevel(uBaseTex, uSampler, clamp(in.uv - vec2<f32>(0.0, stepUv.y), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb);
    let sharpDelta = clamp((cY - 0.25 * (n1 + n2 + n3 + n4)) * (sharpness * 1.15), -0.18, 0.18);
    col = clamp(col + vec3<f32>(sharpDelta), vec3<f32>(0.0), vec3<f32>(1.0));
  }

  let vignette = u.spatialB.y;
  if (abs(vignette) > 1e-4) {
    let centered = (in.outputUv - vec2<f32>(0.5)) * 2.0;
    let outAspect = u.sizes.z / max(u.sizes.w, 1.0);
    let vigCoord = vec2<f32>(centered.x * mix(1.0, outAspect, 0.35), centered.y * mix(1.0, 1.0 / outAspect, 0.35));
    let falloff = smoothstep(0.45, 1.52, length(vigCoord));
    if (vignette < 0.0) { col *= max(0.0, 1.0 + vignette * 0.78 * falloff); }
    else { col = mix(col, vec3<f32>(1.0), vignette * 0.58 * falloff); }
  }

  let grain = u.spatialB.z;
  if (grain > 1e-4) {
    let outAspect = u.sizes.z / max(u.sizes.w, 1.0);
    let baseFreq = mix(780.0, 210.0, u.spatialB.w);
    let grainCoord = vec2<f32>(in.outputUv.x * outAspect, in.outputUv.y) * baseFreq;
    let organic = ((valueNoise(grainCoord) - 0.5) * 0.68 + (valueNoise(grainCoord * 0.48 + vec2<f32>(17.3, 41.9)) - 0.5) * 0.32) * 2.0;
    let midMask = 0.25 + 0.75 * sin(clamp(luma709(col), 0.0, 1.0) * 3.14159265);
    col = clamp(col + vec3<f32>(organic * grain * 0.135 * midMask), vec3<f32>(0.0), vec3<f32>(1.0));
  }

  let blended = mix(origSample.rgb, col, clamp(u.flags.x, 0.0, 1.0));
  var oog = false;
  var finalColor = applyOutputAndProof(blended, &oog);
  if (u.colorMgmt.w > 0.5 && oog) {
    let stripe = step(0.5, fract((in.pos.x - in.pos.y) * 0.125));
    finalColor = mix(finalColor, vec3<f32>(0.95, 0.2, 0.85), 0.42 + 0.38 * stripe);
  }
  if (u.flags.y > 0.5) {
    let stripe = step(0.5, fract((in.pos.x + in.pos.y) * 0.125));
    if (finalColor.r >= 0.996 || finalColor.g >= 0.996 || finalColor.b >= 0.996) {
      finalColor = mix(finalColor, vec3<f32>(1.0, 0.16, 0.16), 0.45 + 0.45 * stripe);
    } else if (finalColor.r <= 0.004 && finalColor.g <= 0.004 && finalColor.b <= 0.004) {
      finalColor = mix(finalColor, vec3<f32>(0.15, 0.45, 1.0), 0.45 + 0.45 * stripe);
    }
  }
  return vec4<f32>(clamp(finalColor, vec3<f32>(0.0), vec3<f32>(1.0)), baseSample.a);
}
`;
