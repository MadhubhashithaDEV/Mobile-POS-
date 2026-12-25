import { sha256Hex } from '../../../core/src/security';
import { MIGRATION_001_SQL } from './001_initial_schema';
import { MIGRATION_002_SQL } from './002_indexes_and_triggers';
import { MIGRATION_003_SQL } from './003_price_list_extensions';

export interface MigrationDefinition {
  version: number;
  name: string;
  sql: string;
  checksum: string;
}

export const MIGRATIONS: readonly MigrationDefinition[] = [
  {
    version: 1,
    name: '001_initial_schema',
    sql: MIGRATION_001_SQL,
    checksum: sha256Hex(MIGRATION_001_SQL),
  },
  {
    version: 2,
    name: '002_indexes_and_triggers',
    sql: MIGRATION_002_SQL,
    checksum: sha256Hex(MIGRATION_002_SQL),
  },
  {
    version: 3,
    name: '003_price_list_extensions',
    sql: MIGRATION_003_SQL,
    checksum: sha256Hex(MIGRATION_003_SQL),
  },
];

/** Extracts all CREATE TABLE names from the SQL migrations for schema verification. */
export function listDeclaredTables(): string[] {
  const names: string[] = [];
  const re = /CREATE TABLE IF NOT EXISTS\s+([a-z_][a-z0-9_]*)\s*\(/gi;
  for (const m of MIGRATIONS) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(m.sql)) !== null) {
      if (match[1]) names.push(match[1]);
    }
  }
  return names;
}
