import type { BasisPoints, CurrencyCode, MinorUnits } from './money';

export type LocaleCode = 'en' | 'si' | 'ta';

export type BusinessMode =
  | 'retail'
  | 'supermarket'
  | 'restaurant'
  | 'cafe'
  | 'wholesale'
  | 'pharmacy'
  | 'service'
  | 'general';

export type TaxMode = 'inclusive' | 'exclusive' | 'none';

export type PermissionKey =
  | 'sales.create'
  | 'sales.discount'
  | 'sales.void'
  | 'sales.refund'
  | 'sales.credit'
  | 'inventory.view'
  | 'inventory.manage'
  | 'inventory.adjust'
  | 'inventory.transfer'
  | 'purchasing.manage'
  | 'finance.view'
  | 'finance.post_journal'
  | 'finance.expenses'
  | 'finance.reconcile'
  | 'cash.open_shift'
  | 'cash.close_shift'
  | 'customers.manage'
  | 'reports.view'
  | 'employees.manage'
  | 'restaurant.manage'
  | 'hardware.manage'
  | 'settings.manage'
  | 'backup.manage';

export type DefaultRoleName =
  | 'owner'
  | 'administrator'
  | 'manager'
  | 'cashier'
  | 'accountant'
  | 'inventory_manager'
  | 'waiter';

export type ProductTrackingType = 'standard' | 'batch_expiry' | 'serial' | 'service' | 'weighted';

export type StockMovementType =
  | 'opening_stock'
  | 'purchase_receipt'
  | 'sale_issue'
  | 'sale_return'
  | 'supplier_return'
  | 'adjustment_in'
  | 'adjustment_out'
  | 'transfer_in'
  | 'transfer_out'
  | 'recipe_consumption'
  | 'count_variance';

export type PaymentMethodType =
  | 'cash'
  | 'lankaqr'
  | 'bank_transfer'
  | 'card'
  | 'nfc_softpos'
  | 'external_terminal'
  | 'customer_credit'
  | 'gift_card';

export type PaymentState =
  | 'CREATED'
  | 'PENDING'
  | 'VERIFIED'
  | 'FAILED'
  | 'UNKNOWN'
  | 'CANCELLED';

export type SaleStatus =
  | 'completed'
  | 'partially_paid'
  | 'pending_payment'
  | 'partially_refunded'
  | 'refunded'
  | 'voided';

export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'cogs' | 'expense';

export type JournalStatus = 'draft' | 'posted' | 'reversed';

export type SyncEventStatus = 'pending' | 'synced' | 'failed' | 'conflict';

export interface Business {
  id: string;
  name: string;
  legalName: string;
  registrationNo?: string;
  taxRegistrationNo?: string;
  currency: CurrencyCode;
  timezone: string;
  mode: BusinessMode;
  status: 'active' | 'inactive';
  createdAt: string;
}

export interface BusinessSettings {
  businessId: string;
  language: LocaleCode;
  taxMode: TaxMode;
  allowNegativeStock: boolean;
  allowCreditSales: boolean;
  receiptFooter: string;
  offlinePolicy: 'standalone_only' | 'optional_sync';
}

export interface Branch {
  id: string;
  businessId: string;
  name: string;
  code: string;
  address?: string;
  phone?: string;
  status: 'active' | 'inactive';
}

export interface Register {
  id: string;
  branchId: string;
  name: string;
  receiptPrefix: string;
  sequence: number;
  status: 'active' | 'inactive';
}

export interface DeviceRecord {
  id: string;
  registerId: string;
  deviceName: string;
  platform: 'android' | 'ios' | 'node' | 'other';
  lastActiveAt: string;
}

export interface User {
  id: string;
  businessId: string;
  name: string;
  username: string;
  pinHash: string;
  pinSalt: string;
  role: DefaultRoleName;
  permissions: PermissionKey[];
  status: 'active' | 'inactive' | 'locked';
  failedPinAttempts: number;
  lockedUntil?: string;
  commissionRateBps?: BasisPoints;
  createdAt: string;
}

export interface Category {
  id: string;
  businessId: string;
  name: string;
  parentId?: string;
  sortOrder: number;
}

export interface Unit {
  id: string;
  businessId: string;
  code: string;
  name: string;
  isBase: boolean;
  baseUnitId?: string;
  conversionFactorScaled: number; // relative to QTY_SCALE (1000 = 1.0)
}

export interface ProductUnitBinding {
  id: string;
  productId: string;
  unitId: string;
  conversionFactorScaled: number; // base units per 1.000 of this unit (24000 = 24 base units)
  unitPriceOverride?: MinorUnits; // optional carton/case selling price
}

export interface CommercialInvoice {
  id: string;
  businessId: string;
  saleId: string;
  invoiceNo: string;
  customerId?: string;
  customerName?: string;
  currency: CurrencyCode;
  subtotal: MinorUnits;
  discountTotal: MinorUnits;
  taxTotal: MinorUnits;
  grandTotal: MinorUnits;
  balanceDue: MinorUnits;
  paymentTermsDays: number;
  issuedAt: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  createdBy: string;
}

export interface TaxRule {
  id: string;
  businessId: string;
  name: string;
  code: string;
  rateBps: BasisPoints;
  isActive: boolean;
}

export interface Product {
  id: string;
  businessId: string;
  sku: string;
  name: string;
  description?: string;
  categoryId?: string;
  unitId?: string;
  taxId?: string;
  costPrice: MinorUnits;
  basePrice: MinorUnits;
  trackingType: ProductTrackingType;
  serviceDurationMinutes?: number;
  reorderPointScaled: number;
  barcodes: string[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PriceList {
  id: string;
  businessId: string;
  name: string;
  currency: CurrencyCode;
  isDefault: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface ProductPrice {
  id: string;
  productId: string;
  priceListId: string;
  amount: MinorUnits;
  effectiveFrom: string;
  effectiveTo?: string;
  minQtyScaled: number;
  createdAt: string;
}

export interface PriceResolutionResult {
  unitPrice: MinorUnits;
  source: 'override' | 'price_list' | 'base_price';
  priceListId?: string;
  productPriceId?: string;
}

export interface Warehouse {
  id: string;
  branchId: string;
  name: string;
  isDefault: boolean;
}

export interface StockBalance {
  productId: string;
  warehouseId: string;
  quantityScaled: number;
  reservedQuantityScaled: number;
  avgUnitCost: MinorUnits;
  updatedAt: string;
}

export interface StockMovement {
  id: string;
  productId: string;
  warehouseId: string;
  movementType: StockMovementType;
  quantityScaled: number; // positive = in, negative = out
  unitCost: MinorUnits;
  referenceType: string;
  referenceId: string;
  batchNo?: string;
  expiryDate?: string;
  notes?: string;
  createdBy: string;
  createdAt: string;
}

export type StockCountStatus = 'draft' | 'counted' | 'posted' | 'cancelled';

export interface StockCountLine {
  id: string;
  stockCountId: string;
  productId: string;
  expectedQtyScaled: number;
  countedQtyScaled: number;
  varianceQtyScaled: number;
}

export interface StockCount {
  id: string;
  warehouseId: string;
  status: StockCountStatus;
  lines: StockCountLine[];
  notes?: string;
  createdBy: string;
  countedAt: string;
  postedAt?: string;
}

export type StockTransferStatus = 'completed' | 'cancelled';

export interface StockTransferLine {
  id: string;
  stockTransferId: string;
  productId: string;
  quantityScaled: number;
  unitCost: MinorUnits;
}

export interface StockTransfer {
  id: string;
  transferNo: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  status: StockTransferStatus;
  lines: StockTransferLine[];
  notes?: string;
  createdBy: string;
  createdAt: string;
}

export interface BatchRecord {
  id: string;
  productId: string;
  warehouseId: string;
  batchNo: string;
  expiryDate?: string; // ISO date YYYY-MM-DD
  quantityScaled: number;
  unitCost: MinorUnits;
  quarantined?: boolean;
  quarantineReason?: string;
  createdAt: string;
}

export type SerialStatus = 'in_stock' | 'sold' | 'returned' | 'damaged';

export interface SerialNumberRecord {
  id: string;
  productId: string;
  warehouseId: string;
  serialNo: string;
  status: SerialStatus;
  saleId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerGroup {
  id: string;
  businessId: string;
  name: string;
  discountBps: BasisPoints;
  createdAt: string;
}

export interface CustomerAddress {
  id: string;
  customerId: string;
  label: string;
  addressLine: string;
  isDefault: boolean;
}

export interface Customer {
  id: string;
  businessId: string;
  name: string;
  phone?: string;
  email?: string;
  groupId?: string;
  addresses?: CustomerAddress[];
  creditLimit: MinorUnits;
  paymentTermsDays?: number;
  loyaltyPoints: number;
  createdAt: string;
}

export interface CustomerLedgerEntry {
  id: string;
  customerId: string;
  sourceType: 'credit_sale' | 'payment' | 'refund_credit' | 'adjustment';
  sourceId: string;
  debit: MinorUnits;
  credit: MinorUnits;
  reference?: string;
  memo?: string;
  createdBy: string;
  createdAt: string;
}

export interface LoyaltyProgram {
  id: string;
  businessId: string;
  name: string;
  earnMinorPerPoint: MinorUnits; // e.g. 10000 = 1 point per LKR 100.00
  redeemMinorPerPoint: MinorUnits; // e.g. 100 = LKR 1.00 value per point
  minRedeemPoints: number;
  isActive: boolean;
  updatedAt: string;
}

export type LoyaltyTransactionType = 'earn' | 'redeem' | 'adjust' | 'refund_reversal';

export interface LoyaltyTransaction {
  id: string;
  customerId: string;
  type: LoyaltyTransactionType;
  pointsDelta: number; // positive = added, negative = deducted
  monetaryValue?: MinorUnits;
  referenceType: string;
  referenceId: string;
  memo?: string;
  createdBy: string;
  createdAt: string;
}

export type GiftCardStatus = 'active' | 'redeemed' | 'cancelled' | 'expired';

export interface GiftCard {
  id: string;
  businessId: string;
  code: string;
  initialAmount: MinorUnits;
  balance: MinorUnits;
  currency: CurrencyCode;
  customerId?: string;
  expiresAt?: string; // YYYY-MM-DD
  status: GiftCardStatus;
  issuedBy: string;
  issuedAt: string;
}

export interface GiftCardTransaction {
  id: string;
  giftCardId: string;
  type: 'issue' | 'redeem' | 'refund';
  amountDelta: MinorUnits; // positive = load/refund, negative = redeem
  referenceType: string;
  referenceId: string;
  createdBy: string;
  createdAt: string;
}

export interface Promotion {
  id: string;
  businessId: string;
  name: string;
  discountType: 'fixed' | 'bps';
  discountValue: number; // MinorUnits if 'fixed', BasisPoints (0..10000) if 'bps'
  minSubtotal: MinorUnits;
  startsAt?: string; // ISO 8601
  endsAt?: string; // ISO 8601
  isActive: boolean;
  createdAt: string;
}

export interface Coupon {
  id: string;
  promotionId: string;
  code: string;
  maxRedemptions?: number;
  redemptionCount: number;
  isActive: boolean;
  createdAt: string;
}

export interface PromotionRedemption {
  id: string;
  promotionId: string;
  couponId?: string;
  saleId: string;
  discountAmount: MinorUnits;
  createdAt: string;
}

export interface CouponEvaluationResult {
  valid: boolean;
  reason?: string;
  promotionId?: string;
  couponId?: string;
  discountType?: 'fixed' | 'bps';
  discountValue?: number;
}

export interface AgingBucketSummary {
  entityId: string;
  entityName: string;
  current0To30: MinorUnits;
  days31To60: MinorUnits;
  days61To90: MinorUnits;
  over90Days: MinorUnits;
  totalOutstanding: MinorUnits;
}

export interface Account {
  id: string;
  businessId: string;
  code: string;
  name: string;
  type: AccountType;
  isSystem: boolean;
}

export interface JournalLineInput {
  accountCode: string;
  debit: MinorUnits;
  credit: MinorUnits;
  currency: CurrencyCode;
  memo?: string;
}

export interface JournalLine {
  id: string;
  journalEntryId: string;
  accountId: string;
  accountCode: string;
  debit: MinorUnits;
  credit: MinorUnits;
  currency: CurrencyCode;
  memo?: string;
}

export interface JournalEntry {
  id: string;
  businessId: string;
  entryNo: string;
  sourceType: string;
  sourceId: string;
  status: JournalStatus;
  postingDate: string;
  description: string;
  reversesEntryId?: string;
  createdBy: string;
  createdAt: string;
  lines: JournalLine[];
}

export interface CartLineInput {
  productId: string;
  quantityScaled: number;
  unitId?: string;
  unitPriceOverride?: MinorUnits;
  discountType?: 'fixed' | 'bps';
  discountValue?: number;
  batchNo?: string;
  serialNumbers?: string[];
  notes?: string;
}

export interface PaymentAllocationInput {
  method: PaymentMethodType;
  amount: MinorUnits;
  reference?: string;
  tenderedAmount?: MinorUnits;
  isVerified: boolean;
  providerId?: string;
  offlineTerminalApproval?: boolean;
}

export interface SaleItem {
  id: string;
  saleId: string;
  productId: string;
  skuSnapshot: string;
  nameSnapshot: string;
  quantityScaled: number;
  unitPrice: MinorUnits;
  unitCost: MinorUnits;
  lineSubtotal: MinorUnits;
  discountAmount: MinorUnits;
  taxAmount: MinorUnits;
  lineTotal: MinorUnits;
  taxRateBps: BasisPoints;
  batchAllocations?: { batchNo: string; quantityScaled: number }[];
  serialNumbers?: string[];
}

export interface SalePayment {
  id: string;
  saleId: string;
  paymentTransactionId: string;
  method: PaymentMethodType;
  amount: MinorUnits;
  collectedAmount?: MinorUnits;
  state: PaymentState;
  reference?: string;
  changeGiven: MinorUnits;
  offlineTerminalApproval: boolean;
}

export interface Sale {
  id: string;
  businessId: string;
  branchId: string;
  registerId: string;
  cashierId: string;
  customerId?: string;
  receiptNo: string;
  status: SaleStatus;
  currency: CurrencyCode;
  subtotal: MinorUnits;
  discountTotal: MinorUnits;
  taxTotal: MinorUnits;
  grandTotal: MinorUnits;
  paidVerifiedTotal: MinorUnits;
  pendingPaymentTotal: MinorUnits;
  balanceDue: MinorUnits;
  items: SaleItem[];
  payments: SalePayment[];
  createdAt: string;
}

export interface SaleReturnItem {
  id: string;
  returnId: string;
  saleItemId: string;
  productId: string;
  quantityScaled: number;
  refundAmount: MinorUnits;
  restock: boolean;
}

export interface SaleReturn {
  id: string;
  saleId: string;
  receiptNo: string;
  reason: string;
  refundTotal: MinorUnits;
  refundMethod: PaymentMethodType;
  items: SaleReturnItem[];
  createdBy: string;
  createdAt: string;
}

export interface HeldOrder {
  id: string;
  registerId: string;
  label: string;
  customerId?: string;
  lines: CartLineInput[];
  cartDiscountType?: 'fixed' | 'bps';
  cartDiscountValue?: number;
  createdBy: string;
  createdAt: string;
}

export interface CashSession {
  id: string;
  registerId: string;
  cashierId: string;
  openingAmount: MinorUnits;
  expectedClosingAmount: MinorUnits;
  countedClosingAmount?: MinorUnits;
  varianceAmount?: MinorUnits;
  status: 'open' | 'closed';
  openedAt: string;
  closedAt?: string;
}

export interface Expense {
  id: string;
  businessId: string;
  category: string;
  description: string;
  amount: MinorUnits;
  paymentMethod: PaymentMethodType;
  expenseDate: string;
  createdBy: string;
  createdAt: string;
}

export interface Supplier {
  id: string;
  businessId: string;
  name: string;
  phone?: string;
  email?: string;
  paymentTermsDays: number;
  createdAt: string;
}

export type PurchaseOrderStatus =
  | 'draft'
  | 'approved'
  | 'partially_received'
  | 'received'
  | 'cancelled';

export interface PurchaseOrderLine {
  id: string;
  purchaseOrderId: string;
  productId: string;
  orderedQtyScaled: number;
  receivedQtyScaled: number;
  unitCost: MinorUnits;
}

export interface PurchaseOrder {
  id: string;
  businessId: string;
  supplierId: string;
  orderNo: string;
  status: PurchaseOrderStatus;
  totalAmount: MinorUnits;
  lines: PurchaseOrderLine[];
  notes?: string;
  createdBy: string;
  approvedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export type SupplierInvoiceStatus = 'open' | 'partially_paid' | 'paid' | 'cancelled';

export interface SupplierInvoice {
  id: string;
  businessId: string;
  supplierId: string;
  invoiceNo: string;
  sourceType: 'grn' | 'expense';
  sourceId: string;
  totalAmount: MinorUnits;
  paidAmount: MinorUnits;
  status: SupplierInvoiceStatus;
  invoiceDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  notes?: string;
  createdBy: string;
  createdAt: string;
}

export interface SupplierPayment {
  id: string;
  businessId: string;
  supplierId: string;
  amount: MinorUnits;
  paymentMethod: PaymentMethodType;
  reference?: string;
  allocatedInvoiceIds: string[];
  paidAt: string;
  createdBy: string;
}

export interface SupplierReturnItem {
  id: string;
  supplierReturnId: string;
  productId: string;
  quantityScaled: number;
  unitCost: MinorUnits;
  lineTotal: MinorUnits;
  batchNo?: string;
}

export interface SupplierReturn {
  id: string;
  businessId: string;
  supplierId: string;
  warehouseId: string;
  debitNoteNo: string;
  settlementMode: 'ap_debit_note' | 'cash_refund';
  totalAmount: MinorUnits;
  reason: string;
  items: SupplierReturnItem[];
  allocatedInvoiceIds: string[];
  createdBy: string;
  createdAt: string;
}

export interface BankAccount {
  id: string;
  businessId: string;
  name: string;
  bankName: string;
  maskedAccountNumber: string; // e.g. "****1234"
  currency: CurrencyCode;
  createdAt: string;
}

export type BankTransactionStatus = 'unreconciled' | 'matched' | 'reconciled';

export interface BankTransaction {
  id: string;
  bankAccountId: string;
  transactionDate: string; // YYYY-MM-DD
  amount: MinorUnits; // positive = deposit (DR 1020), negative = withdrawal (CR 1020)
  reference?: string;
  description: string;
  status: BankTransactionStatus;
  matchedJournalEntryId?: string;
  createdAt: string;
}

export type BankReconciliationStatus = 'balanced' | 'discrepancy';

export interface BankReconciliation {
  id: string;
  bankAccountId: string;
  period: string; // YYYY-MM
  statementClosingBalance: MinorUnits;
  matchedBookBalance: MinorUnits;
  varianceAmount: MinorUnits;
  unreconciledCount: number;
  status: BankReconciliationStatus;
  reconciledBy: string;
  reconciledAt: string;
}

export interface SettlementLine {
  id: string;
  settlementId: string;
  saleId: string;
  paymentTransactionId: string;
  method: PaymentMethodType;
  grossAmount: MinorUnits;
  feeAmount: MinorUnits;
  netAmount: MinorUnits;
}

export type SettlementStatus = 'settled';

export interface Settlement {
  id: string;
  businessId: string;
  providerId: string;
  settlementReference: string;
  currency: CurrencyCode;
  grossAmount: MinorUnits;
  feeAmount: MinorUnits;
  netAmount: MinorUnits;
  status: SettlementStatus;
  lines: SettlementLine[];
  settledAt: string;
  recordedBy: string;
}

export type ApprovalRequestStatus = 'pending' | 'approved' | 'rejected';

export interface ApprovalRequest {
  id: string;
  businessId: string;
  requestedBy: string;
  approvedBy?: string;
  permissionKey: PermissionKey;
  reason: string;
  entityType?: string;
  entityId?: string;
  decisionNote?: string;
  status: ApprovalRequestStatus;
  createdAt: string;
  decidedAt?: string;
  consumedAt?: string;
}

export interface EmployeeShift {
  id: string;
  userId: string;
  startedAt: string;
  endedAt?: string;
  notes?: string;
}

export interface AttendanceRecord {
  id: string;
  userId: string;
  clockIn: string;
  clockOut?: string;
  workedMinutes?: number;
}

export interface EmployeeCommission {
  id: string;
  userId: string;
  saleId: string;
  type: 'earn' | 'reversal';
  rateBps: BasisPoints;
  baseAmount: MinorUnits;
  amount: MinorUnits; // positive = earned, negative = reversed
  createdAt: string;
}

export interface DiningArea {
  id: string;
  branchId: string;
  name: string;
}

export type DiningTableStatus = 'available' | 'occupied' | 'reserved';

export interface DiningTable {
  id: string;
  diningAreaId: string;
  label: string;
  capacity: number;
  status: DiningTableStatus;
  activeOrderId?: string;
}

export interface TableReservation {
  id: string;
  diningTableId: string;
  customerName: string;
  reservedFor: string; // ISO 8601
  partySize: number;
  status: 'confirmed' | 'seated' | 'cancelled';
  createdAt: string;
}

export type RestaurantOrderType = 'dine_in' | 'takeaway' | 'delivery';
export type KitchenStation = 'kitchen' | 'bar';
export type KitchenTicketStatus = 'pending' | 'preparing' | 'ready' | 'served';

export interface OrderModifier {
  name: string;
  priceDelta: MinorUnits;
}

export interface RestaurantOrderItem {
  id: string;
  orderId: string;
  productId: string;
  quantityScaled: number;
  unitPrice: MinorUnits; // snapshot including modifiers
  modifiers: OrderModifier[];
  course: string; // e.g. 'starter', 'main', 'dessert', 'beverage'
  station: KitchenStation;
  guestSeat: number;
  notes?: string;
  sentToKitchen: boolean;
}

export interface RestaurantOrder {
  id: string;
  branchId: string;
  diningTableId?: string;
  orderType: RestaurantOrderType;
  status: 'open' | 'settled' | 'cancelled';
  waiterId: string;
  items: RestaurantOrderItem[];
  settledSaleId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface KitchenTicket {
  id: string;
  ticketNo: string;
  orderId: string;
  diningTableLabel?: string;
  station: KitchenStation;
  status: KitchenTicketStatus;
  items: {
    productId: string;
    productName: string;
    quantityScaled: number;
    course: string;
    modifiers: string[];
    notes?: string;
  }[];
  createdAt: string;
  updatedAt: string;
}

export interface RecipeIngredient {
  ingredientProductId: string;
  quantityScaled: number; // quantity per 1.000 unit of finished dish
}

export interface ProductRecipe {
  productId: string;
  ingredients: RecipeIngredient[];
  updatedAt: string;
}

export type ServiceWorkOrderStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled';

export interface ServiceWorkOrder {
  id: string;
  businessId: string;
  workOrderNo: string;
  productId: string;
  customerId?: string;
  customerName?: string;
  assignedStaffId: string;
  scheduledStart: string; // ISO 8601
  scheduledEnd: string; // ISO 8601
  durationMinutes: number;
  quotedPrice: MinorUnits;
  status: ServiceWorkOrderStatus;
  notes?: string;
  settledSaleId?: string;
  createdBy: string;
  createdAt: string;
}

export interface DailySalesSummary {
  businessId: string;
  summaryDate: string; // YYYY-MM-DD
  saleCount: number;
  grossSales: MinorUnits;
  netSales: MinorUnits;
  taxTotal: MinorUnits;
  discountTotal: MinorUnits;
}

export interface ProductSalesSummary {
  productId: string;
  summaryDate: string; // YYYY-MM-DD
  quantityScaled: number;
  revenue: MinorUnits;
  cogs: MinorUnits;
}

export interface CashierSalesSummary {
  cashierId: string;
  summaryDate: string; // YYYY-MM-DD
  saleCount: number;
  netSales: MinorUnits;
}

export interface InventoryValuationSnapshot {
  id: string;
  warehouseId: string;
  snapshotDate: string; // YYYY-MM-DD
  totalValue: MinorUnits;
}

export interface AuditLogEntry {
  id: string;
  businessId: string;
  userId: string;
  action: string;
  entityType: string;
  entityId: string;
  payloadJson: string;
  createdAt: string;
}

export interface SyncEvent {
  id: string;
  localSeq: number;
  deviceId: string;
  userId: string;
  entityType: string;
  entityId: string;
  eventType: string;
  payloadJson: string;
  status: SyncEventStatus;
  reversesEventId?: string;
  createdAt: string;
}
