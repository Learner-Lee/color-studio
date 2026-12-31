import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearAllLocalStorageData,
  deleteLocalPreset,
  deleteProject,
  listLocalPresets,
  listProjects,
  loadActiveDraft,
  saveActiveDraft,
  saveLocalPreset,
  saveProject,
} from '@/core/storage/studioDb';
import { createDefaultAdjustments, createDefaultTransform } from '@/core/cgp/defaults';
import { SAMPLE_CGP_DOCUMENTS } from '@/core/cgp/presets';
import { useStudioStore } from '@/store/useStudioStore';

describe('IndexedDB Persistence & Zustand Studio Store Integration', () => {
  beforeEach(async () => {
    await clearAllLocalStorageData();
    useStudioStore.setState({
      adjustments: createDefaultAdjustments(),
      transform: createDefaultTransform(),
      cgpDocument: null,
      activeRecommendationId: null,
      compareRecommendationId: null,
      compareMode: 'none',
      localPresets: [],
      savedProjects: [],
      history: [
        {
          id: 'init',
          label: '初始状态',
          timestamp: Date.now(),
          adjustments: createDefaultAdjustments(),
          transform: createDefaultTransform(),
        },
      ],
      historyIndex: 0,
    });
  });

  it('persists and restores active draft, saved projects, and local presets in IndexedDB', async () => {
    const adj = createDefaultAdjustments();
    adj.light.exposure_ev = 0.45;
    const tr = createDefaultTransform();
    tr.rotate_deg = 90;

    await saveActiveDraft({
      fileName: 'iphone_beach.jpg',
      sampleId: null,
      blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/jpeg' }),
      adjustments: adj,
      transform: tr,
      cgpDocument: SAMPLE_CGP_DOCUMENTS.seaside_golden_hour,
      activeRecommendationId: 'coastal_film',
    });

    const restored = await loadActiveDraft();
    expect(restored).not.toBeNull();
    expect(restored!.fileName).toBe('iphone_beach.jpg');
    expect(restored!.adjustments.light.exposure_ev).toBe(0.45);
    expect(restored!.transform.rotate_deg).toBe(90);
    expect(restored!.activeRecommendationId).toBe('coastal_film');

    await saveLocalPreset({
      id: 'p1',
      name: '胶片人像',
      tags: ['人像'],
      adjustments: adj,
      createdAt: Date.now(),
    });
    expect((await listLocalPresets()).map((p) => p.name)).toEqual(['胶片人像']);
    await deleteLocalPreset('p1');
    expect(await listLocalPresets()).toHaveLength(0);

    await saveProject({
      id: 'proj1',
      name: '夏日海滩',
      fileName: 'beach.jpg',
      thumbnailDataUrl: 'data:image/jpeg;base64,AA==',
      adjustments: adj,
      transform: tr,
      cgpDocument: null,
      activeRecommendationId: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    expect((await listProjects()).map((p) => p.name)).toEqual(['夏日海滩']);
    await deleteProject('proj1');
    expect(await listProjects()).toHaveLength(0);
  });

  it('supports CGP import, recommendation switching, undo/redo history, and non-destructive transform', async () => {
    const store = useStudioStore.getState();

    const importRes = store.importCgpText(JSON.stringify(SAMPLE_CGP_DOCUMENTS.seaside_golden_hour));
    expect(importRes.ok).toBe(true);
    expect(useStudioStore.getState().activeRecommendationId).toBe('coastal_film');
    expect(useStudioStore.getState().adjustments.light.highlights).toBe(-26);

    // Manual edit + commit history
    useStudioStore.getState().setLightParam('exposure_ev', 0.75);
    useStudioStore.getState().commitHistory('手动提亮曝光');
    expect(useStudioStore.getState().adjustments.light.exposure_ev).toBe(0.75);

    // Undo restores previous recommendation state
    useStudioStore.getState().undo();
    expect(useStudioStore.getState().adjustments.light.exposure_ev).toBe(-0.05);

    // Redo re-applies manual edit
    useStudioStore.getState().redo();
    expect(useStudioStore.getState().adjustments.light.exposure_ev).toBe(0.75);

    // Non-destructive transform & reset
    useStudioStore.getState().rotate90('cw');
    useStudioStore.getState().setStraighten(4.5);
    expect(useStudioStore.getState().transform.rotate_deg).toBe(90);
    expect(useStudioStore.getState().transform.straighten_deg).toBe(4.5);
    useStudioStore.getState().resetTransform();
    expect(useStudioStore.getState().transform.rotate_deg).toBe(0);
    expect(useStudioStore.getState().transform.straighten_deg).toBe(0);

    // Save & apply local preset
    await useStudioStore.getState().saveCurrentAsPreset('海边定制版');
    expect(useStudioStore.getState().localPresets).toHaveLength(1);
    useStudioStore.getState().resetAllAdjustments();
    expect(useStudioStore.getState().adjustments.light.exposure_ev).toBe(0);
    await useStudioStore.getState().applyLocalPreset(useStudioStore.getState().localPresets[0]);
    expect(useStudioStore.getState().adjustments.light.exposure_ev).toBe(0.75);

    // Built-in style pack strictly applies grading looks without touching current user photo (media / sampleId / transform)
    const fakeUserMedia = { originalWidth: 4032, originalHeight: 3024 } as never;
    useStudioStore.setState({ media: fakeUserMedia, sampleId: null });
    useStudioStore.getState().rotate90('cw');
    await useStudioStore.getState().applyStylePack('urban_neon_night');
    expect(useStudioStore.getState().media).toBe(fakeUserMedia);
    expect(useStudioStore.getState().sampleId).toBeNull();
    expect(useStudioStore.getState().transform.rotate_deg).toBe(90);
    expect(useStudioStore.getState().activeRecommendationId).toBe('hk_neon_retro');
    expect(useStudioStore.getState().adjustments.details.grain).toBe(22);
  });
});
