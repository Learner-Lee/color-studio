import {
  AiConversationMessage,
  AiProviderConfig,
  AiProviderId,
  AiProviderPreset,
  AiProviderResponse,
} from './types';
import { verifyAttachmentPrivacy } from './payloadBuilder';

export const AI_PROVIDER_CATALOG: Record<AiProviderId, AiProviderPreset> = {
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    shortLabel: 'Gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
    keyPlaceholder: 'AIzaSy...',
    corsSupport: 'native',
    corsNotice:
      'Google Gemini 官方 REST 接口原生支持浏览器 CORS 直连，API Key 通过 x-goog-api-key 请求头传递（不拼入 URL）。若网络受限，可修改 Base URL 指向您自建的兼容反代。',
    docsHint: '推荐多模态视觉模型：gemini-2.5-flash（快速精准）或 gemini-2.5-pro（复杂审美）',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI / 兼容接口',
    shortLabel: 'OpenAI 兼容',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1-mini',
    suggestedModels: ['gpt-4.1-mini', 'gpt-4o', 'gpt-4.1'],
    keyPlaceholder: 'sk-...',
    corsSupport: 'varies',
    corsNotice:
      '支持 OpenAI 官方及任意 OpenAI 兼容多模态网关（如 OpenRouter、One-API、自建反代或本地 Ollama）。若目标网关未开放浏览器 CORS，请在自建反代开启 Access-Control-Allow-Origin 或改用手动复制 Prompt 模式。',
    docsHint: '需确保所选模型具备图像视觉（Vision）能力',
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic Claude',
    shortLabel: 'Claude',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-5-20250929',
    suggestedModels: [
      'claude-sonnet-4-5-20250929',
      'claude-3-7-sonnet-latest',
      'claude-3-5-haiku-latest',
    ],
    keyPlaceholder: 'sk-ant-...',
    corsSupport: 'header_opt_in',
    corsNotice:
      '将自动附带 Anthropic 官方浏览器直连头（anthropic-dangerous-direct-browser-access: true）。若您的网络环境或企业策略仍拦截跨域，请将 Base URL 指向您自建的 HTTPS 反向代理，或使用零 Key 手动模式。',
    docsHint: '推荐使用支持多模态视觉的 Claude Sonnet 系列模型',
  },
};

export function createDefaultAiProviderConfig(provider: AiProviderId = 'gemini'): AiProviderConfig {
  const preset = AI_PROVIDER_CATALOG[provider];
  return {
    provider,
    apiKey: '',
    baseUrl: preset.defaultBaseUrl,
    model: preset.defaultModel,
    temperature: 0.4,
    persistMode: 'session',
  };
}

/**
 * Validates and builds the target provider endpoint URL without ever embedding the API key.
 */
export function buildProviderEndpointUrl(config: AiProviderConfig): {
  url: string;
  host: string;
} {
  const preset = AI_PROVIDER_CATALOG[config.provider];
  const rawBase = (config.baseUrl || preset.defaultBaseUrl).trim().replace(/\/+$/, '');
  const model = (config.model || preset.defaultModel).trim();

  if (!model) {
    throw new Error('请填写有效的模型名称（Model ID）');
  }

  let parsedBase: URL;
  try {
    parsedBase = new URL(rawBase);
  } catch {
    throw new Error(`无效的 Base URL：${rawBase}`);
  }

  const isLocalHost =
    parsedBase.hostname === 'localhost' ||
    parsedBase.hostname === '127.0.0.1' ||
    parsedBase.hostname === '[::1]';

  if (parsedBase.protocol !== 'https:' && !(parsedBase.protocol === 'http:' && isLocalHost)) {
    throw new Error('出于密钥安全保护，Base URL 必须使用 HTTPS（仅本地 localhost 允许 HTTP）');
  }

  let fullUrl: string;
  if (config.provider === 'gemini') {
    const cleanModel = encodeURIComponent(model.replace(/^models\//, ''));
    fullUrl = `${rawBase}/models/${cleanModel}:generateContent`;
  } else if (config.provider === 'openai') {
    fullUrl = rawBase.endsWith('/chat/completions') ? rawBase : `${rawBase}/chat/completions`;
  } else {
    fullUrl = rawBase.endsWith('/messages') ? rawBase : `${rawBase}/messages`;
  }

  return {
    url: fullUrl,
    host: parsedBase.host,
  };
}

export function buildProviderHttpRequest(
  config: AiProviderConfig,
  messages: AiConversationMessage[],
): {
  url: string;
  host: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
} {
  const apiKey = config.apiKey.trim();
  if (!apiKey) {
    throw new Error('请先输入您的 API Key（仅保存在本地会话或加密密钥库中）');
  }

  // Enforce privacy invariants on every attachment before building payload
  for (const msg of messages) {
    for (const att of msg.attachments ?? []) {
      verifyAttachmentPrivacy(att);
    }
  }

  const { url, host } = buildProviderEndpointUrl(config);
  const model = (config.model || AI_PROVIDER_CATALOG[config.provider].defaultModel).trim();
  const temperature = Math.max(0, Math.min(1.2, config.temperature ?? 0.4));

  if (config.provider === 'gemini') {
    const contents = messages.map((msg) => {
      const parts: Array<Record<string, unknown>> = [];
      for (const att of msg.attachments ?? []) {
        parts.push({
          inline_data: {
            mime_type: att.mimeType,
            data: att.base64Data,
          },
        });
      }
      if (msg.text.trim()) {
        parts.push({ text: msg.text });
      }
      return {
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts,
      };
    });

    return {
      url,
      host,
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: {
        contents,
        generationConfig: {
          temperature,
          responseMimeType: 'application/json',
        },
      },
    };
  }

  if (config.provider === 'openai') {
    const oaiMessages = messages.map((msg) => {
      if (msg.role === 'assistant' || !msg.attachments || msg.attachments.length === 0) {
        return {
          role: msg.role,
          content: msg.text,
        };
      }
      const contentParts: Array<Record<string, unknown>> = [
        { type: 'text', text: msg.text },
        ...msg.attachments.map((att) => ({
          type: 'image_url',
          image_url: {
            url: `data:${att.mimeType};base64,${att.base64Data}`,
            detail: 'high',
          },
        })),
      ];
      return {
        role: 'user',
        content: contentParts,
      };
    });

    return {
      url,
      host,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: {
        model,
        temperature,
        messages: oaiMessages,
      },
    };
  }

  // Anthropic Claude Messages API
  const claudeMessages = messages.map((msg) => {
    if (msg.role === 'assistant' || !msg.attachments || msg.attachments.length === 0) {
      return {
        role: msg.role,
        content: msg.text,
      };
    }
    const contentBlocks: Array<Record<string, unknown>> = [
      ...msg.attachments.map((att) => ({
        type: 'image',
        source: {
          type: 'base64',
          media_type: att.mimeType,
          data: att.base64Data,
        },
      })),
      { type: 'text', text: msg.text },
    ];
    return {
      role: 'user',
      content: contentBlocks,
    };
  });

  return {
    url,
    host,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: {
      model,
      max_tokens: 4096,
      temperature,
      messages: claudeMessages,
    },
  };
}

export function extractProviderResponseText(
  provider: AiProviderId,
  data: unknown,
): { text: string; usage?: { inputTokens?: number; outputTokens?: number } } {
  const obj = data as Record<string, unknown> | null;
  if (!obj || typeof obj !== 'object') {
    throw new Error('第三方 AI 返回了空的非 JSON 响应');
  }

  if (provider === 'gemini') {
    const candidates = obj.candidates as Array<Record<string, unknown>> | undefined;
    const first = candidates?.[0];
    const content = first?.content as { parts?: Array<{ text?: string }> } | undefined;
    const text = (content?.parts ?? [])
      .map((p) => (typeof p?.text === 'string' ? p.text : ''))
      .join('\n')
      .trim();
    if (!text) {
      const finishReason = typeof first?.finishReason === 'string' ? first.finishReason : '未知原因';
      throw new Error(`Gemini 未返回调色文本内容（finishReason: ${finishReason}）`);
    }
    const usageMeta = obj.usageMetadata as
      | { promptTokenCount?: number; candidatesTokenCount?: number }
      | undefined;
    return {
      text,
      usage: usageMeta
        ? {
            inputTokens: usageMeta.promptTokenCount,
            outputTokens: usageMeta.candidatesTokenCount,
          }
        : undefined,
    };
  }

  if (provider === 'openai') {
    const choices = obj.choices as Array<Record<string, unknown>> | undefined;
    const message = choices?.[0]?.message as { content?: string | Array<{ text?: string }> } | undefined;
    let text = '';
    if (typeof message?.content === 'string') {
      text = message.content.trim();
    } else if (Array.isArray(message?.content)) {
      text = message.content
        .map((part) => (typeof part?.text === 'string' ? part.text : ''))
        .join('\n')
        .trim();
    }
    if (!text) {
      throw new Error('OpenAI / 兼容接口未返回有效文本内容');
    }
    const usage = obj.usage as { prompt_tokens?: number; completion_tokens?: number } | undefined;
    return {
      text,
      usage: usage
        ? {
            inputTokens: usage.prompt_tokens,
            outputTokens: usage.completion_tokens,
          }
        : undefined,
    };
  }

  // Anthropic Claude
  const content = obj.content as Array<{ type?: string; text?: string }> | undefined;
  const text = (content ?? [])
    .filter((b) => b?.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text!)
    .join('\n')
    .trim();
  if (!text) {
    throw new Error('Anthropic Claude 未返回有效文本内容');
  }
  const usage = obj.usage as { input_tokens?: number; output_tokens?: number } | undefined;
  return {
    text,
    usage: usage
      ? {
          inputTokens: usage.input_tokens,
          outputTokens: usage.output_tokens,
        }
      : undefined,
  };
}

function parseErrorBodyMessage(status: number, bodyText: string, provider: AiProviderId): string {
  let detail = '';
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string } | string; message?: string };
    if (typeof parsed?.error === 'string') detail = parsed.error;
    else if (typeof parsed?.error?.message === 'string') detail = parsed.error.message;
    else if (typeof parsed?.message === 'string') detail = parsed.message;
  } catch {
    detail = bodyText.slice(0, 180);
  }

  if (status === 401 || status === 403) {
    return `${AI_PROVIDER_CATALOG[provider].shortLabel} 鉴权失败 (${status})：请检查 API Key 权限或余额${detail ? `（${detail}）` : ''}`;
  }
  if (status === 429) {
    return `${AI_PROVIDER_CATALOG[provider].shortLabel} 触发限流或配额不足 (429)${detail ? `：${detail}` : ''}`;
  }
  return `${AI_PROVIDER_CATALOG[provider].shortLabel} 请求失败 (HTTP ${status})${detail ? `：${detail}` : ''}`;
}

export async function callByokProvider(
  config: AiProviderConfig,
  messages: AiConversationMessage[],
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<AiProviderResponse> {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const req = buildProviderHttpRequest(config, messages);

  let resp: Response;
  try {
    resp = await fetchImpl(req.url, {
      method: 'POST',
      headers: req.headers,
      body: JSON.stringify(req.body),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('已取消 AI 请求');
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('已取消 AI 请求');
    }
    const corsTip =
      config.provider === 'anthropic' || config.provider === 'openai'
        ? '这通常是目标 API 未开放浏览器 CORS 跨域或网络代理阻断导致；请尝试改用支持 CORS 的自定义反代 Base URL，或切回「手动 Prompt」模式。'
        : '请检查网络连接、Base URL 拼写或浏览器 CORS 设置；您也可以随时使用零 Key「手动 Prompt」模式。';
    throw new Error(`无法连接至 ${req.host}：${corsTip}`);
  }

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(parseErrorBodyMessage(resp.status, errText, config.provider));
  }

  const json = await resp.json().catch(() => null);
  const { text, usage } = extractProviderResponseText(config.provider, json);
  const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    rawText: text,
    provider: config.provider,
    model: config.model || AI_PROVIDER_CATALOG[config.provider].defaultModel,
    latencyMs: Math.max(1, Math.round(endedAt - startedAt)),
    usage,
  };
}
