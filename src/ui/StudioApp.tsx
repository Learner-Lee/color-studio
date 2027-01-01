import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Contrast,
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
import { ExportModal } from './modals/ExportModal';
import { ProjectsModal } from './modals/ProjectsModal';
import { DiagnosticsModal } from './modals/DiagnosticsModal';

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
  const importFile = useStudioStore((s) => s.importFile);
  const media = useStudioStore((s) => s.media);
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
    const file = e.target.files?.[0];
    if (file) {
      void importFile(file);
      e.target.value = '';
    }
  };

  // Drag & drop photo anywhere onto studio
  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void importFile(file);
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
      {/* Hidden File Picker (supports JPEG, PNG, WebP, HEIC/HEIF, and real LibRaw WASM camera RAW/ProRAW) */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/x-adobe-dng,.jpg,.jpeg,.png,.webp,.heic,.heif,.dng,.arw,.cr2,.cr3,.nef,.nrw,.raf,.rw2,.orf,.pef,.srw"
        onChange={handleFileChange}
        className="hidden"
        data-testid="file-import-input"
      />

      {/* =================================================================== */}
      {/* TOP BAR (Safe-Area Aware Mobile + Full Workstation Desktop Header)  */}
      {/* =================================================================== */}
      <header className="pt-safe z-20 flex shrink-0 items-center justify-between border-b border-white/10 bg-[#101218]/95 px-3 py-2 backdrop-blur-md">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setActiveModal('projects')}
            title="本地项目、预设、历史与样片"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10"
            data-testid="btn-projects"
          >
            <FolderOpen className="h-4 w-4" />
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="hidden truncate text-sm font-semibold tracking-tight text-white sm:inline">
                AI Color Grading Studio
              </span>
              <span className="truncate text-xs font-semibold tracking-tight text-white sm:hidden">
                ColorStudio
              </span>
              <span className="hidden shrink-0 whitespace-nowrap rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300 sm:inline">
                CGP 1.1
              </span>
            </div>
            {media && (
              <p className="max-w-[115px] truncate font-mono text-[10px] text-zinc-400 sm:max-w-none sm:text-zinc-500">
                {media.metadata.fileName} · {media.originalWidth}×{media.originalHeight} ·{' '}
                {media.metadata.colorSpace.toUpperCase()}
              </p>
            )}
          </div>
        </div>

        {/* Center/Right Controls */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/10 bg-white/5 px-2.5 text-xs font-medium text-zinc-100 hover:bg-white/10"
            data-testid="btn-import-photo"
          >
            <ImagePlus className="h-4 w-4 text-amber-400" />
            <span>导入</span>
          </button>

          <div className="flex shrink-0 items-center rounded-xl border border-white/10 bg-white/[0.03] p-0.5">
            <button
              type="button"
              disabled={!canUndo}
              onClick={undo}
              title="撤销 (Ctrl/Cmd+Z)"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-200 hover:bg-white/10 disabled:opacity-30"
              data-testid="btn-undo"
            >
              <Undo2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={redo}
              title="重做 (Ctrl/Cmd+Shift+Z)"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-200 hover:bg-white/10 disabled:opacity-30"
              data-testid="btn-redo"
            >
              <Redo2 className="h-4 w-4" />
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
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10"
            data-testid="btn-diagnostics"
          >
            <Info className="h-4 w-4" />
          </button>

          <button
            type="button"
            disabled={!media}
            onClick={() => setActiveModal('export')}
            className="flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-amber-500 px-3 text-xs font-semibold text-black shadow-md shadow-amber-500/20 hover:bg-amber-400 disabled:opacity-40"
            data-testid="btn-open-export"
          >
            <Download className="h-4 w-4" />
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

        {/* Center Hero Canvas Viewport */}
        <section className="relative flex min-h-0 flex-1 flex-col">
          <GradingViewport
            onCaptureThumbnailReady={handleCaptureReady}
            onRequestImport={() => fileInputRef.current?.click()}
          />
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
