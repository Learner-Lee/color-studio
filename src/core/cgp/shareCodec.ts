import LZString from 'lz-string';
import { CGP_SCHEMA_VERSION, GradingAdjustments } from './types';
import { toSparseAdjustments } from './defaults';
import { parseCgpText } from './parser';

const HASH_PREFIX = '#cgp=';

export interface SharedRecipePayload {
  name?: string;
  adjustments: GradingAdjustments;
}

/**
 * Encodes a grading recipe into a compact URL hash string (#cgp=...) with zero backend dependency.
 */
export function encodeRecipeToHash(adjustments: GradingAdjustments, name?: string): string {
  const payload = {
    v: CGP_SCHEMA_VERSION,
    n: name ? name.slice(0, 60) : undefined,
    a: toSparseAdjustments(adjustments),
  };
  const compressed = LZString.compressToEncodedURIComponent(JSON.stringify(payload));
  return `${HASH_PREFIX}${compressed}`;
}

/**
 * Decodes and safely validates a #cgp=... URL hash into GradingAdjustments.
 */
export function decodeRecipeFromHash(hash: string): SharedRecipePayload | null {
  if (!hash || !hash.startsWith(HASH_PREFIX)) return null;
  const encoded = hash.slice(HASH_PREFIX.length).trim();
  if (!encoded || encoded.length > 16384) return null;

  try {
    const json = LZString.decompressFromEncodedURIComponent(encoded);
    if (!json) return null;
    const raw = JSON.parse(json) as { n?: unknown; a?: unknown };
    if (!raw || typeof raw !== 'object' || !raw.a) return null;

    const result = parseCgpText(
      JSON.stringify({
        schema_version: CGP_SCHEMA_VERSION,
        name: typeof raw.n === 'string' ? raw.n : '分享的调色配方',
        adjustments: raw.a,
      }),
    );

    if (!result.ok || result.document.recommendations.length === 0) return null;
    return {
      name: result.document.recommendations[0].name,
      adjustments: result.document.recommendations[0].adjustments,
    };
  } catch {
    return null;
  }
}
