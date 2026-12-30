# Double-Entry Accounting Posting Rules (M12.4)

All monetary postings use integer minor units (`BigInt` intermediates, `1 LKR = 100`) and enforce `SUM(debit) == SUM(credit)` inside atomic transactions ([accounting.ts](file:///c:/Users/CYBORG%2015/OneDrive/Documents/Mobile%20POS%20System/packages/db/src/accounting.ts)).

## Default Sri Lanka Chart of Accounts (`DEFAULT_SRI_LANKA_COA`)

| Code | Account Name | Type | Normal Balance |
|---|---|---|---|
| `1000` | Cash on Hand | Asset | Debit |
| `1010` | Petty Cash | Asset | Debit |
| `1020` | Bank Account | Asset | Debit |
| `1030` | Clearing — Digital Payments Pending | Asset | Debit |
| `1100` | Accounts Receivable | Asset | Debit |
| `1200` | Inventory | Asset | Debit |
| `2000` | Accounts Payable | Liability | Credit |
| `2100` | Tax Payable (VAT/SSCL) | Liability | Credit |
| `2200` | Gift Card Liability | Liability | Credit |
| `2300` | Customer Deposits / Credits | Liability | Credit |
| `3000` | Owner Capital | Equity | Credit |
| `3100` | Retained Earnings | Equity | Credit |
| `4000` | Sales Revenue | Revenue | Credit |
| `4100` | Sales Returns & Allowances | Revenue (Contra) | Debit |
| `4200` | Cash Over / Short Income | Revenue | Credit |
| `5000` | Cost of Goods Sold | COGS | Debit |
| `6000` | Operating Expenses | Expense | Debit |
| `6100` | Payment Processing Fees | Expense | Debit |
| `6200` | Cash Short / Variance Expense | Expense | Debit |
| `6300` | Inventory Adjustment Loss | Expense | Debit |

## Posting Matrix

| Transaction | Debit Account(s) | Credit Account(s) |
|---|---|---|
| **Opening Stock** | `1200` Inventory | `3000` Owner Capital |
| **Cash / Verified Card Sale** | `1000` Cash (or `1020` Bank), `5000` COGS | `4000` Sales Revenue, `2100` Tax Payable, `1200` Inventory |
| **Pending QR / Bank Transfer Sale** | `1030` Clearing — Digital Payments Pending | `4000` Sales Revenue, `2100` Tax Payable |
| **Pending Payment Verified** | `1020` Bank Account | `1030` Clearing — Digital Payments Pending |
| **Customer Credit Sale** | `1100` Accounts Receivable | `4000` Sales Revenue, `2100` Tax Payable |
| **Customer Credit Payment** | `1000` Cash / `1020` Bank | `1100` Accounts Receivable |
| **Sale Void** | Reversing entry (`4000`, `2100`, `1200`) | Reversing entry (`1000`/`1030`/`1100`, `5000`) |
| **Sale Refund (with Restock)** | `4100` Sales Returns, `2100` Tax Payable, `1200` Inventory | `1000` Cash / `2300` Customer Credits, `5000` COGS |
| **GRN / Supplier Purchase (Credit)** | `1200` Inventory | `2000` Accounts Payable |
| **Supplier Payment** | `2000` Accounts Payable | `1000` Cash / `1020` Bank |
| **Supplier Return (AP Debit Note)** | `2000` Accounts Payable | `1200` Inventory |
| **Operating Expense** | `6000` Operating Expenses | `1000` Cash / `1010` Petty Cash / `1020` Bank |
| **Inventory Loss / Shrinkage** | `6300` Inventory Adjustment Loss | `1200` Inventory |
| **Shift Cash Over / Short** | `1000` Cash (if over) / `6200` Variance Expense (if short) | `4200` Cash Over Income / `1000` Cash |
