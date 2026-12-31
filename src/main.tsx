import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import { StudioApp } from './ui/StudioApp';
import { WebGL2Backend } from './core/engine/webgl2/WebGL2Backend';
import { exportGradedImageTiled } from './core/engine/TiledExporter';
import { createDefaultAdjustments, createDefaultTransform } from './core/cgp/defaults';
import { parseCubeLut } from './core/color/cubeLut';

declare global {
  interface Window {
    __COLOR_STUDIO_ENGINE__?: {
      WebGL2Backend: typeof WebGL2Backend;
      exportGradedImageTiled: typeof exportGradedImageTiled;
      createDefaultAdjustments: typeof createDefaultAdjustments;
      createDefaultTransform: typeof createDefaultTransform;
      parseCubeLut: typeof parseCubeLut;
    };
  }
}

window.__COLOR_STUDIO_ENGINE__ = {
  WebGL2Backend,
  exportGradedImageTiled,
  createDefaultAdjustments,
  createDefaultTransform,
  parseCubeLut,
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <StudioApp />
  </React.StrictMode>,
);
