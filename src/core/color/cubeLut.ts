import { LutInputSpace } from '../cgp/types';

export interface ParsedCubeLut {
  id: string;
  name: string;
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  inputSpace: LutInputSpace;
  /** Packed RGBA32F data of length size * size * size * 4 for WebGL2 TEXTURE_3D upload */
  data: Float32Array;
}

/**
 * Parses a standard Adobe .cube 3D LUT file (supports sizes 2..65, TITLE, DOMAIN_MIN/MAX).
 */
export function parseCubeLut(
  rawText: string,
  id: string,
  fallbackName?: string,
  inputSpace: LutInputSpace = 'srgb',
): ParsedCubeLut {
  const lines = rawText.split(/\r?\n/);
  let title = fallbackName || id;
  let size = 0;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const values: number[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    if (line.startsWith('TITLE')) {
      const m = line.match(/^TITLE\s+"?([^"]*)"?/i);
      if (m && m[1].trim()) title = m[1].trim();
      continue;
    }
    if (line.startsWith('LUT_1D_SIZE')) {
      throw new Error('暂不支持 1D .cube LUT，请导入标准 3D .cube LUT 文件。');
    }
    if (line.startsWith('LUT_3D_SIZE')) {
      const parts = line.split(/\s+/);
      const parsed = Number(parts[1]);
      if (!Number.isInteger(parsed) || parsed < 2 || parsed > 65) {
        throw new Error(`无效的 LUT_3D_SIZE: ${parts[1]}（支持 2–65）`);
      }
      size = parsed;
      continue;
    }
    if (line.startsWith('DOMAIN_MIN')) {
      const parts = line.split(/\s+/).slice(1).map(Number);
      if (parts.length === 3 && parts.every(Number.isFinite)) {
        domainMin = [parts[0], parts[1], parts[2]];
      }
      continue;
    }
    if (line.startsWith('DOMAIN_MAX')) {
      const parts = line.split(/\s+/).slice(1).map(Number);
      if (parts.length === 3 && parts.every(Number.isFinite)) {
        domainMax = [parts[0], parts[1], parts[2]];
      }
      continue;
    }

    // Numeric RGB triplet
    const parts = line.split(/\s+/);
    if (parts.length >= 3) {
      const r = Number(parts[0]);
      const g = Number(parts[1]);
      const b = Number(parts[2]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        values.push(r, g, b);
      }
    }
  }

  if (size < 2) {
    throw new Error('.cube 文件缺少有效的 LUT_3D_SIZE 声明。');
  }

  const expectedCount = size * size * size;
  if (values.length !== expectedCount * 3) {
    throw new Error(
      `.cube 数据长度不匹配：期望 ${expectedCount} 条 RGB 记录，实际解析到 ${Math.floor(values.length / 3)} 条。`,
    );
  }

  // Pack as RGBA32F (R fastest, then G, then B — exact match to OpenGL 3D texture memory layout x=R, y=G, z=B)
  const data = new Float32Array(expectedCount * 4);
  for (let i = 0; i < expectedCount; i++) {
    const si = i * 3;
    const di = i * 4;
    data[di] = values[si];
    data[di + 1] = values[si + 1];
    data[di + 2] = values[si + 2];
    data[di + 3] = 1.0;
  }

  return {
    id,
    name: title,
    size,
    domainMin,
    domainMax,
    inputSpace,
    data,
  };
}

function fetchLut(lut: ParsedCubeLut, r: number, g: number, b: number): [number, number, number] {
  const s = lut.size;
  const idx = ((b * s + g) * s + r) * 4;
  return [lut.data[idx], lut.data[idx + 1], lut.data[idx + 2]];
}

/**
 * Exact CPU reference Tetrahedral Interpolation (6-simplex decomposition),
 * mirroring our GLSL shader implementation for unit testing and accuracy verification.
 */
export function sampleLut3DTetrahedral(
  lut: ParsedCubeLut,
  inR: number,
  inG: number,
  inB: number,
): [number, number, number] {
  const nr = Math.min(1, Math.max(0, (inR - lut.domainMin[0]) / Math.max(1e-6, lut.domainMax[0] - lut.domainMin[0])));
  const ng = Math.min(1, Math.max(0, (inG - lut.domainMin[1]) / Math.max(1e-6, lut.domainMax[1] - lut.domainMin[1])));
  const nb = Math.min(1, Math.max(0, (inB - lut.domainMin[2]) / Math.max(1e-6, lut.domainMax[2] - lut.domainMin[2])));

  const maxIdx = lut.size - 1;
  const rCoord = nr * maxIdx;
  const gCoord = ng * maxIdx;
  const bCoord = nb * maxIdx;

  const r0 = Math.min(maxIdx, Math.floor(rCoord));
  const g0 = Math.min(maxIdx, Math.floor(gCoord));
  const b0 = Math.min(maxIdx, Math.floor(bCoord));
  const r1 = Math.min(maxIdx, r0 + 1);
  const g1 = Math.min(maxIdx, g0 + 1);
  const b1 = Math.min(maxIdx, b0 + 1);

  const fr = rCoord - r0;
  const fg = gCoord - g0;
  const fb = bCoord - b0;

  const c000 = fetchLut(lut, r0, g0, b0);
  const c111 = fetchLut(lut, r1, g1, b1);

  let cA: [number, number, number];
  let cB: [number, number, number];
  let w0: number, wA: number, wB: number, w1: number;

  if (fr >= fg) {
    if (fg >= fb) {
      // fr >= fg >= fb
      cA = fetchLut(lut, r1, g0, b0);
      cB = fetchLut(lut, r1, g1, b0);
      w0 = 1 - fr;
      wA = fr - fg;
      wB = fg - fb;
      w1 = fb;
    } else if (fr >= fb) {
      // fr >= fb > fg
      cA = fetchLut(lut, r1, g0, b0);
      cB = fetchLut(lut, r1, g0, b1);
      w0 = 1 - fr;
      wA = fr - fb;
      wB = fb - fg;
      w1 = fg;
    } else {
      // fb > fr >= fg
      cA = fetchLut(lut, r0, g0, b1);
      cB = fetchLut(lut, r1, g0, b1);
      w0 = 1 - fb;
      wA = fb - fr;
      wB = fr - fg;
      w1 = fg;
    }
  } else {
    if (fb >= fg) {
      // fb >= fg > fr
      cA = fetchLut(lut, r0, g0, b1);
      cB = fetchLut(lut, r0, g1, b1);
      w0 = 1 - fb;
      wA = fb - fg;
      wB = fg - fr;
      w1 = fr;
    } else if (fb >= fr) {
      // fg > fb >= fr
      cA = fetchLut(lut, r0, g1, b0);
      cB = fetchLut(lut, r0, g1, b1);
      w0 = 1 - fg;
      wA = fg - fb;
      wB = fb - fr;
      w1 = fr;
    } else {
      // fg > fr > fb
      cA = fetchLut(lut, r0, g1, b0);
      cB = fetchLut(lut, r1, g1, b0);
      w0 = 1 - fg;
      wA = fg - fr;
      wB = fr - fb;
      w1 = fb;
    }
  }

  return [
    w0 * c000[0] + wA * cA[0] + wB * cB[0] + w1 * c111[0],
    w0 * c000[1] + wA * cA[1] + wB * cB[1] + w1 * c111[1],
    w0 * c000[2] + wA * cA[2] + wB * cB[2] + w1 * c111[2],
  ];
}
