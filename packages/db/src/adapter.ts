/**
 * Database adapter contract & versioned migration runner.
 * Production builds plug in `expo-sqlite` implementing `SqlDatabaseAdapter`.
 */

import { MIGRATIONS, type MigrationDefinition } from './schema';

export interface SqlDatabaseAdapter {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params?: readonly unknown[]): Promise<{ changes: number }>;
  getFirstAsync<T>(sql: string, params?: readonly unknown[]): Promise<T | null>;
  getAllAsync<T>(sql: string, params?: readonly unknown[]): Promise<T[]>;
  withTransactionAsync<T>(fn: () => Promise<T>): Promise<T>;
}

export interface AppliedMigrationRow {
  version: number;
  name: string;
  checksum: string;
  applied_at: string;
}

export interface MigrationOptions {
  migrations?: readonly MigrationDefinition[];
  onBeforeMigrate?: (currentVersion: number, targetVersion: number) => Promise<void>;
}

/**
 * Enables WAL mode & foreign keys, validates previously applied migration checksums,
 * invokes optional pre-migration snapshot hook, and applies pending migrations atomically.
 */
export async function runMigrations(
  db: SqlDatabaseAdapter,
  options: MigrationOptions = {}
): Promise<{ appliedVersions: number[]; currentVersion: number }> {
  const migrations = options.migrations ?? MIGRATIONS;

  await db.execAsync('PRAGMA journal_mode = WAL;');
  await db.execAsync('PRAGMA foreign_keys = ON;');
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS database_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = await db.getAllAsync<AppliedMigrationRow>(
    'SELECT version, name, checksum, applied_at FROM database_migrations ORDER BY version ASC;'
  );
  const appliedMap = new Map<number, AppliedMigrationRow>();
  for (const row of applied) {
    appliedMap.set(row.version, row);
  }

  for (const migration of migrations) {
    const existing = appliedMap.get(migration.version);
    if (existing && existing.checksum !== migration.checksum) {
      throw new Error(
        `Migration checksum mismatch for v${migration.version} (${migration.name}). Refusing to mutate database.`
      );
    }
  }

  const pending = migrations
    .filter((m) => !appliedMap.has(m.version))
    .sort((a, b) => a.version - b.version);

  const currentVersion = applied.length > 0 ? Math.max(...applied.map((r) => r.version)) : 0;
  const targetVersion = pending.length > 0 ? pending[pending.length - 1]!.version : currentVersion;

  if (pending.length > 0 && options.onBeforeMigrate) {
    await options.onBeforeMigrate(currentVersion, targetVersion);
  }

  const appliedVersions: number[] = [];
  for (const migration of pending) {
    await db.withTransactionAsync(async () => {
      await db.execAsync(migration.sql);
      await db.runAsync(
        'INSERT INTO database_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?);',
        [migration.version, migration.name, migration.checksum, new Date().toISOString()]
      );
    });
    appliedVersions.push(migration.version);
  }

  return { appliedVersions, currentVersion: targetVersion };
}

export async function runIntegrityCheck(db: SqlDatabaseAdapter): Promise<boolean> {
  const row = await db.getFirstAsync<{ integrity_check?: string }>('PRAGMA integrity_check;');
  return row?.integrity_check === 'ok';
}
