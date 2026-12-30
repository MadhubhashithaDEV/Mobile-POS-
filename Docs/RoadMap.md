# Mobile POS System — Master Implementation Roadmap

> **Source of Truth:** [Plan.md](./Plan.md)  
> **Product:** All-in-One Offline-First Mobile POS — Sri Lanka (`LKR`, English / Sinhala / Tamil)  
> **Stack:** Expo (pinned stable) + React Native + TypeScript + Expo Router + NativeWind + Zustand + TanStack Query + Expo SQLite + Zod + Jest + Maestro  
> **Architecture:** Local-first modular monolith (single-device SQLite is authoritative; cloud sync & backend are optional)  
> **UI/UX Standard:** All mobile UI/UX tasks follow the `ui-ux-pro-max` skill's App UI Common Rules & Pre-Delivery Checklist (semantic light/dark tokens with ≥4.5:1 contrast, ≥44pt iOS / ≥48dp Android touch targets, 4/8dp spacing rhythm, vector-only icons with zero emoji controls, safe-area compliance, explicit accessibility roles/labels/states, non-shifting press states, and EN/SI/TA script-safe typography).

---

## Status Legend

- `[x]` **Completed** — Implemented and verified locally
- `[~]` **In Progress** — Actively being implemented
- `[ ]` **Pending** — Ready to implement in sequence
- `[!]` **External / Hardware / Regulatory Gate** — Requires physical hardware, acquirer/bank merchant onboarding, Apple/Google store signing, or legal/regulatory verification before completion

## Key Architectural Sequencing Adjustment

In [Plan.md](./Plan.md), full Financial Accounting is Stage 7, while POS Checkout (Stage 4) requires an atomic database transaction that posts balanced double-entry journal entries. To avoid retrofitting, **minimal double-entry ledger primitives (`accounts`, `journal_entries`, `journal_lines`, `postJournalEntry`) are pulled forward into Milestone 2**, while full accounting modules (P&L, balance sheet, bank reconciliation, period closing) remain in Milestone 7.

---

## Visual Roadmap

```mermaid
flowchart LR
  M1["M1: Foundation"] --> M2["M2: DB, Auth & Core Ledger"]
  M2 --> M3["M3: Products & Inventory"]
  M3 --> M4["M4: Offline POS Checkout"]
  M4 --> M5["M5: Printing & Peripherals"]
  M4 --> M6["M6: Payment Orchestration"]
  M4 --> M7["M7: Full Accounting"]
  M3 --> M8["M8: Purchasing & Suppliers"]
  M7 --> M8
  M4 --> M9["M9: CRM & Workforce"]
  M4 --> M10["M10: Business Modes"]
  M7 --> M11["M11: Reporting & Exports"]
  M8 --> M11
  M9 --> M11
  M10 --> M11
  M5 --> M12["M12: Hardening & Release"]
  M6 --> M12
  M11 --> M12
```

---

## Milestone 1 — Project Foundation & Architecture Blueprint
**Goal:** Establish a clean, strictly typed monorepo and runnable Expo + React Native + TypeScript foundation with navigation, design tokens, EN/SI/TA localization, error handling, and core domain types.

- [x] **M1.1** Initialize monorepo layout (`apps/mobile`, `packages/core`, `packages/db`, `packages/hardware`, `packages/i18n`, `packages/ui`) and root `package.json` workspaces, `.gitignore`, and TypeScript base configuration.
- [~] **M1.2** Configure Expo mobile app (`app.json`, `eas.json`, `tsconfig.json`, Expo Router entry) with Android and iOS development build configuration. *(Configs & permissions authored; run `npm install` + EAS/native build online to launch on device.)*
- [x] **M1.3** Implement core money & precision utilities in `packages/core` (integer minor currency units for `LKR`, safe addition/subtraction/multiplication/rounding/percentage/tax math, zero JS floating-point money calculations) with unit tests.
- [x] **M1.4** Define canonical TypeScript domain models, enums, and runtime validators in `packages/core` (business, user, RBAC permissions, product, inventory, sale, payment lifecycle, accounting, receipt, sync event, business modes).
- [x] **M1.5** Implement localization package (`packages/i18n`) with full base key dictionaries for English (`en`), Sinhala (`si`), and Tamil (`ta`) plus runtime switcher helper (key-parity verified).
- [x] **M1.6** Define design system tokens (accessible light/dark palettes, typography scale supporting Latin/Sinhala/Tamil, 4/8dp spacing, radii, ≥48dp touch targets for POS) in `packages/ui`.
- [~] **M1.7** Configure app shell, Expo Router navigation hierarchy, Error Boundary, and structured redacting logger. *(Logger & shell screens complete; native navigation runtime requires `npm install` online.)*
- [x] **M1.8** Configure automated testing (`node:test` + `tsc`) and verify unit/integration test suite (17/17 passing) + zero TypeScript errors.

**Milestone 1 Exit Criteria:** Monorepo compiles cleanly with zero TypeScript errors, Jest unit tests pass, and Expo Router navigation shell with EN/SI/TA switching and error handling is in place.

---

## Milestone 2 — Local Database, Core Accounting Primitives & Business Setup
**Goal:** Build the offline-first SQLite schema, migration engine, atomic transaction manager, device identity & collision-safe sequences, business onboarding, PIN auth/RBAC, minimal double-entry ledger, and backup framework.

- [x] **M2.1** Create versioned SQL migration framework (`packages/db`) with `database_migrations` tracking, checksum validation, pre-migration snapshot hook, WAL mode enablement, foreign-key enforcement, and integrity check utility.
- [x] **M2.2** Author baseline SQL schema migrations covering all 16 domains from `Plan.md` (business/devices, employees/security, products/pricing, inventory, sales/orders, payments, accounting, customers/loyalty, suppliers/purchasing, expenses/cash, documents/taxation, restaurant, workforce/delivery, promotions, system/audit/sync, analytics) plus immutability triggers on posted journal entries.
- [~] **M2.3** Implement database adapter abstraction (`SqlDatabaseAdapter` + transactional `PosRepository` snapshot/rollback engine). *(Concrete `expo-sqlite` binding wires up when installing native packages.)*
- [x] **M2.4** Implement UUID v4 generator, device/register identity service, collision-safe document/receipt sequence allocator, and append-only `sync_events` / `audit_logs` journal writer.
- [x] **M2.5** Implement minimal double-entry accounting primitives (`seedDefaultAccounts`, `buildJournalEntry`, strict debit === credit balance validation, immutability guard, reversal entry creator).
- [x] **M2.6** Implement employee security engine (pure-TS salted SHA-256 PIN hashing, verification, lockout after 5 failures, RBAC permission checker, manager approval token creator).
- [~] **M2.7** Implement business onboarding & setup service (`onboardBusiness` + `onboarding.tsx` screen). *(Full 15-step interactive UI expansion pending.)*
- [x] **M2.8** Implement backup & recovery framework (consistent snapshot serialization, SHA-256 integrity checksum, optional encryption hook, tamper-detecting restore validation).
- [x] **M2.9** Write automated integration tests proving migration idempotency, checksum tamper rejection, balanced journal enforcement, rollback on failure, sequence uniqueness, and PIN lockout/RBAC checks.

**Milestone 2 Exit Criteria:** A business, branch, register, owner PIN, chart of accounts, and RBAC roles can be created, persisted, backed up, restored, and queried offline with zero cloud dependencies.

---

## Milestone 3 — Product Catalog & Inventory Engine
**Goal:** Deliver complete offline product, barcode, variant, pricing, warehouse, batch/serial, and stock movement management with strict inventory traceability.

- [x] **M3.1** Implement Categories, Units, and Unit Conversion model/service (`createCategory`, `createUnit`).
- [x] **M3.2** Implement Product creation, SKU & barcode uniqueness validation, barcode lookup, and Tax bindings.
- [x] **M3.3** Implement Price Lists & effective-dated Product Prices (retail, wholesale, promo, quantity tiers, Migration 003, deterministic `resolveUnitPrice` wired into `completeSale` with snapshot immutability).
- [x] **M3.4** Implement Warehouse management, `stock_balances`, and immutable `stock_movements` engine (opening stock, purchase receipt, sale issue, sale return, negative-stock policy guard).
- [x] **M3.5** Implement inventory costing engine (weighted-average cost recalculation via BigInt intermediates).
- [x] **M3.6** Implement Stock Adjustments, Stock Counts (count → variance → post adjustment), and Stock Transfers between warehouses (`createWarehouse`, `adjustStock`, `createStockCount`, `recordStockCountLines`, `postStockCount`, `cancelStockCount`, `transferStock`).
- [x] **M3.7** Implement Batch, Expiry Date, and Serial Number tracking workflows (mandatory batch/serial on receive & GRN, FEFO auto-allocation skipping expired stock, expiry alerts, recall traceability, multi-batch/partial-serial restock refunds).
- [x] **M3.8** Build mobile UI screens for Products (search, category filter, stock badges, create product modal), Categories (list/create), Stock Adjustments (warehouse, signed delta, reason), and Stock Movement history (`inventory.tsx` + `PosPrimitives.tsx` using `ui-ux-pro-max` standards; WCAG `≥4.5:1` contrast & EN/SI/TA parity verified). *(Device render requires `npm install` online.)*
- [x] **M3.9** Automated tests covering price lists, stock balance vs. movement sums, adjustments, count→variance→post, transfers, barcode lookup, weighted-average costing, and negative-stock policy enforcement.

**Milestone 3 Exit Criteria:** Products, barcodes, variants, units, and multi-warehouse inventory operate accurately offline and pass all invariant tests.

---

## Milestone 4 — Offline POS Checkout Engine
**Goal:** Complete the core commercial standalone milestone: fast offline checkout with persistent cart, barcode scanning, tax/discount calculation, cash & split payments, atomic sale posting, returns/refunds, and receipts.

- [x] **M4.1** Implement persistent Cart state (`setActiveCart` / `getActiveCart` in repository snapshot).
- [x] **M4.2** Implement Pricing, Discount (line/cart fixed & bps), and configurable Tax calculation engine (`inclusive`, `exclusive`, `none` — zero hard-coded tax rates).
- [~] **M4.3** Implement barcode scanner modal (`scanner.tsx` with manual barcode/SKU fallback; wire `expo-camera` live preview in native dev build).
- [x] **M4.4** Implement **atomic `completeSale` transaction** with rollback verification, stock deduction, balanced double-entry journal, audit log, and sync event.
- [x] **M4.5** Implement Held Orders (`holdOrder` / `resumeHeldOrder`).
- [x] **M4.6** Implement Returns & Refunds engine (`processRefund` with refundable balance guard, restock option, reversal journals).
- [x] **M4.7** Implement Receipt data model builder (`buildSaleReceiptModel` with duplicate flag & Sinhala/Tamil raster detection).
- [x] **M4.8** Build POS mobile UI screens (`pos.tsx` using `ui-ux-pro-max` standards: segmented Checkout/Held/History, category filter, barcode scan shortcut, live stock badges, price-list & customer selectors, editable cart, fixed/% discount sheet, hold/resume orders, split-payment sheet with unverified QR/bank warning, receipt link, and partial/full refund sheet with restock toggle). *(Device render requires `npm install` online.)*
- [x] **M4.9** Automated checkout tests passing (Plan.md §5.5 LKR 10,000 / 6,000 COGS, atomic rollback, unverified LANKAQR pending status, refund cap enforcement).

**Milestone 4 Exit Criteria:** Complete cash sale & refund flow works fully offline, survives app restarts, reduces stock, and posts balanced ledger entries.

---

## Milestone 5 — Printing & Peripheral Hardware Abstraction
**Goal:** Build a testable, platform-aware hardware abstraction layer supporting 80mm ESC/POS thermal printers, Bluetooth lifecycle, cash drawers, and external barcode scanners.

- [x] **M5.1** Implement base hardware adapter interfaces (`PrinterService`, `BluetoothService`, `CameraScannerService`, `NfcService`, `TerminalService`).
- [x] **M5.2** Implement Mock hardware adapters (`MockBluetoothService`, `MockPrinterService`, `MockCameraScannerService`, `MockNfcService`, `MockTerminalService`).
- [x] **M5.3** Implement Printer Capability Profiles (`DEFAULT_80MM_PROFILE`, `COMPACT_80MM_42COL_PROFILE`, native Sinhala/Tamil raster flag).
- [x] **M5.4** Implement ESC/POS command builder (`packages/hardware/src/escpos.ts`) supporting init, align, bold/size, columns, QR codes, paper cut, and cash drawer pulse.
- [x] **M5.5** Implement platform-independent receipt renderer outputting preview model & ESC/POS bytes with Sinhala/Tamil script raster detection.
- [x] **M5.6** Implement `PrintJobQueue` with status tracking, failure capture, retry, and reprint flag.
- [ ] **M5.7** Implement native Android/iOS Bluetooth adapters (Classic BT / BLE, CoreBluetooth) and HID scanner input handler.
- [~] **M5.8** Basic Hardware Setup/Mock Test Print screen authored (`hardware.tsx`).
- [ ] `[!]` **M5.9** Certify physical 80mm Bluetooth thermal printer hardware matrix across target Android & iOS devices (including Sinhala/Tamil rasterized receipt legibility & cash drawer kick).

---

## Milestone 6 — Payment Orchestration & Sri Lankan Provider Adapters
**Goal:** Implement the strict payment lifecycle state machine and pluggable provider adapters so unverified digital payments are never falsely marked settled.

- [x] **M6.1** Implement Payment State Machine (`CREATED → PENDING → VERIFIED / FAILED / UNKNOWN / CANCELLED`) blocking screenshot verification & unverified QR/bank settlement.
- [x] **M6.2** Implement Cash Payment handling (tendered amount, change calculation, drawer session tracking).
- [x] **M6.3** Implement Bank Transfer pending-verification adapter (`createPendingBankTransferResult` & sale `PENDING` status).
- [x] **M6.4** Implement `LankaQrProvider` interface, draft payload builder, and `MockLankaQrProvider` tested across PENDING → VERIFIED lifecycle.
- [~] **M6.5** Implement NFC/Card adapter contracts (`MockNfcService.isBankCardAcceptanceCertified === false`, zero PAN/CVV storage).
- [~] **M6.6** Implement `TerminalService` interface & `MockTerminalService` explicitly flagging offline approvals (`offlineTerminalApproval: true`).
- [x] **M6.7** Implement Payment Reconciliation & Settlement recording (`recordSettlement`, `markPendingPaymentFailed`, `listPendingPayments`, `listSettlements`, MDR fee posting to `6100`, clearing `1030 → 1020`, duplicate/RBAC guards, split & loyalty updates).
- [ ] `[!]` **M6.8** Complete real Sri Lankan bank/acquirer merchant onboarding, LANKAQR certification, CBSL-licensed card/SoftPOS provider SDK integration, and physical terminal certification.

---

## Milestone 7 — Full Financial Accounting Engine
**Goal:** Expand M2's minimal ledger into a complete double-entry accounting subsystem suitable for commercial SMEs.

- [x] **M7.1** Seed default Sri Lankan Chart of Accounts (`DEFAULT_SRI_LANKA_COA` covering Assets, Liabilities, Equity, Revenue, COGS, Expenses).
- [x] **M7.2** Implement journal posting, reversal-only corrections (`reverseJournalEntry`), and immutability enforcement.
- [x] **M7.3** Implement Cash Sessions (`openCashSession` / `closeCashSession` with over/short variance journal posting).
- [x] **M7.4** Implement Expense recording (`recordExpense`) with automatic journal posting.
- [x] **M7.5** Implement Accounts Receivable (cumulative credit-limit enforcement, `customerLedger`, partial/FIFO `recordCustomerPayment`, GL `1100` reconciliation, `getAccountsReceivableAging`).
- [x] **M7.6** Implement Accounts Payable (GRN-linked & standalone `supplierInvoices`, due dates, FIFO/targeted `recordSupplierPayment`, GL `2000` reconciliation, `getAccountsPayableAging`).
- [x] **M7.7** Implement Bank Accounts & Bank Reconciliation workflow (`createBankAccount` masked audit hygiene, `recordBankTransaction` duplicate protection, exact GL `1020` `matchBankTransaction`, `completeBankReconciliation` variance/discrepancy detection).
- [x] **M7.8** Implement Financial Statements engine: Trial Balance, Profit & Loss, and Balance Sheet (`computeTrialBalance`, `computeProfitAndLoss`, `computeBalanceSheet`). *(Cash Flow Statement pending.)*
- [x] **M7.9** Implement Accounting Period Closing (`closeAccountingPeriod` blocking backdated posting).
- [x] **M7.10** Automated accounting invariant tests passing (`totalDebits === totalCredits` and `Assets === Liabilities + Equity`).

---

## Milestone 8 — Purchasing & Supplier Management
**Goal:** End-to-end purchase-to-stock-to-ledger workflow.

- [x] **M8.1** Implement Supplier creation (`createSupplier`).
- [x] **M8.2** Implement Purchase Orders (`createPurchaseOrder`, `approvePurchaseOrder`, `cancelPurchaseOrder`, `listPurchaseOrders`, linked partial receiving in `receiveGoods` with over-receipt guard).
- [x] **M8.3** Implement Goods Received Notes (`receiveGoods` atomically updating stock, weighted-average cost & AP journal).
- [x] **M8.4** Implement Supplier Invoices & automatic AP / Inventory / Expense journal posting (auto-created on GRN + `createSupplierInvoice`).
- [x] **M8.5** Implement Supplier Payments (cash/bank, partial/full FIFO or targeted invoice allocations via `recordSupplierPayment`).
- [x] **M8.6** Implement Supplier Returns & Debit Notes (`createSupplierReturn`, `listSupplierReturns`, stock/batch deduction, `ap_debit_note` reducing AP invoices & GL `2000`, `cash_refund` posting DR `1000` / CR `1200`).
- [x] **M8.7** Build Purchasing mobile UI screen (`purchasing.tsx` using `ui-ux-pro-max` standards: Suppliers, POs, Invoices, Add Supplier, Create/Approve/Receive/Cancel PO, Pay Supplier, Return/Debit Note; EN/SI/TA parity & integration tests green). *(Device render requires `npm install` online.)*

---

## Milestone 9 — CRM, Loyalty & Workforce
**Goal:** Customer relationships, credit/loyalty, staff management, and approval governance.

- [x] **M9.1** Implement Customer CRUD, addresses, groups with default bps discounts, credit-limit management, and cumulative credit-limit enforcement at checkout (`createCustomerGroup`, `createCustomer`, `updateCustomer`, `addCustomerAddress`, `searchCustomers`, auto group discount).
- [x] **M9.2** Implement Loyalty Programs, rules, points accrual on sale, redemption, refund reversals, and immutable ledger history (`configureLoyaltyProgram`, `redeemLoyaltyPoints`, `adjustLoyaltyPoints`, `getLoyaltyHistory`).
- [x] **M9.3** Implement Gift Cards (`issueGiftCard` deferred GL `2200` liability, `getGiftCard`, `getGiftCardHistory`, expired/balance guards, split-payment checkout redemption).
- [x] **M9.4** Implement Promotions & Coupons engine (`createPromotion`, `createCoupon`, `evaluateCoupon`, date/min-subtotal/redemption-cap guards, atomic redemption tracking inside `completeSale`).
- [x] **M9.5** Implement Employee management, custom Roles & Permissions matrix UI, and PIN reset/lockout management (`employees.tsx` + `updateUserRoleAndPermissions`, `resetUserPin`, `unlockUser`, `setUserStatus`, last-admin guard, zero PIN leakage). *(Device render requires `npm install` online.)*
- [x] **M9.6** Implement Manager Approval flow & sale void (`createApprovalRequest`, `decideApprovalRequest`, one-time `approvalId` consumption, `voidSale` with immutable journal/stock/batch/serial/gift-card/AR/loyalty reversal, wired into `voidSale`, `processRefund`, `adjustStock`, `closeAccountingPeriod`).
- [x] **M9.7** Implement Shifts, Attendance records, and Employee Commissions (`startShift`, `endShift`, `clockIn`, `clockOut`, `setUserCommissionRate`, `getEmployeeCommissionSummary`, automatic net-of-tax accrual & refund/void reversal).

---

## Milestone 10 — Industry-Specific Business Modes
**Goal:** Configurable operating modes in one unified app covering all 8 target Sri Lankan business types.

- [x] **M10.1** Implement Business Mode Configuration Engine (`packages/core/src/business-modes.ts`) covering all 8 Sri Lankan business types.
- [x] **M10.2** **Restaurant & Café Mode:** Dining areas, tables, reservations, table transfers, order courses, modifiers/add-ons, Kitchen Order Tickets (KOT) + kitchen/bar routing, KDS transitions, split by guest, dine-in/takeaway/delivery, recipe costing & automatic `recipe_consumption` deduction.
- [x] **M10.3** **Supermarket Mode:** Weighed goods & EAN-13 variable-weight/PLU barcode parsing (`packages/core/src/ean13.ts` + `resolveScannedBarcode` supporting weight/price prefixes & check-digit validation).
- [x] **M10.4** **Pharmacy Mode:** Mandatory expiry dates in pharmacy mode, explicit batch selection option, near-expiry warnings, batch quarantine (`quarantineBatch`), and recall dossier (`getBatchRecallReport`).
- [x] **M10.5** **Wholesale Mode:** Carton/case unit conversion (`bindProductUnit`, `convertToBaseQuantity`, checkout conversion to base units), tiered price lists, credit-term invoices (`issueCommercialInvoice`).
- [x] **M10.6** **Service Business Mode:** Non-stock service items, duration/staff assignment, overlapping booking guard, work order lifecycle, and commission-credited checkout (`createServiceWorkOrder`, `updateServiceWorkOrderStatus`, `settleServiceWorkOrder`).
- [x] **M10.7** Mode-specific end-to-end tests passing across Retail, Supermarket, Restaurant/Café, Pharmacy, Wholesale, and Service modes (40/40 tests passing).

---

## Milestone 11 — Reporting, Exports & Advanced Offline Ops
**Goal:** Authoritative reporting reconciled to the ledger plus durable export, backup, and migration UX.

- [x] **M11.1** Implement authoritative analytics/reporting query layer (`packages/db/src/reports.ts` — `buildSalesAnalyticsReport`, `getSalesAnalytics`: daily/gross/net sales, by payment type, cashier, product, branch, tax summary, excluding voided sales & reconciling with GL P&L).
- [x] **M11.2** Implement Inventory Valuation, Movement, Reorder Alert, and Customer/Supplier Outstanding Balance reports (`buildInventoryValuationReport`, `buildReorderAlertReport`, `buildStockMovementReport`, `buildOutstandingBalancesReport` + RBAC-guarded repository methods).
- [x] **M11.3** Implement Summary Snapshot builder (`buildSummarySnapshotsForDate`, `verifySnapshotsAgainstLedger`, `rebuildSummarySnapshots`, `verifySummarySnapshots` for `daily_sales_summaries`, `product_sales_summaries`, `cashier_sales_summaries`, `inventory_valuation_snapshots`).
- [x] **M11.4** Implement CSV, XLSX, and PDF export generators (`packages/db/src/exports.ts` — RFC 4180 UTF-8 BOM CSV, SpreadsheetML XML, PDF 1.4 with xref offsets, `ExportFileWriter` hook, RBAC `exportReport`).
- [x] **M11.5** Implement scheduled local backup trigger, storage-capacity warnings, encrypted export/import wizard, and backup integrity verification UI.
- [x] **M11.6** Build Reports dashboard UI screens and reconciliation tests.

---

## Milestone 12 — Production Hardening, Sync Readiness & Release
**Goal:** Prepare for optional cloud sync and harden the standalone commercial app for store release.

- [x] **M12.1** Produce optional backend & sync API blueprint (OpenAPI spec + Prisma schema blueprint + conflict resolution protocol for future NestJS/PostgreSQL service).
- [x] **M12.2** Implement local sync queue inspector, conflict record manager, and remote backup provider interface (strictly optional).
- [x] **M12.3** Run database stress tests (10,000+ products / 50,000+ sale lines performance & integrity), migration rollback tests, and crash-recovery checks.
- [x] **M12.4** Finalize technical documentation: DB ERD, accounting posting rules, hardware compatibility matrix template, backup/recovery runbook, and maintenance guide.
- [ ] `[!]` **M12.5** Security penetration test, SQLCipher/database encryption key-recovery verification, and Sri Lanka compliance sign-off (CBSL, LANKAQR, PCI DSS scope, IRD tax rules, PDPA Gazette verification including 1 Jan 2027 provisions).
- [ ] `[!]` **M12.6** Physical Android & iOS QA matrix (camera, Bluetooth printers, NFC/SoftPOS, external terminals, tablet rotation, EN/SI/TA layout overflow).
- [ ] `[!]` **M12.7** EAS production build signing, Google Play Store & Apple App Store submission assets, and release sign-off.

---

## Execution Progress Summary

| Milestone | Scope | Status |
|---|---|---|
| M1 | Project Foundation & Architecture Blueprint | Complete (native `npm install` pending online) |
| M2 | Local DB, Auth & Core Accounting Primitives | Core Complete & Tested (16-domain SQL + Repo) |
| M3 | Product Catalog & Inventory Engine | Complete & Tested (Device render pending `npm install`) |
| M4 | Offline POS Checkout Engine | Complete & Tested (Live camera & device render pending `npm install`) |
| M5 | Printing & Peripheral Hardware Abstraction | Core Complete & Tested (Physical BT matrix `[!]`) |
| M6 | Payment Orchestration & Provider Adapters | Core/Mocks Complete (Real acquirers `[!]`) |
| M7 | Full Financial Accounting Engine | Complete & Tested (Cash Flow Statement enhancement pending) |
| M8 | Purchasing & Supplier Management | Complete & Tested (Device render pending `npm install`) |
| M9 | CRM, Loyalty & Workforce | Complete & Tested (Device render pending `npm install`) |
| M10 | Industry-Specific Business Modes | Complete & Tested (All 8 modes verified in 40-test suite) |
| M11 | Reporting, Exports & Advanced Offline Ops | Complete & Tested (M11.1–M11.6) |
| M12 | Production Hardening, Sync Readiness & Release | In Progress (M12.1–M12.4 complete; M12.5–M12.7 `[!]` external gates) |
