import { CurvePoint, CurvesAdjustments } from '../cgp/types';

export const CURVE_LUT_SIZE = 256;

interface MonotoneSplineData {
  xs: number[];
  ys: number[];
  ms: number[];
}

/**
 * Computes Fritsch-Carlson monotone cubic Hermite tangents to guarantee
 * zero overshoot / ringing between curve control points.
 */
export function buildMonotoneSpline(rawPoints: CurvePoint[]): MonotoneSplineData {
  if (!rawPoints || rawPoints.length < 2) {
    return { xs: [0, 1], ys: [0, 1], ms: [1, 1] };
  }

  // Sort and deduplicate x values
  const sorted = [...rawPoints]
    .map(([x, y]): CurvePoint => [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))])
    .sort((a, b) => a[0] - b[0]);

  const xs: number[] = [];
  const ys: number[] = [];
  for (const [x, y] of sorted) {
    if (xs.length > 0 && Math.abs(x - xs[xs.length - 1]) < 1e-5) {
      ys[ys.length - 1] = y;
    } else {
      xs.push(x);
      ys.push(y);
    }
  }

  const n = xs.length;
  if (n < 2) {
    return { xs: [0, 1], ys: [0, 1], ms: [1, 1] };
  }

  const dxs = new Array<number>(n - 1);
  const dys = new Array<number>(n - 1);
  const slopes = new Array<number>(n - 1);

  for (let i = 0; i < n - 1; i++) {
    dxs[i] = xs[i + 1] - xs[i];
    dys[i] = ys[i + 1] - ys[i];
    slopes[i] = dys[i] / dxs[i];
  }

  const ms = new Array<number>(n);
  ms[0] = slopes[0];
  ms[n - 1] = slopes[n - 2];

  for (let i = 1; i < n - 1; i++) {
    const sPrev = slopes[i - 1];
    const sNext = slopes[i];
    if (sPrev * sNext <= 0) {
      ms[i] = 0;
    } else {
      const common = dxs[i - 1] + dxs[i];
      ms[i] = (3 * common) / ((common + dxs[i]) / sPrev + (common + dxs[i - 1]) / sNext);
    }
  }

  // Fritsch-Carlson overshoot guard
  for (let i = 0; i < n - 1; i++) {
    const s = slopes[i];
    if (Math.abs(s) < 1e-8) {
      ms[i] = 0;
      ms[i + 1] = 0;
      continue;
    }
    const alpha = ms[i] / s;
    const beta = ms[i + 1] / s;
    const hyp = Math.hypot(alpha, beta);
    if (hyp > 3) {
      const tau = 3 / hyp;
      ms[i] = tau * alpha * s;
      ms[i + 1] = tau * beta * s;
    }
  }

  return { xs, ys, ms };
}

export function evaluateMonotoneSpline(spline: MonotoneSplineData, x: number): number {
  const { xs, ys, ms } = spline;
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];

  // Binary search interval [xs[lo], xs[lo + 1]]
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }

  const h = xs[lo + 1] - xs[lo];
  const t = (x - xs[lo]) / h;
  const t2 = t * t;
  const t3 = t2 * t;

  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;

  const val = h00 * ys[lo] + h10 * h * ms[lo] + h01 * ys[lo + 1] + h11 * h * ms[lo + 1];
  return Math.min(1, Math.max(0, val));
}

export function evaluateMonotoneCurve(points: CurvePoint[], x: number): number {
  return evaluateMonotoneSpline(buildMonotoneSpline(points), x);
}

/**
 * Packs RGB master + R/G/B channel curves into a 256x1 RGBA32F Float32Array:
 * R = red curve, G = green curve, B = blue curve, A = rgb master curve.
 */
export function buildCurveLutRGBA32F(
  curves: CurvesAdjustments,
  size: number = CURVE_LUT_SIZE,
): Float32Array {
  const sMaster = buildMonotoneSpline(curves.rgb);
  const sRed = buildMonotoneSpline(curves.red);
  const sGreen = buildMonotoneSpline(curves.green);
  const sBlue = buildMonotoneSpline(curves.blue);

  const data = new Float32Array(size * 4);
  const denom = size - 1;
  for (let i = 0; i < size; i++) {
    const x = i / denom;
    const o = i * 4;
    data[o] = evaluateMonotoneSpline(sRed, x);
    data[o + 1] = evaluateMonotoneSpline(sGreen, x);
    data[o + 2] = evaluateMonotoneSpline(sBlue, x);
    data[o + 3] = evaluateMonotoneSpline(sMaster, x);
  }
  return data;
}
