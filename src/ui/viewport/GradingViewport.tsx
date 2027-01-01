import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Eye,
  Film,
  ImagePlus,
  Pause,
  Pipette,
  Play,
  RotateCcw,
  ShieldCheck,
  SplitSquareHorizontal,
  Volume2,
  VolumeX,
  ZoomIn,
  AlertTriangle,
  Sparkles,
} from 'lucide-react';
import { BUILT_IN_STYLE_PRESETS } from '../../core/cgp/presets';
import {
  aspectRatioToNumber,
  computeTransformedDimensions,
  computeWhiteBalanceFromSample,
} from '../../core/color/colorMath';
import { getLogProfileMeta } from '../../core/color/logProfiles';
import { RenderBackend, WorkingColorSpace } from '../../core/engine/RenderBackend';
import { createRenderBackend } from '../../core/engine/createRenderBackend';
import { ThumbnailQueue } from '../../core/engine/ThumbnailQueue';
import { formatTimecode } from '../../core/media/videoKeyframes';
import { lutRegistry } from '../../store/lutRegistry';
import { useStudioStore } from '../../store/useStudioStore';
import { HistogramView } from '../components/HistogramView';

interface GradingViewportProps {
  onCaptureThumbnailReady?: (captureFn: () => string) => void;
  onRequestImport?: () => void;
}

type CropHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e';

export const GradingViewport: React.FC<GradingViewportProps> = ({
  onCaptureThumbnailReady,
  onRequestImport,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const backendRef = useRef<RenderBackend | null>(null);
  const thumbQueueRef = useRef<ThumbnailQueue | null>(null);
  const histTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [containerSize, setContainerSize] = useState({ width: 640, height: 480 });
  const [holdingOriginal, setHoldingOriginal] = useState(false);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [backendReadyRev, setBackendReadyRev] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [videoTime, setVideoTime] = useState(0);
  const [videoFrameTick, setVideoFrameTick] = useState(0);
  const lastVideoHistRef = useRef(0);

  // Touch pinch/pan tracking
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Crop handle drag state
  const cropDragRef = useRef<{
    handle: CropHandle;
    startX: number;
    startY: number;
    startCrop: { x: number; y: number; width: number; height: number };
  } | null>(null);

  const media = useStudioStore((s) => s.media);
  const videoMedia = useStudioStore((s) => s.videoMedia);
  const isLoadingMedia = useStudioStore((s) => s.isLoadingMedia);
  const loadProgressText = useStudioStore((s) => s.loadProgressText);
  const capabilities = useStudioStore((s) => s.capabilities);
  const preferredBackend = useStudioStore((s) => s.preferredBackend);
  const inputColorSpaceOverride = useStudioStore((s) => s.inputColorSpaceOverride);
  const softProof = useStudioStore((s) => s.softProof);
  const showGamutWarning = useStudioStore((s) => s.showGamutWarning);
  const adjustments = useStudioStore((s) => s.adjustments);
  const transform = useStudioStore((s) => s.transform);
  const activeLut = useStudioStore((s) => s.activeLut);
  const compareLut = useStudioStore((s) => s.compareLut);
  const cgpDocument = useStudioStore((s) => s.cgpDocument);
  const activeRecommendationId = useStudioStore((s) => s.activeRecommendationId);
  const compareRecommendationId = useStudioStore((s) => s.compareRecommendationId);
  const compareMode = useStudioStore((s) => s.compareMode);
  const splitPosition = useStudioStore((s) => s.splitPosition);
  const showHistogram = useStudioStore((s) => s.showHistogram);
  const showClipping = useStudioStore((s) => s.showClipping);
  const histogram = useStudioStore((s) => s.histogram);
  const activeTab = useStudioStore((s) => s.activeTab);
  const eyedropperActive = useStudioStore((s) => s.eyedropperActive);
  const contextLost = useStudioStore((s) => s.contextLost);
  const zoom = useStudioStore((s) => s.zoom);
  const panX = useStudioStore((s) => s.panX);
  const panY = useStudioStore((s) => s.panY);

  const setCompareMode = useStudioStore((s) => s.setCompareMode);
  const setSplitPosition = useStudioStore((s) => s.setSplitPosition);
  const toggleHistogram = useStudioStore((s) => s.toggleHistogram);
  const toggleClipping = useStudioStore((s) => s.toggleClipping);
  const setHistogram = useStudioStore((s) => s.setHistogram);
  const setZoomPan = useStudioStore((s) => s.setZoomPan);
  const resetZoomPan = useStudioStore((s) => s.resetZoomPan);
  const setContextLost = useStudioStore((s) => s.setContextLost);
  const setActiveBackendCapabilities = useStudioStore((s) => s.setActiveBackendCapabilities);
  const pushToast = useStudioStore((s) => s.pushToast);
  const setRecommendationThumb = useStudioStore((s) => s.setRecommendationThumb);
  const applyWhiteBalanceSample = useStudioStore((s) => s.applyWhiteBalanceSample);
  const setCropRect = useStudioStore((s) => s.setCropRect);
  const commitHistory = useStudioStore((s) => s.commitHistory);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);

  const hasSource = Boolean(media || videoMedia);
  const sourcePixelWidth = media ? media.proxyWidth : videoMedia ? videoMedia.originalWidth : 0;
  const sourcePixelHeight = media ? media.proxyHeight : videoMedia ? videoMedia.originalHeight : 0;
  const activeLogMeta = getLogProfileMeta(adjustments.input_profile);

  const isCropEditing = activeTab === 'crop';

  const compareRec = useMemo(() => {
    if (!cgpDocument || !compareRecommendationId) return null;
    return cgpDocument.recommendations.find((r) => r.id === compareRecommendationId) ?? null;
  }, [cgpDocument, compareRecommendationId]);

  const activeRec = useMemo(() => {
    if (!cgpDocument || !activeRecommendationId) return null;
    return cgpDocument.recommendations.find((r) => r.id === activeRecommendationId) ?? null;
  }, [cgpDocument, activeRecommendationId]);

  // Observe viewport size
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          setContainerSize({ width, height });
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Prevent Safari pinch gesture zoom on viewport
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const prevent = (e: Event) => e.preventDefault();
    el.addEventListener('gesturestart', prevent, { passive: false });
    el.addEventListener('gesturechange', prevent, { passive: false });
    return () => {
      el.removeEventListener('gesturestart', prevent);
      el.removeEventListener('gesturechange', prevent);
    };
  }, []);

  // Compute display CSS dimensions of the canvas preserving exact aspect ratio
  const displayBox = useMemo(() => {
    if (!hasSource || sourcePixelWidth <= 0 || sourcePixelHeight <= 0) return { width: 320, height: 240 };
    const dims = computeTransformedDimensions(sourcePixelWidth, sourcePixelHeight, transform);
    const w = isCropEditing ? dims.rotatedWidth : dims.outputWidth;
    const h = isCropEditing ? dims.rotatedHeight : dims.outputHeight;
    const aspect = w / Math.max(1, h);

    const padX = 24;
    const padY = 24;
    const availW = Math.max(120, containerSize.width - padX);
    const availH = Math.max(120, containerSize.height - padY);

    let cssW = availW;
    let cssH = availW / aspect;
    if (cssH > availH) {
      cssH = availH;
      cssW = availH * aspect;
    }
    return { width: Math.round(cssW), height: Math.round(cssH) };
  }, [hasSource, sourcePixelWidth, sourcePixelHeight, transform, containerSize, isCropEditing]);

  // Keep latest render parameters in refs so live video playback renders 60fps without restarting callbacks
  const renderParamsRef = useRef({
    adjustments,
    transform,
    compareMode,
    splitPosition,
    compareRec,
    compareLut,
    holdingOriginal,
    showClipping,
    softProof,
    showGamutWarning,
    isCropEditing,
    showHistogram,
    contextLost,
  });
  renderParamsRef.current = {
    adjustments,
    transform,
    compareMode,
    splitPosition,
    compareRec,
    compareLut,
    holdingOriginal,
    showClipping,
    softProof,
    showGamutWarning,
    isCropEditing,
    showHistogram,
    contextLost,
  };

  const effectiveInputSpace: WorkingColorSpace = useMemo(() => {
    if (inputColorSpaceOverride) return inputColorSpaceOverride;
    const cs = media?.metadata.colorSpace;
    if (cs === 'display-p3') return 'display-p3';
    if (cs === 'adobe-rgb') return 'adobe-rgb';
    return 'srgb';
  }, [inputColorSpaceOverride, media]);

  // Initialize progressive GPU backend (WebGPU preferred when enabled, safe WebGL 2.0 fallback)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    let mountedBackend: RenderBackend | null = null;
    let offLost: (() => void) | null = null;
    let offRestored: (() => void) | null = null;

    thumbQueueRef.current = new ThumbnailQueue();

    void (async () => {
      try {
        const { backend, fallbackReason } = await createRenderBackend(canvas, preferredBackend);
        if (cancelled) {
          backend.dispose();
          return;
        }
        mountedBackend = backend;
        backendRef.current = backend;
        setActiveBackendCapabilities(backend.capabilities, fallbackReason ?? null);
        if (fallbackReason) {
          pushToast('warning', fallbackReason);
        }

        offLost = backend.onContextLost(() => setContextLost(true));
        offRestored = backend.onContextRestored(() => setContextLost(false));

        onCaptureThumbnailReady?.(() => {
          try {
            return canvas.toDataURL('image/jpeg', 0.72);
          } catch {
            return '';
          }
        });

        setBackendReadyRev((r) => r + 1);
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : 'GPU 渲染后端初始化失败';
          pushToast('error', msg);
        }
      }
    })();

    return () => {
      cancelled = true;
      offLost?.();
      offRestored?.();
      mountedBackend?.dispose();
      backendRef.current = null;
      thumbQueueRef.current?.dispose();
      thumbQueueRef.current = null;
    };
  }, [preferredBackend, onCaptureThumbnailReady, setContextLost, setActiveBackendCapabilities, pushToast]);

  // Upload photo proxy OR video frame to GPU when media, videoMedia, backend, or color space changes
  useEffect(() => {
    const backend = backendRef.current;
    if (!backend) return;

    if (media) {
      backend.setSourceImage(media.proxyCanvas, media.proxyWidth, media.proxyHeight, effectiveInputSpace);
      thumbQueueRef.current?.setSource(
        media.proxyCanvas,
        media.proxyWidth,
        media.proxyHeight,
        effectiveInputSpace,
      );
    } else if (videoMedia) {
      const v = videoMedia.videoElement;
      if (v.readyState >= 2 && v.videoWidth > 0) {
        backend.setSourceImage(v, v.videoWidth, v.videoHeight, effectiveInputSpace);
      } else {
        backend.setSourceImage(
          videoMedia.posterCanvas,
          videoMedia.posterCanvas.width,
          videoMedia.posterCanvas.height,
          effectiveInputSpace,
        );
      }
      thumbQueueRef.current?.setSource(
        videoMedia.posterCanvas,
        videoMedia.posterCanvas.width,
        videoMedia.posterCanvas.height,
        effectiveInputSpace,
      );
    }
  }, [media, videoMedia, effectiveInputSpace, backendReadyRev]);

  // Video element playback event wiring + real-time GPU frame pump (requestVideoFrameCallback / rAF)
  useEffect(() => {
    if (!videoMedia) {
      setIsPlaying(false);
      setVideoTime(0);
      return;
    }

    const video = videoMedia.videoElement;
    setIsPlaying(!video.paused);
    setIsMuted(video.muted);
    setVideoTime(video.currentTime || 0);

    let rafId = 0;
    let rvfcId = 0;
    let active = true;

    const drawVideoFrameNow = () => {
      const backend = backendRef.current;
      const canvas = canvasRef.current;
      const rp = renderParamsRef.current;
      if (!backend || !canvas || rp.contextLost || video.readyState < 2 || video.videoWidth <= 0) return;

      backend.setSourceImage(video, video.videoWidth, video.videoHeight, effectiveInputSpace);
      const effectiveCompare = rp.holdingOriginal ? 'original' : rp.isCropEditing ? 'none' : rp.compareMode;
      backend.renderPreview(rp.adjustments, rp.transform, {
        compareMode: effectiveCompare,
        splitPosition: rp.splitPosition,
        compareAdjustments: rp.compareRec?.adjustments ?? null,
        compareLut: rp.compareLut,
        showClipping: !rp.holdingOriginal && rp.showClipping,
        softProof: rp.holdingOriginal ? 'off' : rp.softProof,
        showGamutWarning: !rp.holdingOriginal && rp.softProof !== 'off' && rp.showGamutWarning,
        uncroppedForEditing: rp.isCropEditing,
      });

      const now = performance.now();
      if (rp.showHistogram && now - lastVideoHistRef.current > 200) {
        lastVideoHistRef.current = now;
        void Promise.resolve(backend.computeHistogram(rp.adjustments, rp.transform))
          .then((hist) => {
            if (active && hist) setHistogram(hist);
          })
          .catch(() => undefined);
      }
    };

    const scheduleNextFrame = () => {
      if (!active || video.paused || video.ended) return;
      const vWithRvfc = video as HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: () => void) => number;
        cancelVideoFrameCallback?: (id: number) => void;
      };
      if (typeof vWithRvfc.requestVideoFrameCallback === 'function') {
        rvfcId = vWithRvfc.requestVideoFrameCallback(() => {
          if (!active) return;
          setVideoTime(video.currentTime);
          drawVideoFrameNow();
          scheduleNextFrame();
        });
      } else {
        rafId = requestAnimationFrame(() => {
          if (!active) return;
          setVideoTime(video.currentTime);
          drawVideoFrameNow();
          scheduleNextFrame();
        });
      }
    };

    const onPlay = () => {
      setIsPlaying(true);
      scheduleNextFrame();
    };
    const onPause = () => {
      setIsPlaying(false);
      setVideoTime(video.currentTime);
    };
    const onEnded = () => {
      setIsPlaying(false);
      setVideoTime(video.duration || video.currentTime);
    };
    const onSeeked = () => {
      setVideoTime(video.currentTime);
      drawVideoFrameNow();
      setVideoFrameTick((t) => t + 1);
    };

    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('ended', onEnded);
    video.addEventListener('seeked', onSeeked);

    return () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      const vWithRvfc = video as HTMLVideoElement & {
        cancelVideoFrameCallback?: (id: number) => void;
      };
      if (rvfcId && typeof vWithRvfc.cancelVideoFrameCallback === 'function') {
        vWithRvfc.cancelVideoFrameCallback(rvfcId);
      }
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('ended', onEnded);
      video.removeEventListener('seeked', onSeeked);
    };
  }, [videoMedia, effectiveInputSpace, setHistogram]);

  // Upload active 3D LUT when changed or backend re-initialized
  useEffect(() => {
    backendRef.current?.setLut(activeLut);
  }, [activeLut, backendReadyRev]);

  // Render preview frame on every visual state update (photos & paused/scrubbed video frames)
  useEffect(() => {
    const backend = backendRef.current;
    const canvas = canvasRef.current;
    if (!backend || !canvas || !hasSource || contextLost) return;

    const dpr = Math.min(window.devicePixelRatio || 1, backend.capabilities.isMobile ? 2 : 2);
    const backingW = Math.max(1, Math.round(displayBox.width * dpr));
    const backingH = Math.max(1, Math.round(displayBox.height * dpr));
    if (canvas.width !== backingW || canvas.height !== backingH) {
      canvas.width = backingW;
      canvas.height = backingH;
    }

    if (videoMedia && videoMedia.videoElement.readyState >= 2 && videoMedia.videoElement.videoWidth > 0) {
      backend.setSourceImage(
        videoMedia.videoElement,
        videoMedia.videoElement.videoWidth,
        videoMedia.videoElement.videoHeight,
        effectiveInputSpace,
      );
    }

    const effectiveCompare = holdingOriginal ? 'original' : isCropEditing ? 'none' : compareMode;

    backend.renderPreview(adjustments, transform, {
      compareMode: effectiveCompare,
      splitPosition,
      compareAdjustments: compareRec?.adjustments ?? null,
      compareLut,
      showClipping: !holdingOriginal && showClipping,
      softProof: holdingOriginal ? 'off' : softProof,
      showGamutWarning: !holdingOriginal && softProof !== 'off' && showGamutWarning,
      uncroppedForEditing: isCropEditing,
    });

    // Debounced histogram computation (192px downsampled GPU readback)
    if (showHistogram) {
      if (histTimerRef.current) clearTimeout(histTimerRef.current);
      histTimerRef.current = setTimeout(() => {
        const activeBackend = backendRef.current;
        if (!activeBackend || contextLost) return;
        void Promise.resolve(activeBackend.computeHistogram(adjustments, transform))
          .then((hist) => {
            if (hist) setHistogram(hist);
          })
          .catch(() => undefined);
      }, 65);
    }
  }, [
    hasSource,
    media,
    videoMedia,
    videoFrameTick,
    adjustments,
    transform,
    activeLut,
    compareLut,
    compareMode,
    compareRec,
    splitPosition,
    holdingOriginal,
    showClipping,
    softProof,
    showGamutWarning,
    showHistogram,
    displayBox,
    isCropEditing,
    contextLost,
    effectiveInputSpace,
    backendReadyRev,
    setHistogram,
  ]);

  // Lazily render AI recommendation + built-in style preset thumbnails using the user's ACTUAL loaded photo or video poster frame
  useEffect(() => {
    const queue = thumbQueueRef.current;
    if (!queue || !hasSource) return;

    const thumbW = media ? media.proxyWidth : videoMedia!.posterCanvas.width;
    const thumbH = media ? media.proxyHeight : videoMedia!.posterCanvas.height;

    const jobs: Array<{ id: string; adjustments: typeof adjustments }> = [];
    if (cgpDocument && cgpDocument.recommendations.length > 0) {
      for (const rec of cgpDocument.recommendations) {
        jobs.push({ id: rec.id, adjustments: rec.adjustments });
      }
    }
    for (const preset of BUILT_IN_STYLE_PRESETS) {
      jobs.push({
        id: `preset:${preset.id}`,
        adjustments:
          videoMedia && adjustments.input_profile !== 'standard'
            ? { ...preset.adjustments, input_profile: adjustments.input_profile }
            : preset.adjustments,
      });
    }
    if (jobs.length === 0) return;

    let cancelled = false;
    const run = async () => {
      for (const job of jobs) {
        if (job.adjustments.lut) {
          await lutRegistry.ensureLoaded(job.adjustments.lut.id);
        }
      }
      if (cancelled) return;
      await queue.renderRecommendations(
        jobs,
        transform,
        thumbW,
        thumbH,
        lutRegistry.getLoadedMap(),
        (id, dataUrl) => {
          if (!cancelled) setRecommendationThumb(id, dataUrl);
        },
        160,
      );
    };
    void run();

    return () => {
      cancelled = true;
      queue.cancel();
    };
  }, [
    hasSource,
    media,
    videoMedia,
    cgpDocument,
    adjustments.input_profile,
    transform.rotate_deg,
    transform.flip_h,
    transform.flip_v,
    setRecommendationThumb,
  ]);

  const toggleVideoPlay = useCallback(() => {
    if (!videoMedia) return;
    const v = videoMedia.videoElement;
    if (v.paused || v.ended) {
      if (v.ended) v.currentTime = 0;
      void v.play().catch(() => {
        v.muted = true;
        setIsMuted(true);
        void v.play().catch(() => undefined);
      });
    } else {
      v.pause();
    }
  }, [videoMedia]);

  const stepVideoFrame = useCallback(
    (deltaFrames: number) => {
      if (!videoMedia) return;
      const v = videoMedia.videoElement;
      v.pause();
      const step = 1 / Math.max(1, videoMedia.fps || 30);
      const next = Math.max(0, Math.min(videoMedia.durationSec, (v.currentTime || 0) + deltaFrames * step));
      v.currentTime = next;
      setVideoTime(next);
    },
    [videoMedia],
  );

  const toggleVideoMute = useCallback(() => {
    if (!videoMedia) return;
    const v = videoMedia.videoElement;
    v.muted = !v.muted;
    setIsMuted(v.muted);
  }, [videoMedia]);

  // Eyedropper click on canvas
  const handleCanvasEyedropper = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      const backend = backendRef.current;
      if (!canvas || !backend || !hasSource) return;
      const rect = canvas.getBoundingClientRect();
      const nx = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const ny = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
      void Promise.resolve(backend.sampleSourcePixel(nx, ny, transform)).then((rgb) => {
        if (!rgb) return;
        const { temperature, tint } = computeWhiteBalanceFromSample(rgb[0], rgb[1], rgb[2]);
        applyWhiteBalanceSample(temperature, tint);
      });
    },
    [hasSource, transform, applyWhiteBalanceSample],
  );

  // Split divider drag
  const updateSplitFromClientX = useCallback(
    (clientX: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const ratio = (clientX - rect.left) / Math.max(1, rect.width);
      setSplitPosition(ratio);
    },
    [setSplitPosition],
  );

  // Interactive crop handle dragging
  const handleCropPointerDown = (handle: CropHandle, e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    cropDragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: { ...transform.crop },
    };
  };

  const handleCropPointerMove = (e: React.PointerEvent) => {
    const drag = cropDragRef.current;
    const canvas = canvasRef.current;
    if (!drag || !canvas || !hasSource) return;
    e.stopPropagation();

    const rect = canvas.getBoundingClientRect();
    const dx = (e.clientX - drag.startX) / Math.max(1, rect.width);
    const dy = (e.clientY - drag.startY) / Math.max(1, rect.height);
    const sc = drag.startCrop;
    const minSize = 0.1;

    if (drag.handle === 'move') {
      setCropRect({
        x: Math.max(0, Math.min(1 - sc.width, sc.x + dx)),
        y: Math.max(0, Math.min(1 - sc.height, sc.y + dy)),
        width: sc.width,
        height: sc.height,
      });
      return;
    }

    let left = sc.x;
    let right = sc.x + sc.width;
    let top = sc.y;
    let bottom = sc.y + sc.height;

    if (drag.handle.includes('w')) left = Math.max(0, Math.min(right - minSize, sc.x + dx));
    if (drag.handle.includes('e')) right = Math.min(1, Math.max(left + minSize, sc.x + sc.width + dx));
    if (drag.handle.includes('n')) top = Math.max(0, Math.min(bottom - minSize, sc.y + dy));
    if (drag.handle.includes('s')) bottom = Math.min(1, Math.max(top + minSize, sc.y + sc.height + dy));

    let w = right - left;
    let h = bottom - top;

    // Enforce locked aspect ratio when preset !== 'free'
    const dims = computeTransformedDimensions(sourcePixelWidth, sourcePixelHeight, transform);
    const rotAspect = dims.rotatedWidth / Math.max(1, dims.rotatedHeight);
    const targetAspect = aspectRatioToNumber(transform.aspect_ratio, rotAspect);
    if (targetAspect) {
      // Normalized box ratio w / h = targetAspect / rotAspect
      const normRatio = targetAspect / rotAspect;
      if (drag.handle === 'n' || drag.handle === 's') {
        w = h * normRatio;
        if (left + w > 1) {
          w = 1 - left;
          h = w / normRatio;
        }
      } else {
        h = w / normRatio;
        if (top + h > 1) {
          h = 1 - top;
          w = h * normRatio;
        }
      }
      if (drag.handle.includes('w')) left = right - w;
      if (drag.handle.includes('n')) top = bottom - h;
    }

    setCropRect({ x: left, y: top, width: w, height: h });
  };

  const handleCropPointerUp = (e: React.PointerEvent) => {
    if (!cropDragRef.current) return;
    e.stopPropagation();
    cropDragRef.current = null;
    commitHistory('调整裁剪框');
  };

  // Main viewport gestures: pinch zoom, pan, long-press original, eyedropper
  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isCropEditing || draggingSplit) return;

    if (eyedropperActive) {
      handleCanvasEyedropper(e.clientX, e.clientY);
      return;
    }

    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
      setHoldingOriginal(false);
      const pts = Array.from(pointersRef.current.values());
      pinchStartRef.current = {
        dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
        zoom,
      };
      return;
    }

    if (pointersRef.current.size === 1) {
      panStartRef.current = { x: e.clientX, y: e.clientY, panX, panY };
      if (zoom <= 1.01 && compareMode === 'none') {
        longPressTimerRef.current = setTimeout(() => {
          setHoldingOriginal(true);
        }, 220);
      }
    }
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingSplit) {
      updateSplitFromClientX(e.clientX);
      return;
    }
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2 && pinchStartRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const nextZoom = pinchStartRef.current.zoom * (dist / Math.max(10, pinchStartRef.current.dist));
      setZoomPan(nextZoom, panX, panY);
      return;
    }

    if (pointersRef.current.size === 1 && panStartRef.current) {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      if (Math.hypot(dx, dy) > 8 && longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
      }
      if (zoom > 1.01) {
        setZoomPan(zoom, panStartRef.current.panX + dx, panStartRef.current.panY + dy);
      }
    }
  };

  const handleViewportPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingSplit) {
      setDraggingSplit(false);
    }
    pointersRef.current.delete(e.pointerId);
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    setHoldingOriginal(false);
    if (pointersRef.current.size < 2) pinchStartRef.current = null;
    if (pointersRef.current.size === 0) panStartRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (isCropEditing) return;
    if (e.ctrlKey || Math.abs(e.deltaY) > 0) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const nextZoom = Math.max(1, Math.min(6, zoom * factor));
      if (nextZoom <= 1.01) {
        resetZoomPan();
      } else {
        setZoomPan(nextZoom, panX, panY);
      }
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#08090c]">
      <div
        ref={containerRef}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={handleViewportPointerUp}
        onDoubleClick={() => {
          if (isCropEditing || eyedropperActive) return;
          if (zoom > 1.05) resetZoomPan();
          else setZoomPan(2, 0, 0);
        }}
        onWheel={handleWheel}
        className={`relative flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden bg-[#08090c] touch-none select-none ${
          eyedropperActive ? 'cursor-crosshair' : zoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''
        }`}
        data-testid="grading-viewport"
      >
        {/* Subtle studio checkerboard backdrop */}
        <div
          className="pointer-events-none absolute inset-0 opacity-25"
          style={{
            backgroundImage:
              'radial-gradient(rgba(255,255,255,0.06) 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
        />

        {/* Empty State before user imports a photo or video (zero built-in sample files) */}
        {!hasSource && !isLoadingMedia && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="z-10 mx-4 flex max-w-sm flex-col items-center rounded-2xl border border-white/10 bg-[#12141a]/90 px-6 py-8 text-center shadow-2xl backdrop-blur-md"
            data-testid="empty-import-state"
          >
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-500/20 to-orange-500/10 ring-1 ring-amber-400/30">
              <ImagePlus className="h-7 w-7 text-amber-400" />
            </div>
            <h2 className="text-base font-semibold text-white">导入照片或视频开始调色</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
              选择或拖入本地照片、相机 RAW 或视频素材，使用内置风格参数或外部 AI 调色方案实时 GPU 渲染。
            </p>
            <button
              type="button"
              onClick={onRequestImport}
              className="mt-5 flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-xs font-semibold text-black shadow-lg shadow-amber-500/20 hover:bg-amber-400 active:scale-[0.98]"
              data-testid="btn-empty-import"
            >
              <ImagePlus className="h-4 w-4" />
              <span>选择本地照片 / 视频</span>
            </button>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5 text-[10px] text-zinc-500">
              <span className="rounded-md bg-white/5 px-2 py-0.5 font-mono">JPEG / PNG / WebP / HEIC</span>
              <span className="rounded-md bg-amber-500/10 px-2 py-0.5 font-mono text-amber-300/90">DNG / ProRAW / RAW</span>
              <span className="rounded-md bg-sky-500/10 px-2 py-0.5 font-mono text-sky-300/90">MP4 / MOV / Log / HLG</span>
            </div>
            <div className="mt-3 flex items-center gap-1 text-[11px] text-emerald-400/90">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>纯本地 GPU 运算 · 原片永不上传服务器</span>
            </div>
          </div>
        )}

        {/* Transformed Canvas Wrapper (always mounted so GPU initializes cleanly) */}
        <div
          className={`relative shadow-2xl shadow-black/80 ring-1 ring-white/10 ${hasSource ? '' : 'hidden'}`}
          style={{
            width: displayBox.width,
            height: displayBox.height,
            transform: `translate3d(${panX}px, ${panY}px, 0) scale(${zoom})`,
            transformOrigin: 'center center',
          }}
        >
        <canvas
          key={preferredBackend}
          ref={canvasRef}
          style={{ width: displayBox.width, height: displayBox.height }}
          className="block rounded-[2px]"
          data-testid="grading-canvas"
        />

        {/* Split Compare Overlay (Original vs Active OR Scheme A vs Scheme B) */}
        {!isCropEditing && (compareMode === 'split_original' || compareMode === 'split_ab') && (
          <div className="pointer-events-none absolute inset-0">
            <div
              className="absolute top-0 bottom-0 w-[1.5px] bg-white/90 shadow-[0_0_8px_rgba(0,0,0,0.9)]"
              style={{ left: `${splitPosition * 100}%` }}
            />
            <button
              type="button"
              aria-label="拖动对比分割线"
              onPointerDown={(e) => {
                e.stopPropagation();
                setDraggingSplit(true);
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (!draggingSplit) return;
                e.stopPropagation();
                updateSplitFromClientX(e.clientX);
              }}
              onPointerUp={(e) => {
                e.stopPropagation();
                setDraggingSplit(false);
              }}
              className="pointer-events-auto absolute top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/80 bg-black/75 text-white shadow-lg backdrop-blur cursor-ew-resize"
              style={{ left: `${splitPosition * 100}%` }}
              data-testid="split-handle"
            >
              <SplitSquareHorizontal className="h-4 w-4" />
            </button>

            <span className="absolute top-2.5 left-2.5 rounded-md bg-black/65 px-2 py-0.5 text-[11px] font-medium text-zinc-200 backdrop-blur">
              {compareMode === 'split_ab' ? `方案 B：${compareRec?.name || '对比方案'}` : '原图'}
            </span>
            <span className="absolute top-2.5 right-2.5 rounded-md bg-amber-500/85 px-2 py-0.5 text-[11px] font-semibold text-black backdrop-blur">
              {compareMode === 'split_ab' ? `方案 A：${activeRec?.name || '当前方案'}` : '调色后'}
            </span>
          </div>
        )}

        {/* Interactive Non-Destructive Crop Box Overlay */}
        {isCropEditing && (
          <div className="absolute inset-0">
            {/* Darkened outer crop masks */}
            <div
              className="pointer-events-none absolute top-0 left-0 right-0 bg-black/60"
              style={{ height: `${transform.crop.y * 100}%` }}
            />
            <div
              className="pointer-events-none absolute left-0 right-0 bottom-0 bg-black/60"
              style={{ top: `${(transform.crop.y + transform.crop.height) * 100}%` }}
            />
            <div
              className="pointer-events-none absolute left-0 bg-black/60"
              style={{
                top: `${transform.crop.y * 100}%`,
                height: `${transform.crop.height * 100}%`,
                width: `${transform.crop.x * 100}%`,
              }}
            />
            <div
              className="pointer-events-none absolute right-0 bg-black/60"
              style={{
                top: `${transform.crop.y * 100}%`,
                height: `${transform.crop.height * 100}%`,
                left: `${(transform.crop.x + transform.crop.width) * 100}%`,
              }}
            />

            {/* Active Crop Frame */}
            <div
              onPointerDown={(e) => handleCropPointerDown('move', e)}
              onPointerMove={handleCropPointerMove}
              onPointerUp={handleCropPointerUp}
              className="absolute border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)] cursor-move"
              style={{
                left: `${transform.crop.x * 100}%`,
                top: `${transform.crop.y * 100}%`,
                width: `${transform.crop.width * 100}%`,
                height: `${transform.crop.height * 100}%`,
              }}
              data-testid="crop-frame"
            >
              {/* Rule of thirds */}
              <div className="pointer-events-none absolute inset-y-0 left-1/3 w-px bg-white/35" />
              <div className="pointer-events-none absolute inset-y-0 left-2/3 w-px bg-white/35" />
              <div className="pointer-events-none absolute inset-x-0 top-1/3 h-px bg-white/35" />
              <div className="pointer-events-none absolute inset-x-0 top-2/3 h-px bg-white/35" />

              {/* 4 Corner Handles */}
              {(
                [
                  ['nw', '-top-2 -left-2 cursor-nwse-resize'],
                  ['ne', '-top-2 -right-2 cursor-nesw-resize'],
                  ['sw', '-bottom-2 -left-2 cursor-nesw-resize'],
                  ['se', '-bottom-2 -right-2 cursor-nwse-resize'],
                ] as const
              ).map(([handle, posClass]) => (
                <div
                  key={handle}
                  onPointerDown={(e) => handleCropPointerDown(handle, e)}
                  onPointerMove={handleCropPointerMove}
                  onPointerUp={handleCropPointerUp}
                  className={`absolute h-5 w-5 rounded-full border-2 border-amber-400 bg-black/80 shadow ${posClass}`}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Floating Status Badges (Top Left) */}
      <div className="pointer-events-none absolute top-3 left-3 flex flex-wrap items-center gap-1.5">
        {holdingOriginal && (
          <span className="rounded-full bg-amber-500 px-2.5 py-1 text-xs font-semibold text-black shadow">
            正在查看原图
          </span>
        )}
        {eyedropperActive && (
          <span className="flex items-center gap-1 rounded-full bg-sky-500/90 px-2.5 py-1 text-xs font-semibold text-black shadow">
            <Pipette className="h-3.5 w-3.5" />
            点击画面中的中性灰/白色区域校准白平衡
          </span>
        )}
        {capabilities.backend === 'webgpu' && hasSource && (
          <span className="rounded-full border border-sky-400/30 bg-sky-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-sky-300 backdrop-blur">
            WebGPU
          </span>
        )}
        {videoMedia && (
          <span
            className="flex items-center gap-1 rounded-full border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-sky-200 backdrop-blur"
            data-testid="badge-video-mode"
          >
            <Film className="h-3 w-3" />
            <span>
              {videoMedia.metadata.container.toUpperCase()} · {Math.round(videoMedia.fps)}fps
            </span>
          </span>
        )}
        {adjustments.input_profile !== 'standard' && hasSource && (
          <span
            className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-200 backdrop-blur"
            data-testid="badge-log-idt"
          >
            IDT: {activeLogMeta.shortLabel}
          </span>
        )}
        {effectiveInputSpace === 'display-p3' && media && (
          <span className="rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300 backdrop-blur">
            Display P3
          </span>
        )}
        {effectiveInputSpace === 'adobe-rgb' && media && (
          <span className="rounded-full border border-violet-400/30 bg-violet-500/15 px-2 py-0.5 text-[10px] font-medium text-violet-300 backdrop-blur">
            Adobe RGB
          </span>
        )}
        {softProof !== 'off' && hasSource && (
          <span
            className="rounded-full border border-fuchsia-400/35 bg-fuchsia-500/15 px-2 py-0.5 text-[10px] font-medium text-fuchsia-200 backdrop-blur"
            data-testid="badge-soft-proof"
          >
            软打样: {softProof === 'display-p3' ? 'Display P3' : softProof === 'adobe-rgb' ? 'Adobe RGB' : 'sRGB'}
            {showGamutWarning ? ' · 超色域警告' : ''}
          </span>
        )}
        {media?.metadata.format === 'raw' && (
          <span className="rounded-full border border-amber-400/30 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-200 backdrop-blur">
            RAW (LibRaw WASM)
          </span>
        )}
        {media?.metadata.hasHdrGainMap && (
          <span className="rounded-full border border-amber-400/30 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-200 backdrop-blur">
            HDR 增益图 · SDR 管线
          </span>
        )}
        {contextLost && (
          <span className="flex items-center gap-1 rounded-full bg-red-500/90 px-2.5 py-1 text-xs font-semibold text-white">
            <AlertTriangle className="h-3.5 w-3.5" />
            GPU 上下文恢复中...
          </span>
        )}
      </div>

      {/* Mobile Floating Compact Histogram (hidden on lg desktop because desktop has dedicated inspector histogram) */}
      {showHistogram && hasSource && !isCropEditing && (
        <div className="absolute top-3 right-3 w-40 lg:hidden">
          <HistogramView
            histogram={histogram}
            showClipping={showClipping}
            onToggleClipping={toggleClipping}
            compact
          />
        </div>
      )}

      {/* Floating Bottom-Center Quick Viewport Bar */}
      {hasSource && !isCropEditing && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-white/10 bg-[#12141a]/85 px-2 py-1 shadow-xl backdrop-blur-md"
        >
          <button
            type="button"
            onPointerDown={() => setHoldingOriginal(true)}
            onPointerUp={() => setHoldingOriginal(false)}
            onPointerLeave={() => setHoldingOriginal(false)}
            title="按住查看原图"
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
              holdingOriginal ? 'bg-amber-500 text-black' : 'text-zinc-300 hover:bg-white/10'
            }`}
            data-testid="btn-hold-original"
          >
            <Eye className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">原图</span>
          </button>

          <button
            type="button"
            onClick={() =>
              setCompareMode(compareMode === 'split_original' ? 'none' : 'split_original')
            }
            title="前后滑动分屏对比"
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
              compareMode === 'split_original'
                ? 'bg-amber-500 text-black'
                : 'text-zinc-300 hover:bg-white/10'
            }`}
            data-testid="btn-split-original"
          >
            <SplitSquareHorizontal className="h-3.5 w-3.5" />
            <span>对比</span>
          </button>

          {cgpDocument && cgpDocument.recommendations.length > 1 && (
            <button
              type="button"
              onClick={() => {
                if (compareMode === 'split_ab') {
                  setCompareMode('none');
                } else {
                  const other =
                    cgpDocument.recommendations.find((r) => r.id !== activeRecommendationId) ??
                    cgpDocument.recommendations[0];
                  void useStudioStore.getState().setCompareRecommendation(other.id);
                }
              }}
              title="两套 AI 推荐方案左右互比"
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                compareMode === 'split_ab'
                  ? 'bg-amber-500 text-black'
                  : 'text-zinc-300 hover:bg-white/10'
              }`}
              data-testid="btn-split-ab"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>A/B</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleHistogram}
            title="显示/隐藏直方图"
            className={`flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium transition-colors lg:hidden ${
              showHistogram ? 'bg-amber-500/25 text-amber-300' : 'text-zinc-300 hover:bg-white/10'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
          </button>

          {zoom > 1.02 && (
            <button
              type="button"
              onClick={resetZoomPan}
              title="恢复 100% 适配视口"
              className="flex items-center gap-1 rounded-full bg-white/10 px-2 py-1 font-mono text-[11px] text-amber-300 hover:bg-white/20"
            >
              <ZoomIn className="h-3 w-3" />
              {Math.round(zoom * 100)}%
              <RotateCcw className="h-3 w-3" />
            </button>
          )}
        </div>
      )}

        {/* Loading overlay */}
        {isLoadingMedia && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/75 px-6 text-center backdrop-blur-sm">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-amber-400 border-t-transparent" />
            <p className="mt-3 text-xs text-zinc-200">
              {loadProgressText || '正在本地解码图像与色彩信息...'}
            </p>
          </div>
        )}
      </div>

      {/* Dedicated Non-Overlapping Video Playback & Timeline Control Bar */}
      {videoMedia && (
        <div
          className="flex shrink-0 items-center gap-2 border-t border-white/10 bg-[#0d0f14]/95 px-3 py-2"
          data-testid="video-playback-bar"
        >
          <button
            type="button"
            onClick={toggleVideoPlay}
            title={isPlaying ? '暂停播放' : '播放实时 GPU 调色预览'}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500 text-black hover:bg-amber-400"
            data-testid="btn-video-play"
          >
            {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>

          <div className="hidden items-center rounded-lg border border-white/10 bg-white/[0.03] sm:flex">
            <button
              type="button"
              onClick={() => stepVideoFrame(-1)}
              title="上一帧"
              className="flex h-7 w-7 items-center justify-center text-zinc-300 hover:bg-white/10 hover:text-white"
              data-testid="btn-video-step-prev"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => stepVideoFrame(1)}
              title="下一帧"
              className="flex h-7 w-7 items-center justify-center text-zinc-300 hover:bg-white/10 hover:text-white"
              data-testid="btn-video-step-next"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <span className="shrink-0 font-mono text-[10px] tabular-nums text-amber-300">
            {formatTimecode(videoTime)}
          </span>

          <input
            type="range"
            min={0}
            max={Math.max(0.05, videoMedia.durationSec)}
            step={1 / Math.max(1, videoMedia.fps || 30)}
            value={Math.min(videoMedia.durationSec, videoTime)}
            onChange={(e) => {
              const t = Number(e.target.value);
              videoMedia.videoElement.currentTime = t;
              setVideoTime(t);
            }}
            className="studio-slider h-5 min-w-0 flex-1"
            data-testid="video-scrubber"
            aria-label="视频进度条"
          />

          <span className="shrink-0 font-mono text-[10px] tabular-nums text-zinc-400">
            {formatTimecode(videoMedia.durationSec)}
          </span>

          <button
            type="button"
            onClick={toggleVideoMute}
            title={isMuted ? '取消静音' : '静音'}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10 hover:text-white"
            data-testid="btn-video-mute"
          >
            {isMuted ? <VolumeX className="h-3.5 w-3.5 text-zinc-500" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => setActiveModal('ai')}
            className="hidden shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-amber-400/35 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25 sm:flex"
            data-testid="btn-video-ai-keyframes"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>抽帧 AI</span>
          </button>
        </div>
      )}
    </div>
  );
};
