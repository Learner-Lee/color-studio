import { GradingAdjustments, TransformAdjustments } from '../cgp/types';
import { ParsedCubeLut } from '../color/cubeLut';
import { computeTransformedDimensions } from '../color/colorMath';
import { WebGL2Backend } from '../engine/webgl2/WebGL2Backend';

/**
 * Generates a lightweight JPEG (<= maxEdge px) optimized for fast upload to external
 * multimodal AI (Gemini / ChatGPT / Claude) on mobile without hitting HEIC/48MP upload issues.
 */
export async function generateAiAnalysisProxy(
  sourceCanvas: HTMLCanvasElement,
  baseName: string,
  maxEdge = 1280,
): Promise<File> {
  const longest = Math.max(sourceCanvas.width, sourceCanvas.height);
  const scale = longest > maxEdge ? maxEdge / longest : 1;
  const w = Math.max(1, Math.round(sourceCanvas.width * scale));
  const h = Math.max(1, Math.round(sourceCanvas.height * scale));

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('无法创建 AI 分析图 Canvas');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, 0, 0, w, h);

  const blob = await new Promise<Blob>((resolve, reject) => {
    out.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('生成 AI 分析图失败'))),
      'image/jpeg',
      0.88,
    );
  });

  out.width = 0;
  out.height = 0;

  const cleanName = baseName.replace(/\.[^.]+$/, '');
  return new File([blob], `${cleanName}_ai_analysis.jpg`, { type: 'image/jpeg' });
}

/**
 * Generates a side-by-side Before | After comparison image for AI Iterative Refinement (5.4),
 * so external AI sees both original reference and current graded look simultaneously.
 */
export async function generateBeforeAfterCollage(
  sourceCanvas: HTMLCanvasElement,
  adjustments: GradingAdjustments,
  transform: TransformAdjustments,
  lut: ParsedCubeLut | null,
  baseName: string,
  panelMaxEdge = 720,
): Promise<File> {
  const dims = computeTransformedDimensions(sourceCanvas.width, sourceCanvas.height, transform);
  const longest = Math.max(dims.outputWidth, dims.outputHeight);
  const scale = longest > panelMaxEdge ? panelMaxEdge / longest : 1;
  const pw = Math.max(64, Math.round(dims.outputWidth * scale));
  const ph = Math.max(64, Math.round(dims.outputHeight * scale));

  const glCanvas = document.createElement('canvas');
  glCanvas.width = pw;
  glCanvas.height = ph;
  const backend = new WebGL2Backend(glCanvas);

  try {
    backend.setSourceImage(sourceCanvas, sourceCanvas.width, sourceCanvas.height, 'srgb');
    backend.setLut(lut);

    const tile = {
      u0: 0,
      v0: 0,
      uSize: 1,
      vSize: 1,
      pixelWidth: pw,
      pixelHeight: ph,
      fullOutputWidth: dims.outputWidth,
      fullOutputHeight: dims.outputHeight,
    };

    // Original transformed image (master_strength = 0 yields exact untouched transformed original)
    const origPixels = backend.renderToPixels({ ...adjustments, master_strength: 0 }, transform, tile, null);
    const gradedPixels = backend.renderToPixels(adjustments, transform, tile, lut);

    const gap = 8;
    const headerH = 34;
    const out = document.createElement('canvas');
    out.width = pw * 2 + gap;
    out.height = ph + headerH;
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error('无法创建对比拼图 Canvas');

    ctx.fillStyle = '#0b0c10';
    ctx.fillRect(0, 0, out.width, out.height);

    const leftCanvas = document.createElement('canvas');
    leftCanvas.width = pw;
    leftCanvas.height = ph;
    leftCanvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(origPixels), pw, ph), 0, 0);

    const rightCanvas = document.createElement('canvas');
    rightCanvas.width = pw;
    rightCanvas.height = ph;
    rightCanvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(gradedPixels), pw, ph), 0, 0);

    ctx.drawImage(leftCanvas, 0, headerH);
    ctx.drawImage(rightCanvas, pw + gap, headerH);

    ctx.fillStyle = '#d4d4d8';
    ctx.font = '600 15px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText('BEFORE / 原图', 12, headerH / 2);
    ctx.fillStyle = '#fbbf24';
    ctx.fillText('AFTER / 当前调色', pw + gap + 12, headerH / 2);

    const blob = await new Promise<Blob>((resolve, reject) => {
      out.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('生成前后对比图失败'))),
        'image/jpeg',
        0.9,
      );
    });

    leftCanvas.width = 0;
    rightCanvas.width = 0;
    out.width = 0;

    const cleanName = baseName.replace(/\.[^.]+$/, '');
    return new File([blob], `${cleanName}_before_after_refine.jpg`, { type: 'image/jpeg' });
  } finally {
    backend.dispose();
    glCanvas.width = 0;
    glCanvas.height = 0;
  }
}

export function canNativeShareFile(file: File): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false;
  if (typeof navigator.canShare !== 'function') return false;
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export async function shareOrDownloadFile(
  file: File,
  options: { preferShare?: boolean; title?: string; text?: string } = {},
): Promise<'shared' | 'downloaded'> {
  if (options.preferShare && canNativeShareFile(file)) {
    try {
      await navigator.share({
        files: [file],
        title: options.title || file.name,
        text: options.text,
      });
      return 'shared';
    } catch (err) {
      // User cancelled share sheet -> do not force duplicate download if AbortError
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'shared';
      }
    }
  }

  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'downloaded';
}
