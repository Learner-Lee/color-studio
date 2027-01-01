import { AiProviderId, EncryptedVaultRecord, VaultSecretData } from './types';

const VAULT_STORAGE_KEY = 'ai_color_studio_byok_vault_v1';
const PBKDF2_ITERATIONS = 150_000;

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function isWebCryptoAvailable(): boolean {
  return (
    typeof crypto !== 'undefined' &&
    typeof crypto.subtle !== 'undefined' &&
    typeof crypto.getRandomValues === 'function'
  );
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  usage: KeyUsage[],
): Promise<CryptoKey> {
  if (!isWebCryptoAvailable()) {
    throw new Error('当前浏览器上下文不支持 Web Crypto API（需要 HTTPS 或 localhost）');
  }
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usage,
  );
}

/**
 * Encrypts BYOK API keys locally with PBKDF2-SHA256 + AES-256-GCM.
 * Never persists plaintext API keys anywhere in browser storage.
 */
export async function encryptSecretPayload(
  payload: VaultSecretData,
  passphrase: string,
): Promise<EncryptedVaultRecord> {
  const trimmedPass = passphrase.trim();
  if (trimmedPass.length < 4) {
    throw new Error('加密口令至少需要 4 位字符');
  }

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await deriveAesKey(trimmedPass, salt, PBKDF2_ITERATIONS, ['encrypt']);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    aesKey,
    plaintext,
  );

  return {
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    cipherB64: bytesToBase64(new Uint8Array(cipherBuf)),
    providerHint: payload.provider,
    updatedAt: Date.now(),
  };
}

export async function decryptSecretPayload(
  record: EncryptedVaultRecord,
  passphrase: string,
): Promise<VaultSecretData> {
  const trimmedPass = passphrase.trim();
  if (!trimmedPass) {
    throw new Error('请输入解密口令');
  }

  const salt = base64ToBytes(record.saltB64);
  const iv = base64ToBytes(record.ivB64);
  const cipher = base64ToBytes(record.cipherB64);
  const aesKey = await deriveAesKey(trimmedPass, salt, record.iterations || PBKDF2_ITERATIONS, [
    'decrypt',
  ]);

  try {
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      aesKey,
      toArrayBuffer(cipher),
    );
    const json = new TextDecoder().decode(plainBuf);
    const parsed = JSON.parse(json) as VaultSecretData;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.keys !== 'object') {
      throw new Error('密钥库格式损坏');
    }
    return parsed;
  } catch {
    throw new Error('解密失败：口令错误或本地加密数据已损坏');
  }
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    const storage = window.localStorage;
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
      return null;
    }
    return storage;
  } catch {
    return null;
  }
}

export function saveEncryptedVault(record: EncryptedVaultRecord): void {
  const storage = getSafeStorage();
  if (!storage) {
    throw new Error('当前浏览器环境限制本地存储（如隐私/无痕模式），无法保存加密密钥库，请使用内存会话模式');
  }
  storage.setItem(VAULT_STORAGE_KEY, JSON.stringify(record));
}

export function loadEncryptedVault(): EncryptedVaultRecord | null {
  const storage = getSafeStorage();
  if (!storage) return null;
  const raw = storage.getItem(VAULT_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as EncryptedVaultRecord;
    if (
      parsed &&
      parsed.version === 1 &&
      typeof parsed.saltB64 === 'string' &&
      typeof parsed.ivB64 === 'string' &&
      typeof parsed.cipherB64 === 'string'
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function hasEncryptedVault(): boolean {
  return loadEncryptedVault() !== null;
}

export function clearEncryptedVault(): void {
  const storage = getSafeStorage();
  if (!storage) return;
  storage.removeItem(VAULT_STORAGE_KEY);
}

/**
 * Masks an API key for safe display in UI or diagnostics without exposing secrets.
 */
export function redactApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (!trimmed) return '未配置';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

/**
 * Returns provider hint stored in vault metadata without decrypting the secret payload.
 */
export function getEncryptedVaultSummary(): {
  exists: boolean;
  providerHint?: AiProviderId;
  updatedAt?: number;
} {
  const rec = loadEncryptedVault();
  if (!rec) return { exists: false };
  return {
    exists: true,
    providerHint: rec.providerHint,
    updatedAt: rec.updatedAt,
  };
}
