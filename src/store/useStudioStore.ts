import { create } from 'zustand';
import {
  AspectRatioPreset,
  CgpDocument,
  CgpParseWarning,
  ColorAdjustments,
  ColorWheelValue,
  CurveChannelKey,
  CurvePoint,
  DetailsAdjustments,
  GradingAdjustments,
  HslBandAdjustment,
  HslColorKey,
  LightAdjustments,
  LutInputSpace,
  TransformAdjustments,
} from '../core/cgp/types';
import {
  cloneAdjustments,
  cloneTransform,
  createDefaultAdjustments,
  createDefaultCurve,
  createDefaultTransform,
} from '../core/cgp/defaults';
import { parseCgpText } from '../core/cgp/parser';
import { BUILT_IN_STYLE_PRESETS } from '../core/cgp/presets';
import { decodeRecipeFromHash } from '../core/cgp/shareCodec';
import { ParsedCubeLut } from '../core/color/cubeLut';
import { computeTransformedDimensions, fitCropToAspectRatio } from '../core/color/colorMath';
import {
  CompareMode,
  EngineCapabilities,
  HistogramData,
  PreferredRenderBackend,
  SoftProofMode,
  WorkingColorSpace,
} from '../core/engine/RenderBackend';
import { probeEngineCapabilities } from '../core/engine/webgl2/WebGL2Backend';
import { DecodedMedia, decodeImageFile, releaseDecodedMedia } from '../core/media/decoder';
import {
  clearActiveDraft,
  clearAllLocalStorageData,
  deleteLocalPreset,
  deleteProject,
  listLocalPresets,
  listProjects,
  loadActiveDraft,
  LocalPresetRecord,
  saveActiveDraft,
  SavedProjectRecord,
  saveLocalPreset,
  saveProject,
} from '../core/storage/studioDb';
import { lutRegistry } from './lutRegistry';

export type EditorTab =
  | 'ai'
  | 'light'
  | 'color'
  | 'hsl'
  | 'curves'
  | 'wheels'
  | 'details'
  | 'lut'
  | 'crop';

export type StudioModal = 'none' | 'ai' | 'export' | 'projects' | 'diagnostics';

export interface HistoryEntry {
  id: string;
  label: string;
  timestamp: number;
  adjustments: GradingAdjustments;
  transform: TransformAdjustments;
}

export interface ToastMessage {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  message: string;
}

const MAX_HISTORY = 60;
let draftTimer: ReturnType<typeof setTimeout> | null = null;

function makeHistoryEntry(
  label: string,
  adjustments: GradingAdjustments,
  transform: TransformAdjustments,
): HistoryEntry {
  return {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    label,
    timestamp: Date.now(),
    adjustments: cloneAdjustments(adjustments),
    transform: cloneTransform(transform),
  };
}

export interface StudioState {
  // Runtime & Media
  capabilities: EngineCapabilities;
  preferredBackend: PreferredRenderBackend;
  backendFallbackReason: string | null;
  media: DecodedMedia | null;
  isLoadingMedia: boolean;
  loadProgressText: string | null;
  loadError: string | null;
  contextLost: boolean;
  restoredFromDraft: boolean;

  // Color Management & Soft Proofing (Phase 2)
  inputColorSpaceOverride: WorkingColorSpace | null;
  softProof: SoftProofMode;
  showGamutWarning: boolean;

  // Grading & Geometry
  adjustments: GradingAdjustments;
  transform: TransformAdjustments;
  activeLut: ParsedCubeLut | null;
  compareLut: ParsedCubeLut | null;
  lutCatalogVersion: number;

  // AI Recommendations, Built-in Style Presets & Comparison
  cgpDocument: CgpDocument | null;
  activeRecommendationId: string | null;
  activeBuiltInPresetId: string | null;
  compareRecommendationId: string | null;
  compareMode: CompareMode;
  splitPosition: number;
  recommendationThumbs: Record<string, string>;
  parseWarnings: CgpParseWarning[];

  // Tools & Viewport
  activeTab: EditorTab;
  activeModal: StudioModal;
  showHistogram: boolean;
  showClipping: boolean;
  histogram: HistogramData | null;
  eyedropperActive: boolean;
  isInteracting: boolean;
  zoom: number;
  panX: number;
  panY: number;

  // History
  history: HistoryEntry[];
  historyIndex: number;

  // Local Presets & Projects
  localPresets: LocalPresetRecord[];
  savedProjects: SavedProjectRecord[];

  // Toasts
  toasts: ToastMessage[];

  // Actions
  bootstrap: () => Promise<void>;
  importFile: (file: File) => Promise<void>;

  // Grading mutations (live + commitHistory)
  setMasterStrength: (val: number) => void;
  setLightParam: <K extends keyof LightAdjustments>(key: K, val: LightAdjustments[K]) => void;
  setColorParam: <K extends keyof ColorAdjustments>(key: K, val: ColorAdjustments[K]) => void;
  setHslParam: (band: HslColorKey, field: keyof HslBandAdjustment, val: number) => void;
  resetHslBand: (band: HslColorKey) => void;
  setCurvePoints: (channel: CurveChannelKey, points: CurvePoint[]) => void;
  resetCurveChannel: (channel: CurveChannelKey) => void;
  setColorWheel: (
    zone: 'shadows' | 'midtones' | 'highlights' | 'global',
    patch: Partial<ColorWheelValue>,
  ) => void;
  setColorWheelMeta: (patch: { blending?: number; balance?: number }) => void;
  setDetailsParam: <K extends keyof DetailsAdjustments>(key: K, val: DetailsAdjustments[K]) => void;
  applyWhiteBalanceSample: (temperature: number, tint: number) => void;

  // LUT actions
  selectLut: (lutId: string | null, strength?: number) => Promise<void>;
  setLutStrength: (strength: number) => void;
  importCustomLutFile: (file: File, inputSpace?: LutInputSpace) => Promise<void>;

  // Non-destructive Transform (Crop / Rotate / Straighten)
  rotate90: (direction: 'cw' | 'ccw') => void;
  toggleFlip: (axis: 'h' | 'v') => void;
  setStraighten: (deg: number) => void;
  setAspectRatio: (preset: AspectRatioPreset) => void;
  setCropRect: (rect: TransformAdjustments['crop']) => void;
  resetTransform: () => void;

  // AI Recommendations, Built-in Style Presets & CGP Import
  importCgpText: (rawText: string) => { ok: boolean; error?: string; warningCount: number };
  applyBuiltInStylePreset: (presetId: string) => Promise<void>;
  selectRecommendation: (id: string) => Promise<void>;
  setCompareRecommendation: (id: string | null) => Promise<void>;
  setRecommendationThumb: (id: string, dataUrl: string) => void;
  clearRecommendationThumbs: () => void;

  // Reset & History
  resetAllAdjustments: () => void;
  commitHistory: (label: string) => void;
  undo: () => void;
  redo: () => void;
  jumpToHistory: (index: number) => void;

  // Viewport & UI Controls
  setActiveTab: (tab: EditorTab) => void;
  setActiveModal: (modal: StudioModal) => void;
  setCompareMode: (mode: CompareMode) => void;
  setSplitPosition: (pos: number) => void;
  toggleHistogram: () => void;
  toggleClipping: () => void;
  setHistogram: (hist: HistogramData | null) => void;
  setEyedropperActive: (active: boolean) => void;
  setIsInteracting: (interacting: boolean) => void;
  setZoomPan: (zoom: number, panX: number, panY: number) => void;
  resetZoomPan: () => void;
  setContextLost: (lost: boolean) => void;
  setPreferredBackend: (pref: PreferredRenderBackend) => void;
  setActiveBackendCapabilities: (caps: EngineCapabilities, fallbackReason?: string | null) => void;
  setInputColorSpaceOverride: (cs: WorkingColorSpace | null) => void;
  setSoftProof: (mode: SoftProofMode) => void;
  toggleGamutWarning: () => void;

  // Local Presets & Projects
  refreshStorageLists: () => Promise<void>;
  saveCurrentAsPreset: (name: string) => Promise<void>;
  applyLocalPreset: (preset: LocalPresetRecord) => Promise<void>;
  removeLocalPreset: (id: string) => Promise<void>;
  saveCurrentAsProject: (name: string, thumbDataUrl: string) => Promise<void>;
  openSavedProject: (project: SavedProjectRecord) => Promise<void>;
  removeSavedProject: (id: string) => Promise<void>;
  wipeAllLocalData: () => Promise<void>;

  // Notifications
  pushToast: (type: ToastMessage['type'], message: string) => void;
  dismissToast: (id: string) => void;
}

function scheduleDraftSave(get: () => StudioState): void {
  if (draftTimer) clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    const s = get();
    if (!s.media) return;
    void saveActiveDraft({
      fileName: s.media.metadata.fileName,
      blob: s.media.blob,
      adjustments: cloneAdjustments(s.adjustments),
      transform: cloneTransform(s.transform),
      cgpDocument: s.cgpDocument,
      activeRecommendationId: s.activeRecommendationId,
    }).catch(() => undefined);
  }, 450);
}

export const useStudioStore = create<StudioState>((set, get) => ({
  capabilities: probeEngineCapabilities(),
  preferredBackend: 'auto',
  backendFallbackReason: null,
  media: null,
  isLoadingMedia: false,
  loadProgressText: null,
  loadError: null,
  contextLost: false,
  restoredFromDraft: false,

  inputColorSpaceOverride: null,
  softProof: 'off',
  showGamutWarning: false,

  adjustments: createDefaultAdjustments(),
  transform: createDefaultTransform(),
  activeLut: null,
  compareLut: null,
  lutCatalogVersion: 0,

  cgpDocument: null,
  activeRecommendationId: null,
  activeBuiltInPresetId: null,
  compareRecommendationId: null,
  compareMode: 'none',
  splitPosition: 0.5,
  recommendationThumbs: {},
  parseWarnings: [],

  activeTab: 'ai',
  activeModal: 'none',
  showHistogram: typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  showClipping: false,
  histogram: null,
  eyedropperActive: false,
  isInteracting: false,
  zoom: 1,
  panX: 0,
  panY: 0,

  history: [makeHistoryEntry('初始状态', createDefaultAdjustments(), createDefaultTransform())],
  historyIndex: 0,

  localPresets: [],
  savedProjects: [],
  toasts: [],

  bootstrap: async () => {
    await get().refreshStorageLists();

    // Check URL Hash shared recipe (#cgp=...)
    const shared =
      typeof window !== 'undefined' && window.location.hash
        ? decodeRecipeFromHash(window.location.hash)
        : null;

    // Restore active user photo draft if present (iOS Safari background reload recovery)
    const draft = await loadActiveDraft();
    if (draft && draft.blob) {
      try {
        set({ isLoadingMedia: true, loadProgressText: '正在恢复上次编辑草稿...', loadError: null });
        const decoded = await decodeImageFile(
          draft.blob,
          draft.fileName,
          get().capabilities.recommendedProxyMaxEdge,
          (stage) => set({ loadProgressText: stage }),
        );
        const restoredAdj = shared ? shared.adjustments : cloneAdjustments(draft.adjustments);
        const restoredTransform = cloneTransform(draft.transform);
        const lut = restoredAdj.lut ? await lutRegistry.ensureLoaded(restoredAdj.lut.id) : null;

        set({
          media: decoded,
          isLoadingMedia: false,
          loadProgressText: null,
          adjustments: restoredAdj,
          transform: restoredTransform,
          activeLut: lut,
          cgpDocument: draft.cgpDocument,
          activeRecommendationId: shared ? null : draft.activeRecommendationId,
          activeBuiltInPresetId: null,
          inputColorSpaceOverride: null,
          recommendationThumbs: {},
          restoredFromDraft: true,
          history: [makeHistoryEntry('恢复上次编辑', restoredAdj, restoredTransform)],
          historyIndex: 0,
        });

        if (shared) {
          get().pushToast('success', `已导入分享配方：${shared.name || '自定义配方'}`);
        } else {
          get().pushToast('info', `已自动恢复上次未完成的照片：${draft.fileName}`);
        }
        return;
      } catch {
        set({ isLoadingMedia: false, loadProgressText: null });
      }
    }

    // Fresh launch: stay in clean empty state (zero built-in images)
    if (shared) {
      const lut = shared.adjustments.lut
        ? await lutRegistry.ensureLoaded(shared.adjustments.lut.id)
        : null;
      set({
        adjustments: cloneAdjustments(shared.adjustments),
        activeLut: lut,
      });
      get().commitHistory(`分享配方：${shared.name || '自定义'}`);
      get().pushToast('info', `已载入链接中的调色配方「${shared.name || '自定义配方'}」，请导入照片查看效果`);
    }
  },

  importFile: async (file: File) => {
    set({ isLoadingMedia: true, loadProgressText: `正在读取 ${file.name}...`, loadError: null });
    try {
      const decoded = await decodeImageFile(
        file,
        file.name,
        get().capabilities.recommendedProxyMaxEdge,
        (stage) => set({ loadProgressText: stage }),
      );
      const prev = get().media;
      const hadNoMedia = !prev;
      const nextAdj = hadNoMedia ? cloneAdjustments(get().adjustments) : createDefaultAdjustments();
      const nextLut = hadNoMedia ? get().activeLut : null;
      const nextPresetId = hadNoMedia ? get().activeBuiltInPresetId : null;
      const freshTransform = createDefaultTransform();

      set({
        media: decoded,
        isLoadingMedia: false,
        loadProgressText: null,
        loadError: null,
        adjustments: nextAdj,
        transform: freshTransform,
        activeLut: nextLut,
        compareLut: null,
        cgpDocument: null,
        activeRecommendationId: null,
        activeBuiltInPresetId: nextPresetId,
        compareRecommendationId: null,
        compareMode: 'none',
        inputColorSpaceOverride: null,
        recommendationThumbs: {},
        parseWarnings: [],
        zoom: 1,
        panX: 0,
        panY: 0,
        eyedropperActive: false,
        restoredFromDraft: false,
        history: [makeHistoryEntry(`导入 ${file.name}`, nextAdj, freshTransform)],
        historyIndex: 0,
      });

      releaseDecodedMedia(prev);
      scheduleDraftSave(get);
      const decodeBadge =
        decoded.decodePath === 'libraw-wasm'
          ? ' · LibRaw WASM 真实去马赛克'
          : decoded.decodePath === 'libheif-wasm'
            ? ' · libheif WASM'
            : '';
      get().pushToast(
        'success',
        `已加载 ${file.name}（${decoded.originalWidth}×${decoded.originalHeight} · ${decoded.metadata.colorSpace.toUpperCase()}${decodeBadge}）`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : '导入照片失败';
      set({ isLoadingMedia: false, loadProgressText: null, loadError: message });
      get().pushToast('error', message);
    }
  },

  setMasterStrength: (val) => {
    set((s) => ({
      adjustments: { ...s.adjustments, master_strength: Math.min(100, Math.max(0, val)) },
    }));
    scheduleDraftSave(get);
  },

  setLightParam: (key, val) => {
    set((s) => ({
      adjustments: {
        ...s.adjustments,
        light: { ...s.adjustments.light, [key]: val },
      },
    }));
    scheduleDraftSave(get);
  },

  setColorParam: (key, val) => {
    set((s) => ({
      adjustments: {
        ...s.adjustments,
        color: { ...s.adjustments.color, [key]: val },
      },
    }));
    scheduleDraftSave(get);
  },

  setHslParam: (band, field, val) => {
    set((s) => ({
      adjustments: {
        ...s.adjustments,
        hsl: {
          ...s.adjustments.hsl,
          [band]: { ...s.adjustments.hsl[band], [field]: val },
        },
      },
    }));
    scheduleDraftSave(get);
  },

  resetHslBand: (band) => {
    set((s) => ({
      adjustments: {
        ...s.adjustments,
        hsl: {
          ...s.adjustments.hsl,
          [band]: { hue: 0, saturation: 0, lightness: 0 },
        },
      },
    }));
    get().commitHistory(`重置 HSL (${band})`);
    scheduleDraftSave(get);
  },

  setCurvePoints: (channel, points) => {
    set((s) => ({
      adjustments: {
        ...s.adjustments,
        curves: { ...s.adjustments.curves, [channel]: points },
      },
    }));
    scheduleDraftSave(get);
  },

  resetCurveChannel: (channel) => {
    set((s) => ({
      adjustments: {
        ...s.adjustments,
        curves: { ...s.adjustments.curves, [channel]: createDefaultCurve() },
      },
    }));
    get().commitHistory(`重置 ${channel.toUpperCase()} 曲线`);
    scheduleDraftSave(get);
  },

  setColorWheel: (zone, patch) => {
    set((s) => ({
      adjustments: {
        ...s.adjustments,
        color_wheels: {
          ...s.adjustments.color_wheels,
          [zone]: { ...s.adjustments.color_wheels[zone], ...patch },
        },
      },
    }));
    scheduleDraftSave(get);
  },

  setColorWheelMeta: (patch) => {
    set((s) => ({
      adjustments: {
        ...s.adjustments,
        color_wheels: { ...s.adjustments.color_wheels, ...patch },
      },
    }));
    scheduleDraftSave(get);
  },

  setDetailsParam: (key, val) => {
    set((s) => ({
      adjustments: {
        ...s.adjustments,
        details: { ...s.adjustments.details, [key]: val },
      },
    }));
    scheduleDraftSave(get);
  },

  applyWhiteBalanceSample: (temperature, tint) => {
    set((s) => ({
      eyedropperActive: false,
      adjustments: {
        ...s.adjustments,
        color: { ...s.adjustments.color, temperature, tint },
      },
    }));
    get().commitHistory('白平衡吸管校准');
    get().pushToast('success', `白平衡已校准：色温 ${temperature > 0 ? '+' : ''}${temperature}，色调 ${tint > 0 ? '+' : ''}${tint}`);
    scheduleDraftSave(get);
  },

  selectLut: async (lutId, strength = 100) => {
    // Clicking the currently active LUT again toggles it off
    if (!lutId || get().adjustments.lut?.id === lutId) {
      set((s) => ({
        activeLut: null,
        adjustments: { ...s.adjustments, lut: null },
      }));
      get().commitHistory('移除 3D LUT');
      scheduleDraftSave(get);
      return;
    }

    const loaded = await lutRegistry.ensureLoaded(lutId);
    if (!loaded) {
      get().pushToast('error', `无法加载 LUT：${lutId}`);
      return;
    }
    set((s) => ({
      activeLut: loaded,
      lutCatalogVersion: s.lutCatalogVersion + 1,
      adjustments: {
        ...s.adjustments,
        lut: {
          id: loaded.id,
          name: loaded.name,
          strength,
          input_space: loaded.inputSpace,
        },
      },
    }));
    get().commitHistory(`应用 LUT：${loaded.name}`);
    scheduleDraftSave(get);
  },

  setLutStrength: (strength) => {
    set((s) => {
      if (!s.adjustments.lut) return s;
      return {
        adjustments: {
          ...s.adjustments,
          lut: { ...s.adjustments.lut, strength: Math.min(100, Math.max(0, strength)) },
        },
      };
    });
    scheduleDraftSave(get);
  },

  importCustomLutFile: async (file, inputSpace = 'srgb') => {
    try {
      const parsed = await lutRegistry.importCubeFile(file, inputSpace);
      set((s) => ({
        activeLut: parsed,
        lutCatalogVersion: s.lutCatalogVersion + 1,
        adjustments: {
          ...s.adjustments,
          lut: {
            id: parsed.id,
            name: parsed.name,
            strength: 100,
            input_space: parsed.inputSpace,
          },
        },
      }));
      get().commitHistory(`导入 3D LUT：${parsed.name}`);
      get().pushToast('success', `已导入 ${parsed.size}³ 3D LUT：${parsed.name}`);
      scheduleDraftSave(get);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '.cube 解析失败';
      get().pushToast('error', msg);
    }
  },

  rotate90: (direction) => {
    set((s) => {
      const delta = direction === 'cw' ? 90 : 270;
      const nextDeg = ((s.transform.rotate_deg + delta) % 360) as 0 | 90 | 180 | 270;
      return {
        transform: {
          ...s.transform,
          rotate_deg: nextDeg,
          crop: { x: 0, y: 0, width: 1, height: 1 },
        },
      };
    });
    get().commitHistory(direction === 'cw' ? '顺时针旋转 90°' : '逆时针旋转 90°');
    scheduleDraftSave(get);
  },

  toggleFlip: (axis) => {
    set((s) => ({
      transform: {
        ...s.transform,
        flip_h: axis === 'h' ? !s.transform.flip_h : s.transform.flip_h,
        flip_v: axis === 'v' ? !s.transform.flip_v : s.transform.flip_v,
      },
    }));
    get().commitHistory(axis === 'h' ? '水平翻转' : '垂直翻转');
    scheduleDraftSave(get);
  },

  setStraighten: (deg) => {
    const clamped = Math.max(-45, Math.min(45, Math.round(deg * 10) / 10));
    set((s) => ({
      transform: { ...s.transform, straighten_deg: clamped },
    }));
    scheduleDraftSave(get);
  },

  setAspectRatio: (preset) => {
    const media = get().media;
    const t = get().transform;
    const dims = media
      ? computeTransformedDimensions(media.originalWidth, media.originalHeight, t)
      : { rotatedWidth: 16, rotatedHeight: 9 };
    const crop = fitCropToAspectRatio(dims.rotatedWidth, dims.rotatedHeight, preset);
    set((s) => ({
      transform: { ...s.transform, aspect_ratio: preset, crop },
    }));
    get().commitHistory(`画幅比例：${preset}`);
    scheduleDraftSave(get);
  },

  setCropRect: (rect) => {
    const w = Math.max(0.08, Math.min(1, rect.width));
    const h = Math.max(0.08, Math.min(1, rect.height));
    const x = Math.max(0, Math.min(1 - w, rect.x));
    const y = Math.max(0, Math.min(1 - h, rect.y));
    set((s) => ({
      transform: { ...s.transform, crop: { x, y, width: w, height: h } },
    }));
    scheduleDraftSave(get);
  },

  resetTransform: () => {
    set({ transform: createDefaultTransform() });
    get().commitHistory('重置裁剪与旋转');
    scheduleDraftSave(get);
  },

  importCgpText: (rawText) => {
    const res = parseCgpText(rawText);
    if (!res.ok) {
      return { ok: false, error: `${res.error}：${res.details[0] || ''}`, warningCount: 0 };
    }

    const doc = res.document;
    const primary = doc.recommendations.find((r) => r.recommended) ?? doc.recommendations[0];
    const nextAdj = cloneAdjustments(primary.adjustments);

    set({
      cgpDocument: doc,
      activeRecommendationId: primary.id,
      activeBuiltInPresetId: null,
      compareRecommendationId: doc.recommendations.length > 1 ? doc.recommendations[1].id : null,
      adjustments: nextAdj,
      recommendationThumbs: {},
      parseWarnings: res.warnings,
      activeTab: 'ai',
    });

    // Load referenced LUT if present
    if (nextAdj.lut) {
      void lutRegistry.ensureLoaded(nextAdj.lut.id).then((lut) => {
        if (lut) set({ activeLut: lut });
      });
    } else {
      set({ activeLut: null });
    }

    get().commitHistory(`导入 AI 方案：${primary.name}`);
    scheduleDraftSave(get);
    get().pushToast(
      'success',
      `成功解析 ${doc.recommendations.length} 套 AI 调色方案${res.warnings.length > 0 ? `（自动规范化 ${res.warnings.length} 项）` : ''}`,
    );
    return { ok: true, warningCount: res.warnings.length };
  },

  applyBuiltInStylePreset: async (presetId) => {
    // Clicking the currently active preset again toggles back to the original ungraded photo
    if (get().activeBuiltInPresetId === presetId) {
      set({
        activeBuiltInPresetId: null,
        activeRecommendationId: null,
        adjustments: createDefaultAdjustments(),
        activeLut: null,
      });
      get().commitHistory('取消风格预设（恢复原图）');
      scheduleDraftSave(get);
      return;
    }

    const preset = BUILT_IN_STYLE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;

    const nextAdj = cloneAdjustments(preset.adjustments);
    const lut = nextAdj.lut ? await lutRegistry.ensureLoaded(nextAdj.lut.id) : null;

    set({
      activeBuiltInPresetId: preset.id,
      activeRecommendationId: null,
      adjustments: nextAdj,
      activeLut: lut,
    });
    get().commitHistory(`套用风格预设：${preset.name}`);
    scheduleDraftSave(get);
  },

  selectRecommendation: async (id) => {
    // Clicking the currently active AI recommendation again toggles back to the original photo
    if (get().activeRecommendationId === id) {
      set({
        activeRecommendationId: null,
        activeBuiltInPresetId: null,
        adjustments: createDefaultAdjustments(),
        activeLut: null,
      });
      get().commitHistory('取消 AI 方案（恢复原图）');
      scheduleDraftSave(get);
      return;
    }

    const doc = get().cgpDocument;
    if (!doc) return;
    const rec = doc.recommendations.find((r) => r.id === id);
    if (!rec) return;

    const nextAdj = cloneAdjustments(rec.adjustments);
    const lut = nextAdj.lut ? await lutRegistry.ensureLoaded(nextAdj.lut.id) : null;

    set({
      activeRecommendationId: rec.id,
      activeBuiltInPresetId: null,
      adjustments: nextAdj,
      activeLut: lut,
    });
    get().commitHistory(`切换方案：${rec.name}`);
    scheduleDraftSave(get);
  },

  setCompareRecommendation: async (id) => {
    if (!id) {
      set({ compareRecommendationId: null, compareLut: null, compareMode: 'none' });
      return;
    }
    const doc = get().cgpDocument;
    const rec = doc?.recommendations.find((r) => r.id === id);
    const lut = rec?.adjustments.lut ? await lutRegistry.ensureLoaded(rec.adjustments.lut.id) : null;
    set({
      compareRecommendationId: id,
      compareLut: lut,
      compareMode: 'split_ab',
    });
  },

  setRecommendationThumb: (id, dataUrl) => {
    set((s) => ({
      recommendationThumbs: { ...s.recommendationThumbs, [id]: dataUrl },
    }));
  },

  clearRecommendationThumbs: () => set({ recommendationThumbs: {} }),

  resetAllAdjustments: () => {
    const def = createDefaultAdjustments();
    set({
      adjustments: def,
      activeLut: null,
      activeRecommendationId: null,
      activeBuiltInPresetId: null,
    });
    get().commitHistory('重置全部调色参数');
    scheduleDraftSave(get);
  },

  commitHistory: (label) => {
    set((s) => {
      const entry = makeHistoryEntry(label, s.adjustments, s.transform);
      const sliced = s.history.slice(0, s.historyIndex + 1);
      const next = [...sliced, entry].slice(-MAX_HISTORY);
      return {
        history: next,
        historyIndex: next.length - 1,
      };
    });
  },

  undo: () => {
    const s = get();
    if (s.historyIndex <= 0) return;
    const nextIdx = s.historyIndex - 1;
    const entry = s.history[nextIdx];
    const adj = cloneAdjustments(entry.adjustments);
    set({
      historyIndex: nextIdx,
      adjustments: adj,
      transform: cloneTransform(entry.transform),
      activeLut: adj.lut ? lutRegistry.getLoaded(adj.lut.id) : null,
    });
    scheduleDraftSave(get);
  },

  redo: () => {
    const s = get();
    if (s.historyIndex >= s.history.length - 1) return;
    const nextIdx = s.historyIndex + 1;
    const entry = s.history[nextIdx];
    const adj = cloneAdjustments(entry.adjustments);
    set({
      historyIndex: nextIdx,
      adjustments: adj,
      transform: cloneTransform(entry.transform),
      activeLut: adj.lut ? lutRegistry.getLoaded(adj.lut.id) : null,
    });
    scheduleDraftSave(get);
  },

  jumpToHistory: (index) => {
    const s = get();
    if (index < 0 || index >= s.history.length) return;
    const entry = s.history[index];
    const adj = cloneAdjustments(entry.adjustments);
    set({
      historyIndex: index,
      adjustments: adj,
      transform: cloneTransform(entry.transform),
      activeLut: adj.lut ? lutRegistry.getLoaded(adj.lut.id) : null,
    });
    scheduleDraftSave(get);
  },

  setActiveTab: (tab) => set({ activeTab: tab, eyedropperActive: false }),
  setActiveModal: (modal) => set({ activeModal: modal }),
  setCompareMode: (mode) => set({ compareMode: mode }),
  setSplitPosition: (pos) => set({ splitPosition: Math.min(0.98, Math.max(0.02, pos)) }),
  toggleHistogram: () => set((s) => ({ showHistogram: !s.showHistogram })),
  toggleClipping: () => set((s) => ({ showClipping: !s.showClipping })),
  setHistogram: (hist) => set({ histogram: hist }),
  setEyedropperActive: (active) => set({ eyedropperActive: active }),
  setIsInteracting: (interacting) => set({ isInteracting: interacting }),
  setZoomPan: (zoom, panX, panY) =>
    set({
      zoom: Math.max(1, Math.min(6, zoom)),
      panX,
      panY,
    }),
  resetZoomPan: () => set({ zoom: 1, panX: 0, panY: 0 }),
  setContextLost: (lost) => set({ contextLost: lost }),
  setPreferredBackend: (pref) => {
    set({ preferredBackend: pref, backendFallbackReason: null });
    get().pushToast(
      'info',
      pref === 'webgpu'
        ? '正在切换至 WebGPU 渲染后端...'
        : pref === 'webgl2'
          ? '已切换至 WebGL 2.0 渲染后端'
          : '已切换为自动选择（WebGPU 优先，自动回退 WebGL 2.0）',
    );
  },
  setActiveBackendCapabilities: (caps, fallbackReason = null) =>
    set({ capabilities: caps, backendFallbackReason: fallbackReason }),
  setInputColorSpaceOverride: (cs) => set({ inputColorSpaceOverride: cs }),
  setSoftProof: (mode) =>
    set((s) => ({
      softProof: mode,
      showGamutWarning: mode === 'off' ? false : s.showGamutWarning,
    })),
  toggleGamutWarning: () =>
    set((s) => ({
      showGamutWarning: s.softProof === 'off' ? false : !s.showGamutWarning,
    })),

  refreshStorageLists: async () => {
    const [presets, projects] = await Promise.all([listLocalPresets(), listProjects()]);
    set({ localPresets: presets, savedProjects: projects });
  },

  saveCurrentAsPreset: async (name) => {
    const trimmed = name.trim() || `自定义预设 ${new Date().toLocaleTimeString()}`;
    const record: LocalPresetRecord = {
      id: `preset_${Date.now().toString(36)}`,
      name: trimmed,
      tags: ['本地预设'],
      adjustments: cloneAdjustments(get().adjustments),
      createdAt: Date.now(),
    };
    await saveLocalPreset(record);
    await get().refreshStorageLists();
    get().pushToast('success', `已保存本地预设：${trimmed}`);
  },

  applyLocalPreset: async (preset) => {
    const adj = cloneAdjustments(preset.adjustments);
    const lut = adj.lut ? await lutRegistry.ensureLoaded(adj.lut.id) : null;
    set({
      adjustments: adj,
      activeLut: lut,
      activeRecommendationId: null,
    });
    get().commitHistory(`应用预设：${preset.name}`);
    scheduleDraftSave(get);
    get().pushToast('info', `已应用预设：${preset.name}`);
  },

  removeLocalPreset: async (id) => {
    await deleteLocalPreset(id);
    await get().refreshStorageLists();
  },

  saveCurrentAsProject: async (name, thumbDataUrl) => {
    const s = get();
    if (!s.media) return;
    const now = Date.now();
    const record: SavedProjectRecord = {
      id: `proj_${now.toString(36)}`,
      name: name.trim() || s.media.metadata.fileName.replace(/\.[^.]+$/, ''),
      fileName: s.media.metadata.fileName,
      blob: s.media.blob,
      thumbnailDataUrl: thumbDataUrl,
      adjustments: cloneAdjustments(s.adjustments),
      transform: cloneTransform(s.transform),
      cgpDocument: s.cgpDocument,
      activeRecommendationId: s.activeRecommendationId,
      createdAt: now,
      updatedAt: now,
    };
    await saveProject(record);
    await get().refreshStorageLists();
    get().pushToast('success', `项目已保存至本地：${record.name}`);
  },

  openSavedProject: async (project) => {
    if (!project.blob) {
      get().pushToast('error', '该项目缺少原图数据，无法恢复');
      return;
    }
    set({ isLoadingMedia: true, loadProgressText: `正在恢复项目 ${project.name}...`, loadError: null });
    try {
      const decoded = await decodeImageFile(
        project.blob,
        project.fileName,
        get().capabilities.recommendedProxyMaxEdge,
        (stage) => set({ loadProgressText: stage }),
      );
      const prev = get().media;
      const adj = cloneAdjustments(project.adjustments);
      const tr = cloneTransform(project.transform);
      const lut = adj.lut ? await lutRegistry.ensureLoaded(adj.lut.id) : null;

      set({
        media: decoded,
        isLoadingMedia: false,
        loadProgressText: null,
        adjustments: adj,
        transform: tr,
        activeLut: lut,
        cgpDocument: project.cgpDocument,
        activeRecommendationId: project.activeRecommendationId,
        activeBuiltInPresetId: null,
        inputColorSpaceOverride: null,
        recommendationThumbs: {},
        activeModal: 'none',
        history: [makeHistoryEntry(`打开项目：${project.name}`, adj, tr)],
        historyIndex: 0,
      });
      releaseDecodedMedia(prev);
      scheduleDraftSave(get);
      get().pushToast('success', `已恢复项目：${project.name}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '恢复项目失败';
      set({ isLoadingMedia: false, loadProgressText: null, loadError: msg });
      get().pushToast('error', msg);
    }
  },

  removeSavedProject: async (id) => {
    await deleteProject(id);
    await get().refreshStorageLists();
  },

  wipeAllLocalData: async () => {
    await clearAllLocalStorageData();
    await clearActiveDraft().catch(() => undefined);
    set({ localPresets: [], savedProjects: [] });
    get().pushToast('info', '已清理所有本地项目、预设与草稿缓存。');
  },

  pushToast: (type, message) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, type, message }] }));
    setTimeout(() => {
      get().dismissToast(id);
    }, 4200);
  },

  dismissToast: (id) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },
}));
