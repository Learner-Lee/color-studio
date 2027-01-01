import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Contrast,
  CopyCheck,
  Crop,
  Download,
  FolderOpen,
  ImagePlus,
  Info,
  Layers,
  Palette,
  Redo2,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Undo2,
  Wand2,
} from 'lucide-react';
import { EditorTab, useStudioStore } from '../store/useStudioStore';
import { HistogramView } from './components/HistogramView';
import { GradingViewport } from './viewport/GradingViewport';
import { AiPanel } from './panels/AiPanel';
import { LightPanel } from './panels/LightPanel';
import { ColorPanel } from './panels/ColorPanel';
import { HslPanel } from './panels/HslPanel';
import { CurvesPanel } from './panels/CurvesPanel';
import { WheelsPanel } from './panels/WheelsPanel';
import { DetailsPanel } from './panels/DetailsPanel';
import { LutPanel } from './panels/LutPanel';
import { CropPanel } from './panels/CropPanel';
import { AiWorkflowModal } from './modals/AiWorkflowModal';
import { AiPrivacyConsentModal } from './modals/AiPrivacyConsentModal';
import { ExportModal } from './modals/ExportModal';
import { ProjectsModal } from './modals/ProjectsModal';
import { DiagnosticsModal } from './modals/DiagnosticsModal';
import { BatchModal } from './modals/BatchModal';

const EDITOR_TABS: Array<{ id: EditorTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'ai', label: 'AI 推荐', icon: Sparkles },
  { id: 'light', label: '光线', icon: Sun },
  { id: 'color', label: '色彩', icon: Palette },
  { id: 'hsl', label: 'HSL', icon: SlidersHorizontal },
  { id: 'curves', label: '曲线', icon: Activity },
  { id: 'wheels', label: '色轮', icon: Contrast },
  { id: 'details', label: '细节', icon: Wand2 },
  { id: 'lut', label: 'LUT', icon: Layers },
  { id: 'crop', label: '裁剪', icon: Crop },
];

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true,
  );
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return isDesktop;
}

export const StudioApp: React.FC = () => {
  const isDesktop = useIsDesktop();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const captureThumbRef = useRef<() => string>(() => '');

  const bootstrap = useStudioStore((s) => s.bootstrap);
  const importFiles = useStudioStore((s) => s.importFiles);
  const media = useStudioStore((s) => s.media);
  const videoMedia = useStudioStore((s) => s.videoMedia);
  const batchItems = useStudioStore((s) => s.batchItems);
  const activeBatchItemId = useStudioStore((s) => s.activeBatchItemId);
  const selectBatchItem = useStudioStore((s) => s.selectBatchItem);
  const syncCurrentLookToBatch = useStudioStore((s) => s.syncCurrentLookToBatch);
  const activeTab = useStudioStore((s) => s.activeTab);
  const activeModal = useStudioStore((s) => s.activeModal);
  const historyIndex = useStudioStore((s) => s.historyIndex);
  const historyLength = useStudioStore((s) => s.history.length);
  const histogram = useStudioStore((s) => s.histogram);
  const showHistogram = useStudioStore((s) => s.showHistogram);
  const showClipping = useStudioStore((s) => s.showClipping);
  const isInteracting = useStudioStore((s) => s.isInteracting);
  const toasts = useStudioStore((s) => s.toasts);

  const setActiveTab = useStudioStore((s) => s.setActiveTab);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);
  const undo = useStudioStore((s) => s.undo);
  const redo = useStudioStore((s) => s.redo);
  const toggleHistogram = useStudioStore((s) => s.toggleHistogram);
  const toggleClipping = useStudioStore((s) => s.toggleClipping);
  const dismissToast = useStudioStore((s) => s.dismissToast);
  const setCompareMode = useStudioStore((s) => s.setCompareMode);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Desktop keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (e.key === '\\') {
        setCompareMode('original');
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === '\\') {
        setCompareMode('none');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [undo, redo, setCompareMode]);

  const handleCaptureReady = useCallback((fn: () => string) => {
    captureThumbRef.current = fn;
  }, []);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    if (files.length > 0) {
      void importFiles(files);
      e.target.value = '';
    }
  };

  // Drag & drop single or multiple photos anywhere onto studio
  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const files = e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    if (files.length > 0) {
      void importFiles(files);
    }
  };

  const renderActivePanel = (tab: EditorTab) => {
    switch (tab) {
      case 'ai':
        return <AiPanel />;
      case 'light':
        return <LightPanel />;
      case 'color':
        return <ColorPanel />;
      case 'hsl':
        return <HslPanel />;
      case 'curves':
        return <CurvesPanel />;
      case 'wheels':
        return <WheelsPanel />;
      case 'details':
        return <DetailsPanel />;
      case 'lut':
        return <LutPanel />;
      case 'crop':
        return <CropPanel />;
    }
  };

  const canUndo = historyIndex > 0;
  const canRedo = historyIndex < historyLength - 1;

  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
      className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[#0b0c10] text-zinc-100"
      data-testid="studio-app"
    >
      {/* Hidden File Picker (supports photos, RAW/ProRAW, multi-select batch, and MP4/MOV/WebM videos) */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/x-adobe-dng,video/mp4,video/quicktime,video/webm,.jpg,.jpeg,.png,.webp,.heic,.heif,.dng,.arw,.cr2,.cr3,.nef,.nrw,.raf,.rw2,.orf,.pef,.srw,.mp4,.mov,.m4v,.webm"
        onChange={handleFileChange}
        className="hidden"
        data-testid="file-import-input"
      />

      {/* =================================================================== */}
      {/* TOP BAR (Safe-Area Aware Mobile + Full Workstation Desktop Header)  */}
      {/* =================================================================== */}
      <header className="pt-safe z-20 flex shrink-0 items-center justify-between gap-1.5 border-b border-white/10 bg-[#101218]/95 px-2.5 py-2 backdrop-blur-md sm:px-3">
        <div className="flex items-center gap-1.5 min-w-0 sm:gap-2">
          <button
            type="button"
            onClick={() => setActiveModal('projects')}
            title="本地项目、预设与历史"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10 sm:h-9 sm:w-9"
            data-testid="btn-projects"
          >
            <FolderOpen className="h-4 w-4" />
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="hidden truncate text-sm font-semibold tracking-tight text-white sm:inline">
                AI Color Grading Studio
              </span>
              <span className="truncate text-[11px] font-semibold tracking-tight text-white sm:hidden">
                ColorStudio
              </span>
              <span className="hidden shrink-0 whitespace-nowrap rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300 sm:inline">
                CGP 1.2
              </span>
            </div>
            {media && (
              <p className="max-w-[90px] truncate font-mono text-[10px] text-zinc-400 sm:max-w-none sm:text-zinc-500">
                {media.metadata.fileName} · {media.originalWidth}×{media.originalHeight} ·{' '}
                {media.metadata.colorSpace.toUpperCase()}
              </p>
            )}
            {videoMedia && (
              <p className="max-w-[95px] truncate font-mono text-[10px] text-amber-300/80 sm:max-w-none">
                {videoMedia.metadata.fileName} · {videoMedia.originalWidth}×{videoMedia.originalHeight} ·{' '}
                {Math.round(videoMedia.fps)}fps · {videoMedia.durationSec.toFixed(1)}s
              </p>
            )}
          </div>
        </div>

        {/* Center/Right Controls */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          <button
            type="button"
            onClick={() => setActiveModal('batch')}
            title="批量导入、方案同步与批量导出"
            className={`relative flex h-8 w-8 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl border text-xs font-medium transition-colors sm:h-9 sm:w-auto sm:px-2.5 ${
              batchItems.length > 1
                ? 'border-amber-400/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                : 'border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10'
            }`}
            data-testid="btn-open-batch"
          >
            <Layers className="h-3.5 w-3.5 text-amber-400" />
            <span className="hidden sm:inline">批量</span>
            {batchItems.length > 0 && (
              <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 font-mono text-[9px] font-bold text-black sm:static sm:h-auto sm:min-w-0 sm:rounded sm:bg-amber-500/25 sm:text-[10px] sm:text-amber-200">
                {batchItems.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-white/10 bg-white/5 px-2 text-xs font-medium text-zinc-100 hover:bg-white/10 sm:h-9 sm:gap-1.5 sm:px-2.5"
            data-testid="btn-import-photo"
          >
            <ImagePlus className="h-3.5 w-3.5 text-amber-400 sm:h-4 sm:w-4" />
            <span>导入</span>
          </button>

          <div className="flex shrink-0 items-center rounded-xl border border-white/10 bg-white/[0.03] p-0.5">
            <button
              type="button"
              disabled={!canUndo}
              onClick={undo}
              title="撤销 (Ctrl/Cmd+Z)"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-200 hover:bg-white/10 disabled:opacity-30 sm:h-8 sm:w-8"
              data-testid="btn-undo"
            >
              <Undo2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={redo}
              title="重做 (Ctrl/Cmd+Shift+Z)"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-200 hover:bg-white/10 disabled:opacity-30 sm:h-8 sm:w-8"
              data-testid="btn-redo"
            >
              <Redo2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={toggleHistogram}
            title="显示/隐藏直方图"
            className={`hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl border sm:flex ${
              showHistogram
                ? 'border-amber-400/40 bg-amber-500/15 text-amber-300'
                : 'border-white/10 bg-white/5 text-zinc-400 hover:text-white'
            }`}
          >
            <Activity className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => setActiveModal('diagnostics')}
            title="设备 GPU 能力、色彩空间与隐私信息"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10 sm:h-9 sm:w-9"
            data-testid="btn-diagnostics"
          >
            <Info className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          </button>

          <button
            type="button"
            disabled={!media && !videoMedia}
            onClick={() => setActiveModal('export')}
            className="flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-xl bg-amber-500 px-2.5 text-xs font-semibold text-black shadow-md shadow-amber-500/20 hover:bg-amber-400 disabled:opacity-40 sm:h-9 sm:gap-1.5 sm:px-3"
            data-testid="btn-open-export"
          >
            <Download className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            <span>导出</span>
          </button>
        </div>
      </header>

      {/* =================================================================== */}
      {/* MAIN STUDIO WORKSPACE (Responsive Mobile Deck vs Desktop 3-Zone)    */}
      {/* =================================================================== */}
      <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Desktop Left Rail: Dedicated AI Studio & Recommendations */}
        {isDesktop && (
          <aside className="flex w-80 shrink-0 flex-col border-r border-white/10 bg-[#101218]">
            <div className="border-b border-white/10 px-4 py-2.5">
              <span className="text-xs font-semibold tracking-wider text-zinc-300 uppercase">
                AI 审美推荐与方案库
              </span>
            </div>
            <div className="studio-scroll flex-1 overflow-y-auto p-3.5">
              <AiPanel />
            </div>
          </aside>
        )}

        {/* Center Hero Canvas Viewport + Optional Batch Filmstrip */}
        <section className="relative flex min-h-0 flex-1 flex-col">
          <GradingViewport
            onCaptureThumbnailReady={handleCaptureReady}
            onRequestImport={() => fileInputRef.current?.click()}
          />

          {/* Compact Multi-Photo Batch Filmstrip (appears automatically when >= 2 photos imported) */}
          {batchItems.length > 1 && (
            <div
              className="flex shrink-0 items-center gap-2 border-t border-white/10 bg-[#0d0f14]/95 px-3 py-1.5"
              data-testid="batch-filmstrip"
            >
              <div className="studio-scroll-none flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
                {batchItems.map((item) => {
                  const isActive = item.id === activeBatchItemId;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => void selectBatchItem(item.id)}
                      title={item.fileName}
                      className={`relative h-10 w-12 shrink-0 overflow-hidden rounded-lg border transition-all ${
                        isActive
                          ? 'border-amber-400 ring-1 ring-amber-400/50'
                          : 'border-white/15 opacity-70 hover:opacity-100'
                      }`}
                    >
                      {item.thumbUrl ? (
                        <img
                          src={item.thumbUrl}
                          alt={item.fileName}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-zinc-900 font-mono text-[9px] text-amber-300 uppercase">
                          {item.fileName.split('.').pop()?.slice(0, 4) || 'IMG'}
                        </div>
                      )}
                      {item.syncedLookLabel && (
                        <span className="absolute right-0.5 bottom-0.5 h-2 w-2 rounded-full bg-emerald-400 ring-1 ring-black" />
                      )}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => syncCurrentLookToBatch({ includeTransform: false, onlySelected: false })}
                className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-amber-400/35 bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25"
                data-testid="btn-filmstrip-sync-all"
              >
                <CopyCheck className="h-3.5 w-3.5" />
                <span>同步至全部</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveModal('batch')}
                className="shrink-0 whitespace-nowrap rounded-lg bg-amber-500 px-2.5 py-1.5 text-[11px] font-semibold text-black hover:bg-amber-400"
                data-testid="btn-filmstrip-export"
              >
                批量导出 ({batchItems.length})
              </button>
            </div>
          )}
        </section>

        {/* Desktop Right Dock: Live Histogram + Manual Parameter Inspector */}
        {isDesktop ? (
          <aside className="flex w-88 shrink-0 flex-col border-l border-white/10 bg-[#101218]">
            {showHistogram && (
              <div className="border-b border-white/10 p-3">
                <HistogramView
                  histogram={histogram}
                  showClipping={showClipping}
                  onToggleClipping={toggleClipping}
                />
              </div>
            )}

            {/* Desktop Tool Category Grid (excludes AI because AI has dedicated Left Rail) */}
            <div className="grid grid-cols-4 gap-1 border-b border-white/10 p-2">
              {EDITOR_TABS.filter((t) => t.id !== 'ai').map((t) => {
                const Icon = t.icon;
                const active = activeTab === t.id || (activeTab === 'ai' && t.id === 'light');
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`flex flex-col items-center gap-1 rounded-xl py-2 text-[11px] font-medium transition-colors ${
                      active
                        ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-400/40'
                        : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-200'
                    }`}
                    data-testid={`desktop-tab-${t.id}`}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="studio-scroll flex-1 overflow-y-auto p-3.5">
              {renderActivePanel(activeTab === 'ai' ? 'light' : activeTab)}
            </div>
          </aside>
        ) : (
          /* Mobile Bottom Control Deck (< 1024px) */
          <section
            className={`flex max-h-[44dvh] shrink-0 flex-col border-t border-white/10 bg-[#101218]/98 backdrop-blur-xl transition-opacity duration-150 ${
              isInteracting ? 'opacity-70' : 'opacity-100'
            }`}
            data-testid="mobile-bottom-deck"
          >
            {/* Active Panel Scroll Body */}
            <div className="studio-scroll min-h-[168px] flex-1 overflow-y-auto px-4 pt-3 pb-2">
              {renderActivePanel(activeTab)}
            </div>

            {/* Single-Hand Bottom Tab Bar */}
            <nav className="pb-safe studio-scroll-none flex items-center gap-1 overflow-x-auto border-t border-white/10 bg-[#0c0d12] px-2 py-1.5">
              {EDITOR_TABS.map((t) => {
                const Icon = t.icon;
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`flex min-w-[60px] shrink-0 flex-col items-center gap-0.5 rounded-xl px-2 py-1.5 text-[10px] font-medium transition-colors ${
                      active ? 'bg-amber-500/15 text-amber-300' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                    data-testid={`mobile-tab-${t.id}`}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </nav>
          </section>
        )}
      </main>

      {/* Modals */}
      {activeModal === 'ai' && <AiWorkflowModal />}
      {activeModal === 'export' && <ExportModal />}
      {activeModal === 'projects' && <ProjectsModal captureThumbnail={() => captureThumbRef.current()} />}
      {activeModal === 'diagnostics' && <DiagnosticsModal />}
      {activeModal === 'batch' && <BatchModal />}
      <AiPrivacyConsentModal />

      {/* Toast Stack */}
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed top-16 left-1/2 z-50 flex w-[92vw] max-w-md -translate-x-1/2 flex-col gap-1.5">
          {toasts.map((toast) => (
            <button
              key={toast.id}
              type="button"
              onClick={() => dismissToast(toast.id)}
              className={`pointer-events-auto rounded-xl border px-3 py-2 text-left text-xs font-medium shadow-xl backdrop-blur-md ${
                toast.type === 'error'
                  ? 'border-red-500/40 bg-red-950/90 text-red-100'
                  : toast.type === 'warning'
                    ? 'border-amber-500/40 bg-amber-950/90 text-amber-100'
                    : toast.type === 'success'
                      ? 'border-emerald-500/40 bg-emerald-950/90 text-emerald-100'
                      : 'border-white/15 bg-zinc-900/90 text-zinc-100'
              }`}
            >
              {toast.message}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
