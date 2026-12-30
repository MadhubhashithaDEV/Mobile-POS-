# Backup, Recovery & Maintenance Runbook (M12.4)

## 1. Local Backup Architecture
- **Snapshot Atomicity:** `PosRepository.exportBackup` serializes a complete, consistent `PosStateSnapshot` wrapped in a `BackupEnvelope` ([backup.ts](file:///c:/Users/CYBORG%2015/OneDrive/Documents/Mobile%20POS%20System/packages/db/src/backup.ts)) with a SHA-256 checksum (`checksumSha256`) and schema version.
- **Optional Passphrase Encryption:** `createPassphraseBackupCrypto(passphrase)` derives a salted SHA-256 keystream + MAC tag in pure TypeScript (zero `node:crypto` dependency).
- **Retention & Scheduling:** `isBackupDue` triggers scheduled local backups; `pruneBackupHistory` retains the newest snapshots within policy limits.

## 2. Storage-Capacity Warnings (`evaluateStorageHealth`)
- **`ok`:** Sufficient free storage relative to snapshot size.
- **`low`:** Free storage approaching threshold; prompt manager to prune old exports or free device space.
- **`critical`:** Free storage below safe margin for atomic snapshot + WAL journal; block non-essential exports until space is freed.

## 3. Restore & Crash-Recovery SOP
1. **Verify Before Restoring:** Run `verifyBackupEnvelope(envelope, crypto)` (or tap **Verify Last Backup** in `Settings`) to confirm `checksumSha256` and passphrase decryption succeed.
2. **Atomic Rollback Protection:** `restoreBackup` snapshots `preRestoreCheckpoint` before mutating live state. If decryption, checksum verification, or schema validation fails, the live database is automatically rolled back to `preRestoreCheckpoint`.
3. **RBAC Gate:** `restoreBackupAsActor` requires `backup.manage` permission.

## 4. Schema Migration & Maintenance SOP
- **Pre-Migration Backup:** `runMigrations` invokes `onBeforeMigrate(currentVersion, targetVersion)` before applying pending migrations.
- **Checksum Protection:** `database_migrations` stores SHA-256 checksums for every applied version; any tampering or drift aborts startup cleanly.
- **Rollback on Failure:** Each migration runs inside `withTransactionAsync`. Any SQL error rolls back the failed migration, leaving prior committed versions intact (`runIntegrityCheck(db)`).
- **Verification Command:** Run `tsc -p tsconfig.verify.json` and `node --test dist/tests/run-tests.js` after any core/db/i18n/ui change.
