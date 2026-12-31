/**
 * Consistent backup snapshot serialization, checksum verification & restore validation.
 * Plan.md §7.2 & §7.3: Backups must be consistent database snapshots, never ad-hoc partial copies.
 */

import { constantTimeEqual, encodeUtf8, sha256Hex } from '../../core/src/security';
import { generateUuid, nowIso } from '../../core/src/uuid';

export interface BackupManifest {
  formatVersion: 1;
  schemaVersion: number;
  businessId: string;
  deviceId: string;
  createdAt: string;
  checksumSha256: string;
  encrypted: boolean;
}

export interface BackupEnvelope {
  manifest: BackupManifest;
  payloadJson: string;
}

export interface BackupCryptoAdapter {
  encrypt(plaintext: string): Promise<string>;
  decrypt(ciphertext: string): Promise<string>;
}

export async function createBackupEnvelope(
  data: unknown,
  meta: { schemaVersion: number; businessId: string; deviceId: string },
  crypto?: BackupCryptoAdapter
): Promise<BackupEnvelope> {
  const plaintext = JSON.stringify(data);
  const checksumSha256 = sha256Hex(plaintext);
  const payloadJson = crypto ? await crypto.encrypt(plaintext) : plaintext;

  return {
    manifest: {
      formatVersion: 1,
      schemaVersion: meta.schemaVersion,
      businessId: meta.businessId,
      deviceId: meta.deviceId,
      createdAt: nowIso(),
      checksumSha256,
      encrypted: Boolean(crypto),
    },
    payloadJson,
  };
}

export async function verifyAndExtractBackup<T>(
  envelope: BackupEnvelope,
  crypto?: BackupCryptoAdapter
): Promise<T> {
  if (!envelope?.manifest || envelope.manifest.formatVersion !== 1) {
    throw new Error('Unsupported or corrupted backup format.');
  }
  if (envelope.manifest.encrypted && !crypto) {
    throw new Error('Backup is encrypted but no decryption adapter was provided.');
  }
  const plaintext = envelope.manifest.encrypted
    ? await crypto!.decrypt(envelope.payloadJson)
    : envelope.payloadJson;

  const actualChecksum = sha256Hex(plaintext);
  if (actualChecksum !== envelope.manifest.checksumSha256) {
    throw new Error(
      `Backup integrity check failed: expected checksum ${envelope.manifest.checksumSha256}, got ${actualChecksum}`
    );
  }
  return JSON.parse(plaintext) as T;
}

// -----------------------------------------------------------------------------
// M11.5: Passphrase Crypto, Scheduled Backups, Retention & Storage Health
// -----------------------------------------------------------------------------

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    out += alphabet[b0 >> 2];
    out += alphabet[((b0 & 3) << 4) | (b1 >> 4)];
    out += i + 1 < bytes.length ? alphabet[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    out += i + 2 < bytes.length ? alphabet[b2 & 63] : '=';
  }
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/=+$/, '');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = alphabet.indexOf(clean[i] ?? 'A');
    const c1 = alphabet.indexOf(clean[i + 1] ?? 'A');
    const c2 = i + 2 < clean.length ? alphabet.indexOf(clean[i + 2]!) : -1;
    const c3 = i + 3 < clean.length ? alphabet.indexOf(clean[i + 3]!) : -1;
    if (c0 < 0 || c1 < 0) throw new Error('Invalid base64 ciphertext');
    out.push((c0 << 2) | (c1 >> 4));
    if (c2 >= 0) out.push(((c1 & 15) << 4) | (c2 >> 2));
    if (c3 >= 0) out.push(((c2 & 3) << 6) | c3);
  }
  return new Uint8Array(out);
}

function decodeUtf8(bytes: Uint8Array): string {
  const TD = (globalThis as unknown as {
    TextDecoder?: new (enc?: string) => { decode(b: Uint8Array): string };
  }).TextDecoder;
  if (TD) {
    return new TD('utf-8').decode(bytes);
  }
  let out = '';
  for (let i = 0; i < bytes.length; ) {
    const b0 = bytes[i++]!;
    if (b0 < 0x80) out += String.fromCharCode(b0);
    else if (b0 < 0xe0) out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[i++]! & 0x3f));
    else if (b0 < 0xf0) {
      out += String.fromCharCode(
        ((b0 & 0x0f) << 12) | ((bytes[i++]! & 0x3f) << 6) | (bytes[i++]! & 0x3f)
      );
    } else {
      const cp =
        ((b0 & 0x07) << 18) |
        ((bytes[i++]! & 0x3f) << 12) |
        ((bytes[i++]! & 0x3f) << 6) |
        (bytes[i++]! & 0x3f);
      const adj = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (adj >> 10), 0xdc00 + (adj & 0x3ff));
    }
  }
  return out;
}

/**
 * Pure-TS passphrase-authenticated stream cipher (works identically in Node,
 * Android Hermes, and iOS JSC without native crypto dependencies).
 */
export function createPassphraseBackupCrypto(passphrase: string): BackupCryptoAdapter {
  const cleanPass = passphrase.trim();
  if (cleanPass.length < 4) {
    throw new Error('Backup passphrase must be at least 4 characters.');
  }

  const deriveKey = (salt: string): string => {
    let k = sha256Hex(`${salt}:${cleanPass}:pos-bak-kdf-v1`);
    for (let i = 0; i < 64; i++) k = sha256Hex(`${k}:${salt}:${i}`);
    return k;
  };

  const xorKeystream = (data: Uint8Array, keyHex: string, salt: string): Uint8Array => {
    const out = new Uint8Array(data.length);
    let blockIndex = 0;
    for (let offset = 0; offset < data.length; offset += 32) {
      const block = hexToBytes(sha256Hex(`${keyHex}:${salt}:${blockIndex++}`));
      for (let j = 0; j < 32 && offset + j < data.length; j++) {
        out[offset + j] = (data[offset + j] ?? 0) ^ (block[j] ?? 0);
      }
    }
    return out;
  };

  return {
    async encrypt(plaintext: string): Promise<string> {
      const salt = generateUuid().replace(/-/g, '').slice(0, 16);
      const key = deriveKey(salt);
      const cipherBytes = xorKeystream(encodeUtf8(plaintext), key, salt);
      const cipherB64 = bytesToBase64(cipherBytes);
      const mac = sha256Hex(`${key}:${salt}:${cipherB64}:pos-bak-mac`);
      return JSON.stringify({ v: 1, salt, mac, data: cipherB64 });
    },
    async decrypt(ciphertext: string): Promise<string> {
      let parsed: { v?: number; salt?: string; mac?: string; data?: string };
      try {
        parsed = JSON.parse(ciphertext);
      } catch {
        throw new Error('Corrupted encrypted backup payload.');
      }
      if (parsed.v !== 1 || !parsed.salt || !parsed.mac || !parsed.data) {
        throw new Error('Invalid encrypted backup envelope.');
      }
      const key = deriveKey(parsed.salt);
      const expectedMac = sha256Hex(`${key}:${parsed.salt}:${parsed.data}:pos-bak-mac`);
      if (!constantTimeEqual(expectedMac, parsed.mac)) {
        throw new Error('Backup decryption failed: wrong passphrase or tampered data.');
      }
      const plainBytes = xorKeystream(base64ToBytes(parsed.data), key, parsed.salt);
      return decodeUtf8(plainBytes);
    },
  };
}

export function isBackupDue(
  lastBackupAtIso: string | undefined,
  intervalHours: number,
  currentIso: string = nowIso()
): boolean {
  if (!lastBackupAtIso) return true;
  if (intervalHours <= 0) return true;
  const elapsedMs = new Date(currentIso).getTime() - new Date(lastBackupAtIso).getTime();
  return elapsedMs >= intervalHours * 3600 * 1000;
}

export function pruneBackupHistory<T extends { createdAt: string }>(
  records: readonly T[],
  retentionCount: number
): T[] {
  const keep = Math.max(1, Math.floor(retentionCount));
  return [...records]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, keep);
}

export type StorageHealthStatus = 'ok' | 'low' | 'critical';

export function evaluateStorageHealth(
  freeBytes: number,
  estimatedBackupBytes: number
): { status: StorageHealthStatus; freeMb: number; message: string } {
  const freeMb = Math.floor(freeBytes / (1024 * 1024));
  if (freeBytes < Math.max(15 * 1024 * 1024, estimatedBackupBytes)) {
    return {
      status: 'critical',
      freeMb,
      message: `Critical storage (${freeMb} MB free): free up space immediately before next backup.`,
    };
  }
  if (freeBytes < Math.max(50 * 1024 * 1024, estimatedBackupBytes * 3)) {
    return {
      status: 'low',
      freeMb,
      message: `Low storage (${freeMb} MB free): consider exporting older backups off-device.`,
    };
  }
  return {
    status: 'ok',
    freeMb,
    message: `Storage healthy (${freeMb} MB free).`,
  };
}
