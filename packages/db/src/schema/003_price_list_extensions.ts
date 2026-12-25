/**
 * Migration 003 — Price list active flag, effective end dates, and min-quantity tiers.
 * Keeps migrations 001 & 002 immutable so existing checksums stay valid.
 */

export const MIGRATION_003_SQL = `
ALTER TABLE price_lists ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1;
ALTER TABLE product_prices ADD COLUMN effective_to TEXT;
ALTER TABLE product_prices ADD COLUMN min_qty_scaled INTEGER NOT NULL DEFAULT 0 CHECK (min_qty_scaled >= 0);
ALTER TABLE product_prices ADD COLUMN created_at TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_product_prices_lookup
  ON product_prices(product_id, price_list_id, effective_from);
`;
