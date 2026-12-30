# Database Entity-Relationship Diagram & Schema Reference (M12.4)

The local SQLite schema ([001_initial_schema.ts](file:///c:/Users/CYBORG%2015/OneDrive/Documents/Mobile%20POS%20System/packages/db/src/schema/001_initial_schema.ts), [002_indexes_and_triggers.ts](file:///c:/Users/CYBORG%2015/OneDrive/Documents/Mobile%20POS%20System/packages/db/src/schema/002_indexes_and_triggers.ts), [003_price_list_extensions.ts](file:///c:/Users/CYBORG%2015/OneDrive/Documents/Mobile%20POS%20System/packages/db/src/schema/003_price_list_extensions.ts)) enforces `PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`, integer minor-unit currency (`1 LKR = 100`), scaled quantities (`1.000 = 1000`), and SQLite immutability triggers on financial & stock ledger tables.

## Core Entity Relationships

```mermaid
erDiagram
    businesses ||--o{ branches : "has"
    branches ||--o{ registers : "operates"
    businesses ||--o{ users : "employs"
    businesses ||--o{ products : "sells"
    products ||--o{ stock_movements : "tracks"
    products ||--o{ stock_balances : "summarizes"
    businesses ||--o{ sales : "records"
    sales ||--o{ sale_items : "contains"
    sales ||--o{ sale_payments : "settled_by"
    businesses ||--o{ accounts : "defines"
    journal_entries ||--o{ journal_lines : "balances"
    suppliers ||--o{ purchase_orders : "receives"
    suppliers ||--o{ supplier_invoices : "bills"
    customers ||--o{ customer_ledger_entries : "owes"
    sync_events ||--o{ sync_conflicts : "flags"
```

## 16 Schema Domains
1. **Tenancy & Settings:** `businesses`, `branches`, `registers`, `devices`, `app_settings`
2. **Auth & RBAC:** `users`, `roles`, `permissions`, `user_sessions`, `approval_requests`, `audit_logs`
3. **Catalog & Pricing:** `categories`, `units`, `unit_conversions`, `products`, `product_barcodes`, `price_lists`, `product_prices`, `tax_rules`, `promotions`
4. **Inventory & Warehousing:** `warehouses`, `stock_balances`, `stock_movements`, `product_batches`, `product_serials`, `stock_adjustments`, `stock_counts`, `stock_transfers`
5. **POS Checkout & Returns:** `sales`, `sale_items`, `sale_payments`, `held_orders`, `sale_returns`, `sale_return_items`
6. **Payments & Hardware:** `payment_transactions`, `printer_profiles`, `print_jobs`, `cash_drawer_events`
7. **Double-Entry Accounting:** `accounts`, `journal_entries`, `journal_lines`, `expenses`, `accounting_periods`
8. **Purchasing & AP:** `suppliers`, `purchase_orders`, `purchase_order_lines`, `goods_receipts`, `supplier_invoices`, `supplier_payments`, `supplier_returns`
9. **CRM & Loyalty:** `customers`, `customer_groups`, `customer_addresses`, `customer_ledger_entries`, `loyalty_accounts`, `loyalty_transactions`, `gift_cards`
10. **Workforce & Shifts:** `shifts`, `cash_movements`, `attendance_logs`, `commission_rules`
11. **Hospitality (Restaurant/Cafe):** `dining_tables`, `kitchen_tickets`, `kitchen_ticket_items`, `recipes`, `recipe_ingredients`
12. **Service Mode:** `service_work_orders`, `service_bookings`
13. **Reporting Snapshots:** `daily_sales_summaries`, `product_sales_summaries`, `cashier_sales_summaries`, `inventory_valuation_snapshots`
14. **Sync & Outbox (Optional):** `sync_events`, `sync_conflicts`
15. **Background Jobs & Alerts:** `background_jobs`, `notifications`
16. **Migrations:** `database_migrations` (checksum-protected)
