import { describe, expect, it } from 'vitest';
import {
  buildProviderEndpointUrl,
  buildProviderHttpRequest,
  callByokProvider,
  createDefaultAiProviderConfig,
  extractProviderResponseText,
} from '@/core/ai/providers';
import {
  decryptSecretPayload,
  encryptSecretPayload,
  redactApiKey,
} from '@/core/ai/keyVault';
import { verifyAttachmentPrivacy } from '@/core/ai/payloadBuilder';
import {
  auditGradingQuality,
  autoFixGradingQuality,
  buildQualityCorrectionPrompt,
} from '@/core/ai/qualityInspector';
import { AiImageAttachment } from '@/core/ai/types';
import { createDefaultAdjustments } from '@/core/cgp/defaults';
import { HistogramData } from '@/core/engine/RenderBackend';

function makeValidAttachment(overrides: Partial<AiImageAttachment> = {}): AiImageAttachment {
  return {
    id: 'att_1',
    role: 'source_photo',
    label: '测试压缩分析图',
    mimeType: 'image/jpeg',
    base64Data: 'A'.repeat(128),
    dataUrl: `data:image/jpeg;base64,${'A'.repeat(128)}`,
    width: 1280,
    height: 853,
    byteSize: 95_000,
    exifStripped: true,
    ...overrides,
  };
}

function makeHistogram(highlightRatio: number, shadowRatio: number): HistogramData {
  return {
    red: new Uint32Array(256),
    green: new Uint32Array(256),
    blue: new Uint32Array(256),
    luma: new Uint32Array(256),
    totalPixels: 10_000,
    highlightClippedRatio: highlightRatio,
    shadowClippedRatio: shadowRatio,
  };
}

describe('Phase 4 — BYOK Multi-Provider Adapters, Privacy Guard & Key Vault', () => {
  it('constructs compliant requests for Gemini, OpenAI-compatible, and Anthropic Claude without leaking keys in URLs', () => {
    const att = makeValidAttachment();

    // 1) Google Gemini: key in x-goog-api-key header, NOT in URL query params
    const geminiCfg = {
      ...createDefaultAiProviderConfig('gemini'),
      apiKey: 'AIzaSyTestSecretKey12345',
    };
    const gReq = buildProviderHttpRequest(geminiCfg, [
      { role: 'user', text: 'Analyze this photo', attachments: [att] },
    ]);
    expect(gReq.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
    );
    expect(gReq.url).not.toContain('AIzaSy');
    expect(gReq.headers['x-goog-api-key']).toBe('AIzaSyTestSecretKey12345');
    expect((gReq.body.generationConfig as { responseMimeType: string }).responseMimeType).toBe(
      'application/json',
    );

    // 2) OpenAI / Compatible custom gateway (including localhost HTTP allowed)
    const oaiCfg = {
      ...createDefaultAiProviderConfig('openai'),
      apiKey: 'sk-openrouter-secret-999',
      baseUrl: 'https://openrouter.ai/api/v1/',
      model: 'openai/gpt-4o-mini',
    };
    const oReq = buildProviderHttpRequest(oaiCfg, [
      { role: 'user', text: 'Turn 1' },
      { role: 'assistant', text: '{"adjustments":{}}' },
      { role: 'user', text: 'Turn 2', attachments: [att] },
    ]);
    expect(oReq.url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(oReq.headers.Authorization).toBe('Bearer sk-openrouter-secret-999');
    expect((oReq.body.messages as unknown[]).length).toBe(3);

    const localOai = buildProviderEndpointUrl({
      ...oaiCfg,
      baseUrl: 'http://127.0.0.1:11434/v1',
    });
    expect(localOai.url).toBe('http://127.0.0.1:11434/v1/chat/completions');

    // Reject insecure non-localhost HTTP endpoints
    expect(() =>
      buildProviderEndpointUrl({
        ...oaiCfg,
        baseUrl: 'http://insecure.example.com/v1',
      }),
    ).toThrow(/HTTPS/);

    // 3) Anthropic Claude: explicit browser direct header + x-api-key
    const claudeCfg = {
      ...createDefaultAiProviderConfig('anthropic'),
      apiKey: 'sk-ant-test-key-777',
    };
    const cReq = buildProviderHttpRequest(claudeCfg, [
      { role: 'user', text: 'Grade photo', attachments: [att] },
    ]);
    expect(cReq.url).toBe('https://api.anthropic.com/v1/messages');
    expect(cReq.headers['x-api-key']).toBe('sk-ant-test-key-777');
    expect(cReq.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    expect(cReq.headers['anthropic-version']).toBe('2023-06-01');
  });

  it('extracts text and token usage across all 3 providers and classifies HTTP/CORS/Abort errors cleanly', async () => {
    expect(
      extractProviderResponseText('gemini', {
        candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
        usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 80 },
      }),
    ).toEqual({
      text: '{"ok":true}',
      usage: { inputTokens: 120, outputTokens: 80 },
    });

    expect(
      extractProviderResponseText('openai', {
        choices: [{ message: { content: '{"ok":"oai"}' } }],
        usage: { prompt_tokens: 90, completion_tokens: 45 },
      }),
    ).toEqual({
      text: '{"ok":"oai"}',
      usage: { inputTokens: 90, outputTokens: 45 },
    });

    expect(
      extractProviderResponseText('anthropic', {
        content: [{ type: 'text', text: '{"ok":"claude"}' }],
        usage: { input_tokens: 100, output_tokens: 60 },
      }),
    ).toEqual({
      text: '{"ok":"claude"}',
      usage: { inputTokens: 100, outputTokens: 60 },
    });

    const cfg = {
      ...createDefaultAiProviderConfig('gemini'),
      apiKey: 'AIzaSyTest1234',
    };

    // 401 Auth failure
    await expect(
      callByokProvider(
        cfg,
        [{ role: 'user', text: 'hi' }],
        undefined,
        async () =>
          new Response(JSON.stringify({ error: { message: 'API key invalid' } }), { status: 401 }),
      ),
    ).rejects.toThrow(/鉴权失败 \(401\)/);

    // 429 Rate limit
    await expect(
      callByokProvider(
        cfg,
        [{ role: 'user', text: 'hi' }],
        undefined,
        async () => new Response('Rate limited', { status: 429 }),
      ),
    ).rejects.toThrow(/429/);

    // Network / CORS TypeError
    await expect(
      callByokProvider(cfg, [{ role: 'user', text: 'hi' }], undefined, async () => {
        throw new TypeError('Failed to fetch');
      }),
    ).rejects.toThrow(/CORS/);

    // AbortError
    await expect(
      callByokProvider(cfg, [{ role: 'user', text: 'hi' }], undefined, async () => {
        const err = new Error('Aborted');
        err.name = 'AbortError';
        throw err;
      }),
    ).rejects.toThrow(/已取消 AI 请求/);
  });

  it('encrypts and decrypts API keys with Web Crypto PBKDF2 + AES-GCM without exposing plaintext', async () => {
    const secretPayload = {
      provider: 'gemini' as const,
      keys: {
        gemini: 'AIzaSySuperSecretGeminiKey999',
        openai: 'sk-SuperSecretOpenAIKey888',
      },
      baseUrls: { openai: 'https://openrouter.ai/api/v1' },
      models: { gemini: 'gemini-2.5-pro' },
    };

    const enc1 = await encryptSecretPayload(secretPayload, 'my-strong-pass-2027');
    const enc2 = await encryptSecretPayload(secretPayload, 'my-strong-pass-2027');

    // Unique random salt & IV per save
    expect(enc1.saltB64).not.toBe(enc2.saltB64);
    expect(enc1.ivB64).not.toBe(enc2.ivB64);
    expect(enc1.cipherB64).not.toBe(enc2.cipherB64);

    // Plaintext keys must never appear inside serialized encrypted record
    const rawSerialized = JSON.stringify(enc1);
    expect(rawSerialized).not.toContain('AIzaSySuperSecretGeminiKey999');
    expect(rawSerialized).not.toContain('sk-SuperSecretOpenAIKey888');

    // Correct passphrase decrypts losslessly
    const decrypted = await decryptSecretPayload(enc1, 'my-strong-pass-2027');
    expect(decrypted).toEqual(secretPayload);

    // Wrong passphrase & tampered ciphertext must fail
    await expect(decryptSecretPayload(enc1, 'wrong-pass')).rejects.toThrow(/解密失败/);
    const tampered = { ...enc1, cipherB64: `AA${enc1.cipherB64.slice(2)}` };
    await expect(decryptSecretPayload(tampered, 'my-strong-pass-2027')).rejects.toThrow(/解密失败/);

    // Passphrase shorter than 4 chars rejected
    await expect(encryptSecretPayload(secretPayload, '123')).rejects.toThrow(/至少需要 4 位/);

    // Redaction hides middle characters
    expect(redactApiKey('AIzaSySuperSecretGeminiKey999')).toBe('AIza••••y999');
    expect(redactApiKey('')).toBe('未配置');
  });

  it('enforces attachment privacy guardrails (rejects full-res / unstripped / non-JPEG blobs)', () => {
    expect(() => verifyAttachmentPrivacy(makeValidAttachment())).not.toThrow();

    expect(() =>
      verifyAttachmentPrivacy(makeValidAttachment({ exifStripped: false as unknown as true })),
    ).toThrow(/EXIF\/GPS/);

    expect(() =>
      verifyAttachmentPrivacy(
        makeValidAttachment({ mimeType: 'image/png' as unknown as 'image/jpeg' }),
      ),
    ).toThrow(/JPEG/);

    expect(() =>
      verifyAttachmentPrivacy(makeValidAttachment({ width: 4032, height: 3024 })),
    ).toThrow(/拒绝外发原分辨率/);

    expect(() =>
      verifyAttachmentPrivacy(makeValidAttachment({ byteSize: 4 * 1024 * 1024 })),
    ).toThrow(/2.5 MB/);
  });

  it('detects clipping, oversaturation, skin-tone shifts, inverted curves, and deterministically auto-fixes them', () => {
    // 1) Balanced clean parameters -> pass with score 100
    const clean = createDefaultAdjustments();
    clean.light.exposure_ev = 0.2;
    clean.light.highlights = -18;
    clean.color.vibrance = 14;
    const cleanReport = auditGradingQuality({
      adjustments: clean,
      histogram: makeHistogram(0.01, 0.02),
    });
    expect(cleanReport.grade).toBe('pass');
    expect(cleanReport.score).toBe(100);
    expect(cleanReport.issues).toHaveLength(0);

    // 2) Severe AI hallucinated parameters -> risk grade flagging all defects
    const broken = createDefaultAdjustments();
    broken.light.exposure_ev = 3.2;
    broken.light.highlights = 55;
    broken.light.whites = 60;
    broken.color.saturation = 82;
    broken.color.vibrance = 75;
    broken.color.temperature = 62;
    broken.color.tint = -40;
    broken.hsl.orange.hue = -32;
    broken.hsl.orange.saturation = 45;
    broken.curves.rgb = [
      [0, 0],
      [0.45, 0.82],
      [0.65, 0.25], // inverted!
      [1, 1],
    ];
    broken.details.clarity = 78;
    broken.details.dehaze = 72;
    broken.color_wheels.shadows.saturation = 75;

    const riskReport = auditGradingQuality({
      adjustments: broken,
      analysis: {
        scene: 'portrait',
        subject: 'person',
        lighting: 'daylight',
        exposure_assessment: 'ok',
        dynamic_range: 'medium',
        dominant_colors: ['warm'],
        skin_tone_present: true,
        issues: [],
        aesthetic_notes: '',
      },
      histogram: makeHistogram(0.24, 0.26),
      mediaType: 'video',
    });

    expect(riskReport.grade).toBe('risk');
    expect(riskReport.score).toBeLessThan(40);
    const codes = riskReport.issues.map((i) => i.code);
    expect(codes).toContain('exposure_extreme');
    expect(codes).toContain('highlight_clip');
    expect(codes).toContain('shadow_crush');
    expect(codes).toContain('oversaturation');
    expect(codes).toContain('skin_tone_risk');
    expect(codes).toContain('curve_anomaly');
    expect(codes).toContain('spatial_artifacts');
    expect(codes).toContain('wheel_cast_extreme');

    // 3) Deterministic soft auto-fix eliminates parameter anomalies & raises score
    const { fixed, changes } = autoFixGradingQuality(broken, riskReport, {
      skinTonePresent: true,
      mediaType: 'video',
    });
    expect(changes.length).toBeGreaterThanOrEqual(6);
    expect(fixed.light.exposure_ev).toBeLessThanOrEqual(1.5);
    expect(fixed.color.saturation).toBeLessThanOrEqual(42);
    expect(fixed.color.saturation + fixed.color.vibrance).toBeLessThanOrEqual(72);
    expect(Math.abs(fixed.hsl.orange.hue)).toBeLessThanOrEqual(14);
    expect(fixed.details.clarity).toBeLessThanOrEqual(36);
    expect(fixed.color_wheels.shadows.saturation).toBeLessThanOrEqual(42);

    // Fixed curve must be strictly non-decreasing
    for (let i = 1; i < fixed.curves.rgb.length; i++) {
      expect(fixed.curves.rgb[i][1]).toBeGreaterThanOrEqual(fixed.curves.rgb[i - 1][1]);
    }

    const postFixReport = auditGradingQuality({
      adjustments: fixed,
      analysis: {
        scene: 'portrait',
        subject: 'person',
        lighting: 'daylight',
        exposure_assessment: 'ok',
        dynamic_range: 'medium',
        dominant_colors: ['warm'],
        skin_tone_present: true,
        issues: [],
        aesthetic_notes: '',
      },
      histogram: makeHistogram(0.02, 0.03),
      mediaType: 'video',
    });
    expect(postFixReport.grade).toBe('pass');
    expect(postFixReport.score).toBe(100);

    // 4) Quality correction prompt lists detected risks & sparse params without leaking keys
    const corrPrompt = buildQualityCorrectionPrompt(broken, riskReport, { media_type: 'video' });
    expect(corrPrompt).toContain('检出的画质与参数风险');
    expect(corrPrompt).toContain('exposure_ev');
    expect(corrPrompt).toContain('视频');
  });
});
