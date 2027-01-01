import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  FileJson,
  Film,
  Image as ImageIcon,
  Share2,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  AiPromptMode,
  buildAiPrompt,
  REFINE_QUICK_CHIPS,
  STYLE_QUICK_CHIPS,
} from '../../core/prompt/promptEngine';
import { CGP_CAPABILITY_PROFILE, CGP_PIPELINE_VERSION, CGP_SCHEMA_VERSION } from '../../core/cgp/types';
import { toSparseAdjustments } from '../../core/cgp/defaults';
import { EXAMPLE_CGP_DOCUMENT } from '../../core/cgp/presets';
import {
  generateAiAnalysisProxy,
  generateBeforeAfterCollage,
  shareOrDownloadFile,
} from '../../core/media/aiHandoff';
import { buildVideoContactSheet } from '../../core/media/videoKeyframes';
import { AiModalTab, useStudioStore } from '../../store/useStudioStore';
import { ByokDirectWorkspace } from '../components/ByokDirectWorkspace';

const MODES: Array<{ id: AiPromptMode; label: string; desc: string }> = [
  { id: 'smart_recommend', label: '智能推荐', desc: '自动分析画面并生成 4 套自适应方案' },
  { id: 'custom_style', label: '指定风格', desc: '输入自然语言描述目标风格' },
  { id: 'reference_match', label: '参考图调色', desc: '向 AI 同时提供原图与参考图' },
  { id: 'iterative_refine', label: '二次微调', desc: '基于当前参数与对比图迭代优化' },
];

export const AiWorkflowModal: React.FC = () => {
  const aiModalInitialTab = useStudioStore((s) => s.aiModalInitialTab);
  const hasByokKey = useStudioStore((s) => Boolean(s.aiProviderConfig.apiKey.trim()));
  const [stepTab, setStepTab] = useState<AiModalTab>(aiModalInitialTab);
  const [mode, setMode] = useState<AiPromptMode>('smart_recommend');
  const [styleRequest, setStyleRequest] = useState('');
  const [refineRequest, setRefineRequest] = useState('');
  const [jsonInput, setJsonInput] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [generatingImg, setGeneratingImg] = useState(false);
  const [extractingFrames, setExtractingFrames] = useState(false);
  const [crossShotConsistency, setCrossShotConsistency] = useState(true);
  const [sheetPreviewUrl, setSheetPreviewUrl] = useState<string | null>(null);

  const jsonFileRef = useRef<HTMLInputElement | null>(null);

  const media = useStudioStore((s) => s.media);
  const videoMedia = useStudioStore((s) => s.videoMedia);
  const videoKeyframes = useStudioStore((s) => s.videoKeyframes);
  const adjustments = useStudioStore((s) => s.adjustments);
  const transform = useStudioStore((s) => s.transform);
  const activeLut = useStudioStore((s) => s.activeLut);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);
  const importCgpText = useStudioStore((s) => s.importCgpText);
  const extractKeyframesForActiveVideo = useStudioStore((s) => s.extractKeyframesForActiveVideo);
  const addCurrentVideoKeyframe = useStudioStore((s) => s.addCurrentVideoKeyframe);
  const removeVideoKeyframe = useStudioStore((s) => s.removeVideoKeyframe);
  const pushToast = useStudioStore((s) => s.pushToast);

  const promptText = useMemo(() => {
    if (videoMedia) {
      const vm = videoMedia.metadata;
      return buildAiPrompt({
        mode,
        styleRequest,
        refineRequest,
        currentAdjustments: adjustments,
        crossShotConsistency,
        sourceContext: {
          media_type: 'video',
          color_space: vm.colorSpaceLabel,
          width: videoMedia.originalWidth,
          height: videoMedia.originalHeight,
          duration_sec: videoMedia.durationSec,
          fps: videoMedia.fps,
          video_codec: vm.videoCodec,
          audio_codec: vm.audioCodec ?? undefined,
          input_profile: adjustments.input_profile,
          keyframe_count: videoKeyframes.length || 4,
        },
      });
    }
    const meta = media?.metadata;
    return buildAiPrompt({
      mode,
      styleRequest,
      refineRequest,
      currentAdjustments: adjustments,
      sourceContext: meta
        ? {
            color_space: meta.colorSpace,
            width: meta.width,
            height: meta.height,
            camera_make: meta.cameraMake,
            camera_model: meta.cameraModel,
            has_hdr_gain_map: meta.hasHdrGainMap,
            media_type: 'photo',
          }
        : undefined,
    });
  }, [mode, styleRequest, refineRequest, adjustments, media, videoMedia, videoKeyframes.length, crossShotConsistency]);

  const sparseExportJson = useMemo(() => {
    return JSON.stringify(
      {
        schema_version: CGP_SCHEMA_VERSION,
        pipeline_version: CGP_PIPELINE_VERSION,
        capability_profile: CGP_CAPABILITY_PROFILE,
        adjustments: toSparseAdjustments(adjustments),
      },
      null,
      2,
    );
  }, [adjustments]);

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(promptText);
      setCopiedPrompt(true);
      pushToast('success', '已复制标准 AI 调色 Prompt，可直接粘贴到 Gemini / ChatGPT / Claude');
      setTimeout(() => setCopiedPrompt(false), 2000);
    } catch {
      pushToast('warning', '请手动全选下方 Prompt 文本复制');
    }
  };

  const handleExtractVideoFrames = async (count: number) => {
    if (!videoMedia) return;
    setExtractingFrames(true);
    try {
      const frames = await extractKeyframesForActiveVideo(count);
      setSheetPreviewUrl(null);
      pushToast('success', `已本地均匀抽取 ${frames.length} 张视频关键帧`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : '抽取视频关键帧失败');
    } finally {
      setExtractingFrames(false);
    }
  };

  const handleBuildContactSheet = async () => {
    if (!videoMedia) return;
    setGeneratingImg(true);
    try {
      const frames =
        videoKeyframes.length > 0 ? videoKeyframes : await extractKeyframesForActiveVideo(4);
      const sheet = await buildVideoContactSheet(frames, {
        fileName: videoMedia.metadata.fileName,
        profileLabel: videoMedia.metadata.colorSpaceLabel,
      });
      setSheetPreviewUrl(sheet.dataUrl);
      const action = await shareOrDownloadFile(sheet.file, {
        preferShare: true,
        title: 'AI 视频关键帧 Contact Sheet 拼图',
      });
      pushToast(
        'success',
        action === 'shared'
          ? '已唤起系统分享面板，可将关键帧拼图发给 Gemini / ChatGPT'
          : `已生成并保存关键帧拼图：${sheet.file.name}（${sheet.width}×${sheet.height}）`,
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : '生成关键帧拼图失败');
    } finally {
      setGeneratingImg(false);
    }
  };

  const handlePrepareAnalysisImage = async () => {
    if (videoMedia) {
      await handleBuildContactSheet();
      return;
    }
    if (!media) return;
    setGeneratingImg(true);
    try {
      const file =
        mode === 'iterative_refine'
          ? await generateBeforeAfterCollage(
              media.proxyCanvas,
              adjustments,
              transform,
              activeLut,
              media.metadata.fileName,
            )
          : await generateAiAnalysisProxy(media.proxyCanvas, media.metadata.fileName, 1280);

      const action = await shareOrDownloadFile(file, {
        preferShare: true,
        title: mode === 'iterative_refine' ? '调色前后对比图' : 'AI 分析轻量化照片',
      });
      pushToast(
        'success',
        action === 'shared'
          ? '已唤起系统分享面板，可直接发送给 Gemini / ChatGPT'
          : `已下载轻量化图片：${file.name}`,
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : '生成分析图失败');
    } finally {
      setGeneratingImg(false);
    }
  };

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        pushToast('warning', '剪贴板为空');
        return;
      }
      setJsonInput(text);
      setImportError(null);
    } catch {
      pushToast('warning', '浏览器限制读取剪贴板，请直接长按下方输入框粘贴');
    }
  };

  const handleApplyJson = () => {
    setImportError(null);
    const result = importCgpText(jsonInput);
    if (!result.ok) {
      setImportError(result.error || '解析失败');
      return;
    }
    setActiveModal('none');
  };

  const handleDownloadJson = () => {
    const blob = new Blob([sparseExportJson], { type: 'application/json' });
    const base = (media?.metadata.fileName || videoMedia?.metadata.fileName || 'recipe').replace(/\.[^.]+$/, '');
    const file = new File([blob], `${base}_cgp_v1.2.json`, { type: 'application/json' });
    void shareOrDownloadFile(file, { preferShare: false });
    pushToast('success', '已导出稀疏 CGP v1.2 参数 JSON');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={() => setActiveModal('none')}
      data-testid="modal-ai-workflow"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-white/15 bg-[#12141a] shadow-2xl sm:rounded-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-semibold text-white">
              {videoMedia ? 'AI 视频关键帧调色工作流（CGP v1.2）' : 'AI 调色协议工作流（CGP v1.2）'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setActiveModal('none')}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Step Tabs */}
        <div className="grid grid-cols-4 gap-1 border-b border-white/10 bg-black/20 p-2">
          <button
            type="button"
            onClick={() => setStepTab('prompt')}
            className={`whitespace-nowrap rounded-lg px-1 py-2 text-[11px] font-semibold transition-colors sm:text-xs ${
              stepTab === 'prompt' ? 'bg-amber-500 text-black' : 'text-zinc-300 hover:bg-white/5'
            }`}
            data-testid="ai-tab-prompt"
          >
            1. 手动 Prompt
          </button>
          <button
            type="button"
            onClick={() => setStepTab('import')}
            className={`whitespace-nowrap rounded-lg px-1 py-2 text-[11px] font-semibold transition-colors sm:text-xs ${
              stepTab === 'import' ? 'bg-amber-500 text-black' : 'text-zinc-300 hover:bg-white/5'
            }`}
            data-testid="ai-tab-import"
          >
            2. 粘贴 JSON
          </button>
          <button
            type="button"
            onClick={() => setStepTab('byok')}
            className={`flex items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1 py-2 text-[11px] font-semibold transition-colors sm:text-xs ${
              stepTab === 'byok' ? 'bg-amber-500 text-black' : 'text-zinc-300 hover:bg-white/5'
            }`}
            data-testid="ai-tab-byok"
          >
            <span>BYOK 直连</span>
            {hasByokKey && (
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  stepTab === 'byok' ? 'bg-black' : 'bg-emerald-400'
                }`}
              />
            )}
          </button>
          <button
            type="button"
            onClick={() => setStepTab('export_json')}
            className={`whitespace-nowrap rounded-lg px-1 py-2 text-[11px] font-semibold transition-colors sm:text-xs ${
              stepTab === 'export_json' ? 'bg-amber-500 text-black' : 'text-zinc-300 hover:bg-white/5'
            }`}
            data-testid="ai-tab-export-json"
          >
            配方 JSON
          </button>
        </div>

        {/* Body */}
        <div className="studio-scroll flex-1 overflow-y-auto p-4 pb-safe">
          {stepTab === 'prompt' && (
            <div className="space-y-3">
              {/* 4 Modes */}
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMode(m.id)}
                    className={`rounded-xl border p-2 text-left transition-colors ${
                      mode === m.id
                        ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                        : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'
                    }`}
                    data-testid={`prompt-mode-${m.id}`}
                  >
                    <div className="text-xs font-semibold">{m.label}</div>
                    <div className="mt-0.5 text-[10px] text-zinc-400 leading-tight">{m.desc}</div>
                  </button>
                ))}
              </div>

              {/* Custom Style Input */}
              {(mode === 'custom_style' || mode === 'reference_match') && (
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-zinc-300">
                    {mode === 'reference_match' ? '补充风格要求（可选）' : '描述你想要的风格或细节'}
                  </label>
                  <input
                    type="text"
                    value={styleRequest}
                    onChange={(e) => setStyleRequest(e.target.value)}
                    placeholder="例如：海边胶片质感，保持肤色自然，让天空更通透"
                    className="w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-amber-400"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {STYLE_QUICK_CHIPS.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => setStyleRequest(chip)}
                        className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-zinc-300 hover:border-amber-400/50 hover:text-amber-200"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Iterative Refine Input */}
              {mode === 'iterative_refine' && (
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-zinc-300">
                    输入你的修改意见（自动附带当前稀疏 JSON 参数）
                  </label>
                  <input
                    type="text"
                    value={refineRequest}
                    onChange={(e) => setRefineRequest(e.target.value)}
                    placeholder="例如：整体再柔和一些，天空太蓝了，人物肤色偏黄"
                    className="w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-amber-400"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {REFINE_QUICK_CHIPS.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => setRefineRequest(chip)}
                        className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-zinc-300 hover:border-amber-400/50 hover:text-amber-200"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Video Keyframe Extraction & Contact Sheet Builder (shown when video is active) */}
              {videoMedia && (
                <div
                  className="space-y-2.5 rounded-xl border border-sky-400/25 bg-sky-500/10 p-3"
                  data-testid="video-keyframe-panel"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-200">
                      <Film className="h-4 w-4 text-sky-400" />
                      <span>视频关键帧抽取与 Contact Sheet 拼图</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        disabled={extractingFrames}
                        onClick={() => void handleExtractVideoFrames(4)}
                        className="rounded-lg border border-sky-400/35 bg-sky-500/20 px-2 py-1 text-[11px] font-medium text-sky-100 hover:bg-sky-500/30 disabled:opacity-40"
                        data-testid="btn-extract-4-keyframes"
                      >
                        均匀抽 4 帧
                      </button>
                      <button
                        type="button"
                        disabled={extractingFrames}
                        onClick={() => void handleExtractVideoFrames(6)}
                        className="rounded-lg border border-sky-400/35 bg-sky-500/20 px-2 py-1 text-[11px] font-medium text-sky-100 hover:bg-sky-500/30 disabled:opacity-40"
                        data-testid="btn-extract-6-keyframes"
                      >
                        均匀抽 6 帧
                      </button>
                      <button
                        type="button"
                        onClick={addCurrentVideoKeyframe}
                        className="flex items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-2 py-1 text-[11px] text-zinc-100 hover:bg-white/15"
                        data-testid="btn-add-current-keyframe"
                      >
                        <Camera className="h-3 w-3" />
                        <span>+ 当前帧</span>
                      </button>
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-[11px] text-sky-100/90">
                    <input
                      type="checkbox"
                      checked={crossShotConsistency}
                      onChange={(e) => setCrossShotConsistency(e.target.checked)}
                      className="h-3.5 w-3.5 accent-amber-500"
                    />
                    <span>跨镜头色彩一致性优先（避免多场景视频亮度/色调闪烁）</span>
                  </label>

                  {videoKeyframes.length > 0 && (
                    <div className="studio-scroll-none flex gap-2 overflow-x-auto pb-1" data-testid="video-keyframes-strip">
                      {videoKeyframes.map((kf, idx) => (
                        <div
                          key={kf.id}
                          className="relative w-24 shrink-0 overflow-hidden rounded-lg border border-white/15 bg-black/50"
                        >
                          <img src={kf.dataUrl} alt={kf.label} className="aspect-video w-full object-cover" />
                          <span className="absolute bottom-0.5 left-1 rounded bg-black/75 px-1 font-mono text-[9px] text-amber-300">
                            #{idx + 1} {kf.label}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeVideoKeyframe(kf.id)}
                            className="absolute top-0.5 right-0.5 rounded bg-black/75 p-0.5 text-zinc-300 hover:text-red-300"
                            title="移除此关键帧"
                          >
                            <Trash2 className="h-2.5 w-2.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {sheetPreviewUrl && (
                    <div className="overflow-hidden rounded-lg border border-white/15 bg-black/50">
                      <img
                        src={sheetPreviewUrl}
                        alt="视频关键帧 Contact Sheet 预览"
                        className="max-h-40 w-full object-contain"
                        data-testid="contact-sheet-preview"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Action Buttons: Copy Prompt + Prepare Lightweight AI Image / Contact Sheet */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => void copyPrompt()}
                  className="flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-semibold text-black hover:bg-amber-400"
                  data-testid="btn-copy-prompt"
                >
                  {copiedPrompt ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  <span>{copiedPrompt ? '已复制 Prompt' : '一键复制标准 Prompt'}</span>
                </button>

                <button
                  type="button"
                  disabled={(!media && !videoMedia) || generatingImg || extractingFrames}
                  onClick={() => void handlePrepareAnalysisImage()}
                  className="flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-semibold text-zinc-100 hover:bg-white/10 disabled:opacity-50"
                  data-testid={videoMedia ? 'btn-build-contact-sheet' : 'btn-prepare-ai-image'}
                >
                  {videoMedia ? (
                    <Film className="h-4 w-4 text-sky-400" />
                  ) : mode === 'iterative_refine' ? (
                    <Share2 className="h-4 w-4 text-sky-400" />
                  ) : (
                    <ImageIcon className="h-4 w-4 text-emerald-400" />
                  )}
                  <span>
                    {generatingImg
                      ? '正在生成...'
                      : videoMedia
                        ? '生成/分享关键帧 Contact Sheet 拼图'
                        : mode === 'iterative_refine'
                          ? '生成/分享前后对比拼图'
                          : '生成/分享轻量化分析图 (1280px)'}
                  </span>
                </button>
              </div>

              {/* Prompt Preview Box */}
              <div>
                <div className="mb-1 flex items-center justify-between text-[11px] text-zinc-400">
                  <span>Prompt 预览（仅暴露当前引擎 100% 实装参数）</span>
                  <span>{promptText.length} 字符</span>
                </div>
                <textarea
                  readOnly
                  value={promptText}
                  rows={10}
                  className="studio-scroll w-full rounded-xl border border-white/10 bg-black/50 p-3 font-mono text-[11px] leading-relaxed text-zinc-300 outline-none"
                  data-testid="prompt-preview-textarea"
                />
              </div>

              <p className="rounded-xl bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200/90">
                隐私保护提示：已自动将您的原图草稿持久化在本地 IndexedDB，切去 Gemini / ChatGPT App 传图并复制 JSON 后返回浏览器，您的照片会自动保留不丢失。
              </p>
            </div>
          )}

          {stepTab === 'import' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handlePasteClipboard()}
                  className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-zinc-100 hover:bg-white/10"
                >
                  <ClipboardPaste className="h-3.5 w-3.5 text-amber-400" />
                  从剪贴板粘贴
                </button>

                <button
                  type="button"
                  onClick={() => jsonFileRef.current?.click()}
                  className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-zinc-100 hover:bg-white/10"
                >
                  <Upload className="h-3.5 w-3.5 text-sky-400" />
                  导入 .json 文件
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setJsonInput(JSON.stringify(EXAMPLE_CGP_DOCUMENT, null, 2));
                    setImportError(null);
                  }}
                  className="ml-auto rounded-lg px-2.5 py-1.5 text-[11px] text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
                  data-testid="btn-fill-sample-json"
                >
                  填入示例 JSON
                </button>

                <input
                  ref={jsonFileRef}
                  type="file"
                  accept=".json,application/json,text/plain"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      setJsonInput(await f.text());
                      setImportError(null);
                      e.target.value = '';
                    }
                  }}
                />
              </div>

              <textarea
                value={jsonInput}
                onChange={(e) => {
                  setJsonInput(e.target.value);
                  setImportError(null);
                }}
                rows={11}
                placeholder='在此粘贴 Gemini / ChatGPT / Claude 返回的完整回答或 JSON 代码块（支持自动剥离 ```json 围栏与多余说明文字，绝不执行脚本）...'
                className="studio-scroll w-full rounded-xl border border-white/15 bg-black/50 p-3 font-mono text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-amber-400"
                data-testid="cgp-json-textarea"
              />

              {importError && (
                <div
                  className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200"
                  data-testid="cgp-import-error"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                  <span>{importError}</span>
                </div>
              )}

              <button
                type="button"
                onClick={handleApplyJson}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 py-3 text-xs font-semibold text-black hover:bg-amber-400"
                data-testid="btn-apply-cgp-json"
              >
                <Sparkles className="h-4 w-4" />
                验证并应用至本地 GPU 调色引擎
              </button>
            </div>
          )}

          {stepTab === 'byok' && <ByokDirectWorkspace />}

          {stepTab === 'export_json' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs text-zinc-300">
                  <FileJson className="h-4 w-4 text-amber-400" />
                  <span>当前稀疏 CGP v1.2 调色参数（绝不含 API Key）</span>
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(sparseExportJson);
                      pushToast('success', '已复制当前稀疏 CGP JSON');
                    }}
                    className="flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-[11px] text-zinc-100 hover:bg-white/15"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    复制
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadJson}
                    className="flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1.5 text-[11px] font-semibold text-black hover:bg-amber-400"
                  >
                    <Download className="h-3.5 w-3.5" />
                    下载 .json
                  </button>
                </div>
              </div>
              <pre className="studio-scroll max-h-80 overflow-auto rounded-xl border border-white/10 bg-black/50 p-3 font-mono text-[11px] text-amber-100/90">
                {sparseExportJson}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
