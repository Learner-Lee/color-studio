import { PreferredRenderBackend, RenderBackend } from './RenderBackend';
import { WebGL2Backend } from './webgl2/WebGL2Backend';
import { WebGPUBackend } from './webgpu/WebGPUBackend';

/**
 * Progressive Enhancement Backend Factory:
 * - 'webgl2': directly initializes WebGL 2.0 backend
 * - 'webgpu' | 'auto': probes WebGPU hardware adapter/device safely before touching canvas context;
 *   automatically falls back to WebGL 2.0 if WebGPU is unavailable or fails initialization.
 */
export async function createRenderBackend(
  canvas: HTMLCanvasElement,
  preference: PreferredRenderBackend = 'auto',
): Promise<{ backend: RenderBackend; fallbackReason?: string }> {
  if (preference !== 'webgl2') {
    const gpuBackend = await WebGPUBackend.create(canvas);
    if (gpuBackend) {
      return { backend: gpuBackend };
    }
    if (preference === 'webgpu') {
      return {
        backend: new WebGL2Backend(canvas),
        fallbackReason: '当前浏览器或设备未开放 WebGPU 硬件适配器，已自动回退至 WebGL 2.0 浮点引擎。',
      };
    }
  }

  return { backend: new WebGL2Backend(canvas) };
}
