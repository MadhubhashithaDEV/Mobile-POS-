Final Product & Engineering Blueprint
All-in-One Offline Mobile POS — Sri Lanka

Requirements configuration finalized
 Commercial product

We are now treating this as a complete product specification, not an MVP-only plan.

The product will be an all-in-one mobile POS for Sri Lankan businesses, supporting retail, supermarkets, restaurants, cafés, wholesale, pharmacies and service businesses.

The confirmed requirements are:
Decision	Final selection
Target market	Sri Lanka first
Business types	All business types
Deployment	Offline-first, standalone
Platforms	Android and iOS
Payment methods	Cash, QR, card, NFC, external terminal, bank
Product target	Complete commercial platform
Main development stack	Expo + React Native + TypeScript
Currency	LKR as default
Languages	English, Sinhala, Tamil
Printing	80mm Bluetooth thermal
Scanner	Built-in mobile camera
Backend	Optional synchronization and integrations, not required for basic local operations
1. Important architecture decision: offline means local-first
There is one technical limitation we must explicitly incorporate.

A completely disconnected device cannot independently verify a live bank transfer, receive a remote QR payment confirmation, or authorize a normal online card transaction.

Therefore, the final architecture will use three payment execution modes:
Payment	Without internet	With internet
Cash	Full	Full
QR	Manual/deferred only	Provider verification
Bank transfer	Pending verification	Bank/provider verification
Card	Certified terminal-dependent	Provider authorization
NFC SoftPOS	Provider-dependent	Provider authorization
External terminal	Terminal-dependent	Provider authorization
We will never mark an unverified QR payment or bank transfer as settled simply because the customer displays a screenshot.

Final operating principle:
- The POS must be able to sell offline.
- Local financial records must remain available offline.
- Cash checkout must work without a server.
- Hardware must be controlled locally wherever platform permissions permit.
- Connected payment services must be independently integrated.
- Synchronization must be optional for basic single-device operation.
- Cloud services must never be a prerequisite for opening the local POS.
This means we are designing a standalone POS with optional cloud capabilities, not a cloud POS pretending to work offline.
2. Final product definition
Unified POS
One application for the entire business
gdk.se


Sales engine
Retail, restaurant and services
Accounting
Complete financial management
Inventory
Purchases, stock and suppliers
Hardware
Camera, NFC and Bluetooth
Payments
Cash, QR, card and bank
Intelligence
Reports and analytics

Architecture

Local-first modular platform

Deployment

Standalone device

Expansion

Optional multi-device sync


Product modes
The application will have configurable operating modes rather than separate applications.
1. Retail POS.
2. Supermarket POS.
3. Restaurant POS.
4. Café POS.
5. Wholesale POS.
6. Pharmacy POS.
7. Service business POS.
8. General-purpose POS.
A business selects its mode during onboarding. It can also activate additional modules later.

For example, a supermarket can use barcode checkout, weighing, stock management and purchasing, while a restaurant can activate tables, kitchen orders and food modifiers.
3. Final technical architecture
3.1 Architecture pattern
We will use a modular monolith with local-first execution and optional synchronization.

This is preferable to microservices for the initial product because:
- The POS needs to run without a backend.
- A sale should complete in a single local database transaction.
- Accounting, inventory and payment records must remain consistent.
- Native hardware operations must execute on the device.
- We can add a central server later without rebuilding the POS engine.
Architecture layers
Layer 1 — Presentation
POS screens
Finance screens
Inventory screens
Reports
Settings
Business modes


Layer 2 — Domain engines
- Sales and checkout engine
- Pricing and tax engine
- Inventory engine
- Payment orchestration
- Accounting engine
- Customer and supplier engine
- Reporting engine

Layer 3 — Local infrastructure
- SQLite persistence
- Transaction manager
- Local event queue
- File and image storage
- Secure credential storage
- Hardware adapters

Layer 4 — Optional integrations
- Cloud synchronization
- Banking and payment APIs
- LankaQR acquiring provider
- Certified SoftPOS provider
- External card terminals
- Remote backup


The local database is the source of truth for a standalone installation. A connected service is not permitted to silently overwrite completed local financial transactions.
3.2 Technology stack — locked recommendation
Component	Final technology
Mobile	React Native
Framework	Expo SDK, pinned stable release
Language	TypeScript
Navigation	Expo Router
UI	NativeWind + custom design system
State	Zustand
Data fetching	TanStack Query
Local database	Expo SQLite
Validation	Zod
Database migrations	Versioned SQL migrations
Backend extension	NestJS
Optional server DB	PostgreSQL
ORM	Prisma
API	REST / OpenAPI
Realtime extension	WebSockets
Background processing	Local job queue
File storage	Device document storage
Secure storage	Expo SecureStore + native keychain/keystore
Camera	Expo Camera
Printing	Native ESC/POS adapters
NFC	Native platform/provider adapters
Builds	EAS Build
Automated testing	Jest + Maestro
Error monitoring	Optional Sentry integration
Official implementation references:
- Expo Development Builds — required for custom native integrations.
- Expo SQLite — persistent local database.
- LankaPay LANKAQR — national QR ecosystem.
- CBSL payment systems and regulatory information.
Expo Go policy
Expo Go is permitted for the initial UI and business-logic prototype.

The actual production application will use development and production builds because custom printer, NFC and SoftPOS SDK integrations can require native code, configuration and entitlements.
3.3 Hardware architecture
We will maintain a dedicated hardware abstraction layer.
Hardware manager
Camera service
Barcode and QR
Printer service
ESC/POS 80mm
Bluetooth service
Discovery and pairing
NFC service
Provider-controlled acceptance
Terminal service
External payment terminals
Peripheral service
Scales and drawers


Each service must provide:
- Device capability detection.
- Permission handling.
- Connection state.
- Hardware status.
- Timeout handling.
- Error handling.
- Reconnection.
- Platform-specific implementations.
- Mock implementations for testing.
Platform-specific rules
Android
- Bluetooth permissions depend on Android version.
- Bluetooth Classic and BLE must have separate adapters.
- USB peripherals require compatible device access.
- NFC availability depends on hardware and Android support.
iOS
- Bluetooth communication is subject to Core Bluetooth and accessory restrictions.
- Bluetooth Classic accessories may require supported accessory protocols.
- NFC access is limited to Apple's supported APIs and entitlements.
- Generic NFC access is not equivalent to bank-card acceptance.
Both platforms
- Camera permissions.
- Background/foreground lifecycle recovery.
- Hardware connection cleanup.
- Screen rotation and tablet support.
- Native build configuration.
Printer protocol
The initial printer implementation will support ESC/POS, with:
- 80mm paper profile.
- Configurable printable width.
- Common receipt text commands.
- Bitmap logos.
- QR codes.
- Barcodes.
- Cutting commands where supported.
- Cash drawer commands where supported.
We will use a printer capability profile instead of assuming every printer implements every ESC/POS command identically.
4. Final database specification
4.1 Database design principles
The database must support:
1. A single-business standalone installation.
2. Multiple branches and registers.
3. Multiple employees.
4. Complete accounting.
5. Inventory traceability.
6. Offline financial operations.
7. Historical reporting.
8. Future synchronization.
9. Data portability.
10. Schema upgrades without losing business data.
All primary entities will use UUID identifiers.

Recommended standards:
- UUID primary keys.
- ISO 8601 timestamps.
- Integer minor currency units for monetary calculations, with currency-specific precision.
- Explicit currency codes.
- Foreign keys.
- Database indexes.
- Soft deletion only for appropriate master records.
- Immutable posted financial records.
- Transactional financial operations.
For LKR, use two decimal places for normal currency amounts, while allowing configurable precision for quantity and unit pricing.

Never use JavaScript floating-point numbers as the authoritative monetary calculation mechanism.
4.2 Complete database table inventory
The following is the baseline schema specification. Exact field constraints, indexes and migration scripts will be produced during implementation.
Database domains
01. Business and devices

businesses, business_settings, branches, registers, devices, device_licenses, business_sequences

02. Employees and security

users, roles, permissions, role_permissions, user_roles, employee_pins, sessions, approval_requests

03. Products and pricing

products, categories, product_variants, barcodes, units, product_units, price_lists, product_prices, taxes

04. Inventory

warehouses, stock_balances, stock_movements, stock_counts, stock_count_lines, stock_transfers, stock_transfer_lines, batches, serial_numbers, stock_reservations

05. Sales and orders

sales, sale_items, sale_item_modifiers, sale_discounts, sale_taxes, sale_payments, sale_returns, sale_return_items, held_orders

06. Payments

payment_methods, payment_attempts, payment_transactions, payment_allocations, payment_refunds, provider_configs, settlements, settlement_lines

07. Accounting

accounts, journal_entries, journal_lines, accounting_periods, fiscal_years, bank_accounts, bank_transactions, reconciliations

08. Customers and loyalty

customers, customer_addresses, customer_groups, customer_credits, customer_ledger, loyalty_accounts, loyalty_transactions, gift_cards

09. Suppliers and purchasing

suppliers, purchase_orders, purchase_order_lines, goods_receipts, goods_receipt_lines, supplier_invoices, supplier_payments, supplier_returns

10. Expenses and cash

expense_categories, expenses, expense_attachments, cash_sessions, cash_movements, cash_counts, cash_reconciliations, petty_cash

11. Documents and taxation

invoices, invoice_lines, receipts, credit_notes, tax_transactions, tax_periods, document_sequences

12. Restaurant operations

dining_areas, dining_tables, restaurant_orders, kitchen_tickets, kitchen_ticket_items, order_courses, reservations

13. Employees and operations

shifts, attendance_records, employee_commissions, delivery_orders, delivery_assignments

14. Promotions and loyalty

promotions, coupons, promotion_rules, promotion_redemptions, loyalty_programs, rewards

15. System and audit

audit_logs, app_settings, sync_events, sync_conflicts, background_jobs, notifications, database_migrations

16. Analytics

daily_sales_summaries, product_sales_summaries, cashier_sales_summaries, inventory_valuation_snapshots

Core logical table inventory. Individual modules can introduce additional tables through versioned migrations.
4.3 Important table structures
These are the key implementation structures.
Business and devices
Table	Important columns
businesses	id, name, legal_name, registration_no, currency, timezone, status
business_settings	business_id, language, tax_mode, receipt_settings, offline_policy
branches	id, business_id, name, address, status
registers	id, branch_id, name, receipt_prefix, sequence
devices	id, register_id, device_name, platform, last_active
users	id, business_id, name, username, pin_hash, status
roles	id, business_id, name
permissions	id, permission_key, description
Products and inventory
Table	Important columns
products	id, business_id, sku, name, description, category_id, cost_price, base_price, tracking_type
barcodes	id, product_id, barcode_value, barcode_type
product_variants	id, product_id, variant_name, sku
product_prices	id, product_id, price_list_id, amount, effective_from
stock_balances	id, product_id, warehouse_id, quantity, reserved_quantity
stock_movements	id, product_id, movement_type, quantity, unit_cost, reference_id
batches	id, product_id, batch_no, expiry_date, quantity
stock_counts	id, warehouse_id, status, counted_at
Sales and payments
Table	Important columns
sales	id, business_id, branch_id, register_id, cashier_id, receipt_no, status, subtotal, discount_total, tax_total, grand_total, currency
sale_items	id, sale_id, product_id, quantity, unit_price, discount, tax, line_total
sale_payments	id, sale_id, payment_transaction_id, amount, payment_method
payment_attempts	id, sale_id, provider_id, reference, amount, status
payment_transactions	id, reference, payment_type, amount, currency, status, verified_at
payment_refunds	id, payment_transaction_id, amount, reason, status
settlements	id, provider_id, settlement_reference, amount, fee, net_amount, status
Accounting
Table	Important columns
accounts	id, business_id, account_code, name, account_type
journal_entries	id, entry_no, source_type, source_id, status, posting_date
journal_lines	id, journal_entry_id, account_id, debit, credit, currency
accounting_periods	id, fiscal_year_id, start_date, end_date, status
bank_accounts	id, name, account_number_encrypted, currency
bank_transactions	id, bank_account_id, transaction_date, amount, reference, status
reconciliations	id, bank_account_id, period, status
Customers, suppliers and expenses
Table	Important columns
customers	id, name, phone, email, customer_group_id, credit_limit
customer_ledger	id, customer_id, source_type, source_id, debit, credit
suppliers	id, name, contact, payment_terms
purchase_orders	id, supplier_id, order_no, status, total
supplier_invoices	id, supplier_id, invoice_no, total, due_date
expenses	id, category_id, amount, payment_method, description, expense_date
cash_sessions	id, register_id, cashier_id, opening_amount, closing_amount, status
4.4 Relationship architecture
#chatgpt-mermaid-_r_u8_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(237, 237, 237);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-_r_u8_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-_r_u8_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-_r_u8_ .error-icon{fill:rgb(48, 48, 48);}#chatgpt-mermaid-_r_u8_ .error-text{fill:rgb(237, 237, 237);stroke:rgb(237, 237, 237);}#chatgpt-mermaid-_r_u8_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-_r_u8_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-_r_u8_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-_r_u8_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-_r_u8_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-_r_u8_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-_r_u8_ .marker{fill:rgb(175, 175, 175);stroke:rgb(175, 175, 175);}#chatgpt-mermaid-_r_u8_ .marker.cross{stroke:rgb(175, 175, 175);}#chatgpt-mermaid-_r_u8_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-_r_u8_ p{margin:0;}#chatgpt-mermaid-_r_u8_ .entityBox{fill:rgb(9, 23, 44);stroke:rgb(31, 78, 148);}#chatgpt-mermaid-_r_u8_ .relationshipLabelBox{fill:rgb(48, 48, 48);opacity:0.7;background-color:rgb(48, 48, 48);}#chatgpt-mermaid-_r_u8_ .relationshipLabelBox rect{opacity:0.5;}#chatgpt-mermaid-_r_u8_ .labelBkg{background-color:rgba(48, 48, 48, 0.5);}#chatgpt-mermaid-_r_u8_ .edgeLabel{background-color:rgb(0, 0, 0);}#chatgpt-mermaid-_r_u8_ .edgeLabel .label rect{fill:rgb(0, 0, 0);}#chatgpt-mermaid-_r_u8_ .edgeLabel .label text{fill:rgb(237, 237, 237);}#chatgpt-mermaid-_r_u8_ .edgeLabel .label{fill:rgb(31, 78, 148);font-size:14px;}#chatgpt-mermaid-_r_u8_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(237, 237, 237);}#chatgpt-mermaid-_r_u8_ .edge-pattern-dashed{stroke-dasharray:8,8;}#chatgpt-mermaid-_r_u8_ .node rect,#chatgpt-mermaid-_r_u8_ .node circle,#chatgpt-mermaid-_r_u8_ .node ellipse,#chatgpt-mermaid-_r_u8_ .node polygon{fill:rgb(9, 23, 44);stroke:rgb(31, 78, 148);stroke-width:1px;}#chatgpt-mermaid-_r_u8_ .relationshipLine{stroke:rgb(175, 175, 175);stroke-width:1px;fill:none;}#chatgpt-mermaid-_r_u8_ .marker{fill:none!important;stroke:rgb(175, 175, 175)!important;stroke-width:1;}#chatgpt-mermaid-_r_u8_ [data-look=neo].labelBkg{background-color:rgba(48, 48, 48, 0.5);}#chatgpt-mermaid-_r_u8_ .node .neo-node{stroke:rgb(31, 78, 148);}#chatgpt-mermaid-_r_u8_ [data-look="neo"].node rect,#chatgpt-mermaid-_r_u8_ [data-look="neo"].cluster rect,#chatgpt-mermaid-_r_u8_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-_r_u8_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_u8_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-_r_u8_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-_r_u8_-gradient);stroke-width:1px;}#chatgpt-mermaid-_r_u8_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_u8_ [data-look="neo"].node .neo-line path{stroke:rgb(31, 78, 148);filter:none;}#chatgpt-mermaid-_r_u8_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-_r_u8_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_u8_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-_r_u8_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-_r_u8_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_u8_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-_r_u8_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_u8_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}BUSINESSESBRANCHESREGISTERSDEVICESUSERSPRODUCTSBARCODESSTOCK_BALANCESSTOCK_MOVEMENTSSALESSALE_ITEMSSALE_PAYMENTSPAYMENT_TRANSACTIONSJOURNAL_ENTRIESJOURNAL_LINESACCOUNTSCUSTOMERSSUPPLIERSPURCHASE_ORDERSGOODS_RECEIPTSEXPENSESownscontainsassignedemploysownsidentified_bytracked_bygeneratesprocesseshandlescontainspaid_byreferencespostscontainsreceivespurchasesreceivesfulfilled_byposts





4.5 Critical accounting and transaction rules
The database will enforce the following.

Sale completion

One database transaction must:
1. Validate the cart.
2. Calculate discounts and taxes.
3. Generate a unique receipt number.
4. Create the sale.
5. Create sale items.
6. Record the payment allocation.
7. Reduce inventory where applicable.
8. Create accounting journal entries.
9. Create the audit record.
10. Commit.
If any critical step fails, the complete transaction must roll back.

Accounting rules
- Every posted journal entry must balance.
- Posted journal entries cannot be edited or deleted.
- Corrections use reversal entries.
- Refunds generate their own financial records.
- Inventory movements must have traceable references.
- Every financial record must identify its originating operation.
Offline identity

Every device will have:
- Device UUID.
- Register UUID.
- Locally maintained document sequence.
- Transaction UUID.
- Local event sequence.
- Database schema version.
Receipt numbering must be designed to avoid collisions when several registers operate independently.
5. Detailed module specifications
5.1 POS checkout engine
lopay.com


Main screens
1. POS home.
2. Product categories.
3. Product search.
4. Barcode scanner.
5. Product detail.
6. Shopping cart.
7. Customer selection.
8. Discount screen.
9. Tax summary.
10. Payment selection.
11. Payment confirmation.
12. Receipt preview.
13. Transaction history.
14. Return and refund screen.
Business rules
- Cart persists during application restart.
- Prices are captured as transaction snapshots.
- Product price changes cannot modify completed sales.
- Multiple payment methods can pay one sale.
- Split payments must total the amount due.
- Refunds cannot exceed the refundable balance.
- Sensitive actions require permissions.
- Cashier cannot modify posted historical records.
5.2 Inventory engine
Features:
- Product master.
- Barcode and SKU.
- Variants.
- Unit conversions.
- Batch and serial tracking.
- Expiry management.
- FIFO or weighted-average costing.
- Multiple warehouses.
- Stock reservations.
- Stock adjustments.
- Stock counts.
- Transfers.
- Reorder points.
- Supplier returns.
- Stock valuation.
- Inventory history.
Industry extensions
Industry	Special inventory feature
Supermarket	Weighed goods and PLU
Pharmacy	Batch, expiry and product traceability
Restaurant	Recipe and ingredient deduction
Wholesale	Cartons, cases and unit conversion
Retail	Variants and serial numbers
Services	Service items and non-stock products
5.3 Payment engine
Payment orchestration will use a state machine.
Payment lifecycle
CREATED
PENDING
VERIFIED
Successful payment
FAILED
Unsuccessful payment
UNKNOWN
Awaiting confirmation
CANCELLED
Cancelled request


We will implement separate adapters for:
- Cash.
- LANKAQR.
- Bank transfers.
- Card acquiring.
- NFC SoftPOS.
- External payment terminals.
Sri Lanka payment integration plan
LANKAQR

The merchant should be onboarded through an eligible financial institution/acquirer. We will support:
- Merchant QR configuration.
- Static QR acceptance.
- Dynamic transaction QR where supported.
- Payment reference matching.
- Provider confirmation.
- Reconciliation.
- Refund status where supported.
LankaPay describes the merchant onboarding process through financial institutions. 

LankaPay+2

Card and NFC

We will not develop our own bank-card acquiring infrastructure.

Instead, we will integrate licensed/acquirer-approved services. The Central Bank's payment systems information explains the licensing framework for card and mobile payment service providers. 

Central Bank of Sri Lanka+1

Provider selection must verify:
- Sri Lankan merchant onboarding.
- Android and iOS support.
- SoftPOS eligibility.
- Supported device list.
- Contactless acceptance.
- Refund API.
- Settlement reporting.
- Offline behavior.
- Certification and security requirements.
External terminal

The terminal integration should support:
- Pairing.
- Payment amount requests.
- Authorization.
- Cancellation.
- Refunds.
- Status inquiries.
- Transaction references.
- Settlement reports.
If a terminal is offline-capable, its own approved offline transaction rules govern acceptance. The POS must record that distinction and must not assume that a terminal's offline approval guarantees settlement.
5.4 Printing engine
awesomepack.com.au


The receipt renderer will generate a platform-independent receipt model.

Supported receipt templates:
- Standard sale receipt.
- Tax invoice.
- Refund receipt.
- Purchase receipt.
- Cash movement receipt.
- Expense receipt.
- Customer statement.
- Kitchen ticket.
- Duplicate receipt.
Receipt configuration:
- Business name and address.
- Registration and tax details where applicable.
- Logo.
- Contact details.
- Invoice number.
- Transaction date.
- Cashier.
- Item lines.
- Discount.
- Tax breakdown.
- Total.
- Payment methods.
- QR code.
- Footer message.
We should also support print preview, reprinting and print-job recovery.
5.5 Financial engine
This will be a proper accounting subsystem.

Modules:
1. Chart of accounts.
2. General ledger.
3. Journal management.
4. Accounts receivable.
5. Accounts payable.
6. Customer credits.
7. Supplier balances.
8. Cash and petty cash.
9. Income and expenses.
10. Bank accounts.
11. Bank reconciliation.
12. Payment reconciliation.
13. Tax management.
14. Profit and loss.
15. Balance sheet.
16. Cash flow statement.
17. Trial balance.
18. Financial period closing.
Example transaction flow
A cash retail sale of LKR 10,000 with cost of goods of LKR 6,000:
Account	Debit	Credit
Cash	10,000	—
Sales revenue	—	10,000
Cost of goods sold	6,000	—
Inventory	—	6,000
Gross profit = LKR 4,000.

Taxes, discounts, fees and other accounting elements will create their own entries according to the applicable accounting rules.
5.6 Restaurant engine
- Table and floor management.
- Reservation management.
- Table transfers.
- Kitchen tickets.
- Kitchen display.
- Modifiers and add-ons.
- Recipe costing.
- Ingredient deduction.
- Split by guest.
- Split by item.
- Dine-in, takeaway and delivery.
- Waiter management.
- Bar and kitchen printer routing.
5.7 Employee and security engine
- Owner.
- Administrator.
- Manager.
- Cashier.
- Accountant.
- Inventory manager.
- Waiter.
- Custom roles.
Each permission will be independently configurable.

Examples:
- sales.create
- sales.discount
- sales.void
- sales.refund
- inventory.adjust
- inventory.transfer
- finance.view
- finance.post_journal
- cash.close_shift
- settings.manage
Manager approvals should be required for configurable high-risk operations.
5.8 Reporting and analytics engine
The reporting engine must read from authoritative financial and inventory data.

Reports include:
- Daily sales.
- Gross and net sales.
- Sales by payment type.
- Sales by cashier.
- Sales by product.
- Sales by branch.
- Gross profit.
- Net profit.
- Inventory valuation.
- Stock movement.
- Expenses.
- Outstanding customer balances.
- Outstanding supplier balances.
- Tax reports.
- Cash register closing.
- Bank reconciliation.
- Profit and loss.
- Balance sheet.
- Cash flow.
- Trial balance.
Exports: CSV, PDF and XLSX.
6. Application navigation and screen specification
We will use a common navigation system, with permissions and business-mode configuration controlling which modules are visible.
6.1 Main navigation
POS Dashboard
Local mode

New Sale
Checkout and transactions

Inventory
Products and stock

Finance
Accounts and expenses

Customers
CRM and loyalty

Purchasing
Suppliers and orders

Reports
Business performance

Restaurant
Tables and kitchen

Employees
Staff and permissions

Hardware
Printers and scanners

Settings
Business configuration



6.2 Onboarding sequence
The first launch must guide a business owner through:
1. Select language.
2. Create business.
3. Enter legal/business details.
4. Configure currency and timezone.
5. Select business type.
6. Configure tax rules.
7. Create owner account and PIN.
8. Create branch.
9. Create register.
10. Configure receipt.
11. Pair printer.
12. Add/import products.
13. Set opening inventory.
14. Configure payment methods.
15. Start first shift.
No mandatory account registration with our cloud service should be necessary for a local-only installation.
6.3 POS workflow
#chatgpt-mermaid-_r_vm_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(237, 237, 237);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-_r_vm_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-_r_vm_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-_r_vm_ .error-icon{fill:rgb(48, 48, 48);}#chatgpt-mermaid-_r_vm_ .error-text{fill:rgb(237, 237, 237);stroke:rgb(237, 237, 237);}#chatgpt-mermaid-_r_vm_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-_r_vm_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-_r_vm_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-_r_vm_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-_r_vm_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-_r_vm_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-_r_vm_ .marker{fill:rgb(175, 175, 175);stroke:rgb(175, 175, 175);}#chatgpt-mermaid-_r_vm_ .marker.cross{stroke:rgb(175, 175, 175);}#chatgpt-mermaid-_r_vm_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-_r_vm_ p{margin:0;}#chatgpt-mermaid-_r_vm_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(237, 237, 237);}#chatgpt-mermaid-_r_vm_ .cluster-label text{fill:rgb(237, 237, 237);}#chatgpt-mermaid-_r_vm_ .cluster-label span{color:rgb(237, 237, 237);}#chatgpt-mermaid-_r_vm_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-_r_vm_ .label text,#chatgpt-mermaid-_r_vm_ span{fill:rgb(237, 237, 237);color:rgb(237, 237, 237);}#chatgpt-mermaid-_r_vm_ .node rect,#chatgpt-mermaid-_r_vm_ .node circle,#chatgpt-mermaid-_r_vm_ .node ellipse,#chatgpt-mermaid-_r_vm_ .node polygon,#chatgpt-mermaid-_r_vm_ .node path{fill:rgb(9, 23, 44);stroke:rgb(31, 78, 148);stroke-width:1px;}#chatgpt-mermaid-_r_vm_ .rough-node .label text,#chatgpt-mermaid-_r_vm_ .node .label text,#chatgpt-mermaid-_r_vm_ .image-shape .label,#chatgpt-mermaid-_r_vm_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-_r_vm_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-_r_vm_ .rough-node .label,#chatgpt-mermaid-_r_vm_ .node .label,#chatgpt-mermaid-_r_vm_ .image-shape .label,#chatgpt-mermaid-_r_vm_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-_r_vm_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-_r_vm_ .root .anchor path{fill:rgb(175, 175, 175)!important;stroke-width:0;stroke:rgb(175, 175, 175);}#chatgpt-mermaid-_r_vm_ .arrowheadPath{fill:rgb(175, 175, 175);}#chatgpt-mermaid-_r_vm_ .edgePath .path{stroke:rgb(175, 175, 175);stroke-width:1px;}#chatgpt-mermaid-_r_vm_ .flowchart-link{stroke:rgb(175, 175, 175);fill:none;}#chatgpt-mermaid-_r_vm_ .edgeLabel{background-color:rgb(0, 0, 0);text-align:center;}#chatgpt-mermaid-_r_vm_ .edgeLabel p{background-color:rgb(0, 0, 0);}#chatgpt-mermaid-_r_vm_ .edgeLabel rect{opacity:0.5;background-color:rgb(0, 0, 0);fill:rgb(0, 0, 0);}#chatgpt-mermaid-_r_vm_ .labelBkg{background-color:rgba(0, 0, 0, 0.5);}#chatgpt-mermaid-_r_vm_ .cluster rect{fill:rgb(48, 48, 48);stroke:rgba(255, 255, 255, 0.15);stroke-width:1px;}#chatgpt-mermaid-_r_vm_ .cluster text{fill:rgb(237, 237, 237);}#chatgpt-mermaid-_r_vm_ .cluster span{color:rgb(237, 237, 237);}#chatgpt-mermaid-_r_vm_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(48, 48, 48);border:1px solid rgba(255, 255, 255, 0.15);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-_r_vm_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(237, 237, 237);}#chatgpt-mermaid-_r_vm_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-_r_vm_ .icon-shape,#chatgpt-mermaid-_r_vm_ .image-shape{background-color:rgb(0, 0, 0);text-align:center;}#chatgpt-mermaid-_r_vm_ .icon-shape p,#chatgpt-mermaid-_r_vm_ .image-shape p{background-color:rgb(0, 0, 0);padding:2px;}#chatgpt-mermaid-_r_vm_ .icon-shape .label rect,#chatgpt-mermaid-_r_vm_ .image-shape .label rect{opacity:0.5;background-color:rgb(0, 0, 0);fill:rgb(0, 0, 0);}#chatgpt-mermaid-_r_vm_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-_r_vm_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-_r_vm_ .node .neo-node{stroke:rgb(31, 78, 148);}#chatgpt-mermaid-_r_vm_ [data-look="neo"].node rect,#chatgpt-mermaid-_r_vm_ [data-look="neo"].cluster rect,#chatgpt-mermaid-_r_vm_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-_r_vm_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_vm_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-_r_vm_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-_r_vm_-gradient);stroke-width:1px;}#chatgpt-mermaid-_r_vm_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_vm_ [data-look="neo"].node .neo-line path{stroke:rgb(31, 78, 148);filter:none;}#chatgpt-mermaid-_r_vm_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-_r_vm_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_vm_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-_r_vm_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-_r_vm_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_vm_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-_r_vm_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_vm_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(153, 206, 255);}#chatgpt-mermaid-_r_vm_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(153, 206, 255);}#chatgpt-mermaid-_r_vm_ .node tspan[font-weight="normal"],#chatgpt-mermaid-_r_vm_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-_r_vm_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-width:1px;}#chatgpt-mermaid-_r_vm_ .node rect,#chatgpt-mermaid-_r_vm_ .node circle,#chatgpt-mermaid-_r_vm_ .node ellipse,#chatgpt-mermaid-_r_vm_ .node polygon,#chatgpt-mermaid-_r_vm_ .node path{fill:rgb(0, 40, 77);stroke:rgba(255, 255, 255, 0.1);stroke-width:1px;}#chatgpt-mermaid-_r_vm_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-_r_vm_ .mermaid-decision .label-container{fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-dasharray:2,2;}#chatgpt-mermaid-_r_vm_ .edgePaths .flowchart-link{stroke:rgb(175, 175, 175);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-_r_vm_ .marker{fill:rgb(175, 175, 175);stroke:rgb(175, 175, 175);}#chatgpt-mermaid-_r_vm_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}Open POSSelect or Resume CartScan or Search ProductsAdd Items and QuantitiesSelect CustomerCalculate Discounts and TaxReview TotalChoose PaymentPayment TypeRecord CashCreate or Record QR RequestApproved ProviderExternal TerminalRecord Pending or VerifiedTransferValidate PaymentComplete SalePost Inventory and AccountingGenerate ReceiptPrint or SaveCashQRCard / NFCTerminalBank





For QR and bank transfers, the payment validation stage must distinguish verified settlement from an unverified or pending payment. The sale can be saved with an outstanding payment balance if the business permits credit sales, but it must not be reported as fully paid.
7. Offline data integrity, backup and recovery
This is a particularly important section because we have selected standalone deployment.
7.1 Local storage strategy
Data	Storage
Products	SQLite
Categories	SQLite
Prices	SQLite
Inventory	SQLite
Sales	SQLite
Payment records	SQLite
Accounting ledger	SQLite
Customers	SQLite
Suppliers	SQLite
Receipts	SQLite + document storage
Images	Device document directory
Printer settings	SQLite
Credentials/secrets	SecureStore / Keychain / Keystore
Audit records	SQLite
7.2 Backup system
I recommend three backup mechanisms:
Automatic local backups

- Scheduled backups.
- Before database migrations.
- Before major business operations.
- Retention policy.
  Manual export
- Encrypted business backup.
- Export to supported device storage or external media.
- Import and restore wizard.
  Optional remote backup
- Encrypted backup upload.
- Configurable backup destination.
- Restore from another device.
- Optional automatic synchronization.

A key rule: a backup must be a consistent database snapshot, not a casual copy of a database while transactions are being written.

We should also test restoring a backup on a different supported device.

Important standalone limitation: If the device is lost, damaged or uninstalled without a backup, its local-only business records may be lost. No local architecture can eliminate that risk.
7.3 Database recovery
Implement:
- SQLite integrity checks.
- WAL-aware backup procedures.
- Database migrations.
- Migration rollback strategy.
- Automatic pre-migration snapshots.
- Failed migration recovery.
- Transaction recovery after application termination.
- Storage capacity warnings.
- Backup verification.
- Export and restore validation.
7.4 Offline financial integrity
The app must have an explicit transaction journal.

Each important operation records:
- Event UUID.
- Local event sequence.
- Entity UUID.
- Event type.
- Original timestamp.
- Device UUID.
- User UUID.
- Related transaction UUID.
- Processing state.
- Reversal reference where applicable.
This will make future synchronization and financial auditing much easier, even though cloud synchronization is not required for the first standalone release.
8. Security and Sri Lankan compliance specification
We should treat this as a financial application with sensitive business and customer information.
8.1 Application security
- PIN-based employee access.
- Biometric unlock where supported.
- Secure credential storage.
- Encrypted backups.
- Database encryption where appropriate.
- Role-based permissions.
- Manager approvals.
- Device lockout.
- Session expiration.
- Audit trail.
- Sensitive-action confirmation.
- Secure deletion of temporary data.
- App update verification.
Local database encryption must be implemented carefully, including key recovery and migration planning. Storing the database key in the same unprotected database defeats the purpose.
8.2 Payment security
- Never store card CVV.
- Avoid storing full card numbers.
- Use approved provider tokenization.
- Do not process card data through ordinary application fields.
- Validate payment responses.
- Protect transaction references against replay.
- Record provider response identifiers.
- Reconcile refunds and settlements.
- Keep payment credentials out of application logs.
8.3 Sri Lankan compliance
The project needs a compliance workstream before production release.
Area	Required consideration
Payments	CBSL-regulated/acquirer-approved providers
QR	LANKAQR specifications and acquiring requirements
Card	PCI DSS responsibilities and acquirer requirements
NFC	Certified SoftPOS and applicable EMV requirements
Personal data	Personal Data Protection Act
Accounting	Applicable Sri Lankan accounting requirements
Tax	Applicable IRD requirements
Invoices	Legally appropriate document and numbering rules
Employment	Relevant payroll and employment requirements
Two particularly important references:
- Central Bank of Sri Lanka payment regulations — payment card and mobile payment service providers.
- Data Protection Authority of Sri Lanka — PDPA and its 2025 amendment.
The DPA's published information identifies 1 January 2027 for the commencement of specified PDPA provisions following the 2025 amendment. The implementation team must verify the latest Gazette orders and obligations before launch. 

dpa.gov.lk+2

We must not hard-code assumed tax rates, tax thresholds or invoice formats. These must be configurable and validated against current official requirements.
9. Implementation roadmap — engineering execution
I recommend 12 development stages, with each stage having its own deliverables and acceptance criteria.
Complete implementation roadmap
Indicative schedule for an experienced development team.1. Stage 1 — Project foundation
   Must complete first
   Estimated: 2 weeks.
   
   Deliverables:
   - Monorepo.
   - Expo app.
   - Development build.
   - TypeScript configuration.
   - Navigation.
   - Design system.
   - Theme and localization.
   - Error handling.
   - Initial database infrastructure.
   Acceptance: Android and iOS development builds launch successfully.
2. Stage 2 — Local database and business setup
   
   Estimated: 2 weeks.
   - SQLite schema.
   - Migrations.
   - Business onboarding.
   - Branch/register setup.
   - Employee accounts.
   - Role permissions.
   - Device registration.
   - Backup framework.
   Acceptance: A business can be created and reopened without internet.
3. Stage 3 — Product and inventory
   
   Estimated: 3 weeks.
   - Product CRUD.
   - Categories.
   - Variants.
   - Barcode records.
   - Pricing.
   - Units.
   - Warehouses.
   - Stock balances.
   - Stock movements.
   Acceptance: Products and inventory operate completely offline.
4. Stage 4 — POS checkout
   
   Estimated: 3–4 weeks.
   - Cart.
   - Search.
   - Camera scanner.
   - Discounts.
   - Tax calculation.
   - Customers.
   - Cash payments.
   - Transaction history.
   - Returns.
   - Receipt generation.
   Acceptance: A complete cash sale can be performed offline and recovered after app restart.
5. Stage 5 — Printing and peripherals
   
   Estimated: 2–4 weeks.
   - Bluetooth device discovery.
   - ESC/POS.
   - 80mm receipt templates.
   - QR receipt printing.
   - Logo printing.
   - Printer profiles.
   - External barcode scanners.
   - Cash drawer support.
   Acceptance: Tested printing on an approved Android/iOS hardware matrix.
6. Stage 6 — Payment integrations
   
   Estimated: 4–8+ weeks.
   - LANKAQR acquiring integration.
   - Static/dynamic QR workflows.
   - Card payment provider.
   - NFC SoftPOS provider.
   - External terminal.
   - Bank payment records.
   - Refund handling.
   - Settlement reconciliation.
   Acceptance: Every integrated method has a verified success, failure, cancellation and timeout workflow.
7. Stage 7 — Financial accounting
   
   Estimated: 4–6 weeks.
   - Chart of accounts.
   - Double-entry ledger.
   - Journal posting.
   - Cash management.
   - Expenses.
   - Accounts receivable.
   - Accounts payable.
   - Financial statements.
   - Bank reconciliation.
   Acceptance: All completed financial transactions produce balanced ledger entries.
8. Stage 8 — Purchasing and supplier management
   
   Estimated: 2–3 weeks.
   - Supplier records.
   - Purchase orders.
   - Goods received.
   - Supplier invoices.
   - Supplier payments.
   - Purchase returns.
   - Inventory costing.
   Acceptance: Purchase-to-stock-to-ledger flow works.
9. Stage 9 — CRM and workforce
   
   Estimated: 2–3 weeks.
   - Customer accounts.
   - Loyalty.
   - Gift cards.
   - Credit accounts.
   - Employees.
   - Shifts.
   - Permissions.
   - Attendance.
   Acceptance: Permission-controlled operations and customer balances are consistent.
10. Stage 10 — Industry-specific modes
    
    Estimated: 4–6 weeks.
    - Restaurant.
    - Supermarket.
    - Pharmacy.
    - Wholesale.
    - Services.
    - Weighed products.
    - Recipe management.
    - Kitchen display.
    Acceptance: Each business mode passes its own end-to-end workflow tests.
11. Stage 11 — Reporting and advanced operations
    
    Estimated: 3–4 weeks.
    - Financial statements.
    - Inventory reports.
    - Sales analytics.
    - Tax reports.
    - Export.
    - Notifications.
    - Backup restore.
    - Business data migration.
    Acceptance: Reports reconcile against source transactions.
12. Stage 12 — Production hardening and release
    
    Estimated: 4–6 weeks.
    - Device testing.
    - Security assessment.
    - Financial audit tests.
    - Payment certification.
    - Crash recovery.
    - Database stress testing.
    - App Store and Play Store preparation.
    - Production documentation.
    Acceptance: Release criteria and hardware compatibility matrix are signed off.

Overall planning estimate: Approximately 9–15 months for the complete product, with overlapping workstreams possible. Payment onboarding and external certifications can extend the schedule.
9.1 Recommended engineering team
Role	Responsibility
Product architect	Overall architecture and decisions
React Native developer	Mobile application
Native mobile developer	Bluetooth, NFC, SoftPOS
Backend developer	Optional integrations and future sync
Database/finance engineer	Accounting and data integrity
UI/UX designer	POS usability and design system
QA engineer	Functional and hardware testing
Security/compliance specialist	Payment and regulatory review
A smaller team can work, but the hardware and accounting work should not be treated as ordinary CRUD development.
10. Final acceptance criteria
The project is not complete simply because all screens exist. It must pass the following operational tests.
10.1 Core release acceptance
Production readiness checklist
0/14 passed

[ ] Standalone operation
Install, configure and operate without creating a cloud account.

[ ] Offline sales
Complete cash transactions with airplane mode enabled.

[ ] Crash recovery
Recover carts and committed sales after forced app termination.

[ ] Accounting integrity
All posted journal entries balance.

[ ] Inventory integrity
Sales and purchases produce correct stock movements.

[ ] Camera scanning
Recognize supported retail barcode and QR formats.

[ ] 80mm printing
Print correctly formatted receipts on certified printer models.

[ ] Payment safety
Never mark unverified digital payments as settled.

[ ] Payment integrations
Test provider success, failure, timeout and refund workflows.

[ ] Financial reports
Reports reconcile with the underlying ledger.

[ ] Security
Verify permissions, encryption, backup and restore.

[ ] Localization
Test English, Sinhala and Tamil interfaces.

[ ] Platform support
Pass testing on supported Android and iOS devices.

[ ] Business modes
Pass retail, restaurant, supermarket, wholesale, pharmacy and service workflows.


10.2 Required deliverables
Before declaring the system production-ready, the development project must contain:
- Complete source code.
- Database schema and migrations.
- Database relationship diagram.
- API specifications for integrations.
- Screen specifications.
- Hardware compatibility matrix.
- Payment provider integration documentation.
- Accounting posting rules.
- Automated test suite.
- Manual QA test cases.
- Backup and recovery documentation.
- Security assessment.
- Installation and deployment instructions.
- User manual.
- Technical maintenance manual.
11. Decisions to preserve throughout development
These are the architectural decisions I consider locked unless we deliberately approve a change.
Product architecture
Approved baseline

Decision	Locked approach
Product	All-in-one mobile POS
Platforms	iOS and Android
Framework	Expo / React Native
Runtime	Native development builds
Architecture	Modular monolith
Execution	Local-first
Database	SQLite
Accounting	Double-entry
Payments	Provider adapters
Printing	ESC/POS
Currency	LKR default
Languages	EN / SI / TA
Backup	Local + optional remote
Cloud	Not required for basic operation
Future expansion	Optional synchronization
11.1 One important boundary
A single offline mobile device can independently operate its own business records.

However, multiple completely disconnected devices cannot automatically maintain one globally consistent stock quantity, cash balance or accounting ledger.

Therefore, the first standalone configuration will be:
- One independent business database per installation.
- Multiple local employees and registers managed by that installation.
- Optional data export/import for transferring business information.
- Optional synchronization when multi-device operations are introduced.
We will not introduce a mandatory cloud dependency into the standalone product.
12. The actual build order
I recommend starting with a complete, working foundation rather than generating dozens of unfinished modules.
First engineering milestone
Start here
Standalone POS Foundation

The first working application should include:
1. Expo Android/iOS project.
2. Premium responsive POS design system.
3. Business onboarding.
4. Owner login and employee PIN.
5. Local SQLite database.
6. Product and category management.
7. Barcode camera scanning.
8. Cart and checkout.
9. Cash payment.
10. 80mm receipt model and printer adapter.
11. Offline transaction persistence.
12. Initial accounting ledger.
13. Local backup and restore.
Milestone demonstration: Install the application on an Android phone, disconnect the internet, create a business, add products, scan a barcode, complete a cash sale, print a receipt and view the resulting transaction and accounting records.

Once that milestone works, we expand into payments, purchasing, complete accounting, restaurant features and the other business modes.
My final recommendation
Build this as a long-term POS product with a strong offline core, not as a collection of disconnected screens.

The most important engineering priorities are:
1. Correct sales and accounting.
2. Reliable offline database.
3. Hardware compatibility.
4. Safe payment handling.
5. Inventory integrity.
6. Easy-to-use checkout.
7. Recovery and backup.
These are the foundations that will determine whether this becomes a reliable commercial POS or just another POS demo.

The next implementation artifact should be the actual development repository blueprint: complete monorepo structure, package dependencies, SQLite SQL schema, migration framework, TypeScript domain models, and the first runnable Expo application.

That is the point where we move from planning into building.