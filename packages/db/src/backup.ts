/**
 * Consistent backup snapshot serialization, checksum verification & restore validation.
 * Plan.md §7.2 & §7.3: Backups must be consistent database snapshots, never ad-hoc partial copies.
 */

import { sha256Hex } from '../../core/src/security';
import { nowIso } from '../../core/src/uuid';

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
