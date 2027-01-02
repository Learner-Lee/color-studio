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
  InputColorProfile,
  LightAdjustments,
  LutInputSpace,
  ToneAdjustments,
  TransformAdjustments,
} from '../core/cgp/types';
import {
  cloneAdjustments,
  cloneTransform,
  createDefaultAdjustments,
  createDefaultCurve,
  createDefaultTransform,
  toSparseAdjustments,
} from '../core/cgp/defaults';
import { parseCgpText } from '../core/cgp/parser';
import { BUILT_IN_STYLE_PRESETS } from '../core/cgp/presets';
import { decodeRecipeFromHash } from '../core/cgp/shareCodec';
import { buildAiPrompt } from '../core/prompt/promptEngine';
import {
  AiChatTurn,
  AiConversationMessage,
  AiImageAttachment,
  AiProviderConfig,
  AiProviderId,
  AiRequestPreview,
  AiWorkflowRequestMode,
  QualityAuditReport,
} from '../core/ai/types';
import {
  AI_PROVIDER_CATALOG,
  buildProviderEndpointUrl,
  callByokProvider,
  createDefaultAiProviderConfig,
} from '../core/ai/providers';
import {
  clearEncryptedVault,
  decryptSecretPayload,
  encryptSecretPayload,
  getEncryptedVaultSummary,
  loadEncryptedVault,
  saveEncryptedVault,
} from '../core/ai/keyVault';
import {
  prepareBeforeAfterAiAttachment,
  prepareReferenceAiAttachment,
  prepareSourceAiAttachment,
} from '../core/ai/payloadBuilder';
import {
  auditGradingQuality,
  autoFixGradingQuality,
  buildQualityCorrectionPrompt,
  computeQuickHistogramForAdjustments,
} from '../core/ai/qualityInspector';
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
import { DecodedVideoMedia, decodeVideoFile, releaseDecodedVideo } from '../core/media/videoDecoder';
import { isVideoFile } from '../core/media/videoMetadata';
import { probeVideoCapabilities, VideoRuntimeCapabilities } from '../core/media/videoCapabilities';
import {
  captureManualKeyframe,
  ExtractedKeyframe,
  extractVideoKeyframes,
} from '../core/media/videoKeyframes';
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

export type StudioModal = 'none' | 'ai' | 'export' | 'projects' | 'diagnostics' | 'batch';
export type AiModalTab = 'prompt' | 'import' | 'byok' | 'export_json';

export interface ByokPrepareOptions {
  mode: AiWorkflowRequestMode;
  styleRequest?: string;
  refineRequest?: string;
  includeBeforeAfter?: boolean;
  crossShotConsistency?: boolean;
}

export interface BatchPhotoItem {
  id: string;
  file: File;
  fileName: string;
  fileSize: number;
  thumbUrl: string | null;
  thumbIsObjectUrl: boolean;
  selected: boolean;
  adjustments: GradingAdjustments;
  transform: TransformAdjustments;
  activeBuiltInPresetId: string | null;
  activeRecommendationId: string | null;
  syncedLookLabel?: string;
}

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
let activeByokAbortController: AbortController | null = null;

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
  videoCapabilities: VideoRuntimeCapabilities;
  preferredBackend: PreferredRenderBackend;
  backendFallbackReason: string | null;
  media: DecodedMedia | null;
  videoMedia: DecodedVideoMedia | null;
  videoKeyframes: ExtractedKeyframe[];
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
  aiModalInitialTab: AiModalTab;
  showHistogram: boolean;

  // Phase 4: Optional BYOK AI Automation, Encrypted Vault, Chat & Quality Audit
  aiProviderConfig: AiProviderConfig;
  aiProviderSecretsMap: {
    keys: Partial<Record<AiProviderId, string>>;
    baseUrls: Partial<Record<AiProviderId, string>>;
    models: Partial<Record<AiProviderId, string>>;
  };
  hasEncryptedAiVault: boolean;
  aiVaultLocked: boolean;
  aiAutoAuditEnabled: boolean;
  aiAutoFixOnSevere: boolean;
  aiRequestPending: boolean;
  aiRequestStage: string | null;
  aiPendingPreview: AiRequestPreview | null;
  aiChatHistory: AiChatTurn[];
  aiReferenceAttachment: AiImageAttachment | null;
  activeQualityAudit: QualityAuditReport | null;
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

  // Multi-Photo Batch Queue (Phase 2)
  batchItems: BatchPhotoItem[];
  activeBatchItemId: string | null;

  // Toasts
  toasts: ToastMessage[];

  // Actions
  bootstrap: () => Promise<void>;
  importFile: (file: File) => Promise<void>;
  importVideoFile: (file: File) => Promise<void>;
  importFiles: (files: File[]) => Promise<void>;
  extractKeyframesForActiveVideo: (count?: number) => Promise<ExtractedKeyframe[]>;
  addCurrentVideoKeyframe: () => void;
  removeVideoKeyframe: (id: string) => void;
  setInputProfile: (profile: InputColorProfile) => void;
  addFilesToBatch: (files: File[]) => Promise<void>;
  selectBatchItem: (id: string) => Promise<void>;
  toggleBatchItemSelected: (id: string) => void;
  setAllBatchSelected: (selected: boolean) => void;
  removeBatchItem: (id: string) => Promise<void>;
  clearBatch: () => void;
  syncCurrentLookToBatch: (options?: { includeTransform?: boolean; onlySelected?: boolean }) => number;

  // Grading mutations (live + commitHistory)
  setMasterStrength: (val: number) => void;
  setLightParam: <K extends keyof LightAdjustments>(key: K, val: LightAdjustments[K]) => void;
  setToneParam: <K extends keyof ToneAdjustments>(key: K, val: ToneAdjustments[K]) => void;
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
  openAiModal: (tab?: AiModalTab) => void;

  // Phase 4: Optional BYOK AI Automation, Vault, Conversational Refinement & Quality Audit
  setAiProvider: (provider: AiProviderId) => void;
  updateAiProviderConfig: (patch: Partial<Omit<AiProviderConfig, 'provider'>>) => void;
  saveAiKeyToEncryptedVault: (passphrase: string) => Promise<boolean>;
  unlockAiKeyFromVault: (passphrase: string) => Promise<boolean>;
  clearAiKeysAndVault: () => void;
  setAiAutoAuditEnabled: (enabled: boolean) => void;
  setAiAutoFixOnSevere: (enabled: boolean) => void;
  setAiReferenceFile: (file: File | null) => Promise<void>;
  prepareByokRequest: (options: ByokPrepareOptions) => Promise<boolean>;
  confirmAndSendByokRequest: () => Promise<boolean>;
  cancelByokRequest: () => void;
  applyChatTurnRecommendation: (turnId: string, recId?: string) => Promise<void>;
  undoChatTurn: (turnId: string) => void;
  clearAiChatHistory: () => void;
  runQualityAuditNow: () => QualityAuditReport;
  applyQualityAutoFix: () => void;
  dismissQualityAudit: () => void;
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

function createLightweightThumbUrl(file: File): { url: string | null; isObjectUrl: boolean } {
  const lower = file.name.toLowerCase();
  const isBrowserNativeImg =
    file.type === 'image/jpeg' ||
    file.type === 'image/png' ||
    file.type === 'image/webp' ||
    /\.(jpe?g|png|webp)$/i.test(lower);
  if (isBrowserNativeImg && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    try {
      return { url: URL.createObjectURL(file), isObjectUrl: true };
    } catch {
      return { url: null, isObjectUrl: false };
    }
  }
  return { url: null, isObjectUrl: false };
}

function createCanvasThumbDataUrl(canvas: HTMLCanvasElement, maxEdge = 160): string | null {
  try {
    const scale = Math.min(1, maxEdge / Math.max(1, canvas.width, canvas.height));
    const w = Math.max(1, Math.round(canvas.width * scale));
    const h = Math.max(1, Math.round(canvas.height * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(canvas, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.72);
  } catch {
    return null;
  }
}

function revokeBatchThumb(item: BatchPhotoItem): void {
  if (item.thumbIsObjectUrl && item.thumbUrl && typeof URL !== 'undefined') {
    try {
      URL.revokeObjectURL(item.thumbUrl);
    } catch {
      // ignore
    }
  }
}

function makeBatchItem(
  file: File,
  adjustments?: GradingAdjustments,
  transform?: TransformAdjustments,
): BatchPhotoItem {
  const thumb = createLightweightThumbUrl(file);
  return {
    id: `batch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    file,
    fileName: file.name,
    fileSize: file.size,
    thumbUrl: thumb.url,
    thumbIsObjectUrl: thumb.isObjectUrl,
    selected: true,
    adjustments: adjustments ? cloneAdjustments(adjustments) : createDefaultAdjustments(),
    transform: transform ? cloneTransform(transform) : createDefaultTransform(),
    activeBuiltInPresetId: null,
    activeRecommendationId: null,
  };
}

function snapshotActiveBatchItem(s: StudioState): BatchPhotoItem[] {
  if (!s.activeBatchItemId || s.batchItems.length === 0) return s.batchItems;
  return s.batchItems.map((item) =>
    item.id === s.activeBatchItemId
      ? {
          ...item,
          adjustments: cloneAdjustments(s.adjustments),
          transform: cloneTransform(s.transform),
          activeBuiltInPresetId: s.activeBuiltInPresetId,
          activeRecommendationId: s.activeRecommendationId,
        }
      : item,
  );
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
  videoCapabilities: probeVideoCapabilities(),
  preferredBackend: 'auto',
  backendFallbackReason: null,
  media: null,
  videoMedia: null,
  videoKeyframes: [],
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
  aiModalInitialTab: 'prompt',
  showHistogram: typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,

  aiProviderConfig: createDefaultAiProviderConfig('gemini'),
  aiProviderSecretsMap: { keys: {}, baseUrls: {}, models: {} },
  hasEncryptedAiVault: getEncryptedVaultSummary().exists,
  aiVaultLocked: getEncryptedVaultSummary().exists,
  aiAutoAuditEnabled: true,
  aiAutoFixOnSevere: false,
  aiRequestPending: false,
  aiRequestStage: null,
  aiPendingPreview: null,
  aiChatHistory: [],
  aiReferenceAttachment: null,
  activeQualityAudit: null,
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
  batchItems: [],
  activeBatchItemId: null,
  toasts: [],

  bootstrap: async () => {
    await get().refreshStorageLists();
    const vaultInfo = getEncryptedVaultSummary();
    if (vaultInfo.exists) {
      const hintProvider = vaultInfo.providerHint ?? 'gemini';
      set((s) => ({
        hasEncryptedAiVault: true,
        aiVaultLocked: !s.aiProviderConfig.apiKey,
        aiProviderConfig:
          s.aiProviderConfig.apiKey
            ? s.aiProviderConfig
            : { ...createDefaultAiProviderConfig(hintProvider), persistMode: 'encrypted' },
      }));
    }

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
    if (isVideoFile(file.name, file.type)) {
      await get().importVideoFile(file);
      return;
    }
    set({ isLoadingMedia: true, loadProgressText: `正在读取 ${file.name}...`, loadError: null });
    try {
      const decoded = await decodeImageFile(
        file,
        file.name,
        get().capabilities.recommendedProxyMaxEdge,
        (stage) => set({ loadProgressText: stage }),
      );
      const prev = get().media;
      const prevVideo = get().videoMedia;
      const hadNoMedia = !prev && !prevVideo;
      const nextAdj = hadNoMedia ? cloneAdjustments(get().adjustments) : createDefaultAdjustments();
      const nextLut = hadNoMedia ? get().activeLut : null;
      const nextPresetId = hadNoMedia ? get().activeBuiltInPresetId : null;
      const freshTransform = createDefaultTransform();

      set({
        media: decoded,
        videoMedia: null,
        videoKeyframes: [],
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
        aiChatHistory: [],
        activeQualityAudit: null,
        zoom: 1,
        panX: 0,
        panY: 0,
        eyedropperActive: false,
        restoredFromDraft: false,
        history: [makeHistoryEntry(`导入 ${file.name}`, nextAdj, freshTransform)],
        historyIndex: 0,
      });

      releaseDecodedMedia(prev);
      releaseDecodedVideo(prevVideo);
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

  importVideoFile: async (file: File) => {
    set({ isLoadingMedia: true, loadProgressText: `正在解析视频 ${file.name}...`, loadError: null });
    try {
      const decoded = await decodeVideoFile(file, (stage) => set({ loadProgressText: stage }));
      const prevPhoto = get().media;
      const prevVideo = get().videoMedia;
      const prevBatch = get().batchItems;
      for (const item of prevBatch) revokeBatchThumb(item);

      const nextAdj = createDefaultAdjustments();
      nextAdj.input_profile = decoded.metadata.detectedProfile;
      const freshTransform = createDefaultTransform();

      set({
        media: null,
        videoMedia: decoded,
        videoKeyframes: [],
        batchItems: [],
        activeBatchItemId: null,
        isLoadingMedia: false,
        loadProgressText: null,
        loadError: null,
        adjustments: nextAdj,
        transform: freshTransform,
        activeLut: null,
        compareLut: null,
        cgpDocument: null,
        activeRecommendationId: null,
        activeBuiltInPresetId: null,
        compareRecommendationId: null,
        compareMode: 'none',
        inputColorSpaceOverride: null,
        recommendationThumbs: {},
        parseWarnings: [],
        aiChatHistory: [],
        activeQualityAudit: null,
        zoom: 1,
        panX: 0,
        panY: 0,
        eyedropperActive: false,
        restoredFromDraft: false,
        history: [makeHistoryEntry(`导入视频 ${file.name}`, nextAdj, freshTransform)],
        historyIndex: 0,
      });

      releaseDecodedMedia(prevPhoto);
      releaseDecodedVideo(prevVideo);
      const profileNote =
        decoded.metadata.detectedProfile !== 'standard'
          ? ` · 已启用 ${decoded.metadata.colorSpaceLabel} IDT`
          : '';
      get().pushToast(
        'success',
        `已加载视频 ${file.name}（${decoded.originalWidth}×${decoded.originalHeight} · ${Math.round(decoded.fps)}fps · ${decoded.durationSec.toFixed(1)}s${profileNote}）`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : '导入视频失败';
      set({ isLoadingMedia: false, loadProgressText: null, loadError: message });
      get().pushToast('error', message);
    }
  },

  extractKeyframesForActiveVideo: async (count = 4) => {
    const vm = get().videoMedia;
    if (!vm) return [];
    const frames = await extractVideoKeyframes(vm.objectUrl, vm.durationSec, { count });
    set({ videoKeyframes: frames });
    return frames;
  },

  addCurrentVideoKeyframe: () => {
    const vm = get().videoMedia;
    if (!vm) return;
    const kf = captureManualKeyframe(vm.videoElement);
    set((s) => ({
      videoKeyframes: [...s.videoKeyframes, kf].sort((a, b) => a.timestampSec - b.timestampSec).slice(0, 9),
    }));
    get().pushToast('success', `已添加关键帧 ${kf.label}`);
  },

  removeVideoKeyframe: (id: string) => {
    set((s) => ({
      videoKeyframes: s.videoKeyframes.filter((k) => k.id !== id),
    }));
  },

  setInputProfile: (profile: InputColorProfile) => {
    set((s) => ({
      adjustments: { ...s.adjustments, input_profile: profile },
    }));
    get().commitHistory(`输入色彩配置：${profile}`);
    scheduleDraftSave(get);
  },

  importFiles: async (files: File[]) => {
    if (!files || files.length === 0) return;
    if (files.length === 1) {
      // Single file import routes video to importVideoFile and photo to single-photo mode
      const prevItems = get().batchItems;
      for (const item of prevItems) revokeBatchThumb(item);
      set({ batchItems: [], activeBatchItemId: null });
      await get().importFile(files[0]);
      return;
    }

    // If any video file was selected alongside others, prioritize opening the video directly or filter photo batch
    const photoFiles = files.filter((f) => !isVideoFile(f.name, f.type));
    if (photoFiles.length === 0) {
      await get().importVideoFile(files[0]);
      return;
    }

    // Multiple photos: create a fresh batch queue and open the first photo
    const prevItems = get().batchItems;
    for (const item of prevItems) revokeBatchThumb(item);
    releaseDecodedVideo(get().videoMedia);

    const hadNoMedia = !get().media && !get().videoMedia;
    const baseAdj = hadNoMedia ? cloneAdjustments(get().adjustments) : createDefaultAdjustments();
    const items = photoFiles.map((file, idx) =>
      makeBatchItem(file, idx === 0 ? baseAdj : createDefaultAdjustments()),
    );
    set({ batchItems: items, activeBatchItemId: null, videoMedia: null, videoKeyframes: [] });
    await get().selectBatchItem(items[0].id);
    get().pushToast(
      'success',
      `已导入 ${items.length} 张照片进入批量队列，调整好一张后可一键同步参数并批量导出`,
    );
  },

  addFilesToBatch: async (files: File[]) => {
    if (!files || files.length === 0) return;
    const state = get();
    let currentItems = snapshotActiveBatchItem(state);
    let currentActiveId = state.activeBatchItemId;

    // Promote currently open single photo into batch queue first so user doesn't lose edits
    if (currentItems.length === 0 && state.media) {
      const existingFile =
        state.media.blob instanceof File
          ? state.media.blob
          : new File([state.media.blob], state.media.metadata.fileName, {
              type: state.media.metadata.mimeType || 'image/jpeg',
            });
      const promoted = makeBatchItem(existingFile, state.adjustments, state.transform);
      promoted.activeBuiltInPresetId = state.activeBuiltInPresetId;
      promoted.activeRecommendationId = state.activeRecommendationId;
      if (!promoted.thumbUrl) {
        promoted.thumbUrl = createCanvasThumbDataUrl(state.media.proxyCanvas);
        promoted.thumbIsObjectUrl = false;
      }
      currentItems = [promoted];
      currentActiveId = promoted.id;
    }

    const added = files.map((f) => makeBatchItem(f));
    const merged = [...currentItems, ...added];
    set({ batchItems: merged, activeBatchItemId: currentActiveId });

    if (!currentActiveId && added.length > 0) {
      await get().selectBatchItem(added[0].id);
    }
    get().pushToast('success', `已添加 ${added.length} 张照片至批量队列（共 ${merged.length} 张）`);
  },

  selectBatchItem: async (id: string) => {
    const state = get();
    const target = state.batchItems.find((b) => b.id === id);
    if (!target) return;

    // Save current active item's adjustments/transform before switching
    const updatedList = snapshotActiveBatchItem(state);
    set({
      batchItems: updatedList,
      isLoadingMedia: true,
      loadProgressText: `正在切换至 ${target.fileName}...`,
      loadError: null,
    });

    try {
      const decoded = await decodeImageFile(
        target.file,
        target.fileName,
        get().capabilities.recommendedProxyMaxEdge,
        (stage) => set({ loadProgressText: stage }),
      );
      const prev = get().media;
      const targetItem = get().batchItems.find((b) => b.id === id) ?? target;
      const nextAdj = cloneAdjustments(targetItem.adjustments);
      const nextTr = cloneTransform(targetItem.transform);
      const lut = nextAdj.lut ? await lutRegistry.ensureLoaded(nextAdj.lut.id) : null;

      // Populate thumbnail for RAW/HEIC items once decoded
      const thumbDataUrl = targetItem.thumbUrl
        ? targetItem.thumbUrl
        : createCanvasThumbDataUrl(decoded.proxyCanvas);

      set((s) => ({
        media: decoded,
        isLoadingMedia: false,
        loadProgressText: null,
        loadError: null,
        activeBatchItemId: id,
        batchItems: s.batchItems.map((b) =>
          b.id === id && !b.thumbUrl && thumbDataUrl
            ? { ...b, thumbUrl: thumbDataUrl, thumbIsObjectUrl: false }
            : b,
        ),
        adjustments: nextAdj,
        transform: nextTr,
        activeLut: lut,
        compareLut: null,
        activeRecommendationId: targetItem.activeRecommendationId,
        activeBuiltInPresetId: targetItem.activeBuiltInPresetId,
        compareRecommendationId: null,
        compareMode: 'none',
        inputColorSpaceOverride: null,
        recommendationThumbs: {},
        zoom: 1,
        panX: 0,
        panY: 0,
        eyedropperActive: false,
        history: [makeHistoryEntry(`切换至 ${target.fileName}`, nextAdj, nextTr)],
        historyIndex: 0,
      }));

      releaseDecodedMedia(prev);
      scheduleDraftSave(get);
    } catch (err) {
      const message = err instanceof Error ? err.message : `解码 ${target.fileName} 失败`;
      set({ isLoadingMedia: false, loadProgressText: null, loadError: message });
      get().pushToast('error', message);
    }
  },

  toggleBatchItemSelected: (id) => {
    set((s) => ({
      batchItems: s.batchItems.map((b) => (b.id === id ? { ...b, selected: !b.selected } : b)),
    }));
  },

  setAllBatchSelected: (selected) => {
    set((s) => ({
      batchItems: s.batchItems.map((b) => ({ ...b, selected })),
    }));
  },

  removeBatchItem: async (id) => {
    const s = get();
    const target = s.batchItems.find((b) => b.id === id);
    if (!target) return;
    revokeBatchThumb(target);

    const remaining = s.batchItems.filter((b) => b.id !== id);
    const wasActive = s.activeBatchItemId === id;
    set({
      batchItems: remaining,
      activeBatchItemId: wasActive ? null : s.activeBatchItemId,
    });

    if (wasActive && remaining.length > 0) {
      await get().selectBatchItem(remaining[0].id);
    }
  },

  clearBatch: () => {
    const items = get().batchItems;
    for (const item of items) revokeBatchThumb(item);
    set({ batchItems: [], activeBatchItemId: null });
    get().pushToast('info', '已退出批量模式（当前照片与编辑已保留）');
  },

  syncCurrentLookToBatch: (options = {}) => {
    const s = get();
    const { includeTransform = false, onlySelected = true } = options;
    if (s.batchItems.length === 0) return 0;

    const activePreset = s.activeBuiltInPresetId
      ? BUILT_IN_STYLE_PRESETS.find((p) => p.id === s.activeBuiltInPresetId)?.name
      : undefined;
    const activeRec = s.activeRecommendationId
      ? s.cgpDocument?.recommendations.find((r) => r.id === s.activeRecommendationId)?.name
      : undefined;
    const lookLabel = activePreset || activeRec || '当前调色方案';

    let count = 0;
    const updated = s.batchItems.map((item) => {
      const shouldSync = item.id === s.activeBatchItemId || !onlySelected || item.selected;
      if (!shouldSync) return item;
      count++;
      return {
        ...item,
        adjustments: cloneAdjustments(s.adjustments),
        transform: includeTransform ? cloneTransform(s.transform) : item.transform,
        activeBuiltInPresetId: s.activeBuiltInPresetId,
        activeRecommendationId: s.activeRecommendationId,
        syncedLookLabel: lookLabel,
      };
    });

    set({ batchItems: updated });
    get().pushToast('success', `已将「${lookLabel}」同步应用到 ${count} 张照片`);
    return count;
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

  setToneParam: (key, val) => {
    set((s) => ({
      adjustments: {
        ...s.adjustments,
        tone: { ...s.adjustments.tone, [key]: val },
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
    if (get().aiAutoAuditEnabled) {
      get().runQualityAuditNow();
    }
    get().pushToast(
      'success',
      `成功解析 ${doc.recommendations.length} 套 AI 调色方案${res.warnings.length > 0 ? `（自动规范化 ${res.warnings.length} 项）` : ''}`,
    );
    return { ok: true, warningCount: res.warnings.length };
  },

  applyBuiltInStylePreset: async (presetId) => {
    const preservedProfile = get().adjustments.input_profile;
    // Clicking the currently active preset again toggles back to the original ungraded state
    if (get().activeBuiltInPresetId === presetId) {
      const base = createDefaultAdjustments();
      if (get().videoMedia && preservedProfile !== 'standard') {
        base.input_profile = preservedProfile;
      }
      set({
        activeBuiltInPresetId: null,
        activeRecommendationId: null,
        adjustments: base,
        activeLut: null,
      });
      get().commitHistory('取消风格预设（恢复原图）');
      scheduleDraftSave(get);
      return;
    }

    const preset = BUILT_IN_STYLE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;

    const nextAdj = cloneAdjustments(preset.adjustments);
    if (nextAdj.input_profile === 'standard' && preservedProfile !== 'standard') {
      nextAdj.input_profile = preservedProfile;
    }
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
        activeQualityAudit: null,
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
    if (get().aiAutoAuditEnabled) {
      get().runQualityAuditNow();
    }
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
      activeQualityAudit: null,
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
  openAiModal: (tab = 'prompt') => set({ activeModal: 'ai', aiModalInitialTab: tab }),

  setAiProvider: (provider) => {
    const s = get();
    const prev = s.aiProviderConfig;
    const nextSecrets = {
      keys: { ...s.aiProviderSecretsMap.keys, [prev.provider]: prev.apiKey },
      baseUrls: { ...s.aiProviderSecretsMap.baseUrls, [prev.provider]: prev.baseUrl },
      models: { ...s.aiProviderSecretsMap.models, [prev.provider]: prev.model },
    };
    const preset = AI_PROVIDER_CATALOG[provider];
    set({
      aiProviderSecretsMap: nextSecrets,
      aiProviderConfig: {
        provider,
        apiKey: nextSecrets.keys[provider] ?? '',
        baseUrl: nextSecrets.baseUrls[provider] ?? preset.defaultBaseUrl,
        model: nextSecrets.models[provider] ?? preset.defaultModel,
        temperature: prev.temperature,
        persistMode: prev.persistMode,
      },
    });
  },

  updateAiProviderConfig: (patch) => {
    set((s) => {
      const next: AiProviderConfig = { ...s.aiProviderConfig, ...patch };
      return {
        aiProviderConfig: next,
        aiProviderSecretsMap: {
          keys: { ...s.aiProviderSecretsMap.keys, [next.provider]: next.apiKey },
          baseUrls: { ...s.aiProviderSecretsMap.baseUrls, [next.provider]: next.baseUrl },
          models: { ...s.aiProviderSecretsMap.models, [next.provider]: next.model },
        },
      };
    });
  },

  saveAiKeyToEncryptedVault: async (passphrase) => {
    const s = get();
    const cfg = s.aiProviderConfig;
    const mergedKeys = { ...s.aiProviderSecretsMap.keys, [cfg.provider]: cfg.apiKey.trim() };
    const mergedUrls = { ...s.aiProviderSecretsMap.baseUrls, [cfg.provider]: cfg.baseUrl.trim() };
    const mergedModels = { ...s.aiProviderSecretsMap.models, [cfg.provider]: cfg.model.trim() };
    const hasAnyKey = Object.values(mergedKeys).some((k) => Boolean(k && k.trim()));
    if (!hasAnyKey) {
      get().pushToast('warning', '请先填入至少一个模型的 API Key 再加密保存');
      return false;
    }

    try {
      const record = await encryptSecretPayload(
        {
          provider: cfg.provider,
          keys: mergedKeys,
          baseUrls: mergedUrls,
          models: mergedModels,
        },
        passphrase,
      );
      saveEncryptedVault(record);
      set({
        aiProviderConfig: { ...cfg, persistMode: 'encrypted' },
        aiProviderSecretsMap: { keys: mergedKeys, baseUrls: mergedUrls, models: mergedModels },
        hasEncryptedAiVault: true,
        aiVaultLocked: false,
      });
      get().pushToast('success', 'API Key 已通过 PBKDF2 + AES-GCM 本地加密保存（绝不明文存储）');
      return true;
    } catch (err) {
      get().pushToast('error', err instanceof Error ? err.message : '本地加密保存失败');
      return false;
    }
  },

  unlockAiKeyFromVault: async (passphrase) => {
    const record = loadEncryptedVault();
    if (!record) {
      set({ hasEncryptedAiVault: false, aiVaultLocked: false });
      get().pushToast('info', '本地没有已保存的加密密钥库');
      return false;
    }
    try {
      const data = await decryptSecretPayload(record, passphrase);
      const activeProvider = data.provider || 'gemini';
      const preset = AI_PROVIDER_CATALOG[activeProvider];
      set({
        aiProviderSecretsMap: {
          keys: data.keys ?? {},
          baseUrls: data.baseUrls ?? {},
          models: data.models ?? {},
        },
        aiProviderConfig: {
          provider: activeProvider,
          apiKey: data.keys?.[activeProvider] ?? '',
          baseUrl: data.baseUrls?.[activeProvider] || preset.defaultBaseUrl,
          model: data.models?.[activeProvider] || preset.defaultModel,
          temperature: get().aiProviderConfig.temperature,
          persistMode: 'encrypted',
        },
        hasEncryptedAiVault: true,
        aiVaultLocked: false,
      });
      get().pushToast('success', `已解锁本地加密密钥库（当前模型：${preset.shortLabel}）`);
      return true;
    } catch (err) {
      get().pushToast('error', err instanceof Error ? err.message : '解锁失败');
      return false;
    }
  },

  clearAiKeysAndVault: () => {
    clearEncryptedVault();
    const currentProvider = get().aiProviderConfig.provider;
    set({
      aiProviderConfig: createDefaultAiProviderConfig(currentProvider),
      aiProviderSecretsMap: { keys: {}, baseUrls: {}, models: {} },
      hasEncryptedAiVault: false,
      aiVaultLocked: false,
      aiPendingPreview: null,
    });
    get().pushToast('info', '已彻底清空内存与本地加密存储中的所有 API Key');
  },

  setAiAutoAuditEnabled: (enabled) => set({ aiAutoAuditEnabled: enabled }),
  setAiAutoFixOnSevere: (enabled) => set({ aiAutoFixOnSevere: enabled }),

  setAiReferenceFile: async (file) => {
    if (!file) {
      set({ aiReferenceAttachment: null });
      return;
    }
    try {
      const att = await prepareReferenceAiAttachment(file, 1024);
      set({ aiReferenceAttachment: att });
      get().pushToast(
        'success',
        `参考图已本地压缩去元数据：${file.name}（${att.width}×${att.height} · ${Math.round(att.byteSize / 1024)} KB）`,
      );
    } catch (err) {
      get().pushToast('error', err instanceof Error ? err.message : '处理参考图失败');
    }
  },

  prepareByokRequest: async (options) => {
    const s = get();
    if (!s.media && !s.videoMedia) {
      get().pushToast('warning', '请先导入一张照片或一段视频');
      return false;
    }
    if (!s.aiProviderConfig.apiKey.trim()) {
      get().pushToast('warning', '请先在 BYOK 配置区填写 API Key 或解锁本地加密密钥库');
      return false;
    }
    if (options.mode === 'reference_match' && !s.aiReferenceAttachment) {
      get().pushToast('warning', '参考图匹配模式需要先选择一张本地风格参考图');
      return false;
    }

    let endpoint: { url: string; host: string };
    try {
      endpoint = buildProviderEndpointUrl(s.aiProviderConfig);
    } catch (err) {
      get().pushToast('error', err instanceof Error ? err.message : 'API Endpoint 配置无效');
      return false;
    }

    set({ aiRequestPending: true, aiRequestStage: '正在本地生成脱敏压缩分析图（剥离 EXIF/GPS）...' });
    try {
      const sourceContext = s.videoMedia
        ? {
            media_type: 'video' as const,
            color_space: s.videoMedia.metadata.colorSpaceLabel,
            width: s.videoMedia.originalWidth,
            height: s.videoMedia.originalHeight,
            duration_sec: s.videoMedia.durationSec,
            fps: s.videoMedia.fps,
            video_codec: s.videoMedia.metadata.videoCodec,
            audio_codec: s.videoMedia.metadata.audioCodec ?? undefined,
            input_profile: s.adjustments.input_profile,
            keyframe_count: s.videoKeyframes.length || 4,
          }
        : s.media
          ? {
              media_type: 'photo' as const,
              color_space: s.media.metadata.colorSpace,
              width: s.media.metadata.width,
              height: s.media.metadata.height,
              camera_make: s.media.metadata.cameraMake,
              camera_model: s.media.metadata.cameraModel,
              has_hdr_gain_map: s.media.metadata.hasHdrGainMap,
            }
          : undefined;

      const attachments: AiImageAttachment[] = [];
      let promptText = '';
      let userInstruction = '';

      if (options.mode === 'quality_autofix') {
        const report = s.activeQualityAudit ?? get().runQualityAuditNow();
        promptText = buildQualityCorrectionPrompt(s.adjustments, report, sourceContext);
        userInstruction = `自动质检纠偏（检出 ${report.issues.length} 项风险）`;
        const ba = await prepareBeforeAfterAiAttachment(
          s.media,
          s.videoMedia,
          s.adjustments,
          s.transform,
          s.activeLut,
        );
        attachments.push(ba);
      } else if (options.mode === 'iterative_refine') {
        const feedback = (options.refineRequest || '整体再柔和通透一点，保持当前风格基调').trim();
        userInstruction = feedback;
        promptText = buildAiPrompt({
          mode: 'iterative_refine',
          refineRequest: feedback,
          currentAdjustments: s.adjustments,
          sourceContext,
          crossShotConsistency: options.crossShotConsistency,
        });
        if (options.includeBeforeAfter !== false) {
          const ba = await prepareBeforeAfterAiAttachment(
            s.media,
            s.videoMedia,
            s.adjustments,
            s.transform,
            s.activeLut,
          );
          attachments.push(ba);
        } else {
          const srcAtt = await prepareSourceAiAttachment(
            s.media,
            s.videoMedia,
            s.videoKeyframes,
            () => get().extractKeyframesForActiveVideo(4),
          );
          attachments.push(srcAtt);
        }
      } else {
        const srcAtt = await prepareSourceAiAttachment(
          s.media,
          s.videoMedia,
          s.videoKeyframes,
          () => get().extractKeyframesForActiveVideo(4),
        );
        attachments.push(srcAtt);

        if (options.mode === 'reference_match' && s.aiReferenceAttachment) {
          attachments.push(s.aiReferenceAttachment);
          userInstruction = options.styleRequest?.trim()
            ? `参考图匹配：${options.styleRequest.trim()}`
            : `参考图自动匹配（${s.aiReferenceAttachment.label}）`;
        } else if (options.mode === 'custom_style') {
          userInstruction = (options.styleRequest || '胶片质感，通透自然').trim();
        } else {
          userInstruction = s.videoMedia ? '视频关键帧智能调色推荐' : 'AI 智能审美分析与调色推荐';
        }

        promptText = buildAiPrompt({
          mode: options.mode,
          styleRequest: options.styleRequest,
          currentAdjustments: s.adjustments,
          sourceContext,
          crossShotConsistency: options.crossShotConsistency,
        });
      }

      // Build multi-turn context (text-only historical summary so we don't re-upload old images)
      const messages: AiConversationMessage[] = [];
      let conversationTurnsIncluded = 0;
      if (options.mode === 'iterative_refine' || options.mode === 'quality_autofix') {
        const priorTurns = s.aiChatHistory.filter((t) => !t.error).slice(-4);
        for (const turn of priorTurns) {
          if (turn.role === 'user') {
            messages.push({ role: 'user', text: `历史需求：${turn.text}` });
            conversationTurnsIncluded++;
          } else if (turn.role === 'assistant') {
            const summaryJson = turn.parsedDocument?.recommendations?.[0]
              ? JSON.stringify(toSparseAdjustments(turn.parsedDocument.recommendations[0].adjustments))
              : '';
            messages.push({
              role: 'assistant',
              text: summaryJson
                ? `上轮已生成方案「${turn.parsedDocument?.recommendations?.[0]?.name ?? ''}」稀疏参数：${summaryJson}`
                : turn.text,
            });
            conversationTurnsIncluded++;
          }
        }
      }
      messages.push({ role: 'user', text: promptText, attachments });

      const textBytes = new TextEncoder().encode(
        messages.map((m) => m.text).join('\n'),
      ).byteLength;
      const imgBytes = attachments.reduce((acc, a) => acc + a.byteSize, 0);

      const preview: AiRequestPreview = {
        id: `req_${Date.now().toString(36)}`,
        mode: options.mode,
        provider: s.aiProviderConfig.provider,
        providerLabel: AI_PROVIDER_CATALOG[s.aiProviderConfig.provider].label,
        model: s.aiProviderConfig.model,
        endpointUrl: endpoint.url,
        endpointHost: endpoint.host,
        promptText,
        userInstruction,
        attachments,
        messages,
        totalBytesEstimate: textBytes + imgBytes,
        conversationTurnsIncluded,
        guarantees: [
          '原始高分辨率照片/原视频文件绝不会离开您的设备',
          '所有发送图像均已通过 Canvas 重编码为轻量化 JPEG，100% 剥离 EXIF、相机序列号与 GPS 经纬度',
          '请求直接由您的浏览器发往上方目标服务商，不经过本项目任何服务器',
        ],
      };

      set({
        aiRequestPending: false,
        aiRequestStage: null,
        aiPendingPreview: preview,
      });
      return true;
    } catch (err) {
      set({ aiRequestPending: false, aiRequestStage: null });
      get().pushToast('error', err instanceof Error ? err.message : '准备 AI 分析负载失败');
      return false;
    }
  },

  confirmAndSendByokRequest: async () => {
    const s = get();
    const preview = s.aiPendingPreview;
    if (!preview) return false;

    if (activeByokAbortController) {
      activeByokAbortController.abort();
    }
    const controller = new AbortController();
    activeByokAbortController = controller;

    const snapshotBefore = cloneAdjustments(s.adjustments);
    const userTurn: AiChatTurn = {
      id: `turn_u_${Date.now().toString(36)}`,
      role: 'user',
      timestamp: Date.now(),
      text: preview.userInstruction,
      mode: preview.mode,
      provider: preview.provider,
      model: preview.model,
      attachedBeforeAfter: preview.attachments.some((a) => a.role === 'before_after_collage'),
      attachedReference: preview.attachments.some((a) => a.role === 'reference_photo'),
    };

    set((state) => ({
      aiRequestPending: true,
      aiRequestStage: `正在直连 ${preview.providerLabel} (${preview.model}) 分析画面...`,
      aiChatHistory: [...state.aiChatHistory, userTurn],
    }));

    try {
      const resp = await callByokProvider(
        get().aiProviderConfig,
        preview.messages,
        controller.signal,
      );

      const parsed = parseCgpText(resp.rawText);
      if (!parsed.ok) {
        const errMsg = `AI 返回内容未通过 CGP 协议校验：${parsed.error}（${parsed.details[0] || ''}）`;
        const errTurn: AiChatTurn = {
          id: `turn_a_${Date.now().toString(36)}`,
          role: 'assistant',
          timestamp: Date.now(),
          text: errMsg,
          mode: preview.mode,
          provider: resp.provider,
          model: resp.model,
          latencyMs: resp.latencyMs,
          error: errMsg,
        };
        set((state) => ({
          aiRequestPending: false,
          aiRequestStage: null,
          aiPendingPreview: null,
          aiChatHistory: [...state.aiChatHistory, errTurn],
        }));
        get().pushToast('error', errMsg);
        return false;
      }

      const doc = parsed.document;
      const primary = doc.recommendations.find((r) => r.recommended) ?? doc.recommendations[0];
      let appliedAdj = cloneAdjustments(primary.adjustments);

      // Preserve active video Log IDT if AI omitted input_profile
      if (get().videoMedia && appliedAdj.input_profile === 'standard' && snapshotBefore.input_profile !== 'standard') {
        appliedAdj.input_profile = snapshotBefore.input_profile;
      }

      const lut = appliedAdj.lut ? await lutRegistry.ensureLoaded(appliedAdj.lut.id) : null;

      // Compute instant rendered histogram on a tiny GPU pass for objective post-AI quality audit
      let quickHist = get().histogram;
      const curMedia = get().media;
      const curVideo = get().videoMedia;
      if (curMedia?.proxyCanvas) {
        quickHist =
          computeQuickHistogramForAdjustments(
            curMedia.proxyCanvas,
            curMedia.proxyCanvas.width,
            curMedia.proxyCanvas.height,
            appliedAdj,
            get().transform,
            lut,
          ) ?? quickHist;
      } else if (curVideo?.videoElement) {
        quickHist =
          computeQuickHistogramForAdjustments(
            curVideo.videoElement,
            curVideo.videoElement.videoWidth || curVideo.originalWidth,
            curVideo.videoElement.videoHeight || curVideo.originalHeight,
            appliedAdj,
            get().transform,
            lut,
          ) ?? quickHist;
      }

      let auditReport: QualityAuditReport | null = null;
      let autoFixedNotice = '';
      if (get().aiAutoAuditEnabled) {
        auditReport = auditGradingQuality({
          adjustments: appliedAdj,
          analysis: doc.analysis,
          parseWarnings: parsed.warnings,
          histogram: quickHist,
          mediaType: curVideo ? 'video' : 'photo',
        });

        if (get().aiAutoFixOnSevere && auditReport.grade === 'risk') {
          const fixRes = autoFixGradingQuality(appliedAdj, auditReport, {
            skinTonePresent: doc.analysis.skin_tone_present,
            mediaType: curVideo ? 'video' : 'photo',
          });
          appliedAdj = fixRes.fixed;
          primary.adjustments = cloneAdjustments(appliedAdj);
          autoFixedNotice =
            fixRes.changes.length > 0 ? `（已自动软修正：${fixRes.changes.join('；')}）` : '';
          auditReport = auditGradingQuality({
            adjustments: appliedAdj,
            analysis: doc.analysis,
            parseWarnings: parsed.warnings,
            histogram: quickHist,
            mediaType: curVideo ? 'video' : 'photo',
          });
        }
      }

      const recNames = doc.recommendations.map((r) => `「${r.name}」`).join('、');
      const assistantTurn: AiChatTurn = {
        id: `turn_a_${Date.now().toString(36)}`,
        role: 'assistant',
        timestamp: Date.now(),
        text: `已生成 ${doc.recommendations.length} 套方案：${recNames}。当前已应用主推方案「${primary.name}」${autoFixedNotice}。`,
        mode: preview.mode,
        provider: resp.provider,
        model: resp.model,
        latencyMs: resp.latencyMs,
        parsedDocument: doc,
        appliedRecommendationId: primary.id,
        qualityAudit: auditReport ?? undefined,
        snapshotBefore,
      };

      set((state) => ({
        cgpDocument: doc,
        activeRecommendationId: primary.id,
        activeBuiltInPresetId: null,
        compareRecommendationId: doc.recommendations.length > 1 ? doc.recommendations[1].id : null,
        adjustments: appliedAdj,
        activeLut: lut,
        recommendationThumbs: {},
        parseWarnings: parsed.warnings,
        activeQualityAudit: auditReport,
        aiRequestPending: false,
        aiRequestStage: null,
        aiPendingPreview: null,
        aiChatHistory: [...state.aiChatHistory, assistantTurn],
      }));

      get().commitHistory(`BYOK AI：${primary.name}`);
      scheduleDraftSave(get);
      get().pushToast(
        'success',
        `${preview.providerLabel} 已返回 ${doc.recommendations.length} 套方案（${(resp.latencyMs / 1000).toFixed(1)}s），已自动应用「${primary.name}」`,
      );
      return true;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'BYOK AI 请求失败';
      const isCancelled = errMsg.includes('取消');
      if (!isCancelled) {
        const errTurn: AiChatTurn = {
          id: `turn_a_${Date.now().toString(36)}`,
          role: 'assistant',
          timestamp: Date.now(),
          text: errMsg,
          mode: preview.mode,
          provider: preview.provider,
          model: preview.model,
          error: errMsg,
        };
        set((state) => ({
          aiChatHistory: [...state.aiChatHistory, errTurn],
        }));
      }
      set({
        aiRequestPending: false,
        aiRequestStage: null,
        aiPendingPreview: null,
      });
      get().pushToast(isCancelled ? 'info' : 'error', errMsg);
      return false;
    } finally {
      if (activeByokAbortController === controller) {
        activeByokAbortController = null;
      }
    }
  },

  cancelByokRequest: () => {
    if (activeByokAbortController) {
      activeByokAbortController.abort();
      activeByokAbortController = null;
    }
    set({
      aiRequestPending: false,
      aiRequestStage: null,
      aiPendingPreview: null,
    });
  },

  applyChatTurnRecommendation: async (turnId, recId) => {
    const turn = get().aiChatHistory.find((t) => t.id === turnId);
    const doc = turn?.parsedDocument;
    if (!doc || doc.recommendations.length === 0) return;
    const rec =
      (recId ? doc.recommendations.find((r) => r.id === recId) : null) ??
      doc.recommendations.find((r) => r.recommended) ??
      doc.recommendations[0];
    const nextAdj = cloneAdjustments(rec.adjustments);
    const lut = nextAdj.lut ? await lutRegistry.ensureLoaded(nextAdj.lut.id) : null;
    set({
      cgpDocument: doc,
      activeRecommendationId: rec.id,
      activeBuiltInPresetId: null,
      compareRecommendationId: doc.recommendations.length > 1 ? doc.recommendations[1].id : null,
      adjustments: nextAdj,
      activeLut: lut,
      recommendationThumbs: {},
    });
    get().commitHistory(`对话恢复方案：${rec.name}`);
    if (get().aiAutoAuditEnabled) {
      get().runQualityAuditNow();
    }
    scheduleDraftSave(get);
  },

  undoChatTurn: (turnId) => {
    const turn = get().aiChatHistory.find((t) => t.id === turnId);
    if (!turn?.snapshotBefore) return;
    const restored = cloneAdjustments(turn.snapshotBefore);
    set({
      adjustments: restored,
      activeLut: restored.lut ? lutRegistry.getLoaded(restored.lut.id) : null,
      activeRecommendationId: null,
    });
    get().commitHistory('撤销本轮 AI 微调');
    if (get().aiAutoAuditEnabled) {
      get().runQualityAuditNow();
    }
    scheduleDraftSave(get);
    get().pushToast('info', '已回退至该轮 AI 微调前的参数状态');
  },

  clearAiChatHistory: () => {
    set({ aiChatHistory: [] });
    get().pushToast('info', '已清空当前素材的 AI 对话记录');
  },

  runQualityAuditNow: () => {
    const s = get();
    const report = auditGradingQuality({
      adjustments: s.adjustments,
      analysis: s.cgpDocument?.analysis ?? null,
      parseWarnings: s.parseWarnings,
      histogram: s.histogram,
      mediaType: s.videoMedia ? 'video' : 'photo',
    });
    set({ activeQualityAudit: report });
    return report;
  },

  applyQualityAutoFix: () => {
    const s = get();
    const report = s.activeQualityAudit ?? get().runQualityAuditNow();
    const { fixed, changes } = autoFixGradingQuality(s.adjustments, report, {
      skinTonePresent: Boolean(s.cgpDocument?.analysis?.skin_tone_present),
      mediaType: s.videoMedia ? 'video' : 'photo',
    });

    if (changes.length === 0) {
      get().pushToast('info', '当前参数已处于安全区间，无需修正');
      return;
    }

    // Re-evaluate post-fix histogram if media is loaded
    let postHist = s.histogram;
    if (s.media?.proxyCanvas) {
      postHist =
        computeQuickHistogramForAdjustments(
          s.media.proxyCanvas,
          s.media.proxyCanvas.width,
          s.media.proxyCanvas.height,
          fixed,
          s.transform,
          s.activeLut,
        ) ?? postHist;
    }

    const updatedReport = auditGradingQuality({
      adjustments: fixed,
      analysis: s.cgpDocument?.analysis ?? null,
      parseWarnings: [],
      histogram: postHist,
      mediaType: s.videoMedia ? 'video' : 'photo',
    });

    set({
      adjustments: fixed,
      activeQualityAudit: updatedReport,
    });
    get().commitHistory('质检自动软修正');
    scheduleDraftSave(get);
    get().pushToast('success', `已完成本地软修正：${changes.join('；')}`);
  },

  dismissQualityAudit: () => set({ activeQualityAudit: null }),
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
    clearEncryptedVault();
    const provider = get().aiProviderConfig.provider;
    set({
      localPresets: [],
      savedProjects: [],
      aiProviderConfig: createDefaultAiProviderConfig(provider),
      aiProviderSecretsMap: { keys: {}, baseUrls: {}, models: {} },
      hasEncryptedAiVault: false,
      aiVaultLocked: false,
      aiChatHistory: [],
      aiPendingPreview: null,
      activeQualityAudit: null,
    });
    get().pushToast('info', '已清理所有本地项目、预设、草稿缓存与加密 AI 密钥库。');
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
