import React, { useMemo, useRef, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  CheckSquare,
  CopyCheck,
  Download,
  ImagePlus,
  Layers,
  Share2,
  Square,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { WorkingColorSpace } from '../../core/engine/RenderBackend';
import {
  ExportBitDepth,
  ExportCancelledError,
  ExportFormat,
  exportGradedImageTiled,
} from '../../core/engine/TiledExporter';
import { canNativeShareFile, shareOrDownloadFile } from '../../core/media/aiHandoff';
import {
  acquireFullResolutionCanvas,
  decodeImageFile,
  releaseDecodedMedia,
} from '../../core/media/decoder';
import { createZipBlob, ZipEntryInput } from '../../core/storage/zipWriter';
import { lutRegistry } from '../../store/lutRegistry';
import { BatchPhotoItem, useStudioStore } from '../../store/useStudioStore';

type BatchDeliveryMode = 'zip' | 'individual';
type BatchItemRunState = 'idle' | 'decoding' | 'rendering' | 'done' | 'error';

const SIZE_OPTIONS: Array<{ label: string; maxEdge: number | null }> = [
  { label: '原图分辨率', maxEdge: null },
  { label: '4K (4096px)', maxEdge: 4096 },
  { label: '2K (2048px)', maxEdge: 2048 },
  { label: '1280px', maxEdge: 1280 },
];

const FILE_ACCEPT =
  'image/jpeg,image/png,image/webp,image/heic,image/heif,image/x-adobe-dng,.jpg,.jpeg,.png,.webp,.heic,.heif,.dng,.arw,.cr2,.cr3,.nef,.nrw,.raf,.rw2,.orf,.pef,.srw';

export const BatchModal: React.FC = () => {
  const addInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const media = useStudioStore((s) => s.media);
  const adjustments = useStudioStore((s) => s.adjustments);
  const transform = useStudioStore((s) => s.transform);
  const batchItems = useStudioStore((s) => s.batchItems);
  const activeBatchItemId = useStudioStore((s) => s.activeBatchItemId);
  const capabilities = useStudioStore((s) => s.capabilities);

  const addFilesToBatch = useStudioStore((s) => s.addFilesToBatch);
  const selectBatchItem = useStudioStore((s) => s.selectBatchItem);
  const toggleBatchItemSelected = useStudioStore((s) => s.toggleBatchItemSelected);
  const setAllBatchSelected = useStudioStore((s) => s.setAllBatchSelected);
  const removeBatchItem = useStudioStore((s) => s.removeBatchItem);
  const clearBatch = useStudioStore((s) => s.clearBatch);
  const syncCurrentLookToBatch = useStudioStore((s) => s.syncCurrentLookToBatch);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [includeTransform, setIncludeTransform] = useState(false);
  const [format, setFormat] = useState<ExportFormat>('image/jpeg');
  const [bitDepth, setBitDepth] = useState<ExportBitDepth>(8);
  const [quality, setQuality] = useState(92);
  const [maxEdge, setMaxEdge] = useState<number | null>(null);
  const [outputColorChoice, setOutputColorChoice] = useState<'auto' | WorkingColorSpace>('auto');
  const [deliveryMode, setDeliveryMode] = useState<BatchDeliveryMode>('zip');
  const [preserveIcc, setPreserveIcc] = useState(true);
  const [preserveExif, setPreserveExif] = useState(true);
  const [stripGps, setStripGps] = useState(true);

  const [running, setRunning] = useState(false);
  const [overallProgress, setOverallProgress] = useState(0);
  const [stageText, setStageText] = useState('');
  const [itemStates, setItemStates] = useState<Record<string, { state: BatchItemRunState; note?: string }>>({});
  const [zipResult, setZipResult] = useState<{
    file: File;
    count: number;
    failedCount: number;
    durationMs: number;
  } | null>(null);

  const selectedItems = useMemo(() => batchItems.filter((b) => b.selected), [batchItems]);
  const allSelected = batchItems.length > 0 && selectedItems.length === batchItems.length;

  const handleAddFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files ? Array.from(e.target.files) : [];
    if (list.length > 0) {
      void addFilesToBatch(list);
      e.target.value = '';
    }
  };

  const handleSyncLook = () => {
    if (batchItems.length === 0) return;
    syncCurrentLookToBatch({ includeTransform, onlySelected: true });
    setZipResult(null);
  };

  const handleStartBatchExport = async () => {
    const queue: BatchPhotoItem[] = selectedItems;
    if (queue.length === 0) {
      pushToast('warning', '请先勾选至少 1 张需要导出的照片');
      return;
    }

    setRunning(true);
    setZipResult(null);
    setOverallProgress(0.01);
    setStageText('初始化批量渲染任务...');

    const initialStates: Record<string, { state: BatchItemRunState; note?: string }> = {};
    for (const item of queue) {
      initialStates[item.id] = { state: 'idle' };
    }
    setItemStates(initialStates);

    const controller = new AbortController();
    abortRef.current = controller;
    const startTime = performance.now();

    const zipEntries: ZipEntryInput[] = [];
    let successCount = 0;
    let failedCount = 0;

    try {
      for (let i = 0; i < queue.length; i++) {
        if (controller.signal.aborted) {
          throw new ExportCancelledError();
        }
        const item = queue[i];
        const isCurrentActive = item.id === activeBatchItemId && media !== null;
        const itemAdj = isCurrentActive ? adjustments : item.adjustments;
        const itemTr = isCurrentActive ? transform : item.transform;

        setItemStates((prev) => ({
          ...prev,
          [item.id]: { state: 'decoding', note: '本地解码中...' },
        }));
        setStageText(`[${i + 1}/${queue.length}] 解码 ${item.fileName}...`);

        let tempDecoded: Awaited<ReturnType<typeof decodeImageFile>> | null = null;
        try {
          const decoded = isCurrentActive
            ? media!
            : (tempDecoded = await decodeImageFile(
                item.file,
                item.fileName,
                capabilities.recommendedProxyMaxEdge,
                (stage) => setStageText(`[${i + 1}/${queue.length}] ${item.fileName} · ${stage}`),
              ));

          if (controller.signal.aborted) {
            throw new ExportCancelledError();
          }

          const lut = itemAdj.lut ? await lutRegistry.ensureLoaded(itemAdj.lut.id) : null;
          setItemStates((prev) => ({
            ...prev,
            [item.id]: { state: 'rendering', note: 'GPU 分块渲染中...' },
          }));

          const outCs: WorkingColorSpace | undefined =
            outputColorChoice === 'auto' ? undefined : outputColorChoice;

          const fullSource = await acquireFullResolutionCanvas(decoded, (stage) =>
            setStageText(`[${i + 1}/${queue.length}] ${item.fileName} · ${stage}`),
          );

          let res;
          try {
            res = await exportGradedImageTiled(
              fullSource.canvas,
              itemAdj,
              itemTr,
              lut,
              decoded.metadata,
              {
                format,
                bitDepth: format === 'image/png' ? bitDepth : 8,
                outputColorSpace: outCs,
                quality: quality / 100,
                maxEdge,
                preserveExif,
                stripGps,
                preserveIcc,
                signal: controller.signal,
                onProgress: (p) => {
                  setOverallProgress((i + p) / queue.length);
                },
              },
            );
          } finally {
            if (fullSource.shouldRelease) {
              fullSource.canvas.width = 0;
              fullSource.canvas.height = 0;
            }
          }

          if (deliveryMode === 'zip') {
            const bytes = new Uint8Array(await res.blob.arrayBuffer());
            zipEntries.push({ name: res.file.name, bytes });
          } else {
            await shareOrDownloadFile(res.file, { preferShare: false });
          }

          successCount++;
          setItemStates((prev) => ({
            ...prev,
            [item.id]: {
              state: 'done',
              note: `${res.width}×${res.height} · ${(res.blob.size / 1024).toFixed(0)} KB`,
            },
          }));
        } catch (itemErr) {
          if (itemErr instanceof ExportCancelledError) {
            throw itemErr;
          }
          failedCount++;
          const msg = itemErr instanceof Error ? itemErr.message : '渲染失败';
          setItemStates((prev) => ({
            ...prev,
            [item.id]: { state: 'error', note: msg },
          }));
        } finally {
          // Immediately free non-active decoded full-res canvases to keep mobile RAM flat
          if (tempDecoded) {
            releaseDecodedMedia(tempDecoded);
          }
        }
        setOverallProgress((i + 1) / queue.length);
      }

      if (deliveryMode === 'zip' && zipEntries.length > 0) {
        setStageText('正在本地打包 ZIP 压缩包...');
        const zipBlob = createZipBlob(zipEntries);
        const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
        const zipFile = new File([zipBlob], `color-studio-batch-${stamp}.zip`, {
          type: 'application/zip',
        });
        setZipResult({
          file: zipFile,
          count: successCount,
          failedCount,
          durationMs: Math.round(performance.now() - startTime),
        });
        pushToast(
          'success',
          `批量导出完成：已本地打包 ${successCount} 张照片（${(zipBlob.size / 1024).toFixed(0)} KB）`,
        );
      } else if (deliveryMode === 'individual') {
        pushToast('success', `批量逐张导出完成：成功 ${successCount} 张${failedCount ? `，失败 ${failedCount} 张` : ''}`);
      }
    } catch (err) {
      if (err instanceof ExportCancelledError) {
        pushToast('info', `已取消批量导出（已完成 ${successCount}/${queue.length} 张）`);
      } else {
        const msg = err instanceof Error ? err.message : '批量导出异常';
        pushToast('error', msg);
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  const canShareZip = zipResult ? canNativeShareFile(zipResult.file) : false;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={() => !running && setActiveModal('none')}
      data-testid="modal-batch"
    >
      <input
        ref={addInputRef}
        type="file"
        multiple
        accept={FILE_ACCEPT}
        onChange={handleAddFiles}
        className="hidden"
        data-testid="batch-add-input"
      />

      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-white/15 bg-[#12141a] shadow-2xl sm:rounded-2xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-amber-400" />
            <div>
              <h2 className="text-sm font-semibold text-white">批量调色与原分辨率导出</h2>
              <p className="text-[11px] text-zinc-400">
                逐张本地 GPU 渲染并即时释放内存 · 支持一键同步当前 CGP 调色方案
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={() => setActiveModal('none')}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white disabled:opacity-40"
            data-testid="btn-close-batch"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="studio-scroll flex-1 space-y-4 overflow-y-auto p-4 pb-safe">
          {/* Action Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={running}
                onClick={() => addInputRef.current?.click()}
                className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-white/10 disabled:opacity-40"
                data-testid="btn-batch-add-photos"
              >
                <ImagePlus className="h-3.5 w-3.5 text-amber-400" />
                <span>添加照片（支持多选/RAW）</span>
              </button>

              {batchItems.length > 0 && (
                <button
                  type="button"
                  disabled={running}
                  onClick={() => setAllBatchSelected(!allSelected)}
                  className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-white/10"
                >
                  {allSelected ? <CheckSquare className="h-3.5 w-3.5 text-amber-400" /> : <Square className="h-3.5 w-3.5" />}
                  <span>{allSelected ? '取消全选' : '全选'}</span>
                </button>
              )}
            </div>

            {batchItems.length > 0 && (
              <button
                type="button"
                disabled={running}
                onClick={clearBatch}
                className="text-[11px] text-zinc-400 hover:text-red-300 disabled:opacity-40"
              >
                清空队列
              </button>
            )}
          </div>

          {/* Sync Current Look Card */}
          {batchItems.length > 0 && (
            <div className="flex flex-col gap-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="text-xs font-semibold text-amber-200">
                  同步当前画布调色方案至已勾选照片（{selectedItems.length} 张）
                </div>
                <label className="flex items-center gap-1.5 text-[11px] text-amber-100/80">
                  <input
                    type="checkbox"
                    checked={includeTransform}
                    disabled={running}
                    onChange={(e) => setIncludeTransform(e.target.checked)}
                    className="h-3.5 w-3.5 accent-amber-500"
                  />
                  <span>同时同步旋转 / 裁剪比例</span>
                </label>
              </div>
              <button
                type="button"
                disabled={running || selectedItems.length === 0}
                onClick={handleSyncLook}
                className="flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-black hover:bg-amber-400 disabled:opacity-40"
                data-testid="btn-batch-sync-look"
              >
                <CopyCheck className="h-4 w-4" />
                <span>一键同步方案</span>
              </button>
            </div>
          )}

          {/* Queue List */}
          {batchItems.length === 0 ? (
            <div className="flex flex-col items-center rounded-xl border border-dashed border-white/15 bg-white/[0.02] px-4 py-8 text-center">
              <Layers className="h-8 w-8 text-zinc-500" />
              <p className="mt-2 text-xs font-medium text-zinc-300">当前批量队列为空</p>
              <p className="mt-1 text-[11px] text-zinc-500">
                点击上方「添加照片」或在主界面一次多选多张照片，即可使用同一套 AI / 预设方案批量出片。
              </p>
            </div>
          ) : (
            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1" data-testid="batch-queue-list">
              {batchItems.map((item) => {
                const isActive = item.id === activeBatchItemId;
                const runState = itemStates[item.id];
                return (
                  <div
                    key={item.id}
                    className={`flex items-center gap-2.5 rounded-xl border p-2 transition-colors ${
                      isActive
                        ? 'border-amber-400/50 bg-amber-500/10'
                        : 'border-white/10 bg-white/[0.02]'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={running}
                      onClick={() => toggleBatchItemSelected(item.id)}
                      className="shrink-0 text-zinc-300 hover:text-amber-300"
                    >
                      {item.selected ? (
                        <CheckSquare className="h-4 w-4 text-amber-400" />
                      ) : (
                        <Square className="h-4 w-4 text-zinc-500" />
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={running}
                      onClick={() => {
                        void selectBatchItem(item.id);
                        setActiveModal('none');
                      }}
                      className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-900 ring-1 ring-white/10"
                      title="在工作台中打开此照片微调"
                    >
                      {item.thumbUrl ? (
                        <img
                          src={item.thumbUrl}
                          alt={item.fileName}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span className="font-mono text-[9px] text-amber-300 uppercase">
                          {item.fileName.split('.').pop()?.slice(0, 4) || 'IMG'}
                        </span>
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-medium text-zinc-100">{item.fileName}</span>
                        {isActive && (
                          <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-amber-300">
                            编辑中
                          </span>
                        )}
                        {item.syncedLookLabel && (
                          <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] text-emerald-300">
                            {item.syncedLookLabel}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 font-mono text-[10px] text-zinc-400">
                        <span>{(item.fileSize / 1024).toFixed(0)} KB</span>
                        {runState?.note && (
                          <span
                            className={
                              runState.state === 'error'
                                ? 'text-red-300'
                                : runState.state === 'done'
                                  ? 'text-emerald-300'
                                  : 'text-amber-300'
                            }
                          >
                            · {runState.note}
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={running}
                      onClick={() => void removeBatchItem(item.id)}
                      className="rounded-lg p-1.5 text-zinc-500 hover:bg-white/10 hover:text-red-300 disabled:opacity-30"
                      title="移出批量队列"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Export Settings Grid */}
          {batchItems.length > 0 && (
            <div className="space-y-3 rounded-xl border border-white/10 bg-white/[0.02] p-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-300">输出格式</label>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        ['image/jpeg', 'JPEG'],
                        ['image/png', 'PNG'],
                        ['image/webp', 'WebP'],
                      ] as const
                    ).map(([f, label]) => (
                      <button
                        key={f}
                        type="button"
                        disabled={running}
                        onClick={() => setFormat(f)}
                        className={`rounded-lg border py-1.5 text-[11px] font-medium ${
                          format === f
                            ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                            : 'border-white/10 bg-white/[0.03] text-zinc-400'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-300">保存方式</label>
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      disabled={running}
                      onClick={() => setDeliveryMode('zip')}
                      className={`flex items-center justify-center gap-1 rounded-lg border py-1.5 text-[11px] font-medium ${
                        deliveryMode === 'zip'
                          ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                          : 'border-white/10 bg-white/[0.03] text-zinc-400'
                      }`}
                      data-testid="batch-mode-zip"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      <span>打包 ZIP</span>
                    </button>
                    <button
                      type="button"
                      disabled={running}
                      onClick={() => setDeliveryMode('individual')}
                      className={`flex items-center justify-center gap-1 rounded-lg border py-1.5 text-[11px] font-medium ${
                        deliveryMode === 'individual'
                          ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                          : 'border-white/10 bg-white/[0.03] text-zinc-400'
                      }`}
                      data-testid="batch-mode-individual"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>逐张下载</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-300">输出尺寸</label>
                  <div className="grid grid-cols-2 gap-1">
                    {SIZE_OPTIONS.map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        disabled={running}
                        onClick={() => setMaxEdge(opt.maxEdge)}
                        className={`rounded-lg border py-1 text-[10px] font-medium ${
                          maxEdge === opt.maxEdge
                            ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                            : 'border-white/10 bg-white/[0.03] text-zinc-400'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-zinc-300">输出色彩空间</label>
                  <div className="grid grid-cols-2 gap-1">
                    {(
                      [
                        ['auto', '保持原图'],
                        ['srgb', 'sRGB'],
                        ['display-p3', 'Display P3'],
                        ['adobe-rgb', 'Adobe RGB'],
                      ] as const
                    ).map(([cs, label]) => (
                      <button
                        key={cs}
                        type="button"
                        disabled={running}
                        onClick={() => setOutputColorChoice(cs)}
                        className={`rounded-lg border py-1 text-[10px] font-medium ${
                          outputColorChoice === cs
                            ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                            : 'border-white/10 bg-white/[0.03] text-zinc-400'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {format === 'image/png' ? (
                <div className="flex items-center justify-between text-xs">
                  <span className="text-zinc-300">PNG 位深</span>
                  <div className="flex gap-1.5">
                    {([8, 16] as const).map((d) => (
                      <button
                        key={d}
                        type="button"
                        disabled={running}
                        onClick={() => setBitDepth(d)}
                        className={`rounded-md border px-2.5 py-1 text-[11px] font-medium ${
                          bitDepth === d
                            ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                            : 'border-white/10 bg-white/[0.03] text-zinc-400'
                        }`}
                      >
                        {d}-bit
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="text-zinc-300">JPEG / WebP 质量</span>
                    <span className="font-mono text-amber-300">{quality}%</span>
                  </div>
                  <input
                    type="range"
                    min={60}
                    max={100}
                    value={quality}
                    disabled={running}
                    onChange={(e) => setQuality(Number(e.target.value))}
                    className="studio-slider h-4 w-full"
                  />
                </div>
              )}

              <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-zinc-300">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={preserveIcc}
                    disabled={running || format === 'image/webp'}
                    onChange={(e) => setPreserveIcc(e.target.checked)}
                    className="h-3.5 w-3.5 accent-amber-500"
                  />
                  <span>保留 ICC</span>
                </label>
                {format === 'image/jpeg' && (
                  <>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={preserveExif}
                        disabled={running}
                        onChange={(e) => setPreserveExif(e.target.checked)}
                        className="h-3.5 w-3.5 accent-amber-500"
                      />
                      <span>保留 EXIF</span>
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={stripGps}
                        disabled={running || !preserveExif}
                        onChange={(e) => setStripGps(e.target.checked)}
                        className="h-3.5 w-3.5 accent-amber-500"
                      />
                      <span>移除 GPS 隐私</span>
                    </label>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Running Progress */}
          {running && (
            <div className="space-y-2 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3">
              <div className="flex items-center justify-between text-xs text-amber-200">
                <span className="truncate">{stageText}</span>
                <span className="ml-2 shrink-0 font-mono">{Math.round(overallProgress * 100)}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/40">
                <div
                  className="h-full bg-amber-400 transition-all duration-150"
                  style={{ width: `${Math.round(overallProgress * 100)}%` }}
                />
              </div>
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-white/10 py-1.5 text-xs text-zinc-200 hover:bg-red-500/30"
                data-testid="btn-batch-cancel"
              >
                <XCircle className="h-3.5 w-3.5" />
                <span>取消批量导出</span>
              </button>
            </div>
          )}

          {/* ZIP Completed Banner */}
          {zipResult && (
            <div
              className="space-y-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3"
              data-testid="batch-zip-result"
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                <span>
                  批量打包完成 · {zipResult.count} 张成功
                  {zipResult.failedCount > 0 ? ` · ${zipResult.failedCount} 张失败` : ''} ·{' '}
                  {(zipResult.file.size / 1024).toFixed(0)} KB · {zipResult.durationMs}ms
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {canShareZip && (
                  <button
                    type="button"
                    onClick={() =>
                      void shareOrDownloadFile(zipResult.file, {
                        preferShare: true,
                        title: zipResult.file.name,
                      })
                    }
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-amber-500 py-2 text-xs font-semibold text-black hover:bg-amber-400"
                  >
                    <Share2 className="h-4 w-4" />
                    <span>系统分享 ZIP</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void shareOrDownloadFile(zipResult.file, { preferShare: false })}
                  className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold ${
                    canShareZip
                      ? 'border border-white/15 bg-white/10 text-white hover:bg-white/15'
                      : 'col-span-full bg-amber-500 text-black hover:bg-amber-400'
                  }`}
                  data-testid="btn-download-batch-zip"
                >
                  <Download className="h-4 w-4" />
                  <span>下载 ZIP ({zipResult.file.name})</span>
                </button>
              </div>
            </div>
          )}

          {/* Start Batch Export Button */}
          {batchItems.length > 0 && !running && (
            <button
              type="button"
              disabled={selectedItems.length === 0}
              onClick={() => void handleStartBatchExport()}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 py-3 text-xs font-semibold text-black shadow-lg shadow-amber-500/20 hover:bg-amber-400 disabled:opacity-40"
              data-testid="btn-start-batch-export"
            >
              <Archive className="h-4 w-4" />
              <span>
                开始批量导出已选 {selectedItems.length} 张照片（
                {deliveryMode === 'zip' ? '本地打包 ZIP' : '逐张下载'}）
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
