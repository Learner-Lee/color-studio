import { CgpDocument, GradingAdjustments, TransformAdjustments } from '../cgp/types';

const DB_NAME = 'ai_color_grading_studio_v1';
const DB_VERSION = 1;

const STORE_DRAFT = 'active_draft';
const STORE_PROJECTS = 'projects';
const STORE_PRESETS = 'presets';

export interface ActiveDraftRecord {
  key: 'current';
  fileName: string;
  sampleId?: string | null;
  blob?: Blob | null;
  adjustments: GradingAdjustments;
  transform: TransformAdjustments;
  cgpDocument: CgpDocument | null;
  activeRecommendationId: string | null;
  updatedAt: number;
}

export interface SavedProjectRecord {
  id: string;
  name: string;
  fileName: string;
  sampleId?: string | null;
  blob?: Blob | null;
  thumbnailDataUrl: string;
  adjustments: GradingAdjustments;
  transform: TransformAdjustments;
  cgpDocument: CgpDocument | null;
  activeRecommendationId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface LocalPresetRecord {
  id: string;
  name: string;
  tags: string[];
  adjustments: GradingAdjustments;
  createdAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前环境不支持 IndexedDB'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_DRAFT)) {
        db.createObjectStore(STORE_DRAFT, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_PRESETS)) {
        db.createObjectStore(STORE_PRESETS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('打开本地数据库失败'));
  });
}

function runTx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = action(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB 操作失败'));
        tx.oncomplete = () => db.close();
        tx.onerror = () => db.close();
      }),
  );
}

// --- Active Draft (iOS Safari background reload protection) ---
export async function saveActiveDraft(draft: Omit<ActiveDraftRecord, 'key' | 'updatedAt'>): Promise<void> {
  const record: ActiveDraftRecord = {
    ...draft,
    key: 'current',
    updatedAt: Date.now(),
  };
  await runTx(STORE_DRAFT, 'readwrite', (s) => s.put(record));
}

export async function loadActiveDraft(): Promise<ActiveDraftRecord | null> {
  try {
    const rec = await runTx<ActiveDraftRecord | undefined>(STORE_DRAFT, 'readonly', (s) =>
      s.get('current'),
    );
    return rec ?? null;
  } catch {
    return null;
  }
}

export async function clearActiveDraft(): Promise<void> {
  await runTx(STORE_DRAFT, 'readwrite', (s) => s.delete('current'));
}

// --- Projects ---
export async function saveProject(project: SavedProjectRecord): Promise<void> {
  await runTx(STORE_PROJECTS, 'readwrite', (s) => s.put(project));
}

export async function listProjects(): Promise<SavedProjectRecord[]> {
  try {
    const all = await runTx<SavedProjectRecord[]>(STORE_PROJECTS, 'readonly', (s) => s.getAll());
    return (all ?? []).sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export async function deleteProject(id: string): Promise<void> {
  await runTx(STORE_PROJECTS, 'readwrite', (s) => s.delete(id));
}

// --- Local Presets ---
export async function saveLocalPreset(preset: LocalPresetRecord): Promise<void> {
  await runTx(STORE_PRESETS, 'readwrite', (s) => s.put(preset));
}

export async function listLocalPresets(): Promise<LocalPresetRecord[]> {
  try {
    const all = await runTx<LocalPresetRecord[]>(STORE_PRESETS, 'readonly', (s) => s.getAll());
    return (all ?? []).sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function deleteLocalPreset(id: string): Promise<void> {
  await runTx(STORE_PRESETS, 'readwrite', (s) => s.delete(id));
}

// --- Privacy & Cache Cleanup ---
export async function clearAllLocalStorageData(): Promise<void> {
  await Promise.all([
    runTx(STORE_DRAFT, 'readwrite', (s) => s.clear()).catch(() => undefined),
    runTx(STORE_PROJECTS, 'readwrite', (s) => s.clear()).catch(() => undefined),
    runTx(STORE_PRESETS, 'readwrite', (s) => s.clear()).catch(() => undefined),
  ]);
}

export async function estimateStorageUsage(): Promise<{ usageBytes: number; quotaBytes: number } | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
  try {
    const est = await navigator.storage.estimate();
    return {
      usageBytes: est.usage ?? 0,
      quotaBytes: est.quota ?? 0,
    };
  } catch {
    return null;
  }
}
