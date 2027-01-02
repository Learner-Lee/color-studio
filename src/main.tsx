import React from 'react';
import ReactDOM from 'react-dom/client';
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import './index.css';
import { StudioApp } from './ui/StudioApp';
import { WebGL2Backend } from './core/engine/webgl2/WebGL2Backend';
import { WebGPUBackend } from './core/engine/webgpu/WebGPUBackend';
import { createRenderBackend } from './core/engine/createRenderBackend';
import { exportGradedImageTiled } from './core/engine/TiledExporter';
import { exportGradedVideo } from './core/engine/VideoExporter';
import { createDefaultAdjustments, createDefaultTransform } from './core/cgp/defaults';
import { parseCubeLut } from './core/color/cubeLut';
import { encodePng16Bit } from './core/color/png16Encoder';
import { applyInputProfileIdtCpu } from './core/color/logProfiles';
import { decodeCameraRaw } from './core/media/rawDecoder';
import { decodeVideoFile } from './core/media/videoDecoder';
import { buildVideoContactSheet, extractVideoKeyframes } from './core/media/videoKeyframes';
import { inspectVideoFile } from './core/media/videoMetadata';
import { probeVideoCapabilities } from './core/media/videoCapabilities';
import { createZipBytes } from './core/storage/zipWriter';
import { encryptSecretPayload, decryptSecretPayload } from './core/ai/keyVault';
import { auditGradingQuality, autoFixGradingQuality } from './core/ai/qualityInspector';
import {
  compareImageBuffers,
  evaluateImageQualityMetrics,
  measureSkinToneStability,
  MONK_SKIN_TONE_PATCHES_SRGB,
} from './core/quality/imageQualityMetrics';

declare global {
  interface Window {
    __COLOR_STUDIO_ENGINE__?: {
      WebGL2Backend: typeof WebGL2Backend;
      WebGPUBackend: typeof WebGPUBackend;
      createRenderBackend: typeof createRenderBackend;
      exportGradedImageTiled: typeof exportGradedImageTiled;
      exportGradedVideo: typeof exportGradedVideo;
      createDefaultAdjustments: typeof createDefaultAdjustments;
      createDefaultTransform: typeof createDefaultTransform;
      parseCubeLut: typeof parseCubeLut;
      encodePng16Bit: typeof encodePng16Bit;
      applyInputProfileIdtCpu: typeof applyInputProfileIdtCpu;
      decodeCameraRaw: typeof decodeCameraRaw;
      decodeVideoFile: typeof decodeVideoFile;
      extractVideoKeyframes: typeof extractVideoKeyframes;
      buildVideoContactSheet: typeof buildVideoContactSheet;
      inspectVideoFile: typeof inspectVideoFile;
      probeVideoCapabilities: typeof probeVideoCapabilities;
      createZipBytes: typeof createZipBytes;
      encryptSecretPayload: typeof encryptSecretPayload;
      decryptSecretPayload: typeof decryptSecretPayload;
      auditGradingQuality: typeof auditGradingQuality;
      autoFixGradingQuality: typeof autoFixGradingQuality;
      evaluateImageQualityMetrics: typeof evaluateImageQualityMetrics;
      compareImageBuffers: typeof compareImageBuffers;
      measureSkinToneStability: typeof measureSkinToneStability;
      MONK_SKIN_TONE_PATCHES_SRGB: typeof MONK_SKIN_TONE_PATCHES_SRGB;
      Mp4Muxer: typeof Muxer;
      Mp4ArrayBufferTarget: typeof ArrayBufferTarget;
    };
  }
}

window.__COLOR_STUDIO_ENGINE__ = {
  WebGL2Backend,
  WebGPUBackend,
  createRenderBackend,
  exportGradedImageTiled,
  exportGradedVideo,
  createDefaultAdjustments,
  createDefaultTransform,
  parseCubeLut,
  encodePng16Bit,
  applyInputProfileIdtCpu,
  decodeCameraRaw,
  decodeVideoFile,
  extractVideoKeyframes,
  buildVideoContactSheet,
  inspectVideoFile,
  probeVideoCapabilities,
  createZipBytes,
  encryptSecretPayload,
  decryptSecretPayload,
  auditGradingQuality,
  autoFixGradingQuality,
  evaluateImageQualityMetrics,
  compareImageBuffers,
  measureSkinToneStability,
  MONK_SKIN_TONE_PATCHES_SRGB,
  Mp4Muxer: Muxer,
  Mp4ArrayBufferTarget: ArrayBufferTarget,
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <StudioApp />
  </React.StrictMode>,
);
