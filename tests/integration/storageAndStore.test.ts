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
import {
  createDefaultAdjustments,
  createDefaultTransform,
  isIdentityAdjustments,
} from '@/core/cgp/defaults';
import { EXAMPLE_CGP_DOCUMENT } from '@/core/cgp/presets';
import { useStudioStore } from '@/store/useStudioStore';

describe('IndexedDB Persistence & Zustand Studio Store Integration', () => {
  beforeEach(async () => {
    await clearAllLocalStorageData();
    useStudioStore.setState({
      media: null,
      videoMedia: null,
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
      blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/jpeg' }),
      adjustments: adj,
      transform: tr,
      cgpDocument: EXAMPLE_CGP_DOCUMENT,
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
      blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/jpeg' }),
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

    const importRes = store.importCgpText(JSON.stringify(EXAMPLE_CGP_DOCUMENT));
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

    // Built-in style preset strictly applies pure grading params without touching user photo
    const fakeUserMedia = { originalWidth: 4032, originalHeight: 3024 } as never;
    useStudioStore.setState({ media: fakeUserMedia });
    useStudioStore.getState().rotate90('cw');
    await useStudioStore.getState().applyBuiltInStylePreset('hk_neon_retro');
    expect(useStudioStore.getState().media).toBe(fakeUserMedia);
    expect(useStudioStore.getState().transform.rotate_deg).toBe(90);
    expect(useStudioStore.getState().activeBuiltInPresetId).toBe('hk_neon_retro');
    expect(useStudioStore.getState().adjustments.details.grain).toBe(22);

    // Clicking the already-active preset again toggles back to original ungraded state
    await useStudioStore.getState().applyBuiltInStylePreset('hk_neon_retro');
    expect(useStudioStore.getState().activeBuiltInPresetId).toBeNull();
    expect(isIdentityAdjustments(useStudioStore.getState().adjustments)).toBe(true);
    expect(useStudioStore.getState().media).toBe(fakeUserMedia);

    // Clicking the already-active AI recommendation again also toggles back to original
    await useStudioStore.getState().selectRecommendation('coastal_film');
    expect(useStudioStore.getState().activeRecommendationId).toBe('coastal_film');
    await useStudioStore.getState().selectRecommendation('coastal_film');
    expect(useStudioStore.getState().activeRecommendationId).toBeNull();
    expect(isIdentityAdjustments(useStudioStore.getState().adjustments)).toBe(true);
  });

  it('manages Phase 2 batch queue sync, soft proofing, gamut warning, and backend preferences', async () => {
    // Soft proofing & gamut warning toggles
    useStudioStore.getState().setSoftProof('srgb');
    expect(useStudioStore.getState().softProof).toBe('srgb');
    useStudioStore.getState().toggleGamutWarning();
    expect(useStudioStore.getState().showGamutWarning).toBe(true);
    // Turning soft proof off auto-disables gamut warning
    useStudioStore.getState().setSoftProof('off');
    expect(useStudioStore.getState().showGamutWarning).toBe(false);

    // Input color space override & preferred backend
    useStudioStore.getState().setInputColorSpaceOverride('adobe-rgb');
    expect(useStudioStore.getState().inputColorSpaceOverride).toBe('adobe-rgb');
    useStudioStore.getState().setPreferredBackend('webgpu');
    expect(useStudioStore.getState().preferredBackend).toBe('webgpu');

    // Batch queue manipulation & selective look sync
    const f1 = new File([new Uint8Array([1, 2, 3])], 'shot_01.jpg', { type: 'image/jpeg' });
    const f2 = new File([new Uint8Array([4, 5, 6])], 'shot_02.jpg', { type: 'image/jpeg' });
    const f3 = new File([new Uint8Array([7, 8, 9])], 'shot_03.dng', { type: 'image/x-adobe-dng' });

    const defAdj = createDefaultAdjustments();
    const defTr = createDefaultTransform();
    useStudioStore.setState({
      batchItems: [
        {
          id: 'b1',
          file: f1,
          fileName: f1.name,
          fileSize: f1.size,
          thumbUrl: null,
          thumbIsObjectUrl: false,
          selected: true,
          adjustments: defAdj,
          transform: defTr,
          activeBuiltInPresetId: null,
          activeRecommendationId: null,
        },
        {
          id: 'b2',
          file: f2,
          fileName: f2.name,
          fileSize: f2.size,
          thumbUrl: null,
          thumbIsObjectUrl: false,
          selected: false,
          adjustments: defAdj,
          transform: defTr,
          activeBuiltInPresetId: null,
          activeRecommendationId: null,
        },
        {
          id: 'b3',
          file: f3,
          fileName: f3.name,
          fileSize: f3.size,
          thumbUrl: null,
          thumbIsObjectUrl: false,
          selected: true,
          adjustments: defAdj,
          transform: defTr,
          activeBuiltInPresetId: null,
          activeRecommendationId: null,
        },
      ],
      activeBatchItemId: 'b1',
    });

    // Apply style preset + spatial clarity + rotation on b1, then sync to selected items (b1 & b3, skipping unselected b2)
    await useStudioStore.getState().applyBuiltInStylePreset('nordic_minimal');
    useStudioStore.getState().setDetailsParam('clarity', 32);
    useStudioStore.getState().rotate90('cw');

    const syncedCount = useStudioStore
      .getState()
      .syncCurrentLookToBatch({ includeTransform: true, onlySelected: true });
    expect(syncedCount).toBe(2);

    const items = useStudioStore.getState().batchItems;
    expect(items[0].adjustments.details.clarity).toBe(32);
    expect(items[1].adjustments.details.clarity).toBe(0); // unselected remained untouched
    expect(items[2].adjustments.details.clarity).toBe(32);
    expect(items[2].transform.rotate_deg).toBe(90);
    expect(items[2].syncedLookLabel).toBe('北欧冷淡');

    // Clear batch keeps current adjustments intact
    useStudioStore.getState().clearBatch();
    expect(useStudioStore.getState().batchItems).toHaveLength(0);
    expect(useStudioStore.getState().adjustments.details.clarity).toBe(32);

    // Phase 3: Log IDT profile switching + Undo/Redo + preset toggle preserving video Log IDT
    useStudioStore.setState({ videoMedia: { kind: 'video' } as never });
    useStudioStore.getState().setInputProfile('apple_log');
    expect(useStudioStore.getState().adjustments.input_profile).toBe('apple_log');
    await useStudioStore.getState().applyBuiltInStylePreset('coastal_film');
    expect(useStudioStore.getState().adjustments.input_profile).toBe('apple_log');
    expect(useStudioStore.getState().activeBuiltInPresetId).toBe('coastal_film');
    // Toggling active preset off on a Log video returns to clean Log IDT base
    await useStudioStore.getState().applyBuiltInStylePreset('coastal_film');
    expect(useStudioStore.getState().activeBuiltInPresetId).toBeNull();
    expect(useStudioStore.getState().adjustments.input_profile).toBe('apple_log');
    expect(useStudioStore.getState().adjustments.light.highlights).toBe(0);
    useStudioStore.setState({ videoMedia: null });
  });

  it('manages Phase 4 BYOK provider sessions, encrypted vault lifecycle, chat undo, and quality auto-fix without leaking API keys', async () => {
    const store = useStudioStore.getState();

    // Per-provider in-memory API key isolation across Gemini / OpenAI / Anthropic switches
    store.setAiProvider('gemini');
    store.updateAiProviderConfig({ apiKey: 'AIzaSyTestSecretSessionKey111' });
    store.setAiProvider('openai');
    store.updateAiProviderConfig({
      apiKey: 'sk-OpenAiSessionSecret222',
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'openai/gpt-4o-mini',
    });
    store.setAiProvider('gemini');
    expect(useStudioStore.getState().aiProviderConfig.apiKey).toBe('AIzaSyTestSecretSessionKey111');
    store.setAiProvider('openai');
    expect(useStudioStore.getState().aiProviderConfig.apiKey).toBe('sk-OpenAiSessionSecret222');
    expect(useStudioStore.getState().aiProviderConfig.baseUrl).toBe('https://openrouter.ai/api/v1');

    // Encrypt keys to local vault, wipe memory, verify unlock rejects wrong pass & restores on right pass
    const saved = await useStudioStore.getState().saveAiKeyToEncryptedVault('vault-pass-2027');
    expect(saved).toBe(true);
    expect(useStudioStore.getState().hasEncryptedAiVault).toBe(true);

    // Simulate page reload lock state (memory cleared, vault still on disk)
    useStudioStore.setState((s) => ({
      aiProviderConfig: { ...s.aiProviderConfig, apiKey: '' },
      aiProviderSecretsMap: { keys: {}, baseUrls: {}, models: {} },
      aiVaultLocked: true,
    }));
    expect(await useStudioStore.getState().unlockAiKeyFromVault('wrong-pass')).toBe(false);
    expect(useStudioStore.getState().aiProviderConfig.apiKey).toBe('');
    expect(await useStudioStore.getState().unlockAiKeyFromVault('vault-pass-2027')).toBe(true);
    expect(useStudioStore.getState().aiProviderConfig.apiKey).toBe('sk-OpenAiSessionSecret222');
    expect(useStudioStore.getState().aiVaultLocked).toBe(false);

    // Verify saved project/draft storage NEVER contains any API key
    await saveActiveDraft({
      fileName: 'privacy_check.jpg',
      blob: new Blob([new Uint8Array([1, 2])], { type: 'image/jpeg' }),
      adjustments: useStudioStore.getState().adjustments,
      transform: useStudioStore.getState().transform,
      cgpDocument: EXAMPLE_CGP_DOCUMENT,
      activeRecommendationId: 'coastal_film',
    });
    const draft = await loadActiveDraft();
    expect(JSON.stringify(draft)).not.toContain('sk-OpenAiSessionSecret222');
    expect(JSON.stringify(draft)).not.toContain('AIzaSyTestSecretSessionKey111');

    // Quality audit + local soft-fix + undo round-trip
    useStudioStore.getState().setLightParam('exposure_ev', 3.0);
    useStudioStore.getState().setColorParam('saturation', 85);
    useStudioStore.getState().commitHistory('极端参数测试');
    const report = useStudioStore.getState().runQualityAuditNow();
    expect(report.grade).toBe('risk');
    useStudioStore.getState().applyQualityAutoFix();
    expect(useStudioStore.getState().adjustments.light.exposure_ev).toBeLessThanOrEqual(1.5);
    expect(useStudioStore.getState().adjustments.color.saturation).toBeLessThanOrEqual(42);
    useStudioStore.getState().undo();
    expect(useStudioStore.getState().adjustments.light.exposure_ev).toBe(3.0);

    // Conversational turn undo restores pre-turn adjustments snapshot
    const preTurn = createDefaultAdjustments();
    preTurn.color.temperature = -12;
    const afterTurn = createDefaultAdjustments();
    afterTurn.color.temperature = 28;
    useStudioStore.setState({
      adjustments: afterTurn,
      aiChatHistory: [
        {
          id: 'turn_test_1',
          role: 'assistant',
          timestamp: Date.now(),
          text: '已偏暖处理',
          parsedDocument: EXAMPLE_CGP_DOCUMENT,
          snapshotBefore: preTurn,
        },
      ],
    });
    useStudioStore.getState().undoChatTurn('turn_test_1');
    expect(useStudioStore.getState().adjustments.color.temperature).toBe(-12);

    // wipeAllLocalData completely wipes encrypted BYOK vault & in-memory keys too
    await useStudioStore.getState().wipeAllLocalData();
    expect(useStudioStore.getState().hasEncryptedAiVault).toBe(false);
    expect(useStudioStore.getState().aiProviderConfig.apiKey).toBe('');
  });
});
