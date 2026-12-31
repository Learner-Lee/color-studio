import { HistogramData } from './RenderBackend';

/**
 * Computes 256-bin RGB + Rec.709 Luma histograms and highlight/shadow clipping statistics
 * from an RGBA Uint8ClampedArray / Uint8Array buffer.
 */
export function computeHistogramFromRgba(
  rgba: Uint8Array | Uint8ClampedArray,
  pixelCount: number,
): HistogramData {
  const red = new Uint32Array(256);
  const green = new Uint32Array(256);
  const blue = new Uint32Array(256);
  const luma = new Uint32Array(256);

  let highlightClipped = 0;
  let shadowClipped = 0;
  const total = Math.min(pixelCount, Math.floor(rgba.length / 4));

  for (let i = 0; i < total; i++) {
    const o = i * 4;
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];

    red[r]++;
    green[g]++;
    blue[b]++;

    const y = Math.min(255, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b));
    luma[y]++;

    if (r >= 254 || g >= 254 || b >= 254) {
      highlightClipped++;
    }
    if (r <= 1 && g <= 1 && b <= 1) {
      shadowClipped++;
    }
  }

  return {
    red,
    green,
    blue,
    luma,
    totalPixels: total,
    highlightClippedRatio: total > 0 ? highlightClipped / total : 0,
    shadowClippedRatio: total > 0 ? shadowClipped / total : 0,
  };
}
