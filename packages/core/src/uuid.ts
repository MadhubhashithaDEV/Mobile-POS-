/**
 * Cross-platform UUID v4 generation & collision-safe offline document sequences.
 */

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getRandomBytes(count: number): Uint8Array {
  const bytes = new Uint8Array(count);
  const webCrypto = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
  if (webCrypto && typeof webCrypto.getRandomValues === 'function') {
    return webCrypto.getRandomValues(bytes);
  }
  for (let i = 0; i < count; i++) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytes;
}

export function generateUuid(): string {
  const bytes = getRandomBytes(16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40; // version 4
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80; // variant 10
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function isValidUuid(value: string): boolean {
  return UUID_V4_RE.test(value);
}

/**
 * Generates collision-safe receipt/document number across independent offline registers.
 * Format: <PREFIX>-<YEAR>-<SEQUENCE_PADDED>
 * Example: MAIN-R1-2026-000042
 */
export function formatDocumentNumber(
  prefix: string,
  sequence: number,
  dateIso: string = new Date().toISOString(),
  padLength: number = 6
): string {
  if (!Number.isSafeInteger(sequence) || sequence <= 0) {
    throw new RangeError(`Document sequence must be a positive integer, got ${sequence}`);
  }
  const cleanPrefix = prefix.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  const year = dateIso.slice(0, 4);
  return `${cleanPrefix || 'DOC'}-${year}-${String(sequence).padStart(padLength, '0')}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}
