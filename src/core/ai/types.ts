import { CgpDocument, GradingAdjustments } from '../cgp/types';
import { AiPromptMode } from '../prompt/promptEngine';

export type AiProviderId = 'gemini' | 'openai' | 'anthropic';

export type AiKeyPersistMode = 'session' | 'encrypted';

export interface AiProviderPreset {
  id: AiProviderId;
  label: string;
  shortLabel: string;
  defaultBaseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  keyPlaceholder: string;
  corsSupport: 'native' | 'header_opt_in' | 'varies';
  corsNotice: string;
  docsHint: string;
}

export interface AiProviderConfig {
  provider: AiProviderId;
  apiKey: string;
  baseUrl: string;
  model: string;
  temperature: number;
  persistMode: AiKeyPersistMode;
}

export type AiAttachmentRole =
  | 'source_photo'
  | 'video_contact_sheet'
  | 'reference_photo'
  | 'before_after_collage';

export interface AiImageAttachment {
  id: string;
  role: AiAttachmentRole;
  label: string;
  mimeType: 'image/jpeg';
  base64Data: string;
  dataUrl: string;
  width: number;
  height: number;
  byteSize: number;
  exifStripped: true;
}

export interface AiConversationMessage {
  role: 'user' | 'assistant';
  text: string;
  attachments?: AiImageAttachment[];
}

export type AiWorkflowRequestMode = AiPromptMode | 'quality_autofix';

export interface AiRequestPreview {
  id: string;
  mode: AiWorkflowRequestMode;
  provider: AiProviderId;
  providerLabel: string;
  model: string;
  endpointUrl: string;
  endpointHost: string;
  promptText: string;
  userInstruction: string;
  attachments: AiImageAttachment[];
  messages: AiConversationMessage[];
  totalBytesEstimate: number;
  conversationTurnsIncluded: number;
  guarantees: string[];
}

export interface AiProviderUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export interface AiProviderResponse {
  rawText: string;
  provider: AiProviderId;
  model: string;
  latencyMs: number;
  usage?: AiProviderUsage;
}

export type QualityIssueSeverity = 'info' | 'warning' | 'error';

export type QualityIssueCode =
  | 'exposure_extreme'
  | 'highlight_clip'
  | 'shadow_crush'
  | 'oversaturation'
  | 'skin_tone_risk'
  | 'curve_anomaly'
  | 'spatial_artifacts'
  | 'wheel_cast_extreme'
  | 'parse_clamped';

export interface QualityAuditIssue {
  id: string;
  code: QualityIssueCode;
  severity: QualityIssueSeverity;
  title: string;
  detail: string;
  affectedPath: string;
  canAutoFix: boolean;
}

export interface QualityAuditReport {
  timestamp: number;
  score: number; // 0 .. 100
  grade: 'pass' | 'caution' | 'risk';
  issues: QualityAuditIssue[];
  summary: string;
  evaluatedWithHistogram: boolean;
}

export interface AiChatTurn {
  id: string;
  role: 'user' | 'assistant';
  timestamp: number;
  text: string;
  mode?: AiWorkflowRequestMode;
  provider?: AiProviderId;
  model?: string;
  latencyMs?: number;
  attachedBeforeAfter?: boolean;
  attachedReference?: boolean;
  parsedDocument?: CgpDocument;
  appliedRecommendationId?: string;
  qualityAudit?: QualityAuditReport;
  snapshotBefore?: GradingAdjustments;
  error?: string;
}

export interface EncryptedVaultRecord {
  version: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  saltB64: string;
  ivB64: string;
  cipherB64: string;
  providerHint: AiProviderId;
  updatedAt: number;
}

export interface VaultSecretData {
  provider: AiProviderId;
  keys: Partial<Record<AiProviderId, string>>;
  baseUrls: Partial<Record<AiProviderId, string>>;
  models: Partial<Record<AiProviderId, string>>;
}
