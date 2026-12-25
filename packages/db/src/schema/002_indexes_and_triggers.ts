/**
 * Migration 002 — Performance indexes & immutability triggers for posted financial records.
 * Plan.md §4.5: Posted journal entries cannot be edited or deleted.
 */

export const MIGRATION_002_SQL = `
-- Indexes for fast offline POS lookup & reporting
CREATE INDEX IF NOT EXISTS idx_products_business_name ON products(business_id, name);
CREATE INDEX IF NOT EXISTS idx_barcodes_product ON barcodes(product_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_product_date ON stock_movements(product_id, created_at);
CREATE INDEX IF NOT EXISTS idx_sales_business_date ON sales(business_id, created_at);
CREATE INDEX IF NOT EXISTS idx_sales_cashier ON sales(cashier_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_payments_sale ON sale_payments(sale_id);
CREATE INDEX IF NOT EXISTS idx_journal_entries_source ON journal_entries(source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_journal_entries_date ON journal_entries(posting_date);
CREATE INDEX IF NOT EXISTS idx_journal_lines_entry ON journal_lines(journal_entry_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_account ON journal_lines(account_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_sync_events_status ON sync_events(status, local_seq);

-- Immutability guards on posted journal entries
CREATE TRIGGER IF NOT EXISTS trg_journal_entries_no_delete_posted
BEFORE DELETE ON journal_entries
WHEN OLD.status = 'posted'
BEGIN
  SELECT RAISE(ABORT, 'Posted journal entries cannot be deleted; post a reversal entry.');
END;

CREATE TRIGGER IF NOT EXISTS trg_journal_entries_no_update_posted
BEFORE UPDATE OF posting_date, source_type, source_id, description ON journal_entries
WHEN OLD.status = 'posted'
BEGIN
  SELECT RAISE(ABORT, 'Posted journal entries are immutable; post a reversal entry.');
END;
`;
