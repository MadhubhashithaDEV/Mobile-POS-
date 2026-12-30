/**
 * Optional Local Sync Outbox, Conflict Manager & Remote Backup Provider
 * Interface (M12.2).
 *
 * Strictly optional: all POS operations run 100% offline without a transport
 * or remote backup provider configured.
 */

import type { SyncEvent, SyncEventStatus } from '../../core/src/types';
import { generateUuid } from '../../core/src/uuid';
import type { BackupEnvelope, BackupManifest } from './backup';

export type SyncConflictResolution = 'keep_local' | 'accept_server' | 'compensating_entry';

export interface SyncConflictRecord {
  id: string;
  syncEventId: string;
  conflictReason: string;
  resolution?: SyncConflictResolution | null;
  createdAt: string;
}

export interface SyncQueueSummary {
  pendingCount: number;
  syncedCount: number;
  failedCount: number;
  conflictCount: number;
  totalCount: number;
  lastLocalSeq: number;
}

export interface SyncPushResult {
  acceptedIds: string[];
  conflicts: Array<{ syncEventId: string; conflictReason: string }>;
  serverCursor: number;
}

export interface SyncPullResult {
  events: SyncEvent[];
  nextCursor: number;
  hasMore: boolean;
}

export interface SyncTransport {
  pushEvents(events: readonly SyncEvent[]): Promise<SyncPushResult>;
  pullEvents(branchId: string, cursor: number, limit?: number): Promise<SyncPullResult>;
}

export interface RemoteBackupProvider {
  uploadBackup(envelope: BackupEnvelope): Promise<{ remoteKey: string; uploadedAt: string }>;
  getLatestManifest(businessId: string): Promise<BackupManifest | null>;
}

export class NoopOfflineRemoteBackupProvider implements RemoteBackupProvider {
  async uploadBackup(): Promise<{ remoteKey: string; uploadedAt: string }> {
    throw new Error('Remote backup is disabled in standalone offline mode.');
  }
  async getLatestManifest(): Promise<BackupManifest | null> {
    return null;
  }
}

export function enqueueSyncEvent(
  existing: readonly SyncEvent[],
  params: {
    deviceId: string;
    userId: string;
    entityType: string;
    entityId: string;
    eventType: string;
    payload: unknown;
    reversesEventId?: string;
    createdAt?: string;
  }
): SyncEvent {
  const maxSeq = existing.reduce((max, ev) => (ev.localSeq > max ? ev.localSeq : max), 0);
  return {
    id: generateUuid(),
    localSeq: maxSeq + 1,
    deviceId: params.deviceId,
    userId: params.userId,
    entityType: params.entityType,
    entityId: params.entityId,
    eventType: params.eventType,
    payloadJson: JSON.stringify(params.payload),
    status: 'pending',
    reversesEventId: params.reversesEventId,
    createdAt: params.createdAt ?? new Date().toISOString(),
  };
}

export function summarizeSyncQueue(events: readonly SyncEvent[]): SyncQueueSummary {
  let pendingCount = 0;
  let syncedCount = 0;
  let failedCount = 0;
  let conflictCount = 0;
  let lastLocalSeq = 0;

  for (const ev of events) {
    if (ev.localSeq > lastLocalSeq) lastLocalSeq = ev.localSeq;
    if (ev.status === 'pending') pendingCount++;
    else if (ev.status === 'synced') syncedCount++;
    else if (ev.status === 'failed') failedCount++;
    else if (ev.status === 'conflict') conflictCount++;
  }

  return {
    pendingCount,
    syncedCount,
    failedCount,
    conflictCount,
    totalCount: events.length,
    lastLocalSeq,
  };
}

export function createConflictRecord(
  syncEventId: string,
  conflictReason: string,
  createdAt?: string
): SyncConflictRecord {
  return {
    id: generateUuid(),
    syncEventId,
    conflictReason,
    resolution: null,
    createdAt: createdAt ?? new Date().toISOString(),
  };
}
