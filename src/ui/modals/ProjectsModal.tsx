import React, { useEffect, useState } from 'react';
import {
  Bookmark,
  FolderOpen,
  History,
  Image as ImageIcon,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { BUILT_IN_SAMPLES } from '../../core/cgp/presets';
import { estimateStorageUsage } from '../../core/storage/studioDb';
import { useStudioStore } from '../../store/useStudioStore';

interface ProjectsModalProps {
  captureThumbnail: () => string;
}

export const ProjectsModal: React.FC<ProjectsModalProps> = ({ captureThumbnail }) => {
  const [tab, setTab] = useState<'projects' | 'presets' | 'history' | 'samples'>('projects');
  const [newName, setNewName] = useState('');
  const [storageText, setStorageText] = useState<string>('');

  const media = useStudioStore((s) => s.media);
  const savedProjects = useStudioStore((s) => s.savedProjects);
  const localPresets = useStudioStore((s) => s.localPresets);
  const history = useStudioStore((s) => s.history);
  const historyIndex = useStudioStore((s) => s.historyIndex);

  const setActiveModal = useStudioStore((s) => s.setActiveModal);
  const saveCurrentAsProject = useStudioStore((s) => s.saveCurrentAsProject);
  const openSavedProject = useStudioStore((s) => s.openSavedProject);
  const removeSavedProject = useStudioStore((s) => s.removeSavedProject);
  const saveCurrentAsPreset = useStudioStore((s) => s.saveCurrentAsPreset);
  const applyLocalPreset = useStudioStore((s) => s.applyLocalPreset);
  const removeLocalPreset = useStudioStore((s) => s.removeLocalPreset);
  const jumpToHistory = useStudioStore((s) => s.jumpToHistory);
  const loadBuiltInSample = useStudioStore((s) => s.loadBuiltInSample);
  const wipeAllLocalData = useStudioStore((s) => s.wipeAllLocalData);

  useEffect(() => {
    void estimateStorageUsage().then((est) => {
      if (!est) return;
      const mb = (est.usageBytes / (1024 * 1024)).toFixed(1);
      setStorageText(`已用本地存储：${mb} MB`);
    });
  }, [savedProjects.length, localPresets.length]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={() => setActiveModal('none')}
      data-testid="modal-projects"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-white/15 bg-[#12141a] shadow-2xl sm:rounded-2xl"
      >
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-white">本地项目、预设与编辑历史</h2>
            <p className="text-[11px] text-zinc-400">
              全部保存于本机 IndexedDB · 不上传服务器 {storageText ? `· ${storageText}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveModal('none')}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-4 gap-1 border-b border-white/10 bg-black/20 p-2">
          {(
            [
              ['projects', '项目', FolderOpen],
              ['presets', '预设', Bookmark],
              ['history', '历史', History],
              ['samples', '样片', ImageIcon],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
                tab === id ? 'bg-amber-500 text-black' : 'text-zinc-300 hover:bg-white/5'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="studio-scroll flex-1 overflow-y-auto p-4 pb-safe">
          {tab === 'projects' && (
            <div className="space-y-3">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="输入项目名称（留空使用文件名）"
                  className="flex-1 rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-amber-400"
                />
                <button
                  type="button"
                  disabled={!media}
                  onClick={() => {
                    const thumb = captureThumbnail();
                    void saveCurrentAsProject(newName, thumb);
                    setNewName('');
                  }}
                  className="flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-black hover:bg-amber-400 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  保存当前
                </button>
              </div>

              {savedProjects.length === 0 ? (
                <p className="py-8 text-center text-xs text-zinc-500">
                  暂无已保存的项目。当前编辑会话会自动草稿持久化防丢。
                </p>
              ) : (
                <div className="space-y-2">
                  {savedProjects.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-2"
                    >
                      <div className="h-12 w-16 shrink-0 overflow-hidden rounded-lg bg-zinc-900">
                        {p.thumbnailDataUrl && (
                          <img src={p.thumbnailDataUrl} alt={p.name} className="h-full w-full object-cover" />
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void openSavedProject(p)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="truncate text-xs font-semibold text-zinc-100">{p.name}</div>
                        <div className="text-[10px] text-zinc-500">
                          {p.fileName} · {new Date(p.updatedAt).toLocaleString()}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeSavedProject(p.id)}
                        className="rounded-lg p-2 text-zinc-500 hover:bg-red-500/20 hover:text-red-300"
                        title="删除项目"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'presets' && (
            <div className="space-y-3">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="输入本地预设名称..."
                  className="flex-1 rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-amber-400"
                />
                <button
                  type="button"
                  onClick={() => {
                    void saveCurrentAsPreset(newName);
                    setNewName('');
                  }}
                  className="flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-black hover:bg-amber-400"
                >
                  <Save className="h-3.5 w-3.5" />
                  存为预设
                </button>
              </div>

              {localPresets.length === 0 ? (
                <p className="py-8 text-center text-xs text-zinc-500">暂无本地预设。</p>
              ) : (
                <div className="space-y-2">
                  {localPresets.map((preset) => (
                    <div
                      key={preset.id}
                      className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          void applyLocalPreset(preset);
                          setActiveModal('none');
                        }}
                        className="flex-1 text-left"
                      >
                        <div className="text-xs font-semibold text-zinc-100">{preset.name}</div>
                        <div className="text-[10px] text-zinc-500">
                          {new Date(preset.createdAt).toLocaleString()}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeLocalPreset(preset.id)}
                        className="rounded-lg p-1.5 text-zinc-500 hover:bg-red-500/20 hover:text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'history' && (
            <div className="space-y-1.5">
              {history.map((entry, idx) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => jumpToHistory(idx)}
                  className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
                    idx === historyIndex
                      ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                      : idx > historyIndex
                        ? 'border-white/5 bg-white/[0.01] text-zinc-500'
                        : 'border-white/10 bg-white/[0.03] text-zinc-200 hover:bg-white/[0.07]'
                  }`}
                >
                  <span className="font-medium">
                    #{idx + 1} · {entry.label}
                  </span>
                  <span className="font-mono text-[10px] opacity-70">
                    {new Date(entry.timestamp).toLocaleTimeString()}
                  </span>
                </button>
              ))}
            </div>
          )}

          {tab === 'samples' && (
            <div className="space-y-2.5">
              <p className="rounded-lg bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200/90">
                此处用于切换内置测试原图（点击会替换当前画布照片，原文件不受影响）。如需仅套用风格保留当前照片，请使用「AI 推荐」面板中的内置参考风格组。
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {BUILT_IN_SAMPLES.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      void loadBuiltInSample(s.id, true);
                      setActiveModal('none');
                    }}
                    className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.03] text-left hover:border-amber-400/60"
                  >
                    <img src={s.url} alt={s.name} className="aspect-[3/2] w-full object-cover" />
                    <div className="p-2">
                      <div className="text-xs font-semibold text-white">{s.name}</div>
                      <div className="text-[10px] text-zinc-400">{s.subtitle}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Privacy Cleanup Footer */}
          <div className="mt-5 flex items-center justify-between border-t border-white/10 pt-3">
            <span className="text-[11px] text-zinc-500">隐私清理：清空本机草稿、项目与预设</span>
            <button
              type="button"
              onClick={() => void wipeAllLocalData()}
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[11px] font-medium text-red-300 hover:bg-red-500/20"
            >
              清理本地数据
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
