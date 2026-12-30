# Optional Cloud Sync & Backend Architecture Blueprint (M12.1)

> **Standalone Guarantee:** Cloud sync is **strictly optional**. Every POS feature (checkout, inventory, double-entry accounting, purchasing, CRM, reporting, exports, and encrypted local backups) operates 100% offline on device SQLite without an account or internet connection.

## 1. Target Stack (Future Optional Service)
- **Runtime / Framework:** NestJS (TypeScript)
- **Database:** PostgreSQL 16+ via Prisma (`Docs/prisma-sync.schema.prisma`)
- **API Contract:** OpenAPI 3.1 (`Docs/openapi-sync.yaml`)
- **Object Storage:** S3-compatible bucket for optional encrypted `BackupEnvelope` artifacts

## 2. Core Sync Invariants
1. **Integer Minor Units Only:** All monetary values (`grandTotal`, `unitCost`, `debit`, `credit`) are transmitted as 64-bit integers (`int64` / `BigInt`) in minor currency units (`1 LKR = 100`). Scaled quantities use `1000 = 1.000`.
2. **Idempotent Event Push:** Each device writes mutations to local `sync_events` with a UUID v4 `id` and monotonic `local_seq`. The server deduplicates by `sync_events.id` so retries after network drops never double-post sales or journal entries.
3. **Append-Only Financial & Stock Immutability:** `sales`, `journal_entries`, `journal_lines`, and `stock_movements` are immutable once committed. Corrections are synced as compensating void/refund/adjustment events (`reverses_event_id`), never `UPDATE`/`DELETE`.
4. **Monotonic Pull Cursor:** Clients poll `GET /v1/sync/pull?cursor=<serverSeq>&limit=200` and persist the returned `nextCursor` atomically with applied remote events.

## 3. Conflict Resolution Protocol

| Entity Group | Strategy | Server Behavior | Client Action |
|---|---|---|---|
| `sale`, `payment`, `journal_entry`, `stock_movement` | **Append-Only Merge** | Accepted idempotently by UUID; never overwritten | Mark `sync_events.status = 'synced'` |
| `product`, `price_list`, `tax_rule`, `business_settings` | **Versioned LWW + Audit** | Compare `baseVersion` / `updatedAt`; if stale, accept or emit `sync_conflict` | Update local row or surface conflict |
| `customer_credit`, `supplier_invoice`, `stock_count` | **Explicit Conflict Flag** | If concurrent state diverges, record `sync_conflicts` (`status = 'conflict'`) | Manager resolves via `POST /v1/sync/conflicts/{id}/resolve` (`keep_local` / `accept_server` / `compensating_entry`) |
| `backup_envelope` | **Content-Addressed SHA-256** | Store encrypted envelope with `checksumSha256` verification | Client retains local `passphrase` (zero-knowledge server) |
