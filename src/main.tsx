import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import { StudioApp } from './ui/StudioApp';
import { WebGL2Backend } from './core/engine/webgl2/WebGL2Backend';
import { WebGPUBackend } from './core/engine/webgpu/WebGPUBackend';
import { createRenderBackend } from './core/engine/createRenderBackend';
import { exportGradedImageTiled } from './core/engine/TiledExporter';
import { createDefaultAdjustments, createDefaultTransform } from './core/cgp/defaults';
import { parseCubeLut } from './core/color/cubeLut';
import { encodePng16Bit } from './core/color/png16Encoder';
import { decodeCameraRaw } from './core/media/rawDecoder';
import { createZipBytes } from './core/storage/zipWriter';

declare global {
  interface Window {
    __COLOR_STUDIO_ENGINE__?: {
      WebGL2Backend: typeof WebGL2Backend;
      WebGPUBackend: typeof WebGPUBackend;
      createRenderBackend: typeof createRenderBackend;
      exportGradedImageTiled: typeof exportGradedImageTiled;
      createDefaultAdjustments: typeof createDefaultAdjustments;
      createDefaultTransform: typeof createDefaultTransform;
      parseCubeLut: typeof parseCubeLut;
      encodePng16Bit: typeof encodePng16Bit;
      decodeCameraRaw: typeof decodeCameraRaw;
      createZipBytes: typeof createZipBytes;
    };
  }
}

window.__COLOR_STUDIO_ENGINE__ = {
  WebGL2Backend,
  WebGPUBackend,
  createRenderBackend,
  exportGradedImageTiled,
  createDefaultAdjustments,
  createDefaultTransform,
  parseCubeLut,
  encodePng16Bit,
  decodeCameraRaw,
  createZipBytes,
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <StudioApp />
  </React.StrictMode>,
);
