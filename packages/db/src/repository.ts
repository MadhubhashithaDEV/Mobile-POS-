/**
 * Transactional Offline-First POS Repository.
 *
 * Provides full snapshot-and-rollback transaction atomicity matching SQLite's
 * ACID semantics so every sale, return, stock movement, GRN, expense, and shift
 * close executes as one indivisible unit of work.
 *
 * In production on Android/iOS, the exact same domain rules execute inside
 * `ExpoSqliteAdapter.withTransactionAsync(...)` against MIGRATIONS (001 & 002).
 */

import {
  parseVariableWeightEan13,
  type VariableWeightConfig,
} from '../../core/src/ean13';
import {
  addMoney,
  computeWeightedAverageCost,
  minor,
  percentOf,
  subMoney,
  sumMoney,
  type CurrencyCode,
  type MinorUnits,
} from '../../core/src/money';
import { transitionPaymentState } from '../../core/src/payment-state-machine';
import { resolveUnitPrice } from '../../core/src/price-resolution';
import { calculateCartPricing } from '../../core/src/pricing';
import {
  DEFAULT_ROLE_PERMISSIONS,
  LOCKOUT_DURATION_MS,
  MAX_FAILED_PIN_ATTEMPTS,
  assertPermission,
  hashPin,
  isUserLockedOut,
  verifyPin,
} from '../../core/src/security';
import type {
  Account,
  ApprovalRequest,
  ApprovalRequestStatus,
  AttendanceRecord,
  AuditLogEntry,
  BankAccount,
  BankReconciliation,
  BankTransaction,
  BatchRecord,
  Branch,
  Business,
  BusinessMode,
  BusinessSettings,
  CartLineInput,
  CashierSalesSummary,
  CashSession,
  Category,
  CommercialInvoice,
  AgingBucketSummary,
  Coupon,
  CouponEvaluationResult,
  Customer,
  CustomerAddress,
  CustomerGroup,
  CustomerLedgerEntry,
  DailySalesSummary,
  DefaultRoleName,
  DeviceRecord,
  DiningArea,
  DiningTable,
  EmployeeCommission,
  EmployeeShift,
  Expense,
  GiftCard,
  GiftCardTransaction,
  HeldOrder,
  InventoryValuationSnapshot,
  JournalEntry,
  JournalLineInput,
  KitchenStation,
  KitchenTicket,
  KitchenTicketStatus,
  LocaleCode,
  LoyaltyProgram,
  LoyaltyTransaction,
  OrderModifier,
  PaymentAllocationInput,
  PaymentMethodType,
  PermissionKey,
  PriceList,
  PriceResolutionResult,
  Product,
  ProductPrice,
  ProductRecipe,
  ProductSalesSummary,
  ProductTrackingType,
  ProductUnitBinding,
  Promotion,
  PromotionRedemption,
  PurchaseOrder,
  PurchaseOrderLine,
  PurchaseOrderStatus,
  RecipeIngredient,
  Register,
  RestaurantOrder,
  RestaurantOrderItem,
  RestaurantOrderType,
  Sale,
  SaleItem,
  SalePayment,
  SaleReturn,
  SaleReturnItem,
  SerialNumberRecord,
  ServiceWorkOrder,
  ServiceWorkOrderStatus,
  Settlement,
  SettlementLine,
  StockBalance,
  StockCount,
  StockCountLine,
  StockMovement,
  StockMovementType,
  StockTransfer,
  StockTransferLine,
  Supplier,
  SupplierInvoice,
  SupplierPayment,
  SupplierReturn,
  SupplierReturnItem,
  SyncEvent,
  TableReservation,
  TaxMode,
  TaxRule,
  Unit,
  User,
  Warehouse,
} from '../../core/src/types';
import { formatDocumentNumber, generateUuid, nowIso } from '../../core/src/uuid';
import { assertNonEmpty, assertSafeNonNegativeInt, assertSafePositiveInt } from '../../core/src/validation';
import {
  buildJournalEntry,
  buildReversalLines,
  computeBalanceSheet,
  computeProfitAndLoss,
  computeTrialBalance,
  seedDefaultAccounts,
  type BalanceSheetReport,
  type ProfitAndLossReport,
  type TrialBalanceReport,
} from './accounting';
import {
  createBackupEnvelope,
  isBackupDue,
  pruneBackupHistory,
  verifyAndExtractBackup,
  type BackupCryptoAdapter,
  type BackupEnvelope,
  type BackupManifest,
} from './backup';
import {
  createConflictRecord,
  enqueueSyncEvent,
  summarizeSyncQueue,
  type RemoteBackupProvider,
  type SyncConflictRecord,
  type SyncConflictResolution,
  type SyncQueueSummary,
  type SyncTransport,
} from './sync';
import {
  generateReportExportFile,
  inventoryValuationToExportDoc,
  salesReportToExportDoc,
  trialBalanceToExportDoc,
  type ExportFormat,
  type ExportReportKind,
  type GeneratedExportFile,
} from './exports';
import {
  buildInventoryValuationReport,
  buildOutstandingBalancesReport,
  buildReorderAlertReport,
  buildSalesAnalyticsReport,
  buildStockMovementReport,
  buildSummarySnapshotsForDate,
  verifySnapshotsAgainstLedger,
  type InventoryValuationReport,
  type OutstandingBalancesReport,
  type ReorderAlertRow,
  type SalesAnalyticsReport,
  type SalesReportFilter,
  type StockMovementFilter,
  type StockMovementReport,
  type SummarySnapshotBundle,
} from './reports';
import { MIGRATIONS } from './schema';

export interface PosStateSnapshot {
  schemaVersion: number;
  business: Business | null;
  settings: BusinessSettings | null;
  branches: Branch[];
  registers: Register[];
  devices: DeviceRecord[];
  users: User[];
  categories: Category[];
  units: Unit[];
  taxRules: TaxRule[];
  products: Product[];
  productUnitBindings: ProductUnitBinding[];
  commercialInvoices: CommercialInvoice[];
  priceLists: PriceList[];
  productPrices: ProductPrice[];
  warehouses: Warehouse[];
  stockBalances: StockBalance[];
  stockMovements: StockMovement[];
  stockCounts: StockCount[];
  stockTransfers: StockTransfer[];
  batches: BatchRecord[];
  serialNumbers: SerialNumberRecord[];
  customers: Customer[];
  customerGroups: CustomerGroup[];
  customerLedger: CustomerLedgerEntry[];
  loyaltyProgram: LoyaltyProgram | null;
  loyaltyTransactions: LoyaltyTransaction[];
  giftCards: GiftCard[];
  giftCardTransactions: GiftCardTransaction[];
  promotions: Promotion[];
  coupons: Coupon[];
  promotionRedemptions: PromotionRedemption[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  supplierInvoices: SupplierInvoice[];
  supplierPayments: SupplierPayment[];
  supplierReturns: SupplierReturn[];
  bankAccounts: BankAccount[];
  bankTransactions: BankTransaction[];
  bankReconciliations: BankReconciliation[];
  accounts: Account[];
  journalEntries: JournalEntry[];
  journalSeq: number;
  sales: Sale[];
  saleReturns: SaleReturn[];
  settlements: Settlement[];
  heldOrders: HeldOrder[];
  activeCart: CartLineInput[];
  cashSessions: CashSession[];
  expenses: Expense[];
  employeeShifts: EmployeeShift[];
  attendanceRecords: AttendanceRecord[];
  employeeCommissions: EmployeeCommission[];
  diningAreas: DiningArea[];
  diningTables: DiningTable[];
  reservations: TableReservation[];
  restaurantOrders: RestaurantOrder[];
  kitchenTickets: KitchenTicket[];
  recipes: ProductRecipe[];
  serviceWorkOrders: ServiceWorkOrder[];
  approvalRequests: ApprovalRequest[];
  dailySalesSummaries: DailySalesSummary[];
  productSalesSummaries: ProductSalesSummary[];
  cashierSalesSummaries: CashierSalesSummary[];
  inventoryValuationSnapshots: InventoryValuationSnapshot[];
  backupHistory: BackupManifest[];
  auditLogs: AuditLogEntry[];
  syncEvents: SyncEvent[];
  syncConflicts: SyncConflictRecord[];
  syncSeq: number;
  lastSyncCursor: number;
  closedPeriods: string[]; // YYYY-MM closed accounting periods
}

function emptyState(): PosStateSnapshot {
  return {
    schemaVersion: MIGRATIONS[MIGRATIONS.length - 1]!.version,
    business: null,
    settings: null,
    branches: [],
    registers: [],
    devices: [],
    users: [],
    categories: [],
    units: [],
    taxRules: [],
    products: [],
    productUnitBindings: [],
    commercialInvoices: [],
    priceLists: [],
    productPrices: [],
    warehouses: [],
    stockBalances: [],
    stockMovements: [],
    stockCounts: [],
    stockTransfers: [],
    batches: [],
    serialNumbers: [],
    customers: [],
    customerGroups: [],
    customerLedger: [],
    loyaltyProgram: null,
    loyaltyTransactions: [],
    giftCards: [],
    giftCardTransactions: [],
    promotions: [],
    coupons: [],
    promotionRedemptions: [],
    suppliers: [],
    purchaseOrders: [],
    supplierInvoices: [],
    supplierPayments: [],
    supplierReturns: [],
    bankAccounts: [],
    bankTransactions: [],
    bankReconciliations: [],
    accounts: [],
    journalEntries: [],
    journalSeq: 0,
    sales: [],
    saleReturns: [],
    settlements: [],
    heldOrders: [],
    activeCart: [],
    cashSessions: [],
    expenses: [],
    employeeShifts: [],
    attendanceRecords: [],
    employeeCommissions: [],
    diningAreas: [],
    diningTables: [],
    reservations: [],
    restaurantOrders: [],
    kitchenTickets: [],
    recipes: [],
    serviceWorkOrders: [],
    approvalRequests: [],
    dailySalesSummaries: [],
    productSalesSummaries: [],
    cashierSalesSummaries: [],
    inventoryValuationSnapshots: [],
    backupHistory: [],
    auditLogs: [],
    syncEvents: [],
    syncConflicts: [],
    syncSeq: 0,
    lastSyncCursor: 0,
    closedPeriods: [],
  };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export interface OnboardingInput {
  businessName: string;
  legalName?: string;
  currency?: CurrencyCode;
  timezone?: string;
  mode: BusinessMode;
  language: LocaleCode;
  taxMode: TaxMode;
  allowNegativeStock?: boolean;
  allowCreditSales?: boolean;
  ownerName: string;
  ownerUsername: string;
  ownerPin: string;
  branchName: string;
  branchCode: string;
  registerName: string;
  deviceName: string;
  platform: DeviceRecord['platform'];
  openingCapital?: MinorUnits;
}

export interface CompleteSaleInput {
  cashierId: string;
  registerId: string;
  warehouseId: string;
  customerId?: string;
  priceListId?: string;
  asOfIso?: string;
  lines: readonly CartLineInput[];
  payments: readonly PaymentAllocationInput[];
  cartDiscountType?: 'fixed' | 'bps';
  cartDiscountValue?: number;
  couponCode?: string;
  salesRepId?: string;
  requireExplicitBatchOnSale?: boolean;
  /** Internal fault-injection hook solely for testing atomic rollback. */
  __simulateFailureBeforeCommit?: boolean;
}

export interface ReturnLineInput {
  saleItemId: string;
  quantityScaled: number;
  restock: boolean;
}

export class PosRepository {
  private state: PosStateSnapshot = emptyState();

  /** Runs `fn` atomically: any thrown error restores the full pre-transaction snapshot. */
  runInTransaction<T>(fn: () => T): T {
    const checkpoint = clone(this.state);
    try {
      return fn();
    } catch (error) {
      this.state = checkpoint;
      throw error;
    }
  }

  private requireBusiness(): Business {
    if (!this.state.business) {
      throw new Error('Business is not initialized. Complete onboarding first.');
    }
    return this.state.business;
  }

  private requireUser(userId: string): User {
    const user = this.state.users.find((u) => u.id === userId);
    if (!user) throw new Error(`User not found: ${userId}`);
    return user;
  }

  private accountMap(): Map<string, Account> {
    const map = new Map<string, Account>();
    for (const acc of this.state.accounts) map.set(acc.code, acc);
    return map;
  }

  private assertPeriodOpen(postingDate: string): void {
    const period = postingDate.slice(0, 7);
    if (this.state.closedPeriods.includes(period)) {
      throw new Error(`Accounting period ${period} is closed. Cannot post backdated entries.`);
    }
  }

  private recordAuditAndSync(
    userId: string,
    action: string,
    entityType: string,
    entityId: string,
    payload: unknown
  ): void {
    const business = this.requireBusiness();
    const deviceId = this.state.devices[0]?.id ?? 'local-device';
    const ts = nowIso();
    const payloadJson = JSON.stringify(payload);

    this.state.auditLogs.push({
      id: generateUuid(),
      businessId: business.id,
      userId,
      action,
      entityType,
      entityId,
      payloadJson,
      createdAt: ts,
    });

    this.state.syncSeq += 1;
    this.state.syncEvents.push({
      id: generateUuid(),
      localSeq: this.state.syncSeq,
      deviceId,
      userId,
      entityType,
      entityId,
      eventType: action,
      payloadJson,
      status: 'pending',
      createdAt: ts,
    });
  }

  private postJournal(params: {
    sourceType: string;
    sourceId: string;
    description: string;
    createdBy: string;
    postingDate?: string;
    reversesEntryId?: string;
    lines: readonly JournalLineInput[];
  }): JournalEntry {
    const business = this.requireBusiness();
    const postingDate = params.postingDate ?? nowIso().slice(0, 10);
    this.assertPeriodOpen(postingDate);
    this.state.journalSeq += 1;
    const entry = buildJournalEntry({
      businessId: business.id,
      accountsByCode: this.accountMap(),
      sequence: this.state.journalSeq,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      description: params.description,
      createdBy: params.createdBy,
      postingDate,
      reversesEntryId: params.reversesEntryId,
      lines: params.lines,
    });
    this.state.journalEntries.push(entry);
    return entry;
  }

  // ---------------------------------------------------------------------------
  // M2: Onboarding, Auth, RBAC
  // ---------------------------------------------------------------------------

  onboardBusiness(input: OnboardingInput): {
    business: Business;
    settings: BusinessSettings;
    branch: Branch;
    register: Register;
    device: DeviceRecord;
    warehouse: Warehouse;
    owner: User;
  } {
    return this.runInTransaction(() => {
      if (this.state.business) {
        throw new Error('Business already initialized on this installation.');
      }
      const ts = nowIso();
      const business: Business = {
        id: generateUuid(),
        name: assertNonEmpty(input.businessName, 'businessName'),
        legalName: (input.legalName ?? input.businessName).trim(),
        currency: input.currency ?? 'LKR',
        timezone: input.timezone ?? 'Asia/Colombo',
        mode: input.mode,
        status: 'active',
        createdAt: ts,
      };
      const settings: BusinessSettings = {
        businessId: business.id,
        language: input.language,
        taxMode: input.taxMode,
        allowNegativeStock: input.allowNegativeStock ?? false,
        allowCreditSales: input.allowCreditSales ?? false,
        receiptFooter: 'Thank you for your business!',
        offlinePolicy: 'standalone_only',
      };
      const branch: Branch = {
        id: generateUuid(),
        businessId: business.id,
        name: assertNonEmpty(input.branchName, 'branchName'),
        code: assertNonEmpty(input.branchCode, 'branchCode').toUpperCase(),
        status: 'active',
      };
      const register: Register = {
        id: generateUuid(),
        branchId: branch.id,
        name: assertNonEmpty(input.registerName, 'registerName'),
        receiptPrefix: `${branch.code}-R1`,
        sequence: 0,
        status: 'active',
      };
      const device: DeviceRecord = {
        id: generateUuid(),
        registerId: register.id,
        deviceName: assertNonEmpty(input.deviceName, 'deviceName'),
        platform: input.platform,
        lastActiveAt: ts,
      };
      const warehouse: Warehouse = {
        id: generateUuid(),
        branchId: branch.id,
        name: 'Main Store',
        isDefault: true,
      };
      const { hash, salt } = hashPin(input.ownerPin);
      const owner: User = {
        id: generateUuid(),
        businessId: business.id,
        name: assertNonEmpty(input.ownerName, 'ownerName'),
        username: assertNonEmpty(input.ownerUsername, 'ownerUsername').toLowerCase(),
        pinHash: hash,
        pinSalt: salt,
        role: 'owner',
        permissions: [...DEFAULT_ROLE_PERMISSIONS.owner],
        status: 'active',
        failedPinAttempts: 0,
        createdAt: ts,
      };

      this.state.business = business;
      this.state.settings = settings;
      this.state.branches.push(branch);
      this.state.registers.push(register);
      this.state.devices.push(device);
      this.state.warehouses.push(warehouse);
      this.state.users.push(owner);
      this.state.accounts = seedDefaultAccounts(business.id);

      // Default base unit
      this.state.units.push({
        id: generateUuid(),
        businessId: business.id,
        code: 'PCS',
        name: 'Piece',
        isBase: true,
        conversionFactorScaled: 1000,
      });

      if (input.openingCapital && input.openingCapital > 0) {
        this.postJournal({
          sourceType: 'opening_capital',
          sourceId: business.id,
          description: 'Opening owner capital contribution',
          createdBy: owner.id,
          lines: [
            { accountCode: '1000', debit: input.openingCapital, credit: minor(0), currency: business.currency },
            { accountCode: '3000', debit: minor(0), credit: input.openingCapital, currency: business.currency },
          ],
        });
      }

      this.recordAuditAndSync(owner.id, 'business.onboarded', 'business', business.id, {
        name: business.name,
        mode: business.mode,
      });

      return { business, settings, branch, register, device, warehouse, owner };
    });
  }

  createUser(params: {
    actorId: string;
    name: string;
    username: string;
    pin: string;
    role: DefaultRoleName;
  }): User {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'employees.manage');
    const business = this.requireBusiness();
    const username = assertNonEmpty(params.username, 'username').toLowerCase();
    if (this.state.users.some((u) => u.username === username)) {
      throw new Error(`Username "${username}" already exists.`);
    }
    const { hash, salt } = hashPin(params.pin);
    const user: User = {
      id: generateUuid(),
      businessId: business.id,
      name: assertNonEmpty(params.name, 'name'),
      username,
      pinHash: hash,
      pinSalt: salt,
      role: params.role,
      permissions: [...DEFAULT_ROLE_PERMISSIONS[params.role]],
      status: 'active',
      failedPinAttempts: 0,
      createdAt: nowIso(),
    };
    this.state.users.push(user);
    this.recordAuditAndSync(actor.id, 'user.created', 'user', user.id, {
      username: user.username,
      role: user.role,
    });
    return user;
  }

  authenticateByPin(username: string, pin: string): User {
    const user = this.state.users.find((u) => u.username === username.trim().toLowerCase());
    if (!user) throw new Error('Invalid username or PIN');
    if (user.status === 'inactive') {
      throw new Error('Account is inactive. Contact an administrator.');
    }
    if (isUserLockedOut(user)) {
      throw new Error('Account temporarily locked due to too many failed PIN attempts.');
    }
    if (!verifyPin(pin, user.pinHash, user.pinSalt)) {
      user.failedPinAttempts += 1;
      if (user.failedPinAttempts >= MAX_FAILED_PIN_ATTEMPTS) {
        user.status = 'locked';
        user.lockedUntil = new Date(Date.now() + LOCKOUT_DURATION_MS).toISOString();
      }
      throw new Error('Invalid username or PIN');
    }
    user.failedPinAttempts = 0;
    user.status = 'active';
    user.lockedUntil = undefined;
    return user;
  }

  // ---------------------------------------------------------------------------
  // M10.6: Service Business Mode (Bookings / Work Orders & Staff Assignment)
  // ---------------------------------------------------------------------------

  createServiceWorkOrder(params: {
    actorId: string;
    productId: string;
    assignedStaffId: string;
    scheduledStart: string;
    durationMinutes: number;
    customerId?: string;
    customerName?: string;
    quotedPriceOverride?: MinorUnits;
    notes?: string;
  }): ServiceWorkOrder {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'sales.create');
    const business = this.requireBusiness();
    const product = this.state.products.find((p) => p.id === params.productId);
    if (!product) throw new Error(`Product not found: ${params.productId}`);
    if (product.trackingType !== 'service') {
      throw new Error(`Product "${product.name}" is not a service item (trackingType: ${product.trackingType}).`);
    }
    const staff = this.requireUser(params.assignedStaffId);
    assertSafePositiveInt(params.durationMinutes, 'service.durationMinutes');
    const startMs = new Date(params.scheduledStart).getTime();
    if (Number.isNaN(startMs)) {
      throw new Error(`Invalid scheduledStart timestamp: "${params.scheduledStart}"`);
    }
    const endMs = startMs + params.durationMinutes * 60000;
    const scheduledEnd = new Date(endMs).toISOString();

    // Prevent double-booking the same staff member on overlapping non-cancelled slots
    const overlap = this.state.serviceWorkOrders.find((wo) => {
      if (wo.assignedStaffId !== staff.id) return false;
      if (wo.status === 'cancelled' || wo.status === 'completed') return false;
      const existingStart = new Date(wo.scheduledStart).getTime();
      const existingEnd = new Date(wo.scheduledEnd).getTime();
      return startMs < existingEnd && endMs > existingStart;
    });
    if (overlap) {
      throw new Error(
        `Staff member "${staff.name}" already has an overlapping booking (${overlap.workOrderNo}).`
      );
    }

    const quotedPrice = params.quotedPriceOverride ?? product.basePrice;
    assertSafeNonNegativeInt(quotedPrice, 'service.quotedPrice');
    const customer = params.customerId
      ? this.state.customers.find((c) => c.id === params.customerId)
      : undefined;

    const wo: ServiceWorkOrder = {
      id: generateUuid(),
      businessId: business.id,
      workOrderNo: formatDocumentNumber('WO', this.state.serviceWorkOrders.length + 1),
      productId: product.id,
      customerId: customer?.id,
      customerName: customer?.name ?? params.customerName?.trim(),
      assignedStaffId: staff.id,
      scheduledStart: new Date(startMs).toISOString(),
      scheduledEnd,
      durationMinutes: params.durationMinutes,
      quotedPrice,
      status: 'scheduled',
      notes: params.notes?.trim() || undefined,
      createdBy: actor.id,
      createdAt: nowIso(),
    };
    this.state.serviceWorkOrders.push(wo);
    return clone(wo);
  }

  updateServiceWorkOrderStatus(
    actorId: string,
    workOrderId: string,
    nextStatus: ServiceWorkOrderStatus
  ): ServiceWorkOrder {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'sales.create');
    const wo = this.state.serviceWorkOrders.find((w) => w.id === workOrderId);
    if (!wo) throw new Error(`Work order not found: ${workOrderId}`);
    const allowed: Record<ServiceWorkOrderStatus, readonly ServiceWorkOrderStatus[]> = {
      scheduled: ['in_progress', 'cancelled'],
      in_progress: ['completed', 'cancelled'],
      completed: [],
      cancelled: [],
    };
    if (!allowed[wo.status].includes(nextStatus)) {
      throw new Error(`Invalid work order transition: ${wo.status} -> ${nextStatus}`);
    }
    wo.status = nextStatus;
    return clone(wo);
  }

  listServiceWorkOrders(
    assignedStaffId?: string,
    status?: ServiceWorkOrderStatus
  ): ServiceWorkOrder[] {
    return clone(
      this.state.serviceWorkOrders.filter(
        (w) =>
          (!assignedStaffId || w.assignedStaffId === assignedStaffId) &&
          (!status || w.status === status)
      )
    );
  }

  settleServiceWorkOrder(params: {
    actorId: string;
    workOrderId: string;
    registerId: string;
    warehouseId: string;
    payments: readonly PaymentAllocationInput[];
  }): Sale {
    return this.runInTransaction(() => {
      const wo = this.state.serviceWorkOrders.find((w) => w.id === params.workOrderId);
      if (!wo) throw new Error(`Work order not found: ${params.workOrderId}`);
      if (wo.settledSaleId) throw new Error(`Work order ${wo.workOrderNo} is already settled.`);
      if (wo.status === 'cancelled') {
        throw new Error(`Cannot settle cancelled work order ${wo.workOrderNo}.`);
      }
      const sale = this.completeSale({
        cashierId: params.actorId,
        registerId: params.registerId,
        warehouseId: params.warehouseId,
        customerId: wo.customerId,
        salesRepId: wo.assignedStaffId,
        lines: [
          {
            productId: wo.productId,
            quantityScaled: 1000,
            unitPriceOverride: wo.quotedPrice,
            notes: `Work order ${wo.workOrderNo}`,
          },
        ],
        payments: params.payments,
      });
      wo.status = 'completed';
      wo.settledSaleId = sale.id;
      return sale;
    });
  }

  // ---------------------------------------------------------------------------
  // M10.5: Wholesale Mode (Carton/Case Unit Conversion & Commercial Invoices)
  // ---------------------------------------------------------------------------

  bindProductUnit(params: {
    actorId: string;
    productId: string;
    unitId: string;
    conversionFactorScaled: number;
    unitPriceOverride?: MinorUnits;
  }): ProductUnitBinding {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'inventory.manage');
    const product = this.state.products.find((p) => p.id === params.productId);
    if (!product) throw new Error(`Product not found: ${params.productId}`);
    const unit = this.state.units.find((u) => u.id === params.unitId);
    if (!unit) throw new Error(`Unit not found: ${params.unitId}`);
    assertSafePositiveInt(params.conversionFactorScaled, 'conversionFactorScaled');
    if (params.unitPriceOverride !== undefined) {
      assertSafeNonNegativeInt(params.unitPriceOverride, 'unitPriceOverride');
    }

    const existingIdx = this.state.productUnitBindings.findIndex(
      (b) => b.productId === product.id && b.unitId === unit.id
    );
    const binding: ProductUnitBinding = {
      id: existingIdx >= 0 ? this.state.productUnitBindings[existingIdx]!.id : generateUuid(),
      productId: product.id,
      unitId: unit.id,
      conversionFactorScaled: params.conversionFactorScaled,
      unitPriceOverride: params.unitPriceOverride,
    };
    if (existingIdx >= 0) this.state.productUnitBindings[existingIdx] = binding;
    else this.state.productUnitBindings.push(binding);
    return clone(binding);
  }

  convertToBaseQuantity(quantityScaled: number, conversionFactorScaled: number): number {
    assertSafePositiveInt(quantityScaled, 'quantityScaled');
    assertSafePositiveInt(conversionFactorScaled, 'conversionFactorScaled');
    return Number((BigInt(quantityScaled) * BigInt(conversionFactorScaled) + 500n) / 1000n);
  }

  issueCommercialInvoice(params: {
    actorId: string;
    saleId: string;
    dueDays?: number;
  }): CommercialInvoice {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'sales.create');
    const business = this.requireBusiness();
    const sale = this.state.sales.find((s) => s.id === params.saleId);
    if (!sale) throw new Error(`Sale not found: ${params.saleId}`);
    const existing = this.state.commercialInvoices.find((i) => i.saleId === sale.id);
    if (existing) return clone(existing);

    const customer = sale.customerId
      ? this.state.customers.find((c) => c.id === sale.customerId)
      : undefined;
    const paymentTermsDays = params.dueDays ?? customer?.paymentTermsDays ?? 30;
    assertSafeNonNegativeInt(paymentTermsDays, 'invoice.dueDays');

    const issuedAt = sale.createdAt.slice(0, 10);
    const dueDate = new Date(
      new Date(`${issuedAt}T00:00:00Z`).getTime() + paymentTermsDays * 86400000
    )
      .toISOString()
      .slice(0, 10);

    const invoice: CommercialInvoice = {
      id: generateUuid(),
      businessId: business.id,
      saleId: sale.id,
      invoiceNo: formatDocumentNumber('INV', this.state.commercialInvoices.length + 1, issuedAt),
      customerId: customer?.id,
      customerName: customer?.name,
      currency: sale.currency,
      subtotal: sale.subtotal,
      discountTotal: sale.discountTotal,
      taxTotal: sale.taxTotal,
      grandTotal: sale.grandTotal,
      balanceDue: sale.balanceDue,
      paymentTermsDays,
      issuedAt,
      dueDate,
      createdBy: actor.id,
    };
    this.state.commercialInvoices.push(invoice);
    this.recordAuditAndSync(actor.id, 'invoice.issued', 'commercial_invoice', invoice.id, {
      invoiceNo: invoice.invoiceNo,
      saleId: sale.id,
      dueDate,
    });
    return clone(invoice);
  }

  listCommercialInvoices(): CommercialInvoice[] {
    return clone(this.state.commercialInvoices);
  }

  // ---------------------------------------------------------------------------
  // M10.2: Restaurant & Café Mode (Tables, KOT/KDS, Modifiers, Split, Recipes)
  // ---------------------------------------------------------------------------

  createDiningArea(actorId: string, branchId: string, name: string): DiningArea {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'restaurant.manage');
    const branch = this.state.branches.find((b) => b.id === branchId);
    if (!branch) throw new Error(`Branch not found: ${branchId}`);
    const area: DiningArea = {
      id: generateUuid(),
      branchId: branch.id,
      name: assertNonEmpty(name, 'diningArea.name'),
    };
    this.state.diningAreas.push(area);
    return clone(area);
  }

  createDiningTable(params: {
    actorId: string;
    diningAreaId: string;
    label: string;
    capacity: number;
  }): DiningTable {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'restaurant.manage');
    const area = this.state.diningAreas.find((a) => a.id === params.diningAreaId);
    if (!area) throw new Error(`Dining area not found: ${params.diningAreaId}`);
    assertSafePositiveInt(params.capacity, 'table.capacity');
    const label = assertNonEmpty(params.label, 'table.label');
    if (
      this.state.diningTables.some(
        (t) => t.diningAreaId === area.id && t.label.toLowerCase() === label.toLowerCase()
      )
    ) {
      throw new Error(`Table "${label}" already exists in area "${area.name}".`);
    }
    const table: DiningTable = {
      id: generateUuid(),
      diningAreaId: area.id,
      label,
      capacity: params.capacity,
      status: 'available',
    };
    this.state.diningTables.push(table);
    return clone(table);
  }

  listDiningTables(): DiningTable[] {
    return clone(this.state.diningTables);
  }

  createReservation(params: {
    actorId: string;
    diningTableId: string;
    customerName: string;
    reservedFor: string;
    partySize: number;
  }): TableReservation {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'restaurant.manage');
    const table = this.state.diningTables.find((t) => t.id === params.diningTableId);
    if (!table) throw new Error(`Dining table not found: ${params.diningTableId}`);
    assertSafePositiveInt(params.partySize, 'reservation.partySize');
    if (params.partySize > table.capacity) {
      throw new Error(
        `Party size (${params.partySize}) exceeds table "${table.label}" capacity (${table.capacity}).`
      );
    }
    const res: TableReservation = {
      id: generateUuid(),
      diningTableId: table.id,
      customerName: assertNonEmpty(params.customerName, 'reservation.customerName'),
      reservedFor: assertNonEmpty(params.reservedFor, 'reservation.reservedFor'),
      partySize: params.partySize,
      status: 'confirmed',
      createdAt: nowIso(),
    };
    if (table.status === 'available') table.status = 'reserved';
    this.state.reservations.push(res);
    return clone(res);
  }

  seatReservation(actorId: string, reservationId: string): TableReservation {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'restaurant.manage');
    const res = this.state.reservations.find((r) => r.id === reservationId);
    if (!res) throw new Error(`Reservation not found: ${reservationId}`);
    if (res.status !== 'confirmed') {
      throw new Error(`Reservation is not confirmed (status: ${res.status}).`);
    }
    const table = this.state.diningTables.find((t) => t.id === res.diningTableId);
    if (table) table.status = 'occupied';
    res.status = 'seated';
    return clone(res);
  }

  setProductRecipe(params: {
    actorId: string;
    productId: string;
    ingredients: readonly RecipeIngredient[];
  }): ProductRecipe {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'inventory.manage');
    const product = this.state.products.find((p) => p.id === params.productId);
    if (!product) throw new Error(`Product not found: ${params.productId}`);
    if (params.ingredients.length === 0) {
      throw new Error('Recipe must contain at least one ingredient.');
    }
    for (const ing of params.ingredients) {
      if (ing.ingredientProductId === product.id) {
        throw new Error('A product cannot be an ingredient of its own recipe.');
      }
      if (!this.state.products.some((p) => p.id === ing.ingredientProductId)) {
        throw new Error(`Ingredient product not found: ${ing.ingredientProductId}`);
      }
      assertSafePositiveInt(ing.quantityScaled, 'recipe.quantityScaled');
    }

    const existingIdx = this.state.recipes.findIndex((r) => r.productId === product.id);
    const recipe: ProductRecipe = {
      productId: product.id,
      ingredients: clone([...params.ingredients]),
      updatedAt: nowIso(),
    };
    if (existingIdx >= 0) this.state.recipes[existingIdx] = recipe;
    else this.state.recipes.push(recipe);
    return clone(recipe);
  }

  computeRecipeCost(productId: string, warehouseId: string): MinorUnits {
    const recipe = this.state.recipes.find((r) => r.productId === productId);
    if (!recipe) return minor(0);
    let total = 0n;
    for (const ing of recipe.ingredients) {
      const bal = this.state.stockBalances.find(
        (b) => b.productId === ing.ingredientProductId && b.warehouseId === warehouseId
      );
      const prod = this.state.products.find((p) => p.id === ing.ingredientProductId);
      const unitCost = bal?.avgUnitCost ?? prod?.costPrice ?? 0;
      total += (BigInt(ing.quantityScaled) * BigInt(unitCost) + 500n) / 1000n;
    }
    return minor(Number(total));
  }

  openRestaurantOrder(params: {
    actorId: string;
    branchId: string;
    orderType: RestaurantOrderType;
    diningTableId?: string;
  }): RestaurantOrder {
    return this.runInTransaction(() => {
      const actor = this.requireUser(params.actorId);
      assertPermission(actor, 'restaurant.manage');
      if (params.orderType === 'dine_in') {
        if (!params.diningTableId) {
          throw new Error('A dining table is required for dine_in orders.');
        }
        const table = this.state.diningTables.find((t) => t.id === params.diningTableId);
        if (!table) throw new Error(`Dining table not found: ${params.diningTableId}`);
        if (table.activeOrderId) {
          throw new Error(`Table "${table.label}" already has an open order.`);
        }
        const ts = nowIso();
        const order: RestaurantOrder = {
          id: generateUuid(),
          branchId: params.branchId,
          diningTableId: table.id,
          orderType: params.orderType,
          status: 'open',
          waiterId: actor.id,
          items: [],
          createdAt: ts,
          updatedAt: ts,
        };
        table.status = 'occupied';
        table.activeOrderId = order.id;
        this.state.restaurantOrders.push(order);
        return clone(order);
      }

      const ts = nowIso();
      const order: RestaurantOrder = {
        id: generateUuid(),
        branchId: params.branchId,
        orderType: params.orderType,
        status: 'open',
        waiterId: actor.id,
        items: [],
        createdAt: ts,
        updatedAt: ts,
      };
      this.state.restaurantOrders.push(order);
      return clone(order);
    });
  }

  transferTable(actorId: string, orderId: string, toTableId: string): RestaurantOrder {
    return this.runInTransaction(() => {
      const actor = this.requireUser(actorId);
      assertPermission(actor, 'restaurant.manage');
      const order = this.state.restaurantOrders.find((o) => o.id === orderId);
      if (!order || order.status !== 'open') {
        throw new Error(`Open restaurant order not found: ${orderId}`);
      }
      if (!order.diningTableId) {
        throw new Error('Only dine_in orders can be transferred between tables.');
      }
      const fromTable = this.state.diningTables.find((t) => t.id === order.diningTableId);
      const toTable = this.state.diningTables.find((t) => t.id === toTableId);
      if (!toTable) throw new Error(`Destination table not found: ${toTableId}`);
      if (toTable.activeOrderId) {
        throw new Error(`Destination table "${toTable.label}" is already occupied.`);
      }
      if (fromTable) {
        fromTable.status = 'available';
        fromTable.activeOrderId = undefined;
      }
      toTable.status = 'occupied';
      toTable.activeOrderId = order.id;
      order.diningTableId = toTable.id;
      order.updatedAt = nowIso();
      return clone(order);
    });
  }

  addRestaurantOrderItem(params: {
    actorId: string;
    orderId: string;
    productId: string;
    quantityScaled: number;
    modifiers?: readonly OrderModifier[];
    course?: string;
    station?: KitchenStation;
    guestSeat?: number;
    notes?: string;
  }): RestaurantOrder {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'restaurant.manage');
    const order = this.state.restaurantOrders.find((o) => o.id === params.orderId);
    if (!order || order.status !== 'open') {
      throw new Error(`Open restaurant order not found: ${params.orderId}`);
    }
    const product = this.state.products.find((p) => p.id === params.productId);
    if (!product) throw new Error(`Product not found: ${params.productId}`);
    assertSafePositiveInt(params.quantityScaled, 'quantityScaled');

    const modifiers = clone([...(params.modifiers ?? [])]);
    const modTotal = sumMoney(modifiers.map((m) => m.priceDelta));
    const unitPrice = addMoney(product.basePrice, modTotal);

    const item: RestaurantOrderItem = {
      id: generateUuid(),
      orderId: order.id,
      productId: product.id,
      quantityScaled: params.quantityScaled,
      unitPrice,
      modifiers,
      course: params.course?.trim() || 'main',
      station: params.station ?? 'kitchen',
      guestSeat: params.guestSeat ?? 1,
      notes: params.notes?.trim() || undefined,
      sentToKitchen: false,
    };
    order.items.push(item);
    order.updatedAt = nowIso();
    return clone(order);
  }

  fireKitchenTickets(actorId: string, orderId: string): KitchenTicket[] {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'restaurant.manage');
    const order = this.state.restaurantOrders.find((o) => o.id === orderId);
    if (!order || order.status !== 'open') {
      throw new Error(`Open restaurant order not found: ${orderId}`);
    }
    const unsent = order.items.filter((i) => !i.sentToKitchen);
    if (unsent.length === 0) return [];

    const byStation = new Map<KitchenStation, RestaurantOrderItem[]>();
    for (const item of unsent) {
      const list = byStation.get(item.station) ?? [];
      list.push(item);
      byStation.set(item.station, list);
    }

    const tableLabel = order.diningTableId
      ? this.state.diningTables.find((t) => t.id === order.diningTableId)?.label
      : undefined;
    const ts = nowIso();
    const created: KitchenTicket[] = [];

    for (const [station, stationItems] of byStation.entries()) {
      const ticket: KitchenTicket = {
        id: generateUuid(),
        ticketNo: formatDocumentNumber(
          station === 'bar' ? 'BAR' : 'KOT',
          this.state.kitchenTickets.length + 1
        ),
        orderId: order.id,
        diningTableLabel: tableLabel,
        station,
        status: 'pending',
        items: stationItems.map((si) => ({
          productId: si.productId,
          productName: this.state.products.find((p) => p.id === si.productId)?.name ?? si.productId,
          quantityScaled: si.quantityScaled,
          course: si.course,
          modifiers: si.modifiers.map((m) => m.name),
          notes: si.notes,
        })),
        createdAt: ts,
        updatedAt: ts,
      };
      this.state.kitchenTickets.push(ticket);
      created.push(clone(ticket));
      for (const si of stationItems) si.sentToKitchen = true;
    }

    order.updatedAt = ts;
    return created;
  }

  updateKitchenTicketStatus(
    actorId: string,
    ticketId: string,
    nextStatus: KitchenTicketStatus
  ): KitchenTicket {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'restaurant.manage');
    const ticket = this.state.kitchenTickets.find((k) => k.id === ticketId);
    if (!ticket) throw new Error(`Kitchen ticket not found: ${ticketId}`);
    const allowed: Record<KitchenTicketStatus, readonly KitchenTicketStatus[]> = {
      pending: ['preparing'],
      preparing: ['ready'],
      ready: ['served'],
      served: [],
    };
    if (!allowed[ticket.status].includes(nextStatus)) {
      throw new Error(`Invalid KOT status transition: ${ticket.status} -> ${nextStatus}`);
    }
    ticket.status = nextStatus;
    ticket.updatedAt = nowIso();
    return clone(ticket);
  }

  listKitchenTickets(station?: KitchenStation, status?: KitchenTicketStatus): KitchenTicket[] {
    return clone(
      this.state.kitchenTickets.filter(
        (k) => (!station || k.station === station) && (!status || k.status === status)
      )
    );
  }

  splitRestaurantOrderByGuest(orderId: string): {
    guestSeat: number;
    lines: CartLineInput[];
    estimatedSubtotal: MinorUnits;
  }[] {
    const order = this.state.restaurantOrders.find((o) => o.id === orderId);
    if (!order) throw new Error(`Restaurant order not found: ${orderId}`);
    const grouped = new Map<number, RestaurantOrderItem[]>();
    for (const item of order.items) {
      const list = grouped.get(item.guestSeat) ?? [];
      list.push(item);
      grouped.set(item.guestSeat, list);
    }
    return Array.from(grouped.entries())
      .sort(([a], [b]) => a - b)
      .map(([guestSeat, items]) => {
        const lines: CartLineInput[] = items.map((i) => ({
          productId: i.productId,
          quantityScaled: i.quantityScaled,
          unitPriceOverride: i.unitPrice,
          notes: i.modifiers.map((m) => m.name).join(', ') || undefined,
        }));
        const subtotal = sumMoney(
          items.map((i) =>
            minor(Number((BigInt(i.unitPrice) * BigInt(i.quantityScaled) + 500n) / 1000n))
          )
        );
        return { guestSeat, lines, estimatedSubtotal: subtotal };
      });
  }

  settleRestaurantOrder(params: {
    actorId: string;
    orderId: string;
    registerId: string;
    warehouseId: string;
    payments: readonly PaymentAllocationInput[];
    customerId?: string;
  }): Sale {
    return this.runInTransaction(() => {
      const business = this.requireBusiness();
      const order = this.state.restaurantOrders.find((o) => o.id === params.orderId);
      if (!order || order.status !== 'open') {
        throw new Error(`Open restaurant order not found: ${params.orderId}`);
      }
      if (order.items.length === 0) {
        throw new Error('Cannot settle an empty restaurant order.');
      }

      const lines: CartLineInput[] = order.items.map((i) => ({
        productId: i.productId,
        quantityScaled: i.quantityScaled,
        unitPriceOverride: i.unitPrice,
        notes: i.modifiers.map((m) => m.name).join(', ') || undefined,
      }));

      const sale = this.completeSale({
        cashierId: params.actorId,
        registerId: params.registerId,
        warehouseId: params.warehouseId,
        customerId: params.customerId,
        lines,
        payments: params.payments,
      });

      // Deduct recipe ingredients & post COGS/Inventory journal entry
      let totalRecipeCogs = minor(0);
      for (const item of order.items) {
        const recipe = this.state.recipes.find((r) => r.productId === item.productId);
        if (!recipe) continue;
        for (const ing of recipe.ingredients) {
          const consumeQtyScaled = Number(
            (BigInt(ing.quantityScaled) * BigInt(item.quantityScaled) + 500n) / 1000n
          );
          if (consumeQtyScaled <= 0) continue;
          const bal = this.getOrCreateBalance(ing.ingredientProductId, params.warehouseId);
          const unitCost = bal.avgUnitCost;
          this.applyStockMovement({
            productId: ing.ingredientProductId,
            warehouseId: params.warehouseId,
            movementType: 'recipe_consumption',
            quantityDeltaScaled: -consumeQtyScaled,
            unitCost,
            referenceType: 'restaurant_order',
            referenceId: order.id,
            notes: `Recipe consumption for ${sale.receiptNo}`,
            createdBy: params.actorId,
          });
          const ingCost = minor(
            Number((BigInt(consumeQtyScaled) * BigInt(unitCost) + 500n) / 1000n)
          );
          totalRecipeCogs = addMoney(totalRecipeCogs, ingCost);
        }
      }

      if (totalRecipeCogs > 0) {
        this.postJournal({
          sourceType: 'recipe_consumption',
          sourceId: sale.id,
          description: `Recipe COGS for ${sale.receiptNo}`,
          createdBy: params.actorId,
          lines: [
            { accountCode: '5000', debit: totalRecipeCogs, credit: minor(0), currency: business.currency },
            { accountCode: '1200', debit: minor(0), credit: totalRecipeCogs, currency: business.currency },
          ],
        });
      }

      order.status = 'settled';
      order.settledSaleId = sale.id;
      order.updatedAt = nowIso();

      if (order.diningTableId) {
        const table = this.state.diningTables.find((t) => t.id === order.diningTableId);
        if (table) {
          table.status = 'available';
          table.activeOrderId = undefined;
        }
      }

      return sale;
    });
  }

  // ---------------------------------------------------------------------------
  // M9.7: Shifts, Attendance Records & Employee Commissions
  // ---------------------------------------------------------------------------

  startShift(userId: string, notes?: string, startedAt?: string): EmployeeShift {
    const user = this.requireUser(userId);
    if (this.state.employeeShifts.some((s) => s.userId === user.id && !s.endedAt)) {
      throw new Error(`User "${user.name}" already has an active shift.`);
    }
    const shift: EmployeeShift = {
      id: generateUuid(),
      userId: user.id,
      startedAt: startedAt ?? nowIso(),
      notes: notes?.trim() || undefined,
    };
    this.state.employeeShifts.push(shift);
    this.recordAuditAndSync(user.id, 'shift.started', 'employee_shift', shift.id, {
      userId: user.id,
    });
    return clone(shift);
  }

  endShift(shiftId: string, endedAt?: string): EmployeeShift {
    const shift = this.state.employeeShifts.find((s) => s.id === shiftId);
    if (!shift) throw new Error(`Shift not found: ${shiftId}`);
    if (shift.endedAt) throw new Error(`Shift ${shiftId} has already ended.`);
    const endIso = endedAt ?? nowIso();
    if (new Date(endIso).getTime() < new Date(shift.startedAt).getTime()) {
      throw new Error('Shift end time cannot be earlier than start time.');
    }
    shift.endedAt = endIso;
    this.recordAuditAndSync(shift.userId, 'shift.ended', 'employee_shift', shift.id, {
      userId: shift.userId,
    });
    return clone(shift);
  }

  listShifts(userId?: string): EmployeeShift[] {
    return clone(this.state.employeeShifts.filter((s) => !userId || s.userId === userId));
  }

  clockIn(userId: string, timestampIso?: string): AttendanceRecord {
    const user = this.requireUser(userId);
    if (this.state.attendanceRecords.some((a) => a.userId === user.id && !a.clockOut)) {
      throw new Error(`User "${user.name}" is already clocked in.`);
    }
    const rec: AttendanceRecord = {
      id: generateUuid(),
      userId: user.id,
      clockIn: timestampIso ?? nowIso(),
    };
    this.state.attendanceRecords.push(rec);
    return clone(rec);
  }

  clockOut(userId: string, timestampIso?: string): AttendanceRecord {
    const user = this.requireUser(userId);
    const rec = this.state.attendanceRecords.find((a) => a.userId === user.id && !a.clockOut);
    if (!rec) throw new Error(`User "${user.name}" is not currently clocked in.`);
    const outIso = timestampIso ?? nowIso();
    const diffMs = new Date(outIso).getTime() - new Date(rec.clockIn).getTime();
    if (diffMs < 0) {
      throw new Error('Clock-out time cannot be earlier than clock-in time.');
    }
    rec.clockOut = outIso;
    rec.workedMinutes = Math.floor(diffMs / 60000);
    return clone(rec);
  }

  listAttendance(userId?: string): AttendanceRecord[] {
    return clone(this.state.attendanceRecords.filter((a) => !userId || a.userId === userId));
  }

  setUserCommissionRate(actorId: string, userId: string, rateBps: number): void {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'employees.manage');
    const target = this.requireUser(userId);
    assertSafeNonNegativeInt(rateBps, 'commissionRateBps');
    if (rateBps > 5000) {
      throw new RangeError('Commission rate cannot exceed 5000 bps (50%).');
    }
    target.commissionRateBps = rateBps;
    this.recordAuditAndSync(actor.id, 'user.commission_rate_set', 'user', target.id, {
      rateBps,
    });
  }

  getEmployeeCommissionSummary(userId: string): {
    userId: string;
    totalEarned: MinorUnits;
    totalReversed: MinorUnits;
    netCommission: MinorUnits;
    entries: EmployeeCommission[];
  } {
    const entries = this.state.employeeCommissions.filter((c) => c.userId === userId);
    let earned = 0n;
    let reversed = 0n;
    for (const e of entries) {
      if (e.amount >= 0) earned += BigInt(e.amount);
      else reversed += BigInt(-e.amount);
    }
    return {
      userId,
      totalEarned: minor(Number(earned)),
      totalReversed: minor(Number(reversed)),
      netCommission: minor(Number(earned - reversed)),
      entries: clone(entries),
    };
  }

  private reverseSaleCommission(saleId: string, ratioNumerator: bigint, ratioDenominator: bigint): void {
    const earned = this.state.employeeCommissions.filter(
      (c) => c.saleId === saleId && c.type === 'earn'
    );
    if (earned.length === 0 || ratioDenominator <= 0n) return;
    for (const entry of earned) {
      const alreadyReversed = this.state.employeeCommissions
        .filter((c) => c.saleId === saleId && c.userId === entry.userId && c.type === 'reversal')
        .reduce((acc, c) => acc + Math.abs(c.amount), 0);
      const targetReversed = Number(
        (BigInt(entry.amount) * ratioNumerator) / ratioDenominator
      );
      const delta = Math.max(0, Math.min(entry.amount - alreadyReversed, targetReversed - alreadyReversed));
      if (delta > 0) {
        this.state.employeeCommissions.push({
          id: generateUuid(),
          userId: entry.userId,
          saleId,
          type: 'reversal',
          rateBps: entry.rateBps,
          baseAmount: entry.baseAmount,
          amount: minor(-delta),
          createdAt: nowIso(),
        });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // M9.6: Manager Approval Flow & Sale Void
  // ---------------------------------------------------------------------------

  createApprovalRequest(params: {
    requesterId: string;
    permissionKey: PermissionKey;
    reason: string;
    entityType?: string;
    entityId?: string;
  }): ApprovalRequest {
    const business = this.requireBusiness();
    const requester = this.requireUser(params.requesterId);
    const reason = assertNonEmpty(params.reason, 'approval.reason');
    const req: ApprovalRequest = {
      id: generateUuid(),
      businessId: business.id,
      requestedBy: requester.id,
      permissionKey: params.permissionKey,
      reason,
      entityType: params.entityType,
      entityId: params.entityId,
      status: 'pending',
      createdAt: nowIso(),
    };
    this.state.approvalRequests.push(req);
    this.recordAuditAndSync(requester.id, 'approval.requested', 'approval_request', req.id, {
      permissionKey: req.permissionKey,
      entityType: req.entityType,
      entityId: req.entityId,
      reason,
    });
    return clone(req);
  }

  decideApprovalRequest(params: {
    approverId: string;
    approverPin: string;
    requestId: string;
    decision: 'approved' | 'rejected';
    note?: string;
  }): ApprovalRequest {
    const approver = this.requireUser(params.approverId);
    const req = this.state.approvalRequests.find((r) => r.id === params.requestId);
    if (!req) throw new Error(`Approval request not found: ${params.requestId}`);
    if (req.status !== 'pending') {
      throw new Error(`Approval request ${req.id} is already ${req.status}.`);
    }
    if (approver.status === 'inactive') {
      throw new Error('Approver account is inactive.');
    }
    if (isUserLockedOut(approver)) {
      throw new Error('Approver account is temporarily locked.');
    }
    assertPermission(approver, req.permissionKey);

    if (!verifyPin(params.approverPin, approver.pinHash, approver.pinSalt)) {
      approver.failedPinAttempts += 1;
      if (approver.failedPinAttempts >= MAX_FAILED_PIN_ATTEMPTS) {
        approver.status = 'locked';
        approver.lockedUntil = new Date(Date.now() + LOCKOUT_DURATION_MS).toISOString();
      }
      throw new Error('Manager approval failed: invalid PIN');
    }

    approver.failedPinAttempts = 0;
    approver.lockedUntil = undefined;
    req.status = params.decision;
    req.approvedBy = approver.id;
    req.decisionNote = params.note?.trim() || undefined;
    req.decidedAt = nowIso();
    // Strictly never log approver PIN
    this.recordAuditAndSync(approver.id, `approval.${params.decision}`, 'approval_request', req.id, {
      permissionKey: req.permissionKey,
      requestedBy: req.requestedBy,
      decision: params.decision,
    });
    return clone(req);
  }

  listApprovalRequests(status?: ApprovalRequestStatus): ApprovalRequest[] {
    return clone(
      this.state.approvalRequests.filter((r) => !status || r.status === status)
    );
  }

  private authorizeActionWithApproval(
    actor: User,
    permissionKey: PermissionKey,
    approvalId?: string
  ): void {
    if (approvalId) {
      const req = this.state.approvalRequests.find((r) => r.id === approvalId);
      if (!req) throw new Error(`Approval request not found: ${approvalId}`);
      if (req.status !== 'approved') {
        throw new Error(`Approval request ${approvalId} is not approved (status: ${req.status}).`);
      }
      if (req.permissionKey !== permissionKey) {
        throw new Error(
          `Approval request ${approvalId} grants "${req.permissionKey}", not "${permissionKey}".`
        );
      }
      if (req.consumedAt) {
        throw new Error(`Approval request ${approvalId} has already been used.`);
      }
      req.consumedAt = nowIso();
      return;
    }
    assertPermission(actor, permissionKey);
  }

  voidSale(params: {
    actorId: string;
    saleId: string;
    reason: string;
    approvalId?: string;
  }): Sale {
    return this.runInTransaction(() => {
      const actor = this.requireUser(params.actorId);
      this.authorizeActionWithApproval(actor, 'sales.void', params.approvalId);
      const reason = assertNonEmpty(params.reason, 'void.reason');
      const sale = this.state.sales.find((s) => s.id === params.saleId);
      if (!sale) throw new Error(`Sale not found: ${params.saleId}`);
      if (sale.status === 'voided') {
        throw new Error(`Sale ${sale.receiptNo} is already voided.`);
      }
      if (sale.status === 'refunded' || this.state.saleReturns.some((r) => r.saleId === sale.id)) {
        throw new Error(`Sale ${sale.receiptNo} already has returns/refunds and cannot be voided.`);
      }
      if (
        sale.payments.some((p) => p.method === 'customer_credit' && (p.collectedAmount ?? 0) > 0)
      ) {
        throw new Error(`Sale ${sale.receiptNo} has collected AR payments and cannot be voided.`);
      }

      const ts = nowIso();

      // 1. Reverse posted journal entries immutably
      const saleJournals = this.state.journalEntries.filter(
        (e) => e.sourceType === 'sale' && e.sourceId === sale.id && e.status === 'posted'
      );
      for (const je of saleJournals) {
        this.postJournal({
          sourceType: 'reversal',
          sourceId: je.id,
          description: `Void sale ${sale.receiptNo}: ${reason}`,
          createdBy: actor.id,
          reversesEntryId: je.id,
          lines: buildReversalLines(je),
        });
        je.status = 'reversed';
      }

      // 2. Restore inventory, batches, and serial numbers
      const defaultWh =
        this.state.stockMovements.find(
          (m) => m.referenceType === 'sale' && m.referenceId === sale.id
        )?.warehouseId ?? this.state.warehouses[0]?.id;

      if (defaultWh) {
        for (const item of sale.items) {
          this.applyStockMovement({
            productId: item.productId,
            warehouseId: defaultWh,
            movementType: 'sale_return',
            quantityDeltaScaled: item.quantityScaled,
            unitCost: item.unitCost,
            referenceType: 'sale_void',
            referenceId: sale.id,
            batchNo: item.batchAllocations?.[0]?.batchNo,
            notes: `Void ${sale.receiptNo}: ${reason}`,
            createdBy: actor.id,
          });
          if (item.batchAllocations) {
            for (const alloc of item.batchAllocations) {
              this.upsertBatchStock({
                productId: item.productId,
                warehouseId: defaultWh,
                batchNo: alloc.batchNo,
                quantityDeltaScaled: alloc.quantityScaled,
                unitCost: item.unitCost,
              });
            }
          }
          if (item.serialNumbers) {
            for (const sn of item.serialNumbers) {
              const rec = this.state.serialNumbers.find((r) => r.serialNo === sn);
              if (rec && rec.saleId === sale.id) {
                rec.status = 'in_stock';
                rec.saleId = undefined;
                rec.updatedAt = ts;
              }
            }
          }
        }
      }

      // 3. Restore gift card balances redeemed on this sale
      for (const sp of sale.payments) {
        if (sp.method === 'gift_card' && sp.reference) {
          const card = this.state.giftCards.find(
            (g) => g.code === sp.reference!.trim().toUpperCase()
          );
          if (card) {
            card.balance = addMoney(card.balance, sp.amount);
            if (card.status === 'redeemed') card.status = 'active';
            this.state.giftCardTransactions.push({
              id: generateUuid(),
              giftCardId: card.id,
              type: 'refund',
              amountDelta: sp.amount,
              referenceType: 'sale_void',
              referenceId: sale.id,
              createdBy: actor.id,
              createdAt: ts,
            });
          }
        }
      }

      // 4. Reverse customer AR ledger debit if credit sale
      const creditDebit = sale.payments
        .filter((p) => p.method === 'customer_credit')
        .reduce((acc, p) => acc + p.amount, 0);
      if (creditDebit > 0 && sale.customerId) {
        this.state.customerLedger.push({
          id: generateUuid(),
          customerId: sale.customerId,
          sourceType: 'refund_credit',
          sourceId: sale.id,
          debit: minor(0),
          credit: minor(creditDebit),
          reference: sale.receiptNo,
          memo: `Void credit sale ${sale.receiptNo}: ${reason}`,
          createdBy: actor.id,
          createdAt: ts,
        });
      }

      // 5. Reverse loyalty points earned on this sale
      if (sale.customerId) {
        const earned = this.state.loyaltyTransactions
          .filter(
            (t) =>
              t.customerId === sale.customerId &&
              t.type === 'earn' &&
              t.referenceType === 'sale' &&
              t.referenceId === sale.id
          )
          .reduce((acc, t) => acc + t.pointsDelta, 0);
        if (earned > 0) {
          const customer = this.state.customers.find((c) => c.id === sale.customerId);
          const deduct = customer ? Math.min(earned, Math.max(0, customer.loyaltyPoints)) : 0;
          if (customer && deduct > 0) {
            customer.loyaltyPoints -= deduct;
            this.state.loyaltyTransactions.push({
              id: generateUuid(),
              customerId: customer.id,
              type: 'refund_reversal',
              pointsDelta: -deduct,
              monetaryValue: sale.grandTotal,
              referenceType: 'sale_void',
              referenceId: sale.id,
              memo: `Void ${sale.receiptNo}`,
              createdBy: actor.id,
              createdAt: ts,
            });
          }
        }
      }

      // 6. Adjust open cash session if cash was received
      const openSession = this.state.cashSessions.find(
        (s) => s.registerId === sale.registerId && s.status === 'open'
      );
      if (openSession) {
        const cashReceived = sumMoney(
          sale.payments.filter((p) => p.method === 'cash').map((p) => p.amount)
        );
        if (cashReceived > 0) {
          openSession.expectedClosingAmount = subMoney(
            openSession.expectedClosingAmount,
            cashReceived
          );
        }
      }

      sale.status = 'voided';
      sale.pendingPaymentTotal = minor(0);
      sale.balanceDue = minor(0);

      // 7. Reverse any commission accrued on this sale
      this.reverseSaleCommission(sale.id, 1n, 1n);

      this.recordAuditAndSync(actor.id, 'sale.voided', 'sale', sale.id, {
        receiptNo: sale.receiptNo,
        reason,
        approvalId: params.approvalId,
      });
      return clone(sale);
    });
  }

  // ---------------------------------------------------------------------------
  // M9.5: Employee Management, Custom Permissions & PIN Reset / Unlock
  // ---------------------------------------------------------------------------

  listUsers(): Omit<User, 'pinHash' | 'pinSalt'>[] {
    return this.state.users.map(({ pinHash: _h, pinSalt: _s, ...safe }) => clone(safe));
  }

  private countActiveEmployeeManagers(excludeUserId?: string): number {
    return this.state.users.filter(
      (u) =>
        u.id !== excludeUserId &&
        u.status === 'active' &&
        u.permissions.includes('employees.manage')
    ).length;
  }

  updateUserRoleAndPermissions(params: {
    actorId: string;
    userId: string;
    role: DefaultRoleName;
    permissions?: readonly PermissionKey[];
  }): Omit<User, 'pinHash' | 'pinSalt'> {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'employees.manage');
    const target = this.requireUser(params.userId);
    const nextPermissions = params.permissions
      ? Array.from(new Set(params.permissions))
      : [...DEFAULT_ROLE_PERMISSIONS[params.role]];

    if (
      target.permissions.includes('employees.manage') &&
      !nextPermissions.includes('employees.manage') &&
      this.countActiveEmployeeManagers(target.id) === 0
    ) {
      throw new Error(
        'Cannot remove "employees.manage" from the last active administrator/owner.'
      );
    }

    target.role = params.role;
    target.permissions = nextPermissions;
    this.recordAuditAndSync(actor.id, 'user.permissions_updated', 'user', target.id, {
      role: target.role,
      permissionCount: target.permissions.length,
    });
    const { pinHash: _h, pinSalt: _s, ...safe } = target;
    return clone(safe);
  }

  resetUserPin(params: {
    actorId: string;
    userId: string;
    newPin: string;
  }): Omit<User, 'pinHash' | 'pinSalt'> {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'employees.manage');
    const target = this.requireUser(params.userId);
    const { hash, salt } = hashPin(params.newPin);
    target.pinHash = hash;
    target.pinSalt = salt;
    target.failedPinAttempts = 0;
    target.lockedUntil = undefined;
    if (target.status === 'locked') target.status = 'active';
    // Strictly never record PIN value, hash, or salt in audit logs
    this.recordAuditAndSync(actor.id, 'user.pin_reset', 'user', target.id, {
      username: target.username,
      resetBy: actor.id,
    });
    const { pinHash: _h, pinSalt: _s, ...safe } = target;
    return clone(safe);
  }

  unlockUser(actorId: string, userId: string): Omit<User, 'pinHash' | 'pinSalt'> {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'employees.manage');
    const target = this.requireUser(userId);
    target.failedPinAttempts = 0;
    target.lockedUntil = undefined;
    if (target.status === 'locked') target.status = 'active';
    this.recordAuditAndSync(actor.id, 'user.unlocked', 'user', target.id, {
      username: target.username,
    });
    const { pinHash: _h, pinSalt: _s, ...safe } = target;
    return clone(safe);
  }

  setUserStatus(
    actorId: string,
    userId: string,
    status: 'active' | 'inactive'
  ): Omit<User, 'pinHash' | 'pinSalt'> {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'employees.manage');
    const target = this.requireUser(userId);
    if (
      status === 'inactive' &&
      target.permissions.includes('employees.manage') &&
      this.countActiveEmployeeManagers(target.id) === 0
    ) {
      throw new Error('Cannot deactivate the last active administrator/owner.');
    }
    target.status = status;
    if (status === 'active') {
      target.failedPinAttempts = 0;
      target.lockedUntil = undefined;
    }
    this.recordAuditAndSync(actor.id, 'user.status_changed', 'user', target.id, {
      username: target.username,
      status,
    });
    const { pinHash: _h, pinSalt: _s, ...safe } = target;
    return clone(safe);
  }

  // ---------------------------------------------------------------------------
  // M3: Categories, Units, Taxes, Products & Inventory
  // ---------------------------------------------------------------------------

  createCategory(name: string, parentId?: string): Category {
    const business = this.requireBusiness();
    const category: Category = {
      id: generateUuid(),
      businessId: business.id,
      name: assertNonEmpty(name, 'category.name'),
      parentId,
      sortOrder: this.state.categories.length,
    };
    this.state.categories.push(category);
    return category;
  }

  createUnit(code: string, name: string, isBase: boolean, baseUnitId?: string, conversionFactorScaled: number = 1000): Unit {
    const business = this.requireBusiness();
    const unit: Unit = {
      id: generateUuid(),
      businessId: business.id,
      code: assertNonEmpty(code, 'unit.code').toUpperCase(),
      name: assertNonEmpty(name, 'unit.name'),
      isBase,
      baseUnitId,
      conversionFactorScaled: assertSafePositiveInt(conversionFactorScaled, 'conversionFactorScaled'),
    };
    this.state.units.push(unit);
    return unit;
  }

  createTaxRule(name: string, code: string, rateBps: number): TaxRule {
    const business = this.requireBusiness();
    assertSafeNonNegativeInt(rateBps, 'rateBps');
    if (rateBps > 10000) throw new RangeError('Tax rate bps cannot exceed 10000 (100%).');
    const rule: TaxRule = {
      id: generateUuid(),
      businessId: business.id,
      name: assertNonEmpty(name, 'tax.name'),
      code: assertNonEmpty(code, 'tax.code').toUpperCase(),
      rateBps,
      isActive: true,
    };
    this.state.taxRules.push(rule);
    return rule;
  }

  createProduct(input: {
    actorId: string;
    sku: string;
    name: string;
    costPrice: MinorUnits;
    basePrice: MinorUnits;
    categoryId?: string;
    unitId?: string;
    taxId?: string;
    trackingType?: ProductTrackingType;
    reorderPointScaled?: number;
    barcodes?: string[];
  }): Product {
    const actor = this.requireUser(input.actorId);
    assertPermission(actor, 'inventory.manage');
    const business = this.requireBusiness();
    const sku = assertNonEmpty(input.sku, 'sku').toUpperCase();
    if (this.state.products.some((p) => p.sku === sku)) {
      throw new Error(`Duplicate SKU: ${sku}`);
    }
    const barcodes = (input.barcodes ?? []).map((b) => b.trim()).filter(Boolean);
    for (const bc of barcodes) {
      if (this.state.products.some((p) => p.barcodes.includes(bc))) {
        throw new Error(`Duplicate barcode: ${bc}`);
      }
    }
    assertSafeNonNegativeInt(input.costPrice, 'costPrice');
    assertSafeNonNegativeInt(input.basePrice, 'basePrice');

    const ts = nowIso();
    const product: Product = {
      id: generateUuid(),
      businessId: business.id,
      sku,
      name: assertNonEmpty(input.name, 'product.name'),
      categoryId: input.categoryId,
      unitId: input.unitId ?? this.state.units[0]?.id,
      taxId: input.taxId,
      costPrice: input.costPrice,
      basePrice: input.basePrice,
      trackingType: input.trackingType ?? 'standard',
      reorderPointScaled: input.reorderPointScaled ?? 0,
      barcodes,
      isActive: true,
      createdAt: ts,
      updatedAt: ts,
    };
    this.state.products.push(product);
    this.recordAuditAndSync(actor.id, 'product.created', 'product', product.id, { sku, name: product.name });
    return product;
  }

  findProductByBarcode(barcode: string): Product | null {
    const trimmed = barcode.trim();
    return this.state.products.find((p) => p.barcodes.includes(trimmed)) ?? null;
  }

  /** M10.3: Resolves exact barcode OR variable-weight / price-embedded EAN-13 PLU scale label. */
  resolveScannedBarcode(
    barcode: string,
    config?: VariableWeightConfig
  ): {
    product: Product;
    quantityScaled: number;
    unitPriceOverride?: MinorUnits;
    matchType: 'exact' | 'plu_weight' | 'plu_price';
    pluCode?: string;
  } | null {
    const exact = this.findProductByBarcode(barcode);
    if (exact) {
      return { product: exact, quantityScaled: 1000, matchType: 'exact' };
    }
    const parsed = parseVariableWeightEan13(barcode, config);
    if (!parsed) return null;

    const strippedPlu = parsed.pluCode.replace(/^0+/, '') || '0';
    const product = this.state.products.find((p) => {
      const skuUpper = p.sku.toUpperCase();
      return (
        skuUpper === `PLU-${parsed.pluCode}` ||
        skuUpper === `PLU-${strippedPlu}` ||
        skuUpper === parsed.pluCode ||
        skuUpper === strippedPlu ||
        p.barcodes.includes(parsed.pluCode) ||
        p.barcodes.includes(strippedPlu)
      );
    });
    if (!product) return null;

    if (parsed.kind === 'weight') {
      return {
        product,
        quantityScaled: parsed.quantityScaled,
        matchType: 'plu_weight',
        pluCode: parsed.pluCode,
      };
    }

    return {
      product,
      quantityScaled: 1000,
      unitPriceOverride: parsed.embeddedPriceMinor,
      matchType: 'plu_price',
      pluCode: parsed.pluCode,
    };
  }

  // ---------------------------------------------------------------------------
  // M3.3: Price Lists & Effective-Dated Product Prices
  // ---------------------------------------------------------------------------

  createPriceList(params: {
    actorId: string;
    name: string;
    currency?: CurrencyCode;
    isDefault?: boolean;
  }): PriceList {
    return this.runInTransaction(() => {
      const actor = this.requireUser(params.actorId);
      assertPermission(actor, 'inventory.manage');
      const business = this.requireBusiness();
      const name = assertNonEmpty(params.name, 'priceList.name');
      if (this.state.priceLists.some((l) => l.name.toLowerCase() === name.toLowerCase())) {
        throw new Error(`Price list "${name}" already exists.`);
      }
      if (params.isDefault) {
        for (const existing of this.state.priceLists) existing.isDefault = false;
      }
      const list: PriceList = {
        id: generateUuid(),
        businessId: business.id,
        name,
        currency: params.currency ?? business.currency,
        isDefault: Boolean(params.isDefault),
        isActive: true,
        createdAt: nowIso(),
      };
      this.state.priceLists.push(list);
      this.recordAuditAndSync(actor.id, 'price_list.created', 'price_list', list.id, {
        name: list.name,
        isDefault: list.isDefault,
      });
      return list;
    });
  }

  setProductPrice(params: {
    actorId: string;
    productId: string;
    priceListId: string;
    amount: MinorUnits;
    effectiveFrom?: string;
    effectiveTo?: string;
    minQtyScaled?: number;
  }): ProductPrice {
    return this.runInTransaction(() => {
      const actor = this.requireUser(params.actorId);
      assertPermission(actor, 'inventory.manage');
      const product = this.state.products.find((p) => p.id === params.productId);
      if (!product) throw new Error(`Product not found: ${params.productId}`);
      const list = this.state.priceLists.find((l) => l.id === params.priceListId);
      if (!list) throw new Error(`Price list not found: ${params.priceListId}`);
      assertSafeNonNegativeInt(params.amount, 'productPrice.amount');
      const minQtyScaled = params.minQtyScaled ?? 0;
      assertSafeNonNegativeInt(minQtyScaled, 'productPrice.minQtyScaled');

      const ts = nowIso();
      const effectiveFrom = params.effectiveFrom ?? ts;
      if (params.effectiveTo && params.effectiveTo < effectiveFrom) {
        throw new Error('effectiveTo cannot be earlier than effectiveFrom.');
      }

      const entry: ProductPrice = {
        id: generateUuid(),
        productId: product.id,
        priceListId: list.id,
        amount: params.amount,
        effectiveFrom,
        effectiveTo: params.effectiveTo,
        minQtyScaled,
        createdAt: ts,
      };
      this.state.productPrices.push(entry);
      this.recordAuditAndSync(actor.id, 'product_price.set', 'product_price', entry.id, {
        productId: product.id,
        priceListId: list.id,
        amount: entry.amount,
        effectiveFrom,
        effectiveTo: params.effectiveTo,
        minQtyScaled,
      });
      return entry;
    });
  }

  listPriceLists(): PriceList[] {
    return clone(this.state.priceLists);
  }

  getProductPrices(productId: string, priceListId?: string): ProductPrice[] {
    return clone(
      this.state.productPrices.filter(
        (p) => p.productId === productId && (!priceListId || p.priceListId === priceListId)
      )
    );
  }

  resolveProductPrice(params: {
    productId: string;
    quantityScaled?: number;
    priceListId?: string;
    unitPriceOverride?: MinorUnits;
    asOfIso?: string;
  }): PriceResolutionResult {
    const product = this.state.products.find((p) => p.id === params.productId);
    if (!product) throw new Error(`Product not found: ${params.productId}`);
    return resolveUnitPrice({
      product,
      quantityScaled: params.quantityScaled ?? 1000,
      priceLists: this.state.priceLists,
      productPrices: this.state.productPrices,
      priceListId: params.priceListId,
      unitPriceOverride: params.unitPriceOverride,
      asOfIso: params.asOfIso,
    });
  }

  private getOrCreateBalance(productId: string, warehouseId: string): StockBalance {
    let bal = this.state.stockBalances.find(
      (b) => b.productId === productId && b.warehouseId === warehouseId
    );
    if (!bal) {
      const product = this.state.products.find((p) => p.id === productId);
      bal = {
        productId,
        warehouseId,
        quantityScaled: 0,
        reservedQuantityScaled: 0,
        avgUnitCost: product?.costPrice ?? minor(0),
        updatedAt: nowIso(),
      };
      this.state.stockBalances.push(bal);
    }
    return bal;
  }

  private applyStockMovement(params: {
    productId: string;
    warehouseId: string;
    movementType: StockMovementType;
    quantityDeltaScaled: number; // positive in, negative out
    unitCost: MinorUnits;
    referenceType: string;
    referenceId: string;
    createdBy: string;
    batchNo?: string;
    expiryDate?: string;
    notes?: string;
    recalculateWeightedAverage?: boolean;
  }): StockMovement {
    const product = this.state.products.find((p) => p.id === params.productId);
    if (!product) throw new Error(`Product not found: ${params.productId}`);
    if (product.trackingType === 'service') {
      // Service items do not track physical inventory
      return {
        id: generateUuid(),
        productId: params.productId,
        warehouseId: params.warehouseId,
        movementType: params.movementType,
        quantityScaled: 0,
        unitCost: minor(0),
        referenceType: params.referenceType,
        referenceId: params.referenceId,
        createdBy: params.createdBy,
        createdAt: nowIso(),
      };
    }

    const bal = this.getOrCreateBalance(params.productId, params.warehouseId);
    const nextQty = bal.quantityScaled + params.quantityDeltaScaled;
    if (nextQty < 0 && !this.state.settings?.allowNegativeStock) {
      throw new Error(
        `Insufficient stock for "${product.name}": available ${bal.quantityScaled / 1000}, requested ${Math.abs(params.quantityDeltaScaled) / 1000}`
      );
    }

    if (params.recalculateWeightedAverage && params.quantityDeltaScaled > 0) {
      bal.avgUnitCost = computeWeightedAverageCost(
        bal.quantityScaled,
        bal.avgUnitCost,
        params.quantityDeltaScaled,
        params.unitCost
      );
      product.costPrice = bal.avgUnitCost;
    }

    bal.quantityScaled = nextQty;
    bal.updatedAt = nowIso();

    const movement: StockMovement = {
      id: generateUuid(),
      productId: params.productId,
      warehouseId: params.warehouseId,
      movementType: params.movementType,
      quantityScaled: params.quantityDeltaScaled,
      unitCost: params.unitCost,
      referenceType: params.referenceType,
      referenceId: params.referenceId,
      batchNo: params.batchNo,
      expiryDate: params.expiryDate,
      notes: params.notes,
      createdBy: params.createdBy,
      createdAt: nowIso(),
    };
    this.state.stockMovements.push(movement);
    return movement;
  }

  private upsertBatchStock(params: {
    productId: string;
    warehouseId: string;
    batchNo: string;
    expiryDate?: string;
    quantityDeltaScaled: number;
    unitCost: MinorUnits;
  }): BatchRecord {
    const cleanBatch = assertNonEmpty(params.batchNo, 'batchNo').toUpperCase();
    let batch = this.state.batches.find(
      (b) =>
        b.productId === params.productId &&
        b.warehouseId === params.warehouseId &&
        b.batchNo === cleanBatch
    );
    if (!batch) {
      batch = {
        id: generateUuid(),
        productId: params.productId,
        warehouseId: params.warehouseId,
        batchNo: cleanBatch,
        expiryDate: params.expiryDate,
        quantityScaled: 0,
        unitCost: params.unitCost,
        createdAt: nowIso(),
      };
      this.state.batches.push(batch);
    }
    const nextQty = batch.quantityScaled + params.quantityDeltaScaled;
    if (nextQty < 0) {
      throw new Error(`Insufficient stock in batch "${cleanBatch}".`);
    }
    batch.quantityScaled = nextQty;
    if (params.expiryDate && !batch.expiryDate) batch.expiryDate = params.expiryDate;
    return batch;
  }

  private registerSerialNumbers(params: {
    productId: string;
    warehouseId: string;
    quantityScaled: number;
    serialNumbers?: readonly string[];
  }): void {
    const product = this.state.products.find((p) => p.id === params.productId);
    if (!product || product.trackingType !== 'serial') return;
    if (params.quantityScaled % 1000 !== 0) {
      throw new Error(`Serial-tracked product "${product.name}" requires whole-unit quantities.`);
    }
    const expectedCount = params.quantityScaled / 1000;
    const provided = (params.serialNumbers ?? []).map((s) => s.trim()).filter(Boolean);
    if (provided.length !== expectedCount) {
      throw new Error(
        `Serial-tracked product "${product.name}" requires exactly ${expectedCount} serial number(s), got ${provided.length}.`
      );
    }
    const unique = new Set(provided);
    if (unique.size !== provided.length) {
      throw new Error(`Duplicate serial number in input for "${product.name}".`);
    }
    const ts = nowIso();
    for (const serialNo of provided) {
      if (this.state.serialNumbers.some((s) => s.serialNo === serialNo)) {
        throw new Error(`Serial number "${serialNo}" is already registered.`);
      }
      this.state.serialNumbers.push({
        id: generateUuid(),
        productId: product.id,
        warehouseId: params.warehouseId,
        serialNo,
        status: 'in_stock',
        createdAt: ts,
        updatedAt: ts,
      });
    }
  }

  private allocateBatchesForSale(params: {
    product: Product;
    warehouseId: string;
    quantityScaled: number;
    preferredBatchNo?: string;
    asOfDate: string;
    requireExplicitBatch?: boolean;
  }): { batchNo: string; quantityScaled: number }[] {
    if (params.product.trackingType !== 'batch_expiry') return [];

    if (params.requireExplicitBatch && !params.preferredBatchNo) {
      throw new Error(
        `Explicit batch selection is required to dispense "${params.product.name}".`
      );
    }

    const available = this.state.batches.filter(
      (b) =>
        b.productId === params.product.id &&
        b.warehouseId === params.warehouseId &&
        b.quantityScaled > 0
    );

    if (params.preferredBatchNo) {
      const targetNo = params.preferredBatchNo.trim().toUpperCase();
      const target = available.find((b) => b.batchNo === targetNo);
      if (!target) {
        throw new Error(`Batch "${targetNo}" has no stock in warehouse for "${params.product.name}".`);
      }
      if (target.quarantined) {
        throw new Error(
          `Cannot sell quarantined batch "${targetNo}" (${target.quarantineReason ?? 'recalled'}).`
        );
      }
      if (target.expiryDate && target.expiryDate < params.asOfDate) {
        throw new Error(`Cannot sell expired batch "${targetNo}" (expired ${target.expiryDate}).`);
      }
      if (target.quantityScaled < params.quantityScaled) {
        throw new Error(`Batch "${targetNo}" has insufficient quantity.`);
      }
      target.quantityScaled -= params.quantityScaled;
      return [{ batchNo: target.batchNo, quantityScaled: params.quantityScaled }];
    }

    // FEFO (First-Expired, First-Out) skipping expired and quarantined batches
    const nonExpired = available
      .filter((b) => !b.quarantined && (!b.expiryDate || b.expiryDate >= params.asOfDate))
      .sort((a, b) => (a.expiryDate ?? '9999-12-31').localeCompare(b.expiryDate ?? '9999-12-31'));

    let remaining = params.quantityScaled;
    const allocations: { batchNo: string; quantityScaled: number }[] = [];
    for (const batch of nonExpired) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, batch.quantityScaled);
      batch.quantityScaled -= take;
      allocations.push({ batchNo: batch.batchNo, quantityScaled: take });
      remaining -= take;
    }

    if (remaining > 0) {
      throw new Error(
        `Insufficient non-expired, non-quarantined batch stock for "${params.product.name}".`
      );
    }
    return allocations;
  }

  quarantineBatch(params: {
    actorId: string;
    productId: string;
    warehouseId: string;
    batchNo: string;
    reason: string;
  }): BatchRecord {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'inventory.adjust');
    const cleanBatch = assertNonEmpty(params.batchNo, 'batchNo').toUpperCase();
    const reason = assertNonEmpty(params.reason, 'quarantine.reason');
    const batch = this.state.batches.find(
      (b) =>
        b.productId === params.productId &&
        b.warehouseId === params.warehouseId &&
        b.batchNo === cleanBatch
    );
    if (!batch) {
      throw new Error(`Batch "${cleanBatch}" not found.`);
    }
    batch.quarantined = true;
    batch.quarantineReason = reason;
    this.recordAuditAndSync(actor.id, 'batch.quarantined', 'batch', batch.id, {
      batchNo: cleanBatch,
      productId: params.productId,
      reason,
    });
    return clone(batch);
  }

  getBatchRecallReport(batchNo: string): {
    batchNo: string;
    remainingBatches: BatchRecord[];
    affectedSales: Sale[];
    totalAffectedQtyScaled: number;
  } {
    const cleanBatch = batchNo.trim().toUpperCase();
    const remainingBatches = clone(
      this.state.batches.filter((b) => b.batchNo === cleanBatch && b.quantityScaled > 0)
    );
    const affectedSales = this.traceBatchSales(cleanBatch);
    const totalAffectedQtyScaled = affectedSales
      .flatMap((s) => s.items)
      .flatMap((i) => i.batchAllocations ?? [])
      .filter((a) => a.batchNo === cleanBatch)
      .reduce((acc, a) => acc + a.quantityScaled, 0);
    return {
      batchNo: cleanBatch,
      remainingBatches,
      affectedSales,
      totalAffectedQtyScaled,
    };
  }

  getBatches(productId?: string, warehouseId?: string): BatchRecord[] {
    return clone(
      this.state.batches.filter(
        (b) =>
          (!productId || b.productId === productId) &&
          (!warehouseId || b.warehouseId === warehouseId)
      )
    );
  }

  getExpiringBatches(asOfDate: string, withinDays: number = 30): (BatchRecord & { isExpired: boolean })[] {
    const asOfMs = new Date(`${asOfDate}T00:00:00Z`).getTime();
    const horizonMs = asOfMs + withinDays * 86400000;
    return this.state.batches
      .filter((b) => {
        if (b.quantityScaled <= 0 || !b.expiryDate) return false;
        const expMs = new Date(`${b.expiryDate}T00:00:00Z`).getTime();
        return expMs <= horizonMs;
      })
      .map((b) => ({
        ...clone(b),
        isExpired: (b.expiryDate ?? '9999-12-31') < asOfDate,
      }))
      .sort((a, b) => (a.expiryDate ?? '').localeCompare(b.expiryDate ?? ''));
  }

  traceBatchSales(batchNo: string): Sale[] {
    const target = batchNo.trim().toUpperCase();
    return clone(
      this.state.sales.filter((s) =>
        s.items.some((i) => i.batchAllocations?.some((a) => a.batchNo === target))
      )
    );
  }

  findSerial(serialNo: string): SerialNumberRecord | null {
    const found = this.state.serialNumbers.find((s) => s.serialNo === serialNo.trim());
    return found ? clone(found) : null;
  }

  listSerials(productId?: string, status?: SerialNumberRecord['status']): SerialNumberRecord[] {
    return clone(
      this.state.serialNumbers.filter(
        (s) =>
          (!productId || s.productId === productId) &&
          (!status || s.status === status)
      )
    );
  }

  receiveOpeningStock(params: {
    actorId: string;
    productId: string;
    warehouseId: string;
    quantityScaled: number;
    unitCost: MinorUnits;
    batchNo?: string;
    expiryDate?: string;
    serialNumbers?: readonly string[];
  }): StockMovement {
    return this.runInTransaction(() => {
      const actor = this.requireUser(params.actorId);
      assertPermission(actor, 'inventory.adjust');
      assertSafePositiveInt(params.quantityScaled, 'quantityScaled');
      const business = this.requireBusiness();
      const product = this.state.products.find((p) => p.id === params.productId);
      if (!product) throw new Error(`Product not found: ${params.productId}`);

      if (product.trackingType === 'batch_expiry') {
        if (!params.batchNo) {
          throw new Error(`Batch number is required for batch-tracked product "${product.name}".`);
        }
        if (business.mode === 'pharmacy' && !params.expiryDate) {
          throw new Error(
            `Expiry date is mandatory in pharmacy mode for batch-tracked product "${product.name}".`
          );
        }
        this.upsertBatchStock({
          productId: product.id,
          warehouseId: params.warehouseId,
          batchNo: params.batchNo,
          expiryDate: params.expiryDate,
          quantityDeltaScaled: params.quantityScaled,
          unitCost: params.unitCost,
        });
      }
      this.registerSerialNumbers({
        productId: product.id,
        warehouseId: params.warehouseId,
        quantityScaled: params.quantityScaled,
        serialNumbers: params.serialNumbers,
      });

      const movement = this.applyStockMovement({
        productId: params.productId,
        warehouseId: params.warehouseId,
        movementType: 'opening_stock',
        quantityDeltaScaled: params.quantityScaled,
        unitCost: params.unitCost,
        referenceType: 'opening_stock',
        referenceId: generateUuid(),
        createdBy: actor.id,
        batchNo: params.batchNo,
        expiryDate: params.expiryDate,
        recalculateWeightedAverage: true,
      });

      const totalValue = minor(
        Math.round((Number(BigInt(params.quantityScaled) * BigInt(params.unitCost)) / 1000))
      );
      if (totalValue > 0) {
        this.postJournal({
          sourceType: 'opening_stock',
          sourceId: movement.id,
          description: `Opening stock receipt`,
          createdBy: actor.id,
          lines: [
            { accountCode: '1200', debit: totalValue, credit: minor(0), currency: business.currency },
            { accountCode: '3000', debit: minor(0), credit: totalValue, currency: business.currency },
          ],
        });
      }
      return movement;
    });
  }

  getStockBalance(productId: string, warehouseId: string): number {
    return (
      this.state.stockBalances.find(
        (b) => b.productId === productId && b.warehouseId === warehouseId
      )?.quantityScaled ?? 0
    );
  }

  getStockMovements(productId?: string, warehouseId?: string): StockMovement[] {
    return clone(
      this.state.stockMovements.filter(
        (m) =>
          (!productId || m.productId === productId) &&
          (!warehouseId || m.warehouseId === warehouseId)
      )
    );
  }

  // ---------------------------------------------------------------------------
  // M3.6: Warehouses, Stock Adjustments, Stock Counts & Stock Transfers
  // ---------------------------------------------------------------------------

  createWarehouse(params: { actorId: string; branchId: string; name: string }): Warehouse {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'inventory.manage');
    const branch = this.state.branches.find((b) => b.id === params.branchId);
    if (!branch) throw new Error(`Branch not found: ${params.branchId}`);
    const name = assertNonEmpty(params.name, 'warehouse.name');
    if (this.state.warehouses.some((w) => w.branchId === branch.id && w.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(`Warehouse "${name}" already exists in this branch.`);
    }
    const warehouse: Warehouse = {
      id: generateUuid(),
      branchId: branch.id,
      name,
      isDefault: false,
    };
    this.state.warehouses.push(warehouse);
    this.recordAuditAndSync(actor.id, 'warehouse.created', 'warehouse', warehouse.id, { name });
    return warehouse;
  }

  adjustStock(params: {
    actorId: string;
    productId: string;
    warehouseId: string;
    quantityDeltaScaled: number;
    reason: string;
    unitCostOverride?: MinorUnits;
    approvalId?: string;
  }): StockMovement {
    return this.runInTransaction(() => {
      const actor = this.requireUser(params.actorId);
      this.authorizeActionWithApproval(actor, 'inventory.adjust', params.approvalId);
      const business = this.requireBusiness();
      const warehouse = this.state.warehouses.find((w) => w.id === params.warehouseId);
      if (!warehouse) throw new Error(`Warehouse not found: ${params.warehouseId}`);
      if (!Number.isSafeInteger(params.quantityDeltaScaled) || params.quantityDeltaScaled === 0) {
        throw new Error('quantityDeltaScaled must be a non-zero safe integer.');
      }
      const reason = assertNonEmpty(params.reason, 'adjustment.reason');
      const bal = this.getOrCreateBalance(params.productId, params.warehouseId);
      const unitCost = params.unitCostOverride ?? bal.avgUnitCost;
      assertSafeNonNegativeInt(unitCost, 'unitCost');

      const isIncrease = params.quantityDeltaScaled > 0;
      const movement = this.applyStockMovement({
        productId: params.productId,
        warehouseId: params.warehouseId,
        movementType: isIncrease ? 'adjustment_in' : 'adjustment_out',
        quantityDeltaScaled: params.quantityDeltaScaled,
        unitCost,
        referenceType: 'stock_adjustment',
        referenceId: generateUuid(),
        notes: reason,
        createdBy: actor.id,
        recalculateWeightedAverage: isIncrease && params.unitCostOverride !== undefined,
      });

      const absQty = Math.abs(params.quantityDeltaScaled);
      const value = minor(Number((BigInt(absQty) * BigInt(unitCost) + 500n) / 1000n));
      if (value > 0 && movement.quantityScaled !== 0) {
        this.postJournal({
          sourceType: 'stock_adjustment',
          sourceId: movement.id,
          description: `Stock adjustment (${isIncrease ? 'in' : 'out'}): ${reason}`,
          createdBy: actor.id,
          lines: isIncrease
            ? [
                { accountCode: '1200', debit: value, credit: minor(0), currency: business.currency },
                { accountCode: '6300', debit: minor(0), credit: value, currency: business.currency },
              ]
            : [
                { accountCode: '6300', debit: value, credit: minor(0), currency: business.currency },
                { accountCode: '1200', debit: minor(0), credit: value, currency: business.currency },
              ],
        });
      }

      this.recordAuditAndSync(actor.id, 'stock.adjusted', 'stock_movement', movement.id, {
        productId: params.productId,
        warehouseId: params.warehouseId,
        quantityDeltaScaled: params.quantityDeltaScaled,
        reason,
      });
      return movement;
    });
  }

  createStockCount(params: {
    actorId: string;
    warehouseId: string;
    productIds?: readonly string[];
    notes?: string;
  }): StockCount {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'inventory.adjust');
    const warehouse = this.state.warehouses.find((w) => w.id === params.warehouseId);
    if (!warehouse) throw new Error(`Warehouse not found: ${params.warehouseId}`);

    const countId = generateUuid();
    const targetProducts = params.productIds
      ? params.productIds.map((pid) => {
          const p = this.state.products.find((prod) => prod.id === pid);
          if (!p) throw new Error(`Product not found: ${pid}`);
          return p;
        })
      : this.state.products.filter((p) => p.trackingType !== 'service' && p.isActive);

    const lines: StockCountLine[] = targetProducts.map((p) => {
      const expected = this.getStockBalance(p.id, warehouse.id);
      return {
        id: generateUuid(),
        stockCountId: countId,
        productId: p.id,
        expectedQtyScaled: expected,
        countedQtyScaled: expected,
        varianceQtyScaled: 0,
      };
    });

    const count: StockCount = {
      id: countId,
      warehouseId: warehouse.id,
      status: 'draft',
      lines,
      notes: params.notes,
      createdBy: actor.id,
      countedAt: nowIso(),
    };
    this.state.stockCounts.push(count);
    return clone(count);
  }

  recordStockCountLines(params: {
    actorId: string;
    stockCountId: string;
    counts: readonly { productId: string; countedQtyScaled: number }[];
  }): StockCount {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'inventory.adjust');
    const count = this.state.stockCounts.find((c) => c.id === params.stockCountId);
    if (!count) throw new Error(`Stock count not found: ${params.stockCountId}`);
    if (count.status === 'posted' || count.status === 'cancelled') {
      throw new Error(`Cannot edit stock count in status "${count.status}".`);
    }
    for (const item of params.counts) {
      assertSafeNonNegativeInt(item.countedQtyScaled, 'countedQtyScaled');
      const existing = count.lines.find((l) => l.productId === item.productId);
      if (!existing) {
        const expected = this.getStockBalance(item.productId, count.warehouseId);
        count.lines.push({
          id: generateUuid(),
          stockCountId: count.id,
          productId: item.productId,
          expectedQtyScaled: expected,
          countedQtyScaled: item.countedQtyScaled,
          varianceQtyScaled: item.countedQtyScaled - expected,
        });
      } else {
        existing.countedQtyScaled = item.countedQtyScaled;
        existing.varianceQtyScaled = item.countedQtyScaled - existing.expectedQtyScaled;
      }
    }
    count.status = 'counted';
    count.countedAt = nowIso();
    return clone(count);
  }

  postStockCount(actorId: string, stockCountId: string): StockCount {
    return this.runInTransaction(() => {
      const actor = this.requireUser(actorId);
      assertPermission(actor, 'inventory.adjust');
      const business = this.requireBusiness();
      const count = this.state.stockCounts.find((c) => c.id === stockCountId);
      if (!count) throw new Error(`Stock count not found: ${stockCountId}`);
      if (count.status !== 'counted') {
        throw new Error(`Stock count must be in "counted" status before posting (current: ${count.status}).`);
      }

      let netVarianceValue = 0n;
      for (const line of count.lines) {
        if (line.varianceQtyScaled === 0) continue;
        const bal = this.getOrCreateBalance(line.productId, count.warehouseId);
        const unitCost = bal.avgUnitCost;
        this.applyStockMovement({
          productId: line.productId,
          warehouseId: count.warehouseId,
          movementType: 'count_variance',
          quantityDeltaScaled: line.varianceQtyScaled,
          unitCost,
          referenceType: 'stock_count',
          referenceId: count.id,
          notes: `Stock count variance (${line.expectedQtyScaled / 1000} -> ${line.countedQtyScaled / 1000})`,
          createdBy: actor.id,
        });
        netVarianceValue += (BigInt(line.varianceQtyScaled) * BigInt(unitCost)) / 1000n;
      }

      const absValue = minor(Number(netVarianceValue < 0n ? -netVarianceValue : netVarianceValue));
      if (absValue > 0) {
        const isGain = netVarianceValue > 0n;
        this.postJournal({
          sourceType: 'stock_count',
          sourceId: count.id,
          description: `Stock count variance adjustment (${isGain ? 'overage' : 'shortage'})`,
          createdBy: actor.id,
          lines: isGain
            ? [
                { accountCode: '1200', debit: absValue, credit: minor(0), currency: business.currency },
                { accountCode: '6300', debit: minor(0), credit: absValue, currency: business.currency },
              ]
            : [
                { accountCode: '6300', debit: absValue, credit: minor(0), currency: business.currency },
                { accountCode: '1200', debit: minor(0), credit: absValue, currency: business.currency },
              ],
        });
      }

      count.status = 'posted';
      count.postedAt = nowIso();
      this.recordAuditAndSync(actor.id, 'stock_count.posted', 'stock_count', count.id, {
        warehouseId: count.warehouseId,
        varianceLines: count.lines.filter((l) => l.varianceQtyScaled !== 0).length,
      });
      return clone(count);
    });
  }

  cancelStockCount(actorId: string, stockCountId: string): StockCount {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'inventory.adjust');
    const count = this.state.stockCounts.find((c) => c.id === stockCountId);
    if (!count) throw new Error(`Stock count not found: ${stockCountId}`);
    if (count.status === 'posted') {
      throw new Error('Cannot cancel an already posted stock count.');
    }
    count.status = 'cancelled';
    return clone(count);
  }

  transferStock(params: {
    actorId: string;
    fromWarehouseId: string;
    toWarehouseId: string;
    lines: readonly { productId: string; quantityScaled: number }[];
    notes?: string;
  }): StockTransfer {
    return this.runInTransaction(() => {
      const actor = this.requireUser(params.actorId);
      assertPermission(actor, 'inventory.transfer');
      if (params.fromWarehouseId === params.toWarehouseId) {
        throw new Error('Source and destination warehouses must be different.');
      }
      const fromWh = this.state.warehouses.find((w) => w.id === params.fromWarehouseId);
      const toWh = this.state.warehouses.find((w) => w.id === params.toWarehouseId);
      if (!fromWh) throw new Error(`Source warehouse not found: ${params.fromWarehouseId}`);
      if (!toWh) throw new Error(`Destination warehouse not found: ${params.toWarehouseId}`);
      if (params.lines.length === 0) {
        throw new Error('Stock transfer must contain at least one line.');
      }

      const transferId = generateUuid();
      const transferNo = formatDocumentNumber('TRF', this.state.stockTransfers.length + 1);
      const transferLines: StockTransferLine[] = [];

      for (const line of params.lines) {
        assertSafePositiveInt(line.quantityScaled, 'quantityScaled');
        const sourceBal = this.getOrCreateBalance(line.productId, fromWh.id);
        const transferUnitCost = sourceBal.avgUnitCost;

        this.applyStockMovement({
          productId: line.productId,
          warehouseId: fromWh.id,
          movementType: 'transfer_out',
          quantityDeltaScaled: -line.quantityScaled,
          unitCost: transferUnitCost,
          referenceType: 'stock_transfer',
          referenceId: transferId,
          notes: params.notes ?? `Transfer to ${toWh.name}`,
          createdBy: actor.id,
        });

        this.applyStockMovement({
          productId: line.productId,
          warehouseId: toWh.id,
          movementType: 'transfer_in',
          quantityDeltaScaled: line.quantityScaled,
          unitCost: transferUnitCost,
          referenceType: 'stock_transfer',
          referenceId: transferId,
          notes: params.notes ?? `Transfer from ${fromWh.name}`,
          createdBy: actor.id,
          recalculateWeightedAverage: true,
        });

        transferLines.push({
          id: generateUuid(),
          stockTransferId: transferId,
          productId: line.productId,
          quantityScaled: line.quantityScaled,
          unitCost: transferUnitCost,
        });
      }

      const transfer: StockTransfer = {
        id: transferId,
        transferNo,
        fromWarehouseId: fromWh.id,
        toWarehouseId: toWh.id,
        status: 'completed',
        lines: transferLines,
        notes: params.notes,
        createdBy: actor.id,
        createdAt: nowIso(),
      };
      this.state.stockTransfers.push(transfer);
      this.recordAuditAndSync(actor.id, 'stock.transferred', 'stock_transfer', transfer.id, {
        transferNo,
        fromWarehouseId: fromWh.id,
        toWarehouseId: toWh.id,
      });
      return clone(transfer);
    });
  }

  // ---------------------------------------------------------------------------
  // M9: Customers & Suppliers (M8)
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // M9.1: Customers, Groups, Addresses & Credit Limits (M8 Suppliers below)
  // ---------------------------------------------------------------------------

  createCustomerGroup(params: {
    actorId: string;
    name: string;
    discountBps?: number;
  }): CustomerGroup {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'customers.manage');
    const business = this.requireBusiness();
    const name = assertNonEmpty(params.name, 'customerGroup.name');
    if (this.state.customerGroups.some((g) => g.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(`Customer group "${name}" already exists.`);
    }
    const discountBps = params.discountBps ?? 0;
    assertSafeNonNegativeInt(discountBps, 'customerGroup.discountBps');
    if (discountBps > 10000) {
      throw new RangeError('Customer group discountBps cannot exceed 10000 (100%).');
    }
    const group: CustomerGroup = {
      id: generateUuid(),
      businessId: business.id,
      name,
      discountBps,
      createdAt: nowIso(),
    };
    this.state.customerGroups.push(group);
    return clone(group);
  }

  listCustomerGroups(): CustomerGroup[] {
    return clone(this.state.customerGroups);
  }

  createCustomer(params: {
    name: string;
    phone?: string;
    email?: string;
    groupId?: string;
    creditLimit?: MinorUnits;
  }): Customer {
    const business = this.requireBusiness();
    const phone = params.phone?.trim() || undefined;
    if (phone && this.state.customers.some((c) => c.phone === phone)) {
      throw new Error(`Customer with phone "${phone}" already exists.`);
    }
    if (params.groupId && !this.state.customerGroups.some((g) => g.id === params.groupId)) {
      throw new Error(`Customer group not found: ${params.groupId}`);
    }
    const creditLimit = params.creditLimit ?? minor(0);
    assertSafeNonNegativeInt(creditLimit, 'customer.creditLimit');

    const customer: Customer = {
      id: generateUuid(),
      businessId: business.id,
      name: assertNonEmpty(params.name, 'customer.name'),
      phone,
      email: params.email?.trim() || undefined,
      groupId: params.groupId,
      addresses: [],
      creditLimit,
      loyaltyPoints: 0,
      createdAt: nowIso(),
    };
    this.state.customers.push(customer);
    return customer;
  }

  updateCustomer(params: {
    actorId: string;
    customerId: string;
    name?: string;
    phone?: string;
    email?: string;
    groupId?: string;
    creditLimit?: MinorUnits;
  }): Customer {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'customers.manage');
    const customer = this.state.customers.find((c) => c.id === params.customerId);
    if (!customer) throw new Error(`Customer not found: ${params.customerId}`);

    if (params.name !== undefined) {
      customer.name = assertNonEmpty(params.name, 'customer.name');
    }
    if (params.phone !== undefined) {
      const nextPhone = params.phone.trim() || undefined;
      if (
        nextPhone &&
        this.state.customers.some((c) => c.id !== customer.id && c.phone === nextPhone)
      ) {
        throw new Error(`Customer with phone "${nextPhone}" already exists.`);
      }
      customer.phone = nextPhone;
    }
    if (params.email !== undefined) {
      customer.email = params.email.trim() || undefined;
    }
    if (params.groupId !== undefined) {
      if (params.groupId && !this.state.customerGroups.some((g) => g.id === params.groupId)) {
        throw new Error(`Customer group not found: ${params.groupId}`);
      }
      customer.groupId = params.groupId || undefined;
    }
    if (params.creditLimit !== undefined) {
      assertSafeNonNegativeInt(params.creditLimit, 'customer.creditLimit');
      customer.creditLimit = params.creditLimit;
    }
    this.recordAuditAndSync(actor.id, 'customer.updated', 'customer', customer.id, {
      name: customer.name,
      groupId: customer.groupId,
      creditLimit: customer.creditLimit,
    });
    return clone(customer);
  }

  addCustomerAddress(params: {
    actorId: string;
    customerId: string;
    label: string;
    addressLine: string;
    isDefault?: boolean;
  }): CustomerAddress {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'customers.manage');
    const customer = this.state.customers.find((c) => c.id === params.customerId);
    if (!customer) throw new Error(`Customer not found: ${params.customerId}`);
    if (!customer.addresses) customer.addresses = [];
    if (params.isDefault) {
      for (const a of customer.addresses) a.isDefault = false;
    }
    const address: CustomerAddress = {
      id: generateUuid(),
      customerId: customer.id,
      label: assertNonEmpty(params.label, 'address.label'),
      addressLine: assertNonEmpty(params.addressLine, 'address.addressLine'),
      isDefault: Boolean(params.isDefault || customer.addresses.length === 0),
    };
    customer.addresses.push(address);
    return clone(address);
  }

  listCustomers(): Customer[] {
    return clone(this.state.customers);
  }

  searchCustomers(query: string): Customer[] {
    const q = query.trim().toLowerCase();
    if (!q) return this.listCustomers();
    return clone(
      this.state.customers.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (c.phone?.toLowerCase().includes(q) ?? false) ||
          (c.email?.toLowerCase().includes(q) ?? false)
      )
    );
  }

  createSupplier(params: {
    name: string;
    phone?: string;
    email?: string;
    paymentTermsDays?: number;
  }): Supplier {
    const business = this.requireBusiness();
    const supplier: Supplier = {
      id: generateUuid(),
      businessId: business.id,
      name: assertNonEmpty(params.name, 'supplier.name'),
      phone: params.phone,
      email: params.email,
      paymentTermsDays: params.paymentTermsDays ?? 0,
      createdAt: nowIso(),
    };
    this.state.suppliers.push(supplier);
    return supplier;
  }

  // ---------------------------------------------------------------------------
  // M9.2: Loyalty Program, Accrual, Redemption & Immutable Points Ledger
  // ---------------------------------------------------------------------------

  configureLoyaltyProgram(params: {
    actorId: string;
    name: string;
    earnMinorPerPoint: MinorUnits;
    redeemMinorPerPoint: MinorUnits;
    minRedeemPoints?: number;
    isActive?: boolean;
  }): LoyaltyProgram {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'settings.manage');
    const business = this.requireBusiness();
    assertSafePositiveInt(params.earnMinorPerPoint, 'loyalty.earnMinorPerPoint');
    assertSafePositiveInt(params.redeemMinorPerPoint, 'loyalty.redeemMinorPerPoint');
    const minRedeemPoints = params.minRedeemPoints ?? 0;
    assertSafeNonNegativeInt(minRedeemPoints, 'loyalty.minRedeemPoints');

    const program: LoyaltyProgram = {
      id: this.state.loyaltyProgram?.id ?? generateUuid(),
      businessId: business.id,
      name: assertNonEmpty(params.name, 'loyalty.name'),
      earnMinorPerPoint: params.earnMinorPerPoint,
      redeemMinorPerPoint: params.redeemMinorPerPoint,
      minRedeemPoints,
      isActive: params.isActive ?? true,
      updatedAt: nowIso(),
    };
    this.state.loyaltyProgram = program;
    this.recordAuditAndSync(actor.id, 'loyalty.configured', 'loyalty_program', program.id, {
      name: program.name,
      earnMinorPerPoint: program.earnMinorPerPoint,
      redeemMinorPerPoint: program.redeemMinorPerPoint,
      minRedeemPoints: program.minRedeemPoints,
      isActive: program.isActive,
    });
    return clone(program);
  }

  getLoyaltyProgram(): LoyaltyProgram | null {
    return this.state.loyaltyProgram ? clone(this.state.loyaltyProgram) : null;
  }

  getLoyaltyHistory(customerId: string): LoyaltyTransaction[] {
    return clone(this.state.loyaltyTransactions.filter((t) => t.customerId === customerId));
  }

  private accrueSaleLoyaltyPoints(
    customerId: string,
    saleId: string,
    grandTotal: MinorUnits,
    createdBy: string
  ): number {
    const customer = this.state.customers.find((c) => c.id === customerId);
    if (!customer) return 0;
    const program = this.state.loyaltyProgram;
    if (program && !program.isActive) return 0;

    const earnMinorPerPoint = program?.earnMinorPerPoint ?? minor(10000); // default: 1 pt per LKR 100
    const points = Math.floor(grandTotal / earnMinorPerPoint);
    if (points <= 0) return 0;

    customer.loyaltyPoints += points;
    this.state.loyaltyTransactions.push({
      id: generateUuid(),
      customerId: customer.id,
      type: 'earn',
      pointsDelta: points,
      monetaryValue: grandTotal,
      referenceType: 'sale',
      referenceId: saleId,
      memo: `Points earned on sale`,
      createdBy,
      createdAt: nowIso(),
    });
    return points;
  }

  adjustLoyaltyPoints(params: {
    actorId: string;
    customerId: string;
    pointsDelta: number;
    reason: string;
  }): LoyaltyTransaction {
    return this.runInTransaction(() => {
      const actor = this.requireUser(params.actorId);
      assertPermission(actor, 'customers.manage');
      const customer = this.state.customers.find((c) => c.id === params.customerId);
      if (!customer) throw new Error(`Customer not found: ${params.customerId}`);
      if (!Number.isSafeInteger(params.pointsDelta) || params.pointsDelta === 0) {
        throw new Error('pointsDelta must be a non-zero safe integer.');
      }
      const next = customer.loyaltyPoints + params.pointsDelta;
      if (next < 0) {
        throw new Error(
          `Cannot adjust points below zero (current: ${customer.loyaltyPoints}, delta: ${params.pointsDelta}).`
        );
      }
      const reason = assertNonEmpty(params.reason, 'loyalty.reason');
      customer.loyaltyPoints = next;
      const txn: LoyaltyTransaction = {
        id: generateUuid(),
        customerId: customer.id,
        type: 'adjust',
        pointsDelta: params.pointsDelta,
        referenceType: 'adjustment',
        referenceId: generateUuid(),
        memo: reason,
        createdBy: actor.id,
        createdAt: nowIso(),
      };
      this.state.loyaltyTransactions.push(txn);
      this.recordAuditAndSync(actor.id, 'loyalty.adjusted', 'customer', customer.id, {
        pointsDelta: params.pointsDelta,
        newBalance: next,
        reason,
      });
      return clone(txn);
    });
  }

  redeemLoyaltyPoints(params: {
    actorId: string;
    customerId: string;
    points: number;
    referenceId?: string;
    memo?: string;
  }): {
    pointsRedeemed: number;
    discountValue: MinorUnits;
    newBalance: number;
    transaction: LoyaltyTransaction;
  } {
    return this.runInTransaction(() => {
      const actor = this.requireUser(params.actorId);
      assertPermission(actor, 'sales.create');
      const customer = this.state.customers.find((c) => c.id === params.customerId);
      if (!customer) throw new Error(`Customer not found: ${params.customerId}`);
      const program = this.state.loyaltyProgram;
      if (!program || !program.isActive) {
        throw new Error('No active loyalty program configured.');
      }
      assertSafePositiveInt(params.points, 'loyalty.points');
      if (params.points < program.minRedeemPoints) {
        throw new Error(
          `Minimum redemption is ${program.minRedeemPoints} points (requested: ${params.points}).`
        );
      }
      if (params.points > customer.loyaltyPoints) {
        throw new Error(
          `Insufficient loyalty points (available: ${customer.loyaltyPoints}, requested: ${params.points}).`
        );
      }

      const discountValue = minor(Number(BigInt(params.points) * BigInt(program.redeemMinorPerPoint)));
      customer.loyaltyPoints -= params.points;
      const txn: LoyaltyTransaction = {
        id: generateUuid(),
        customerId: customer.id,
        type: 'redeem',
        pointsDelta: -params.points,
        monetaryValue: discountValue,
        referenceType: 'redemption',
        referenceId: params.referenceId ?? generateUuid(),
        memo: params.memo ?? `Redeemed ${params.points} points`,
        createdBy: actor.id,
        createdAt: nowIso(),
      };
      this.state.loyaltyTransactions.push(txn);
      this.recordAuditAndSync(actor.id, 'loyalty.redeemed', 'customer', customer.id, {
        pointsRedeemed: params.points,
        discountValue,
        newBalance: customer.loyaltyPoints,
      });
      return {
        pointsRedeemed: params.points,
        discountValue,
        newBalance: customer.loyaltyPoints,
        transaction: clone(txn),
      };
    });
  }

  // ---------------------------------------------------------------------------
  // M9.3: Gift Cards (Issuance, Balance Check, Redemption & GL 2200 Liability)
  // ---------------------------------------------------------------------------

  issueGiftCard(params: {
    actorId: string;
    code: string;
    amount: MinorUnits;
    paymentMethod: PaymentMethodType;
    customerId?: string;
    expiresAt?: string;
  }): GiftCard {
    return this.runInTransaction(() => {
      const business = this.requireBusiness();
      const actor = this.requireUser(params.actorId);
      assertPermission(actor, 'sales.create');
      const code = assertNonEmpty(params.code, 'giftCard.code').toUpperCase();
      if (this.state.giftCards.some((g) => g.code === code)) {
        throw new Error(`Gift card code "${code}" already exists.`);
      }
      assertSafePositiveInt(params.amount, 'giftCard.amount');
      if (params.customerId && !this.state.customers.some((c) => c.id === params.customerId)) {
        throw new Error(`Customer not found: ${params.customerId}`);
      }

      const ts = nowIso();
      const card: GiftCard = {
        id: generateUuid(),
        businessId: business.id,
        code,
        initialAmount: params.amount,
        balance: params.amount,
        currency: business.currency,
        customerId: params.customerId,
        expiresAt: params.expiresAt?.slice(0, 10),
        status: 'active',
        issuedBy: actor.id,
        issuedAt: ts,
      };
      this.state.giftCards.push(card);
      this.state.giftCardTransactions.push({
        id: generateUuid(),
        giftCardId: card.id,
        type: 'issue',
        amountDelta: params.amount,
        referenceType: 'gift_card_issue',
        referenceId: card.id,
        createdBy: actor.id,
        createdAt: ts,
      });

      // Deferred revenue: DR Cash/Bank, CR 2200 Gift Card Liability
      const debitAccount = params.paymentMethod === 'cash' ? '1000' : '1020';
      this.postJournal({
        sourceType: 'gift_card_issue',
        sourceId: card.id,
        description: `Issued gift card ${code}`,
        createdBy: actor.id,
        lines: [
          { accountCode: debitAccount, debit: params.amount, credit: minor(0), currency: business.currency },
          { accountCode: '2200', debit: minor(0), credit: params.amount, currency: business.currency },
        ],
      });

      this.recordAuditAndSync(actor.id, 'gift_card.issued', 'gift_card', card.id, {
        code,
        amount: params.amount,
      });
      return clone(card);
    });
  }

  getGiftCard(code: string): GiftCard | null {
    const clean = code.trim().toUpperCase();
    const card = this.state.giftCards.find((g) => g.code === clean);
    return card ? clone(card) : null;
  }

  listGiftCards(): GiftCard[] {
    return clone(this.state.giftCards);
  }

  getGiftCardHistory(code: string): GiftCardTransaction[] {
    const card = this.getGiftCard(code);
    if (!card) throw new Error(`Gift card not found: ${code}`);
    return clone(this.state.giftCardTransactions.filter((t) => t.giftCardId === card.id));
  }

  // ---------------------------------------------------------------------------
  // M9.4: Promotions & Coupons Engine
  // ---------------------------------------------------------------------------

  createPromotion(params: {
    actorId: string;
    name: string;
    discountType: 'fixed' | 'bps';
    discountValue: number;
    minSubtotal?: MinorUnits;
    startsAt?: string;
    endsAt?: string;
    isActive?: boolean;
  }): Promotion {
    const actor = this.requireUser(params.actorId);
    if (
      !actor.permissions.includes('settings.manage') &&
      !actor.permissions.includes('sales.discount')
    ) {
      assertPermission(actor, 'settings.manage');
    }
    const business = this.requireBusiness();
    assertSafePositiveInt(params.discountValue, 'promotion.discountValue');
    if (params.discountType === 'bps' && params.discountValue > 10000) {
      throw new RangeError('Percentage promotion discountValue cannot exceed 10000 bps (100%).');
    }
    const minSubtotal = params.minSubtotal ?? minor(0);
    assertSafeNonNegativeInt(minSubtotal, 'promotion.minSubtotal');
    if (params.startsAt && params.endsAt && params.endsAt < params.startsAt) {
      throw new Error('Promotion endsAt cannot be earlier than startsAt.');
    }

    const promo: Promotion = {
      id: generateUuid(),
      businessId: business.id,
      name: assertNonEmpty(params.name, 'promotion.name'),
      discountType: params.discountType,
      discountValue: params.discountValue,
      minSubtotal,
      startsAt: params.startsAt,
      endsAt: params.endsAt,
      isActive: params.isActive ?? true,
      createdAt: nowIso(),
    };
    this.state.promotions.push(promo);
    this.recordAuditAndSync(actor.id, 'promotion.created', 'promotion', promo.id, {
      name: promo.name,
      discountType: promo.discountType,
      discountValue: promo.discountValue,
    });
    return clone(promo);
  }

  createCoupon(params: {
    actorId: string;
    promotionId: string;
    code: string;
    maxRedemptions?: number;
  }): Coupon {
    const actor = this.requireUser(params.actorId);
    if (
      !actor.permissions.includes('settings.manage') &&
      !actor.permissions.includes('sales.discount')
    ) {
      assertPermission(actor, 'settings.manage');
    }
    const promo = this.state.promotions.find((p) => p.id === params.promotionId);
    if (!promo) throw new Error(`Promotion not found: ${params.promotionId}`);
    const code = assertNonEmpty(params.code, 'coupon.code').toUpperCase();
    if (this.state.coupons.some((c) => c.code === code)) {
      throw new Error(`Coupon code "${code}" already exists.`);
    }
    if (params.maxRedemptions !== undefined) {
      assertSafePositiveInt(params.maxRedemptions, 'coupon.maxRedemptions');
    }
    const coupon: Coupon = {
      id: generateUuid(),
      promotionId: promo.id,
      code,
      maxRedemptions: params.maxRedemptions,
      redemptionCount: 0,
      isActive: true,
      createdAt: nowIso(),
    };
    this.state.coupons.push(coupon);
    return clone(coupon);
  }

  evaluateCoupon(
    code: string,
    subtotal: MinorUnits,
    asOfIso: string = nowIso()
  ): CouponEvaluationResult {
    const clean = code.trim().toUpperCase();
    const coupon = this.state.coupons.find((c) => c.code === clean);
    if (!coupon) return { valid: false, reason: `Coupon "${clean}" not found.` };
    if (!coupon.isActive) return { valid: false, reason: `Coupon "${clean}" is inactive.` };
    if (coupon.maxRedemptions !== undefined && coupon.redemptionCount >= coupon.maxRedemptions) {
      return { valid: false, reason: `Coupon "${clean}" redemption limit reached.` };
    }
    const promo = this.state.promotions.find((p) => p.id === coupon.promotionId);
    if (!promo || !promo.isActive) {
      return { valid: false, reason: `Promotion for coupon "${clean}" is inactive.` };
    }
    if (promo.startsAt && asOfIso < promo.startsAt) {
      return { valid: false, reason: `Promotion for coupon "${clean}" has not started yet.` };
    }
    if (promo.endsAt && asOfIso > promo.endsAt) {
      return { valid: false, reason: `Promotion for coupon "${clean}" has expired.` };
    }
    if (subtotal < promo.minSubtotal) {
      return {
        valid: false,
        reason: `Minimum subtotal (${promo.minSubtotal}) not met for coupon "${clean}".`,
      };
    }
    return {
      valid: true,
      promotionId: promo.id,
      couponId: coupon.id,
      discountType: promo.discountType,
      discountValue: promo.discountValue,
    };
  }

  listPromotions(): Promotion[] {
    return clone(this.state.promotions);
  }

  listCoupons(promotionId?: string): Coupon[] {
    return clone(
      this.state.coupons.filter((c) => !promotionId || c.promotionId === promotionId)
    );
  }

  listPromotionRedemptions(promotionId?: string): PromotionRedemption[] {
    return clone(
      this.state.promotionRedemptions.filter(
        (r) => !promotionId || r.promotionId === promotionId
      )
    );
  }

  // ---------------------------------------------------------------------------
  // M8.2: Purchase Orders Lifecycle
  // ---------------------------------------------------------------------------

  createPurchaseOrder(params: {
    actorId: string;
    supplierId: string;
    lines: readonly { productId: string; orderedQtyScaled: number; unitCost: MinorUnits }[];
    notes?: string;
  }): PurchaseOrder {
    return this.runInTransaction(() => {
      const business = this.requireBusiness();
      const actor = this.requireUser(params.actorId);
      assertPermission(actor, 'purchasing.manage');
      const supplier = this.state.suppliers.find((s) => s.id === params.supplierId);
      if (!supplier) throw new Error(`Supplier not found: ${params.supplierId}`);
      if (params.lines.length === 0) {
        throw new Error('Purchase order must contain at least one line.');
      }

      const poId = generateUuid();
      const orderNo = formatDocumentNumber('PO', this.state.purchaseOrders.length + 1);
      const ts = nowIso();
      let totalAmount = minor(0);
      const seenProducts = new Set<string>();

      const lines: PurchaseOrderLine[] = params.lines.map((l) => {
        if (seenProducts.has(l.productId)) {
          throw new Error(`Duplicate product line in PO: ${l.productId}`);
        }
        seenProducts.add(l.productId);
        const product = this.state.products.find((p) => p.id === l.productId);
        if (!product) throw new Error(`Product not found: ${l.productId}`);
        assertSafePositiveInt(l.orderedQtyScaled, 'orderedQtyScaled');
        assertSafeNonNegativeInt(l.unitCost, 'unitCost');

        const lineTotal = minor(
          Number((BigInt(l.orderedQtyScaled) * BigInt(l.unitCost) + 500n) / 1000n)
        );
        totalAmount = addMoney(totalAmount, lineTotal);
        return {
          id: generateUuid(),
          purchaseOrderId: poId,
          productId: product.id,
          orderedQtyScaled: l.orderedQtyScaled,
          receivedQtyScaled: 0,
          unitCost: l.unitCost,
        };
      });

      const po: PurchaseOrder = {
        id: poId,
        businessId: business.id,
        supplierId: supplier.id,
        orderNo,
        status: 'draft',
        totalAmount,
        lines,
        notes: params.notes,
        createdBy: actor.id,
        createdAt: ts,
        updatedAt: ts,
      };
      this.state.purchaseOrders.push(po);
      this.recordAuditAndSync(actor.id, 'po.created', 'purchase_order', po.id, {
        orderNo,
        supplierId: supplier.id,
        totalAmount,
      });
      return clone(po);
    });
  }

  approvePurchaseOrder(actorId: string, purchaseOrderId: string): PurchaseOrder {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'purchasing.manage');
    const po = this.state.purchaseOrders.find((p) => p.id === purchaseOrderId);
    if (!po) throw new Error(`Purchase order not found: ${purchaseOrderId}`);
    if (po.status !== 'draft') {
      throw new Error(`Only draft POs can be approved (current: ${po.status}).`);
    }
    po.status = 'approved';
    po.approvedBy = actor.id;
    po.updatedAt = nowIso();
    this.recordAuditAndSync(actor.id, 'po.approved', 'purchase_order', po.id, {
      orderNo: po.orderNo,
    });
    return clone(po);
  }

  cancelPurchaseOrder(actorId: string, purchaseOrderId: string): PurchaseOrder {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'purchasing.manage');
    const po = this.state.purchaseOrders.find((p) => p.id === purchaseOrderId);
    if (!po) throw new Error(`Purchase order not found: ${purchaseOrderId}`);
    if (po.status === 'partially_received' || po.status === 'received') {
      throw new Error(`Cannot cancel PO ${po.orderNo} with status "${po.status}".`);
    }
    po.status = 'cancelled';
    po.updatedAt = nowIso();
    this.recordAuditAndSync(actor.id, 'po.cancelled', 'purchase_order', po.id, {
      orderNo: po.orderNo,
    });
    return clone(po);
  }

  listPurchaseOrders(supplierId?: string, status?: PurchaseOrderStatus): PurchaseOrder[] {
    return clone(
      this.state.purchaseOrders.filter(
        (p) =>
          (!supplierId || p.supplierId === supplierId) && (!status || p.status === status)
      )
    );
  }

  /** M8.3: Goods Received Note atomically updating stock, weighted-average cost & AP ledger. */
  receiveGoods(params: {
    actorId: string;
    supplierId: string;
    warehouseId: string;
    purchaseOrderId?: string;
    receivedAt?: string;
    lines: readonly {
      productId: string;
      quantityScaled: number;
      unitCost: MinorUnits;
      batchNo?: string;
      expiryDate?: string;
      serialNumbers?: readonly string[];
    }[];
  }): { grnNo: string; totalCost: MinorUnits; invoiceId?: string } {
    return this.runInTransaction(() => {
      const actor = this.requireUser(params.actorId);
      assertPermission(actor, 'purchasing.manage');
      const business = this.requireBusiness();
      const supplier = this.state.suppliers.find((s) => s.id === params.supplierId);
      if (!supplier) throw new Error(`Supplier not found: ${params.supplierId}`);
      if (params.lines.length === 0) throw new Error('GRN must contain at least one line.');

      const linkedPo = params.purchaseOrderId
        ? this.state.purchaseOrders.find((p) => p.id === params.purchaseOrderId)
        : undefined;
      if (params.purchaseOrderId && !linkedPo) {
        throw new Error(`Purchase order not found: ${params.purchaseOrderId}`);
      }
      if (linkedPo) {
        if (linkedPo.supplierId !== supplier.id) {
          throw new Error(`Purchase order ${linkedPo.orderNo} belongs to a different supplier.`);
        }
        if (linkedPo.status !== 'approved' && linkedPo.status !== 'partially_received') {
          throw new Error(
            `Purchase order ${linkedPo.orderNo} cannot receive goods in status "${linkedPo.status}".`
          );
        }
      }

      const grnId = generateUuid();
      const grnNo = formatDocumentNumber('GRN', this.state.stockMovements.length + 1);
      let totalCost = minor(0);

      for (const line of params.lines) {
        assertSafePositiveInt(line.quantityScaled, 'quantityScaled');
        assertSafeNonNegativeInt(line.unitCost, 'unitCost');
        const product = this.state.products.find((p) => p.id === line.productId);
        if (!product) throw new Error(`Product not found: ${line.productId}`);

        if (product.trackingType === 'batch_expiry') {
          if (!line.batchNo) {
            throw new Error(`Batch number is required for batch-tracked product "${product.name}".`);
          }
          if (business.mode === 'pharmacy' && !line.expiryDate) {
            throw new Error(
              `Expiry date is mandatory in pharmacy mode for batch-tracked product "${product.name}".`
            );
          }
          this.upsertBatchStock({
            productId: product.id,
            warehouseId: params.warehouseId,
            batchNo: line.batchNo,
            expiryDate: line.expiryDate,
            quantityDeltaScaled: line.quantityScaled,
            unitCost: line.unitCost,
          });
        }
        this.registerSerialNumbers({
          productId: product.id,
          warehouseId: params.warehouseId,
          quantityScaled: line.quantityScaled,
          serialNumbers: line.serialNumbers,
        });

        this.applyStockMovement({
          productId: line.productId,
          warehouseId: params.warehouseId,
          movementType: 'purchase_receipt',
          quantityDeltaScaled: line.quantityScaled,
          unitCost: line.unitCost,
          referenceType: 'grn',
          referenceId: grnId,
          batchNo: line.batchNo,
          expiryDate: line.expiryDate,
          createdBy: actor.id,
          recalculateWeightedAverage: true,
        });
        const lineValue = minor(
          Number((BigInt(line.quantityScaled) * BigInt(line.unitCost) + 500n) / 1000n)
        );
        totalCost = addMoney(totalCost, lineValue);

        if (linkedPo) {
          const poLine = linkedPo.lines.find((pl) => pl.productId === line.productId);
          if (!poLine) {
            throw new Error(`Product ${product.sku} is not listed on PO ${linkedPo.orderNo}.`);
          }
          const remainingPoQty = poLine.orderedQtyScaled - poLine.receivedQtyScaled;
          if (line.quantityScaled > remainingPoQty) {
            throw new Error(
              `Receiving ${line.quantityScaled / 1000} exceeds remaining ordered quantity (${remainingPoQty / 1000}) on PO ${linkedPo.orderNo}.`
            );
          }
          poLine.receivedQtyScaled += line.quantityScaled;
        }
      }

      if (linkedPo) {
        const allReceived = linkedPo.lines.every((pl) => pl.receivedQtyScaled >= pl.orderedQtyScaled);
        linkedPo.status = allReceived ? 'received' : 'partially_received';
        linkedPo.updatedAt = nowIso();
      }

      let invoiceId: string | undefined;
      if (totalCost > 0) {
        const ts = params.receivedAt ?? nowIso();
        const invoiceDate = ts.slice(0, 10);
        const dueDate = new Date(
          new Date(`${invoiceDate}T00:00:00Z`).getTime() + supplier.paymentTermsDays * 86400000
        )
          .toISOString()
          .slice(0, 10);

        invoiceId = generateUuid();
        this.state.supplierInvoices.push({
          id: invoiceId,
          businessId: business.id,
          supplierId: supplier.id,
          invoiceNo: grnNo,
          sourceType: 'grn',
          sourceId: grnId,
          totalAmount: totalCost,
          paidAmount: minor(0),
          status: 'open',
          invoiceDate,
          dueDate,
          notes: `Auto-generated from ${grnNo}`,
          createdBy: actor.id,
          createdAt: ts,
        });

        this.postJournal({
          sourceType: 'grn',
          sourceId: grnId,
          description: `Goods receipt ${grnNo} from ${supplier.name}`,
          createdBy: actor.id,
          postingDate: invoiceDate,
          lines: [
            { accountCode: '1200', debit: totalCost, credit: minor(0), currency: business.currency },
            { accountCode: '2000', debit: minor(0), credit: totalCost, currency: business.currency },
          ],
        });
      }
      this.recordAuditAndSync(actor.id, 'grn.received', 'grn', grnId, { grnNo, totalCost, invoiceId });
      return { grnNo, totalCost, invoiceId };
    });
  }

  // ---------------------------------------------------------------------------
  // M4: Persistent Cart, Held Orders, Atomic Checkout & Returns/Refunds
  // ---------------------------------------------------------------------------

  setActiveCart(lines: readonly CartLineInput[]): void {
    this.state.activeCart = clone([...lines]);
  }

  getActiveCart(): CartLineInput[] {
    return clone(this.state.activeCart);
  }

  holdOrder(params: {
    actorId: string;
    registerId: string;
    label: string;
    customerId?: string;
    lines: readonly CartLineInput[];
  }): HeldOrder {
    const held: HeldOrder = {
      id: generateUuid(),
      registerId: params.registerId,
      label: assertNonEmpty(params.label, 'heldOrder.label'),
      customerId: params.customerId,
      lines: clone([...params.lines]),
      createdBy: params.actorId,
      createdAt: nowIso(),
    };
    this.state.heldOrders.push(held);
    return held;
  }

  resumeHeldOrder(heldOrderId: string): HeldOrder {
    const idx = this.state.heldOrders.findIndex((h) => h.id === heldOrderId);
    if (idx === -1) throw new Error(`Held order not found: ${heldOrderId}`);
    const [order] = this.state.heldOrders.splice(idx, 1);
    return order!;
  }

  /**
   * M4.4: Atomic sale completion transaction (Plan.md §4.5).
   * Single indivisible transaction posting sale, items, payments, stock deductions,
   * balanced double-entry journal (Revenue, Tax, Cash/AR/Clearing, COGS, Inventory),
   * audit log, and sync event.
   */
  completeSale(input: CompleteSaleInput): Sale {
    return this.runInTransaction(() => {
      const business = this.requireBusiness();
      const settings = this.state.settings!;
      const cashier = this.requireUser(input.cashierId);
      assertPermission(cashier, 'sales.create');

      if (input.lines.length === 0) {
        throw new Error('Cannot complete sale: cart is empty.');
      }
      if (input.payments.length === 0) {
        throw new Error('Cannot complete sale: at least one payment allocation is required.');
      }
      const register = this.state.registers.find((r) => r.id === input.registerId);
      if (!register) throw new Error(`Register not found: ${input.registerId}`);

      // Build pricing inputs capturing price, unit conversion & tax snapshots
      const baseQtyByLine: number[] = [];
      const pricingInputs = input.lines.map((line) => {
        assertSafePositiveInt(line.quantityScaled, 'quantityScaled');
        const product = this.state.products.find((p) => p.id === line.productId);
        if (!product) throw new Error(`Product not found: ${line.productId}`);
        const taxRule = product.taxId
          ? this.state.taxRules.find((t) => t.id === product.taxId && t.isActive)
          : undefined;

        let baseQtyScaled = line.quantityScaled;
        let pricingQtyScaled = line.quantityScaled;
        let effectiveOverride = line.unitPriceOverride;

        if (line.unitId) {
          const binding = this.state.productUnitBindings.find(
            (b) => b.productId === product.id && b.unitId === line.unitId
          );
          const unit = this.state.units.find((u) => u.id === line.unitId);
          const factor = binding?.conversionFactorScaled ?? unit?.conversionFactorScaled;
          if (!factor) {
            throw new Error(`Unit not found for product "${product.name}": ${line.unitId}`);
          }
          baseQtyScaled = this.convertToBaseQuantity(line.quantityScaled, factor);
          if (effectiveOverride === undefined && binding?.unitPriceOverride !== undefined) {
            // Fixed carton/case price
            effectiveOverride = binding.unitPriceOverride;
            pricingQtyScaled = line.quantityScaled;
          } else {
            // Resolve base-unit or tiered wholesale price against converted base quantity
            pricingQtyScaled = baseQtyScaled;
          }
        }
        baseQtyByLine.push(baseQtyScaled);

        const resolvedPrice = resolveUnitPrice({
          product,
          quantityScaled: pricingQtyScaled,
          priceLists: this.state.priceLists,
          productPrices: this.state.productPrices,
          priceListId: input.priceListId,
          unitPriceOverride: effectiveOverride,
          asOfIso: input.asOfIso,
        });
        return {
          productId: product.id,
          quantityScaled: pricingQtyScaled,
          unitPrice: resolvedPrice.unitPrice,
          discountType: line.discountType,
          discountValue: line.discountValue,
          taxRateBps: taxRule?.rateBps ?? 0,
        };
      });

      if (
        input.cartDiscountValue ||
        input.lines.some((l) => l.discountValue && l.discountValue > 0)
      ) {
        assertPermission(cashier, 'sales.discount');
      }

      // Apply configured coupon OR customer-group discount automatically when no explicit cart discount was set
      let effectiveDiscountType = input.cartDiscountType;
      let effectiveDiscountValue = input.cartDiscountValue;
      let appliedCouponEval: CouponEvaluationResult | undefined;

      if (input.couponCode && !effectiveDiscountValue) {
        const preDiscount = calculateCartPricing(pricingInputs, settings.taxMode);
        const evalRes = this.evaluateCoupon(
          input.couponCode,
          preDiscount.subtotal,
          input.asOfIso ?? nowIso()
        );
        if (!evalRes.valid) {
          throw new Error(evalRes.reason ?? 'Invalid coupon.');
        }
        effectiveDiscountType = evalRes.discountType;
        effectiveDiscountValue = evalRes.discountValue;
        appliedCouponEval = evalRes;
      } else if (!effectiveDiscountValue && input.customerId) {
        const cust = this.state.customers.find((c) => c.id === input.customerId);
        const group = cust?.groupId
          ? this.state.customerGroups.find((g) => g.id === cust.groupId)
          : undefined;
        if (group && group.discountBps > 0) {
          effectiveDiscountType = 'bps';
          effectiveDiscountValue = group.discountBps;
        }
      }

      const pricing = calculateCartPricing(
        pricingInputs,
        settings.taxMode,
        effectiveDiscountType,
        effectiveDiscountValue
      );

      // Validate payment allocations strictly
      const paymentSum = sumMoney(input.payments.map((p) => p.amount));
      if (paymentSum !== pricing.grandTotal) {
        throw new Error(
          `Payment total (${paymentSum}) does not match grand total (${pricing.grandTotal}).`
        );
      }

      const saleId = generateUuid();
      register.sequence += 1;
      const receiptNo = formatDocumentNumber(register.receiptPrefix, register.sequence);
      const ts = nowIso();

      let paidVerifiedTotal = minor(0);
      let pendingPaymentTotal = minor(0);
      let creditInThisSale = minor(0);

      const salePayments: SalePayment[] = input.payments.map((p) => {
        assertSafePositiveInt(p.amount, 'payment.amount');

        // Enforce Plan.md §1 payment safety rule via state machine
        let finalState = transitionPaymentState('CREATED', 'PENDING');
        let changeGiven = minor(0);

        if (p.method === 'cash') {
          const tendered = p.tenderedAmount ?? p.amount;
          if (tendered < p.amount) {
            throw new Error(`Cash tendered (${tendered}) is less than amount due (${p.amount}).`);
          }
          changeGiven = subMoney(tendered, p.amount);
          finalState = transitionPaymentState(finalState, 'VERIFIED', {
            method: 'cash',
            source: 'cashier_cash',
          });
          paidVerifiedTotal = addMoney(paidVerifiedTotal, p.amount);
        } else if (p.method === 'lankaqr' || p.method === 'bank_transfer') {
          if (p.isVerified) {
            finalState = transitionPaymentState(finalState, 'VERIFIED', {
              method: p.method,
              verifiedByProvider: true,
              source: 'provider_callback',
            });
            paidVerifiedTotal = addMoney(paidVerifiedTotal, p.amount);
          } else {
            // Leave strictly PENDING — never mark unverified QR/bank transfer as paid!
            finalState = 'PENDING';
            pendingPaymentTotal = addMoney(pendingPaymentTotal, p.amount);
          }
        } else if (p.method === 'customer_credit') {
          if (!settings.allowCreditSales) {
            throw new Error('Credit sales are disabled in business settings.');
          }
          if (!input.customerId) {
            throw new Error('A customer must be selected for credit sales.');
          }
          const customer = this.state.customers.find((c) => c.id === input.customerId);
          if (!customer) throw new Error('Selected customer not found.');
          const existingBalance = this.getCustomerBalance(customer.id);
          const projectedBalance = addMoney(addMoney(existingBalance, creditInThisSale), p.amount);
          if (projectedBalance > customer.creditLimit) {
            throw new Error(
              `Customer credit limit (${customer.creditLimit}) exceeded: current balance ${existingBalance}, requested ${addMoney(creditInThisSale, p.amount)}.`
            );
          }
          creditInThisSale = addMoney(creditInThisSale, p.amount);
          finalState = 'PENDING';
          pendingPaymentTotal = addMoney(pendingPaymentTotal, p.amount);
        } else if (p.method === 'gift_card') {
          const code = p.reference?.trim().toUpperCase();
          if (!code) {
            throw new Error('Gift card code must be provided in payment reference.');
          }
          const card = this.state.giftCards.find((g) => g.code === code);
          if (!card) {
            throw new Error(`Gift card "${code}" not found.`);
          }
          if (card.status !== 'active') {
            throw new Error(`Gift card "${code}" is not active (status: ${card.status}).`);
          }
          const today = (input.asOfIso ?? ts).slice(0, 10);
          if (card.expiresAt && card.expiresAt < today) {
            card.status = 'expired';
            throw new Error(`Gift card "${code}" expired on ${card.expiresAt}.`);
          }
          if (p.amount > card.balance) {
            throw new Error(
              `Insufficient gift card balance on "${code}" (available: ${card.balance}, requested: ${p.amount}).`
            );
          }
          card.balance = subMoney(card.balance, p.amount);
          if (card.balance === 0) card.status = 'redeemed';
          this.state.giftCardTransactions.push({
            id: generateUuid(),
            giftCardId: card.id,
            type: 'redeem',
            amountDelta: minor(-p.amount),
            referenceType: 'sale',
            referenceId: saleId,
            createdBy: cashier.id,
            createdAt: ts,
          });
          finalState = transitionPaymentState(finalState, 'VERIFIED', {
            method: 'gift_card',
            verifiedByProvider: true,
            source: 'cashier_cash',
          });
          paidVerifiedTotal = addMoney(paidVerifiedTotal, p.amount);
        } else if (p.method === 'external_terminal' && p.offlineTerminalApproval) {
          // Offline terminal approvals are explicitly tracked as pending final settlement
          finalState = 'PENDING';
          pendingPaymentTotal = addMoney(pendingPaymentTotal, p.amount);
        } else if (p.isVerified) {
          finalState = transitionPaymentState(finalState, 'VERIFIED', {
            method: p.method,
            verifiedByProvider: true,
            source: 'terminal',
          });
          paidVerifiedTotal = addMoney(paidVerifiedTotal, p.amount);
        } else {
          finalState = 'PENDING';
          pendingPaymentTotal = addMoney(pendingPaymentTotal, p.amount);
        }

        return {
          id: generateUuid(),
          saleId,
          paymentTransactionId: generateUuid(),
          method: p.method,
          amount: p.amount,
          state: finalState,
          reference: p.reference,
          changeGiven,
          offlineTerminalApproval: Boolean(p.offlineTerminalApproval),
        };
      });

      const balanceDue = subMoney(pricing.grandTotal, paidVerifiedTotal);
      const status: Sale['status'] =
        balanceDue === 0
          ? 'completed'
          : paidVerifiedTotal > 0
            ? 'partially_paid'
            : 'pending_payment';

      // Build sale items & deduct inventory atomically
      let totalCogs = minor(0);
      const saleAsOfDate = (input.asOfIso ?? ts).slice(0, 10);
      const saleItems: SaleItem[] = pricing.lines.map((computed, lineIdx) => {
        const lineInput = input.lines[lineIdx]!;
        const baseQtyScaled = baseQtyByLine[lineIdx] ?? computed.quantityScaled;
        const product = this.state.products.find((p) => p.id === computed.productId)!;
        const bal = this.getOrCreateBalance(product.id, input.warehouseId);
        const unitCost = bal.avgUnitCost;

        const batchAllocations = this.allocateBatchesForSale({
          product,
          warehouseId: input.warehouseId,
          quantityScaled: baseQtyScaled,
          preferredBatchNo: lineInput.batchNo,
          asOfDate: saleAsOfDate,
          requireExplicitBatch: input.requireExplicitBatchOnSale,
        });

        let soldSerials: string[] | undefined;
        if (product.trackingType === 'serial') {
          if (baseQtyScaled % 1000 !== 0) {
            throw new Error(`Serial-tracked product "${product.name}" requires whole-unit quantities.`);
          }
          const needed = baseQtyScaled / 1000;
          const provided = (lineInput.serialNumbers ?? []).map((s) => s.trim()).filter(Boolean);
          if (provided.length !== needed) {
            throw new Error(
              `Serial-tracked product "${product.name}" requires ${needed} serial number(s) at checkout.`
            );
          }
          for (const sn of provided) {
            const rec = this.state.serialNumbers.find(
              (r) => r.serialNo === sn && r.productId === product.id && r.warehouseId === input.warehouseId
            );
            if (!rec || rec.status !== 'in_stock') {
              throw new Error(`Serial number "${sn}" is not available in stock.`);
            }
            rec.status = 'sold';
            rec.saleId = saleId;
            rec.updatedAt = ts;
          }
          soldSerials = provided;
        }

        this.applyStockMovement({
          productId: product.id,
          warehouseId: input.warehouseId,
          movementType: 'sale_issue',
          quantityDeltaScaled: -baseQtyScaled,
          unitCost,
          referenceType: 'sale',
          referenceId: saleId,
          batchNo: batchAllocations[0]?.batchNo,
          createdBy: cashier.id,
        });

        if (product.trackingType !== 'service' && unitCost > 0) {
          const lineCogs = minor(
            Number((BigInt(unitCost) * BigInt(baseQtyScaled) + 500n) / 1000n)
          );
          totalCogs = addMoney(totalCogs, lineCogs);
        }

        return {
          id: generateUuid(),
          saleId,
          productId: product.id,
          skuSnapshot: product.sku,
          nameSnapshot: product.name,
          quantityScaled: baseQtyScaled,
          unitPrice: computed.unitPrice,
          unitCost,
          lineSubtotal: computed.lineSubtotal,
          discountAmount: computed.totalDiscount,
          taxAmount: computed.taxAmount,
          lineTotal: computed.lineTotal,
          taxRateBps: computed.taxRateBps,
          batchAllocations: batchAllocations.length > 0 ? batchAllocations : undefined,
          serialNumbers: soldSerials,
        };
      });

      // Simulated crash point for automated rollback verification
      if (input.__simulateFailureBeforeCommit) {
        throw new Error('Simulated database failure before commit.');
      }

      // Post balanced double-entry journal entry
      const journalLines: JournalLineInput[] = [];
      for (const sp of salePayments) {
        const accountCode =
          sp.method === 'cash'
            ? '1000'
            : sp.method === 'customer_credit'
              ? '1100'
              : sp.method === 'gift_card'
                ? '2200'
                : sp.state === 'VERIFIED'
                  ? '1020'
                  : '1030'; // Clearing — Digital Payments Pending
        journalLines.push({
          accountCode,
          debit: sp.amount,
          credit: minor(0),
          currency: business.currency,
          memo: `${sp.method} (${sp.state})`,
        });
      }

      const netRevenue = subMoney(pricing.grandTotal, pricing.taxTotal);
      journalLines.push({
        accountCode: '4000',
        debit: minor(0),
        credit: netRevenue,
        currency: business.currency,
        memo: `Sales revenue ${receiptNo}`,
      });
      if (pricing.taxTotal > 0) {
        journalLines.push({
          accountCode: '2100',
          debit: minor(0),
          credit: pricing.taxTotal,
          currency: business.currency,
          memo: `Tax payable ${receiptNo}`,
        });
      }
      if (totalCogs > 0) {
        journalLines.push({
          accountCode: '5000',
          debit: totalCogs,
          credit: minor(0),
          currency: business.currency,
          memo: `COGS ${receiptNo}`,
        });
        journalLines.push({
          accountCode: '1200',
          debit: minor(0),
          credit: totalCogs,
          currency: business.currency,
          memo: `Inventory issue ${receiptNo}`,
        });
      }

      this.postJournal({
        sourceType: 'sale',
        sourceId: saleId,
        description: `POS Sale ${receiptNo}`,
        createdBy: cashier.id,
        lines: journalLines,
      });

      const sale: Sale = {
        id: saleId,
        businessId: business.id,
        branchId: register.branchId,
        registerId: register.id,
        cashierId: cashier.id,
        customerId: input.customerId,
        receiptNo,
        status,
        currency: business.currency,
        subtotal: pricing.subtotal,
        discountTotal: pricing.discountTotal,
        taxTotal: pricing.taxTotal,
        grandTotal: pricing.grandTotal,
        paidVerifiedTotal,
        pendingPaymentTotal,
        balanceDue,
        items: saleItems,
        payments: salePayments,
        createdAt: input.asOfIso ?? ts,
      };
      this.state.sales.push(sale);
      this.state.activeCart = [];

      // Record promotion/coupon redemption atomically inside the sale transaction
      if (appliedCouponEval?.valid && appliedCouponEval.promotionId && appliedCouponEval.couponId) {
        const coupon = this.state.coupons.find((c) => c.id === appliedCouponEval!.couponId);
        if (coupon) coupon.redemptionCount += 1;
        this.state.promotionRedemptions.push({
          id: generateUuid(),
          promotionId: appliedCouponEval.promotionId,
          couponId: appliedCouponEval.couponId,
          saleId: sale.id,
          discountAmount: pricing.discountTotal,
          createdAt: input.asOfIso ?? ts,
        });
      }

      // Record immutable customer AR ledger debit for credit portion of this sale
      if (creditInThisSale > 0 && input.customerId) {
        this.state.customerLedger.push({
          id: generateUuid(),
          customerId: input.customerId,
          sourceType: 'credit_sale',
          sourceId: sale.id,
          debit: creditInThisSale,
          credit: minor(0),
          reference: receiptNo,
          memo: `Credit sale ${receiptNo}`,
          createdBy: cashier.id,
          createdAt: input.asOfIso ?? ts,
        });
      }

      // Update open cash session if cash received
      const openSession = this.state.cashSessions.find(
        (s) => s.registerId === register.id && s.status === 'open'
      );
      if (openSession) {
        const cashReceived = sumMoney(
          salePayments.filter((p) => p.method === 'cash').map((p) => p.amount)
        );
        openSession.expectedClosingAmount = addMoney(
          openSession.expectedClosingAmount,
          cashReceived
        );
      }

      // Accrue loyalty points via configurable program & immutable ledger
      if (input.customerId && status === 'completed') {
        this.accrueSaleLoyaltyPoints(input.customerId, sale.id, pricing.grandTotal, cashier.id);
      }

      // Accrue employee commission on net sales (excluding tax)
      if (status === 'completed') {
        const repId = input.salesRepId ?? cashier.id;
        const rep = this.state.users.find((u) => u.id === repId);
        if (rep?.commissionRateBps && rep.commissionRateBps > 0) {
          const commissionAmt = percentOf(netRevenue, rep.commissionRateBps);
          if (commissionAmt > 0) {
            this.state.employeeCommissions.push({
              id: generateUuid(),
              userId: rep.id,
              saleId: sale.id,
              type: 'earn',
              rateBps: rep.commissionRateBps,
              baseAmount: netRevenue,
              amount: commissionAmt,
              createdAt: input.asOfIso ?? ts,
            });
          }
        }
      }

      this.recordAuditAndSync(cashier.id, 'sale.completed', 'sale', sale.id, {
        receiptNo,
        grandTotal: pricing.grandTotal,
        status,
      });

      return sale;
    });
  }

  /** M4.6: Returns & refunds with refundable cap check, restock option & reversal journals. */
  processRefund(params: {
    actorId: string;
    saleId: string;
    warehouseId: string;
    reason: string;
    refundMethod: PaymentMethodType;
    items: readonly ReturnLineInput[];
    approvalId?: string;
  }): SaleReturn {
    return this.runInTransaction(() => {
      const business = this.requireBusiness();
      const actor = this.requireUser(params.actorId);
      this.authorizeActionWithApproval(actor, 'sales.refund', params.approvalId);
      const sale = this.state.sales.find((s) => s.id === params.saleId);
      if (!sale) throw new Error(`Sale not found: ${params.saleId}`);

      const previousReturns = this.state.saleReturns.filter((r) => r.saleId === sale.id);
      const alreadyRefundedTotal = sumMoney(previousReturns.map((r) => r.refundTotal));
      const maxRefundable = subMoney(sale.grandTotal, alreadyRefundedTotal);

      const returnId = generateUuid();
      let refundTotal = minor(0);
      let restockedCogs = minor(0);
      const returnItems: SaleReturnItem[] = [];

      for (const req of params.items) {
        assertSafePositiveInt(req.quantityScaled, 'quantityScaled');
        const saleItem = sale.items.find((i) => i.id === req.saleItemId);
        if (!saleItem) throw new Error(`Sale item not found: ${req.saleItemId}`);

        const prevQty = previousReturns
          .flatMap((r) => r.items)
          .filter((i) => i.saleItemId === saleItem.id)
          .reduce((acc, i) => acc + i.quantityScaled, 0);

        if (prevQty + req.quantityScaled > saleItem.quantityScaled) {
          throw new Error(`Refund quantity exceeds remaining sold quantity for ${saleItem.nameSnapshot}`);
        }

        const itemRefund = minor(
          Number(
            (BigInt(saleItem.lineTotal) * BigInt(req.quantityScaled) +
              BigInt(saleItem.quantityScaled) / 2n) /
              BigInt(saleItem.quantityScaled)
          )
        );
        refundTotal = addMoney(refundTotal, itemRefund);

        if (req.restock) {
          this.applyStockMovement({
            productId: saleItem.productId,
            warehouseId: params.warehouseId,
            movementType: 'sale_return',
            quantityDeltaScaled: req.quantityScaled,
            unitCost: saleItem.unitCost,
            referenceType: 'sale_return',
            referenceId: returnId,
            batchNo: saleItem.batchAllocations?.[0]?.batchNo,
            createdBy: actor.id,
          });
          if (saleItem.batchAllocations && saleItem.batchAllocations.length > 0) {
            let remainingToRestore = req.quantityScaled;
            for (const alloc of saleItem.batchAllocations) {
              if (remainingToRestore <= 0) break;
              const restoreQty = Math.min(remainingToRestore, alloc.quantityScaled);
              this.upsertBatchStock({
                productId: saleItem.productId,
                warehouseId: params.warehouseId,
                batchNo: alloc.batchNo,
                quantityDeltaScaled: restoreQty,
                unitCost: saleItem.unitCost,
              });
              remainingToRestore -= restoreQty;
            }
          }
          if (saleItem.serialNumbers && saleItem.serialNumbers.length > 0) {
            const count = req.quantityScaled / 1000;
            const candidates = saleItem.serialNumbers.filter((sn) => {
              const rec = this.state.serialNumbers.find((r) => r.serialNo === sn);
              return rec && rec.status === 'sold' && rec.saleId === sale.id;
            });
            for (const sn of candidates.slice(0, count)) {
              const rec = this.state.serialNumbers.find((r) => r.serialNo === sn)!;
              rec.status = 'in_stock';
              rec.saleId = undefined;
              rec.updatedAt = nowIso();
            }
          }
          const itemCogs = minor(
            Number((BigInt(saleItem.unitCost) * BigInt(req.quantityScaled) + 500n) / 1000n)
          );
          restockedCogs = addMoney(restockedCogs, itemCogs);
        }

        returnItems.push({
          id: generateUuid(),
          returnId,
          saleItemId: saleItem.id,
          productId: saleItem.productId,
          quantityScaled: req.quantityScaled,
          refundAmount: itemRefund,
          restock: req.restock,
        });
      }

      if (refundTotal > maxRefundable) {
        throw new Error(
          `Refund total (${refundTotal}) exceeds refundable balance (${maxRefundable}).`
        );
      }

      const creditAccount = params.refundMethod === 'cash' ? '1000' : '1020';
      const journalLines: JournalLineInput[] = [
        { accountCode: '4100', debit: refundTotal, credit: minor(0), currency: business.currency },
        { accountCode: creditAccount, debit: minor(0), credit: refundTotal, currency: business.currency },
      ];
      if (restockedCogs > 0) {
        journalLines.push({ accountCode: '1200', debit: restockedCogs, credit: minor(0), currency: business.currency });
        journalLines.push({ accountCode: '5000', debit: minor(0), credit: restockedCogs, currency: business.currency });
      }
      this.postJournal({
        sourceType: 'sale_return',
        sourceId: returnId,
        description: `Refund for ${sale.receiptNo}: ${params.reason}`,
        createdBy: actor.id,
        lines: journalLines,
      });

      const saleReturn: SaleReturn = {
        id: returnId,
        saleId: sale.id,
        receiptNo: formatDocumentNumber('RET', previousReturns.length + 1),
        reason: params.reason,
        refundTotal,
        refundMethod: params.refundMethod,
        items: returnItems,
        createdBy: actor.id,
        createdAt: nowIso(),
      };
      this.state.saleReturns.push(saleReturn);

      const newRefundedSum = addMoney(alreadyRefundedTotal, refundTotal);
      sale.status = newRefundedSum >= sale.grandTotal ? 'refunded' : 'partially_refunded';

      // Reverse proportional loyalty points earned on this sale
      if (sale.customerId && sale.grandTotal > 0) {
        const earnedForSale = this.state.loyaltyTransactions
          .filter(
            (t) =>
              t.customerId === sale.customerId &&
              t.type === 'earn' &&
              t.referenceType === 'sale' &&
              t.referenceId === sale.id
          )
          .reduce((acc, t) => acc + t.pointsDelta, 0);
        if (earnedForSale > 0) {
          const alreadyReversed = this.state.loyaltyTransactions
            .filter(
              (t) =>
                t.customerId === sale.customerId &&
                t.type === 'refund_reversal' &&
                t.referenceType === 'sale' &&
                t.referenceId === sale.id
            )
            .reduce((acc, t) => acc + Math.abs(t.pointsDelta), 0);
          const targetReversed = Number(
            (BigInt(earnedForSale) * BigInt(newRefundedSum)) / BigInt(sale.grandTotal)
          );
          const customer = this.state.customers.find((c) => c.id === sale.customerId);
          const rawDelta = targetReversed - alreadyReversed;
          const deltaToReverse = customer
            ? Math.min(rawDelta, Math.max(0, customer.loyaltyPoints))
            : 0;
          if (customer && deltaToReverse > 0) {
            customer.loyaltyPoints -= deltaToReverse;
            this.state.loyaltyTransactions.push({
              id: generateUuid(),
              customerId: customer.id,
              type: 'refund_reversal',
              pointsDelta: -deltaToReverse,
              monetaryValue: refundTotal,
              referenceType: 'sale',
              referenceId: sale.id,
              memo: `Points reversed on refund ${saleReturn.receiptNo}`,
              createdBy: actor.id,
              createdAt: nowIso(),
            });
          }
        }
      }

      // Reverse proportional commission on refunded sales
      if (sale.grandTotal > 0) {
        this.reverseSaleCommission(sale.id, BigInt(newRefundedSum), BigInt(sale.grandTotal));
      }

      this.recordAuditAndSync(actor.id, 'sale.refunded', 'sale_return', returnId, {
        saleId: sale.id,
        refundTotal,
      });

      return saleReturn;
    });
  }

  /** Reverses a posted journal entry without mutating or deleting the original entry. */
  reverseJournalEntry(actorId: string, entryId: string, reason: string): JournalEntry {
    return this.runInTransaction(() => {
      const actor = this.requireUser(actorId);
      assertPermission(actor, 'finance.post_journal');
      const original = this.state.journalEntries.find((e) => e.id === entryId);
      if (!original) throw new Error(`Journal entry not found: ${entryId}`);
      if (original.status === 'reversed') {
        throw new Error(`Journal entry ${original.entryNo} is already reversed.`);
      }
      const reversal = this.postJournal({
        sourceType: 'reversal',
        sourceId: original.id,
        description: `Reversal of ${original.entryNo}: ${reason}`,
        createdBy: actor.id,
        reversesEntryId: original.id,
        lines: buildReversalLines(original),
      });
      original.status = 'reversed';
      return reversal;
    });
  }

  // ---------------------------------------------------------------------------
  // M6.7: Payment Reconciliation & Settlement Recording
  // ---------------------------------------------------------------------------

  listPendingPayments(): {
    saleId: string;
    receiptNo: string;
    paymentTransactionId: string;
    method: PaymentMethodType;
    amount: MinorUnits;
    reference?: string;
    offlineTerminalApproval: boolean;
    createdAt: string;
  }[] {
    const results: {
      saleId: string;
      receiptNo: string;
      paymentTransactionId: string;
      method: PaymentMethodType;
      amount: MinorUnits;
      reference?: string;
      offlineTerminalApproval: boolean;
      createdAt: string;
    }[] = [];
    for (const sale of this.state.sales) {
      for (const sp of sale.payments) {
        if (sp.state === 'PENDING' && sp.method !== 'customer_credit') {
          results.push({
            saleId: sale.id,
            receiptNo: sale.receiptNo,
            paymentTransactionId: sp.paymentTransactionId,
            method: sp.method,
            amount: sp.amount,
            reference: sp.reference,
            offlineTerminalApproval: sp.offlineTerminalApproval,
            createdAt: sale.createdAt,
          });
        }
      }
    }
    return results;
  }

  listSettlements(): Settlement[] {
    return clone(this.state.settlements);
  }

  markPendingPaymentFailed(params: {
    actorId: string;
    paymentTransactionId: string;
    reason: string;
  }): Sale {
    return this.runInTransaction(() => {
      const actor = this.requireUser(params.actorId);
      assertPermission(actor, 'finance.reconcile');
      const reason = assertNonEmpty(params.reason, 'failure.reason');

      for (const sale of this.state.sales) {
        const sp = sale.payments.find((p) => p.paymentTransactionId === params.paymentTransactionId);
        if (!sp) continue;
        if (sp.method === 'customer_credit') {
          throw new Error('Customer credit payments cannot be marked failed via acquirer reconciliation.');
        }
        sp.state = transitionPaymentState(sp.state, 'FAILED', {
          method: sp.method,
          source: 'bank_reconcile',
        });
        sale.pendingPaymentTotal = subMoney(sale.pendingPaymentTotal, sp.amount);
        this.recordAuditAndSync(actor.id, 'payment.failed', 'sale', sale.id, {
          paymentTransactionId: sp.paymentTransactionId,
          method: sp.method,
          amount: sp.amount,
          reason,
        });
        return clone(sale);
      }
      throw new Error(`Payment transaction not found: ${params.paymentTransactionId}`);
    });
  }

  recordSettlement(params: {
    actorId: string;
    providerId: string;
    settlementReference: string;
    lines: readonly { paymentTransactionId: string; feeAmount?: MinorUnits }[];
    settledAt?: string;
  }): Settlement {
    return this.runInTransaction(() => {
      const business = this.requireBusiness();
      const actor = this.requireUser(params.actorId);
      assertPermission(actor, 'finance.reconcile');

      const providerId = assertNonEmpty(params.providerId, 'settlement.providerId');
      const settlementReference = assertNonEmpty(
        params.settlementReference,
        'settlement.settlementReference'
      );
      if (
        this.state.settlements.some(
          (s) => s.settlementReference.toLowerCase() === settlementReference.toLowerCase()
        )
      ) {
        throw new Error(`Duplicate settlement reference: ${settlementReference}`);
      }
      if (params.lines.length === 0) {
        throw new Error('Settlement must include at least one payment transaction.');
      }

      const seenTxnIds = new Set<string>();
      const settlementId = generateUuid();
      const settledLines: SettlementLine[] = [];
      let grossTotal = minor(0);
      let feeTotal = minor(0);

      for (const req of params.lines) {
        if (seenTxnIds.has(req.paymentTransactionId)) {
          throw new Error(`Duplicate paymentTransactionId in settlement: ${req.paymentTransactionId}`);
        }
        seenTxnIds.add(req.paymentTransactionId);

        let matchedSale: Sale | undefined;
        let matchedPayment: SalePayment | undefined;
        for (const sale of this.state.sales) {
          const sp = sale.payments.find((p) => p.paymentTransactionId === req.paymentTransactionId);
          if (sp) {
            matchedSale = sale;
            matchedPayment = sp;
            break;
          }
        }
        if (!matchedSale || !matchedPayment) {
          throw new Error(`Payment transaction not found: ${req.paymentTransactionId}`);
        }
        if (matchedPayment.method === 'customer_credit') {
          throw new Error(
            'Customer credit payments must be settled via Accounts Receivable collection, not acquirer settlement.'
          );
        }
        if (matchedPayment.state !== 'PENDING') {
          throw new Error(
            `Payment transaction ${req.paymentTransactionId} is not PENDING (current: ${matchedPayment.state}).`
          );
        }

        const fee = req.feeAmount ?? minor(0);
        assertSafeNonNegativeInt(fee, 'settlementLine.feeAmount');
        if (fee > matchedPayment.amount) {
          throw new Error(
            `Fee (${fee}) cannot exceed gross payment amount (${matchedPayment.amount}).`
          );
        }
        const net = subMoney(matchedPayment.amount, fee);

        const prevStatus = matchedSale.status;
        matchedPayment.state = transitionPaymentState(matchedPayment.state, 'VERIFIED', {
          method: matchedPayment.method,
          verifiedByProvider: true,
          source: 'bank_reconcile',
        });

        matchedSale.paidVerifiedTotal = addMoney(matchedSale.paidVerifiedTotal, matchedPayment.amount);
        matchedSale.pendingPaymentTotal = subMoney(matchedSale.pendingPaymentTotal, matchedPayment.amount);
        matchedSale.balanceDue = subMoney(matchedSale.grandTotal, matchedSale.paidVerifiedTotal);
        if (
          matchedSale.status !== 'refunded' &&
          matchedSale.status !== 'partially_refunded' &&
          matchedSale.status !== 'voided'
        ) {
          matchedSale.status =
            matchedSale.balanceDue === 0
              ? 'completed'
              : matchedSale.paidVerifiedTotal > 0
                ? 'partially_paid'
                : 'pending_payment';
        }

        // Accrue loyalty points once sale finishes transitioning to completed
        if (
          prevStatus !== 'completed' &&
          matchedSale.status === 'completed' &&
          matchedSale.customerId
        ) {
          this.accrueSaleLoyaltyPoints(
            matchedSale.customerId,
            matchedSale.id,
            matchedSale.grandTotal,
            actor.id
          );
        }

        grossTotal = addMoney(grossTotal, matchedPayment.amount);
        feeTotal = addMoney(feeTotal, fee);

        settledLines.push({
          id: generateUuid(),
          settlementId,
          saleId: matchedSale.id,
          paymentTransactionId: matchedPayment.paymentTransactionId,
          method: matchedPayment.method,
          grossAmount: matchedPayment.amount,
          feeAmount: fee,
          netAmount: net,
        });
      }

      const netTotal = subMoney(grossTotal, feeTotal);
      const journalLines: JournalLineInput[] = [];
      if (netTotal > 0) {
        journalLines.push({
          accountCode: '1020',
          debit: netTotal,
          credit: minor(0),
          currency: business.currency,
          memo: `Bank settlement ${settlementReference}`,
        });
      }
      if (feeTotal > 0) {
        journalLines.push({
          accountCode: '6100',
          debit: feeTotal,
          credit: minor(0),
          currency: business.currency,
          memo: `Processing fees ${settlementReference}`,
        });
      }
      journalLines.push({
        accountCode: '1030',
        debit: minor(0),
        credit: grossTotal,
        currency: business.currency,
        memo: `Clear pending digital payments ${settlementReference}`,
      });

      this.postJournal({
        sourceType: 'settlement',
        sourceId: settlementId,
        description: `Settlement ${settlementReference} (${providerId})`,
        createdBy: actor.id,
        postingDate: params.settledAt?.slice(0, 10),
        lines: journalLines,
      });

      const settlement: Settlement = {
        id: settlementId,
        businessId: business.id,
        providerId,
        settlementReference,
        currency: business.currency,
        grossAmount: grossTotal,
        feeAmount: feeTotal,
        netAmount: netTotal,
        status: 'settled',
        lines: settledLines,
        settledAt: params.settledAt ?? nowIso(),
        recordedBy: actor.id,
      };
      this.state.settlements.push(settlement);

      this.recordAuditAndSync(actor.id, 'settlement.recorded', 'settlement', settlementId, {
        settlementReference,
        providerId,
        grossAmount: grossTotal,
        feeAmount: feeTotal,
        netAmount: netTotal,
      });
      return clone(settlement);
    });
  }

  // ---------------------------------------------------------------------------
  // M7.5: Accounts Receivable (Customer Ledger, Collections & Aging)
  // ---------------------------------------------------------------------------

  getCustomerBalance(customerId: string): MinorUnits {
    let total = 0n;
    for (const entry of this.state.customerLedger) {
      if (entry.customerId !== customerId) continue;
      total += BigInt(entry.debit) - BigInt(entry.credit);
    }
    return minor(Number(total));
  }

  getCustomerLedger(customerId: string): CustomerLedgerEntry[] {
    return clone(this.state.customerLedger.filter((e) => e.customerId === customerId));
  }

  recordCustomerPayment(params: {
    actorId: string;
    customerId: string;
    amount: MinorUnits;
    paymentMethod: PaymentMethodType;
    reference?: string;
    saleId?: string;
    registerId?: string;
    paidAt?: string;
  }): { ledgerEntry: CustomerLedgerEntry; newBalance: MinorUnits; allocatedSales: string[] } {
    return this.runInTransaction(() => {
      const business = this.requireBusiness();
      const actor = this.requireUser(params.actorId);
      if (
        !actor.permissions.includes('sales.credit') &&
        !actor.permissions.includes('finance.reconcile')
      ) {
        assertPermission(actor, 'finance.reconcile');
      }
      const customer = this.state.customers.find((c) => c.id === params.customerId);
      if (!customer) throw new Error(`Customer not found: ${params.customerId}`);
      assertSafePositiveInt(params.amount, 'payment.amount');

      const currentBalance = this.getCustomerBalance(customer.id);
      if (params.amount > currentBalance) {
        throw new Error(
          `Payment (${params.amount}) exceeds customer outstanding AR balance (${currentBalance}).`
        );
      }

      const ts = params.paidAt ?? nowIso();
      let remaining = params.amount;
      const allocatedSales: string[] = [];

      const candidateSales = this.state.sales
        .filter((s) => {
          if (s.customerId !== customer.id) return false;
          if (params.saleId && s.id !== params.saleId) return false;
          return s.payments.some((p) => p.method === 'customer_credit' && p.state === 'PENDING');
        })
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

      if (params.saleId && candidateSales.length === 0) {
        throw new Error(`No open credit balance found on sale ${params.saleId}.`);
      }

      for (const sale of candidateSales) {
        if (remaining <= 0) break;
        let touched = false;
        const prevStatus = sale.status;

        for (const sp of sale.payments) {
          if (remaining <= 0) break;
          if (sp.method !== 'customer_credit' || sp.state !== 'PENDING') continue;
          const alreadyCollected = sp.collectedAmount ?? minor(0);
          const spOpen = subMoney(sp.amount, alreadyCollected);
          if (spOpen <= 0) continue;

          const apply = remaining < spOpen ? remaining : spOpen;
          sp.collectedAmount = addMoney(alreadyCollected, apply);
          remaining = subMoney(remaining, apply);

          sale.paidVerifiedTotal = addMoney(sale.paidVerifiedTotal, apply);
          sale.pendingPaymentTotal = subMoney(sale.pendingPaymentTotal, apply);
          sale.balanceDue = subMoney(sale.grandTotal, sale.paidVerifiedTotal);
          if (sp.collectedAmount >= sp.amount) {
            sp.state = transitionPaymentState(sp.state, 'VERIFIED', {
              method: 'customer_credit',
              verifiedByProvider: true,
              source: 'bank_reconcile',
            });
          }
          touched = true;
        }

        if (touched) {
          if (
            sale.status !== 'refunded' &&
            sale.status !== 'partially_refunded' &&
            sale.status !== 'voided'
          ) {
            sale.status =
              sale.balanceDue === 0
                ? 'completed'
                : sale.paidVerifiedTotal > 0
                  ? 'partially_paid'
                  : 'pending_payment';
          }
          if (prevStatus !== 'completed' && sale.status === 'completed') {
            this.accrueSaleLoyaltyPoints(customer.id, sale.id, sale.grandTotal, actor.id);
          }
          allocatedSales.push(sale.id);
        }
      }

      if (remaining > 0) {
        throw new Error(`Could not allocate full AR payment (${remaining} unallocated).`);
      }

      const ledgerEntry: CustomerLedgerEntry = {
        id: generateUuid(),
        customerId: customer.id,
        sourceType: 'payment',
        sourceId: allocatedSales[0] ?? customer.id,
        debit: minor(0),
        credit: params.amount,
        reference: params.reference,
        memo: `AR payment via ${params.paymentMethod}`,
        createdBy: actor.id,
        createdAt: ts,
      };
      this.state.customerLedger.push(ledgerEntry);

      const debitAccount = params.paymentMethod === 'cash' ? '1000' : '1020';
      this.postJournal({
        sourceType: 'customer_payment',
        sourceId: ledgerEntry.id,
        description: `AR collection from ${customer.name}`,
        createdBy: actor.id,
        postingDate: ts.slice(0, 10),
        lines: [
          { accountCode: debitAccount, debit: params.amount, credit: minor(0), currency: business.currency },
          { accountCode: '1100', debit: minor(0), credit: params.amount, currency: business.currency },
        ],
      });

      if (params.paymentMethod === 'cash' && params.registerId) {
        const openSession = this.state.cashSessions.find(
          (s) => s.registerId === params.registerId && s.status === 'open'
        );
        if (openSession) {
          openSession.expectedClosingAmount = addMoney(
            openSession.expectedClosingAmount,
            params.amount
          );
        }
      }

      const newBalance = this.getCustomerBalance(customer.id);
      this.recordAuditAndSync(actor.id, 'ar.payment_received', 'customer', customer.id, {
        amount: params.amount,
        method: params.paymentMethod,
        newBalance,
        allocatedSales,
      });

      return { ledgerEntry: clone(ledgerEntry), newBalance, allocatedSales };
    });
  }

  getAccountsReceivableAging(asOfDate: string = nowIso().slice(0, 10)): AgingBucketSummary[] {
    const asOfMs = new Date(`${asOfDate}T00:00:00Z`).getTime();
    const summaries: AgingBucketSummary[] = [];

    for (const customer of this.state.customers) {
      let b0 = 0;
      let b31 = 0;
      let b61 = 0;
      let b90 = 0;

      for (const sale of this.state.sales) {
        if (sale.customerId !== customer.id) continue;
        for (const sp of sale.payments) {
          if (sp.method !== 'customer_credit' || sp.state !== 'PENDING') continue;
          const open = sp.amount - (sp.collectedAmount ?? 0);
          if (open <= 0) continue;
          const saleMs = new Date(`${sale.createdAt.slice(0, 10)}T00:00:00Z`).getTime();
          const ageDays = Math.max(0, Math.floor((asOfMs - saleMs) / 86400000));
          if (ageDays <= 30) b0 += open;
          else if (ageDays <= 60) b31 += open;
          else if (ageDays <= 90) b61 += open;
          else b90 += open;
        }
      }

      const total = b0 + b31 + b61 + b90;
      if (total > 0) {
        summaries.push({
          entityId: customer.id,
          entityName: customer.name,
          current0To30: minor(b0),
          days31To60: minor(b31),
          days61To90: minor(b61),
          over90Days: minor(b90),
          totalOutstanding: minor(total),
        });
      }
    }

    return summaries;
  }

  // ---------------------------------------------------------------------------
  // M7.6: Accounts Payable (Supplier Invoices, Payments & Aging)
  // ---------------------------------------------------------------------------

  createSupplierInvoice(params: {
    actorId: string;
    supplierId: string;
    invoiceNo: string;
    totalAmount: MinorUnits;
    invoiceDate?: string;
    dueDate?: string;
    notes?: string;
  }): SupplierInvoice {
    return this.runInTransaction(() => {
      const business = this.requireBusiness();
      const actor = this.requireUser(params.actorId);
      if (
        !actor.permissions.includes('purchasing.manage') &&
        !actor.permissions.includes('finance.reconcile')
      ) {
        assertPermission(actor, 'finance.reconcile');
      }
      const supplier = this.state.suppliers.find((s) => s.id === params.supplierId);
      if (!supplier) throw new Error(`Supplier not found: ${params.supplierId}`);
      const invoiceNo = assertNonEmpty(params.invoiceNo, 'supplierInvoice.invoiceNo');
      if (
        this.state.supplierInvoices.some(
          (i) => i.supplierId === supplier.id && i.invoiceNo.toLowerCase() === invoiceNo.toLowerCase()
        )
      ) {
        throw new Error(`Duplicate invoice number "${invoiceNo}" for supplier "${supplier.name}".`);
      }
      assertSafePositiveInt(params.totalAmount, 'supplierInvoice.totalAmount');

      const ts = nowIso();
      const invoiceDate = (params.invoiceDate ?? ts).slice(0, 10);
      const dueDate =
        params.dueDate?.slice(0, 10) ??
        new Date(
          new Date(`${invoiceDate}T00:00:00Z`).getTime() + supplier.paymentTermsDays * 86400000
        )
          .toISOString()
          .slice(0, 10);

      const invoice: SupplierInvoice = {
        id: generateUuid(),
        businessId: business.id,
        supplierId: supplier.id,
        invoiceNo,
        sourceType: 'expense',
        sourceId: generateUuid(),
        totalAmount: params.totalAmount,
        paidAmount: minor(0),
        status: 'open',
        invoiceDate,
        dueDate,
        notes: params.notes,
        createdBy: actor.id,
        createdAt: ts,
      };
      this.state.supplierInvoices.push(invoice);

      this.postJournal({
        sourceType: 'supplier_invoice',
        sourceId: invoice.id,
        description: `Supplier invoice ${invoiceNo} from ${supplier.name}`,
        createdBy: actor.id,
        postingDate: invoiceDate,
        lines: [
          { accountCode: '6000', debit: params.totalAmount, credit: minor(0), currency: business.currency },
          { accountCode: '2000', debit: minor(0), credit: params.totalAmount, currency: business.currency },
        ],
      });

      this.recordAuditAndSync(actor.id, 'ap.invoice_created', 'supplier_invoice', invoice.id, {
        supplierId: supplier.id,
        invoiceNo,
        totalAmount: params.totalAmount,
      });
      return clone(invoice);
    });
  }

  listSupplierInvoices(supplierId?: string): SupplierInvoice[] {
    return clone(
      this.state.supplierInvoices.filter((i) => !supplierId || i.supplierId === supplierId)
    );
  }

  listSupplierPayments(supplierId?: string): SupplierPayment[] {
    return clone(
      this.state.supplierPayments.filter((p) => !supplierId || p.supplierId === supplierId)
    );
  }

  getSupplierBalance(supplierId: string): MinorUnits {
    let total = 0n;
    for (const inv of this.state.supplierInvoices) {
      if (inv.supplierId !== supplierId || inv.status === 'cancelled') continue;
      total += BigInt(inv.totalAmount) - BigInt(inv.paidAmount);
    }
    return minor(Number(total));
  }

  recordSupplierPayment(params: {
    actorId: string;
    supplierId: string;
    amount: MinorUnits;
    paymentMethod: PaymentMethodType;
    invoiceId?: string;
    reference?: string;
    paidAt?: string;
  }): { payment: SupplierPayment; newBalance: MinorUnits } {
    return this.runInTransaction(() => {
      const business = this.requireBusiness();
      const actor = this.requireUser(params.actorId);
      if (
        !actor.permissions.includes('purchasing.manage') &&
        !actor.permissions.includes('finance.reconcile')
      ) {
        assertPermission(actor, 'finance.reconcile');
      }
      const supplier = this.state.suppliers.find((s) => s.id === params.supplierId);
      if (!supplier) throw new Error(`Supplier not found: ${params.supplierId}`);
      assertSafePositiveInt(params.amount, 'supplierPayment.amount');

      const openBalance = this.getSupplierBalance(supplier.id);
      if (params.amount > openBalance) {
        throw new Error(
          `Payment (${params.amount}) exceeds supplier open AP balance (${openBalance}).`
        );
      }

      const candidates = this.state.supplierInvoices
        .filter((i) => {
          if (i.supplierId !== supplier.id) return false;
          if (i.status === 'paid' || i.status === 'cancelled') return false;
          if (params.invoiceId && i.id !== params.invoiceId) return false;
          return true;
        })
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

      if (params.invoiceId && candidates.length === 0) {
        throw new Error(`No open balance found on supplier invoice ${params.invoiceId}.`);
      }

      if (params.invoiceId) {
        const target = candidates[0]!;
        const targetOpen = subMoney(target.totalAmount, target.paidAmount);
        if (params.amount > targetOpen) {
          throw new Error(
            `Payment (${params.amount}) exceeds invoice ${target.invoiceNo} open balance (${targetOpen}).`
          );
        }
      }

      let remaining = params.amount;
      const allocatedInvoiceIds: string[] = [];
      for (const inv of candidates) {
        if (remaining <= 0) break;
        const invOpen = subMoney(inv.totalAmount, inv.paidAmount);
        const apply = remaining < invOpen ? remaining : invOpen;
        inv.paidAmount = addMoney(inv.paidAmount, apply);
        remaining = subMoney(remaining, apply);
        inv.status = inv.paidAmount >= inv.totalAmount ? 'paid' : 'partially_paid';
        allocatedInvoiceIds.push(inv.id);
      }

      const paidAt = params.paidAt ?? nowIso();
      const payment: SupplierPayment = {
        id: generateUuid(),
        businessId: business.id,
        supplierId: supplier.id,
        amount: params.amount,
        paymentMethod: params.paymentMethod,
        reference: params.reference,
        allocatedInvoiceIds,
        paidAt,
        createdBy: actor.id,
      };
      this.state.supplierPayments.push(payment);

      const creditAccount = params.paymentMethod === 'cash' ? '1000' : '1020';
      this.postJournal({
        sourceType: 'supplier_payment',
        sourceId: payment.id,
        description: `AP payment to ${supplier.name}`,
        createdBy: actor.id,
        postingDate: paidAt.slice(0, 10),
        lines: [
          { accountCode: '2000', debit: params.amount, credit: minor(0), currency: business.currency },
          { accountCode: creditAccount, debit: minor(0), credit: params.amount, currency: business.currency },
        ],
      });

      const newBalance = this.getSupplierBalance(supplier.id);
      this.recordAuditAndSync(actor.id, 'ap.payment_recorded', 'supplier', supplier.id, {
        amount: params.amount,
        method: params.paymentMethod,
        allocatedInvoiceIds,
        newBalance,
      });
      return { payment: clone(payment), newBalance };
    });
  }

  getAccountsPayableAging(asOfDate: string = nowIso().slice(0, 10)): AgingBucketSummary[] {
    const asOfMs = new Date(`${asOfDate}T00:00:00Z`).getTime();
    const summaries: AgingBucketSummary[] = [];

    for (const supplier of this.state.suppliers) {
      let b0 = 0;
      let b31 = 0;
      let b61 = 0;
      let b90 = 0;

      for (const inv of this.state.supplierInvoices) {
        if (inv.supplierId !== supplier.id || inv.status === 'paid' || inv.status === 'cancelled') {
          continue;
        }
        const open = inv.totalAmount - inv.paidAmount;
        if (open <= 0) continue;
        const invMs = new Date(`${inv.invoiceDate}T00:00:00Z`).getTime();
        const ageDays = Math.max(0, Math.floor((asOfMs - invMs) / 86400000));
        if (ageDays <= 30) b0 += open;
        else if (ageDays <= 60) b31 += open;
        else if (ageDays <= 90) b61 += open;
        else b90 += open;
      }

      const total = b0 + b31 + b61 + b90;
      if (total > 0) {
        summaries.push({
          entityId: supplier.id,
          entityName: supplier.name,
          current0To30: minor(b0),
          days31To60: minor(b31),
          days61To90: minor(b61),
          over90Days: minor(b90),
          totalOutstanding: minor(total),
        });
      }
    }

    return summaries;
  }

  // ---------------------------------------------------------------------------
  // M8.6: Supplier Returns & Debit Notes
  // ---------------------------------------------------------------------------

  createSupplierReturn(params: {
    actorId: string;
    supplierId: string;
    warehouseId: string;
    reason: string;
    settlementMode: 'ap_debit_note' | 'cash_refund';
    invoiceId?: string;
    lines: readonly {
      productId: string;
      quantityScaled: number;
      unitCostOverride?: MinorUnits;
      batchNo?: string;
    }[];
  }): SupplierReturn {
    return this.runInTransaction(() => {
      const business = this.requireBusiness();
      const actor = this.requireUser(params.actorId);
      assertPermission(actor, 'purchasing.manage');
      const supplier = this.state.suppliers.find((s) => s.id === params.supplierId);
      if (!supplier) throw new Error(`Supplier not found: ${params.supplierId}`);
      const warehouse = this.state.warehouses.find((w) => w.id === params.warehouseId);
      if (!warehouse) throw new Error(`Warehouse not found: ${params.warehouseId}`);
      if (params.lines.length === 0) {
        throw new Error('Supplier return must contain at least one line.');
      }
      const reason = assertNonEmpty(params.reason, 'supplierReturn.reason');

      const returnId = generateUuid();
      const debitNoteNo = formatDocumentNumber('DN', this.state.supplierReturns.length + 1);
      let totalAmount = minor(0);
      const items: SupplierReturnItem[] = [];

      for (const line of params.lines) {
        assertSafePositiveInt(line.quantityScaled, 'quantityScaled');
        const product = this.state.products.find((p) => p.id === line.productId);
        if (!product) throw new Error(`Product not found: ${line.productId}`);
        const bal = this.getOrCreateBalance(product.id, warehouse.id);
        const unitCost = line.unitCostOverride ?? bal.avgUnitCost;
        assertSafeNonNegativeInt(unitCost, 'unitCost');

        if (product.trackingType === 'batch_expiry' || line.batchNo) {
          if (!line.batchNo) {
            throw new Error(`Batch number is required to return batch-tracked product "${product.name}".`);
          }
          this.upsertBatchStock({
            productId: product.id,
            warehouseId: warehouse.id,
            batchNo: line.batchNo,
            quantityDeltaScaled: -line.quantityScaled,
            unitCost,
          });
        }

        this.applyStockMovement({
          productId: product.id,
          warehouseId: warehouse.id,
          movementType: 'supplier_return',
          quantityDeltaScaled: -line.quantityScaled,
          unitCost,
          referenceType: 'supplier_return',
          referenceId: returnId,
          batchNo: line.batchNo,
          notes: reason,
          createdBy: actor.id,
        });

        const lineTotal = minor(
          Number((BigInt(line.quantityScaled) * BigInt(unitCost) + 500n) / 1000n)
        );
        totalAmount = addMoney(totalAmount, lineTotal);
        items.push({
          id: generateUuid(),
          supplierReturnId: returnId,
          productId: product.id,
          quantityScaled: line.quantityScaled,
          unitCost,
          lineTotal,
          batchNo: line.batchNo,
        });
      }

      const allocatedInvoiceIds: string[] = [];
      if (params.settlementMode === 'ap_debit_note') {
        const openBalance = this.getSupplierBalance(supplier.id);
        if (totalAmount > openBalance) {
          throw new Error(
            `Debit note (${totalAmount}) exceeds supplier open AP balance (${openBalance}). Use cash_refund mode for paid invoices.`
          );
        }
        const candidates = this.state.supplierInvoices
          .filter((i) => {
            if (i.supplierId !== supplier.id) return false;
            if (i.status === 'paid' || i.status === 'cancelled') return false;
            if (params.invoiceId && i.id !== params.invoiceId) return false;
            return true;
          })
          .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

        if (params.invoiceId && candidates.length === 0) {
          throw new Error(`No open balance found on supplier invoice ${params.invoiceId}.`);
        }

        let remaining = totalAmount;
        for (const inv of candidates) {
          if (remaining <= 0) break;
          const invOpen = subMoney(inv.totalAmount, inv.paidAmount);
          const apply = remaining < invOpen ? remaining : invOpen;
          inv.paidAmount = addMoney(inv.paidAmount, apply);
          remaining = subMoney(remaining, apply);
          inv.status = inv.paidAmount >= inv.totalAmount ? 'paid' : 'partially_paid';
          allocatedInvoiceIds.push(inv.id);
        }
        if (remaining > 0) {
          throw new Error(`Could not allocate full debit note (${remaining} unallocated).`);
        }

        if (totalAmount > 0) {
          this.postJournal({
            sourceType: 'supplier_return',
            sourceId: returnId,
            description: `Debit note ${debitNoteNo} to ${supplier.name}: ${reason}`,
            createdBy: actor.id,
            lines: [
              { accountCode: '2000', debit: totalAmount, credit: minor(0), currency: business.currency },
              { accountCode: '1200', debit: minor(0), credit: totalAmount, currency: business.currency },
            ],
          });
        }
      } else {
        if (totalAmount > 0) {
          this.postJournal({
            sourceType: 'supplier_return',
            sourceId: returnId,
            description: `Supplier cash refund ${debitNoteNo} from ${supplier.name}: ${reason}`,
            createdBy: actor.id,
            lines: [
              { accountCode: '1000', debit: totalAmount, credit: minor(0), currency: business.currency },
              { accountCode: '1200', debit: minor(0), credit: totalAmount, currency: business.currency },
            ],
          });
        }
      }

      const sr: SupplierReturn = {
        id: returnId,
        businessId: business.id,
        supplierId: supplier.id,
        warehouseId: warehouse.id,
        debitNoteNo,
        settlementMode: params.settlementMode,
        totalAmount,
        reason,
        items,
        allocatedInvoiceIds,
        createdBy: actor.id,
        createdAt: nowIso(),
      };
      this.state.supplierReturns.push(sr);
      this.recordAuditAndSync(actor.id, 'supplier.returned', 'supplier_return', returnId, {
        debitNoteNo,
        supplierId: supplier.id,
        settlementMode: params.settlementMode,
        totalAmount,
      });
      return clone(sr);
    });
  }

  listSupplierReturns(supplierId?: string): SupplierReturn[] {
    return clone(
      this.state.supplierReturns.filter((r) => !supplierId || r.supplierId === supplierId)
    );
  }

  // ---------------------------------------------------------------------------
  // M7.7: Bank Accounts & Bank Reconciliation
  // ---------------------------------------------------------------------------

  createBankAccount(params: {
    actorId: string;
    name: string;
    bankName: string;
    accountNumber: string;
    currency?: CurrencyCode;
  }): BankAccount {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'finance.reconcile');
    const business = this.requireBusiness();
    const raw = assertNonEmpty(params.accountNumber, 'bankAccount.accountNumber').replace(/\s+/g, '');
    const last4 = raw.length >= 4 ? raw.slice(-4) : raw;
    const maskedAccountNumber = `****${last4}`;

    const account: BankAccount = {
      id: generateUuid(),
      businessId: business.id,
      name: assertNonEmpty(params.name, 'bankAccount.name'),
      bankName: assertNonEmpty(params.bankName, 'bankAccount.bankName'),
      maskedAccountNumber,
      currency: params.currency ?? business.currency,
      createdAt: nowIso(),
    };
    this.state.bankAccounts.push(account);
    // Audit log strictly stores masked number only (never raw account number)
    this.recordAuditAndSync(actor.id, 'bank_account.created', 'bank_account', account.id, {
      name: account.name,
      bankName: account.bankName,
      maskedAccountNumber,
    });
    return clone(account);
  }

  listBankAccounts(): BankAccount[] {
    return clone(this.state.bankAccounts);
  }

  recordBankTransaction(params: {
    actorId: string;
    bankAccountId: string;
    transactionDate: string;
    amount: MinorUnits;
    description: string;
    reference?: string;
  }): BankTransaction {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'finance.reconcile');
    const account = this.state.bankAccounts.find((b) => b.id === params.bankAccountId);
    if (!account) throw new Error(`Bank account not found: ${params.bankAccountId}`);
    if (!Number.isSafeInteger(params.amount) || params.amount === 0) {
      throw new Error('Bank transaction amount must be a non-zero safe integer.');
    }
    const txDate = assertNonEmpty(params.transactionDate, 'bankTxn.transactionDate').slice(0, 10);
    const reference = params.reference?.trim() || undefined;
    if (
      reference &&
      this.state.bankTransactions.some(
        (t) =>
          t.bankAccountId === account.id &&
          t.transactionDate === txDate &&
          t.amount === params.amount &&
          t.reference?.toLowerCase() === reference.toLowerCase()
      )
    ) {
      throw new Error(`Duplicate bank statement transaction reference: ${reference}`);
    }

    const txn: BankTransaction = {
      id: generateUuid(),
      bankAccountId: account.id,
      transactionDate: txDate,
      amount: params.amount,
      reference,
      description: assertNonEmpty(params.description, 'bankTxn.description'),
      status: 'unreconciled',
      createdAt: nowIso(),
    };
    this.state.bankTransactions.push(txn);
    return clone(txn);
  }

  listBankTransactions(bankAccountId: string): BankTransaction[] {
    return clone(this.state.bankTransactions.filter((t) => t.bankAccountId === bankAccountId));
  }

  matchBankTransaction(params: {
    actorId: string;
    bankTransactionId: string;
    journalEntryId: string;
  }): BankTransaction {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'finance.reconcile');
    const txn = this.state.bankTransactions.find((t) => t.id === params.bankTransactionId);
    if (!txn) throw new Error(`Bank transaction not found: ${params.bankTransactionId}`);
    if (txn.status === 'reconciled') {
      throw new Error('Cannot re-match an already reconciled bank transaction.');
    }
    if (
      this.state.bankTransactions.some(
        (t) => t.id !== txn.id && t.matchedJournalEntryId === params.journalEntryId
      )
    ) {
      throw new Error(`Journal entry ${params.journalEntryId} is already matched to another bank transaction.`);
    }

    const entry = this.state.journalEntries.find((e) => e.id === params.journalEntryId);
    if (!entry) throw new Error(`Journal entry not found: ${params.journalEntryId}`);

    let glBankNet = 0n;
    let touchesBank = false;
    for (const line of entry.lines) {
      if (line.accountCode === '1020') {
        touchesBank = true;
        glBankNet += BigInt(line.debit) - BigInt(line.credit);
      }
    }
    if (!touchesBank) {
      throw new Error(`Journal entry ${entry.entryNo} does not affect GL 1020 (Bank Account).`);
    }
    if (Number(glBankNet) !== txn.amount) {
      throw new Error(
        `Bank transaction amount (${txn.amount}) does not match GL 1020 net amount (${Number(glBankNet)}) on ${entry.entryNo}.`
      );
    }

    txn.matchedJournalEntryId = entry.id;
    txn.status = 'matched';
    return clone(txn);
  }

  completeBankReconciliation(params: {
    actorId: string;
    bankAccountId: string;
    period: string;
    statementClosingBalance: MinorUnits;
  }): BankReconciliation {
    return this.runInTransaction(() => {
      const actor = this.requireUser(params.actorId);
      assertPermission(actor, 'finance.reconcile');
      const account = this.state.bankAccounts.find((b) => b.id === params.bankAccountId);
      if (!account) throw new Error(`Bank account not found: ${params.bankAccountId}`);
      if (!/^\d{4}-\d{2}$/.test(params.period)) {
        throw new Error('Reconciliation period must be in YYYY-MM format.');
      }

      const periodTxns = this.state.bankTransactions.filter(
        (t) => t.bankAccountId === account.id && t.transactionDate.slice(0, 7) <= params.period
      );
      const matchedTxns = periodTxns.filter(
        (t) => t.status === 'matched' || t.status === 'reconciled'
      );
      const unreconciledCount = periodTxns.filter((t) => t.status === 'unreconciled').length;
      const matchedBookBalance = sumMoney(matchedTxns.map((t) => t.amount));
      const varianceAmount = subMoney(params.statementClosingBalance, matchedBookBalance);
      const isBalanced = varianceAmount === 0 && unreconciledCount === 0;

      if (isBalanced) {
        for (const t of matchedTxns) {
          t.status = 'reconciled';
        }
      }

      const rec: BankReconciliation = {
        id: generateUuid(),
        bankAccountId: account.id,
        period: params.period,
        statementClosingBalance: params.statementClosingBalance,
        matchedBookBalance,
        varianceAmount,
        unreconciledCount,
        status: isBalanced ? 'balanced' : 'discrepancy',
        reconciledBy: actor.id,
        reconciledAt: nowIso(),
      };
      this.state.bankReconciliations.push(rec);
      this.recordAuditAndSync(actor.id, 'bank.reconciled', 'bank_reconciliation', rec.id, {
        bankAccountId: account.id,
        period: params.period,
        status: rec.status,
        varianceAmount,
      });
      return clone(rec);
    });
  }

  listBankReconciliations(bankAccountId?: string): BankReconciliation[] {
    return clone(
      this.state.bankReconciliations.filter(
        (r) => !bankAccountId || r.bankAccountId === bankAccountId
      )
    );
  }

  // ---------------------------------------------------------------------------
  // M7: Cash Sessions, Expenses, Periods & Financial Statements
  // ---------------------------------------------------------------------------

  openCashSession(actorId: string, registerId: string, openingAmount: MinorUnits): CashSession {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'cash.open_shift');
    if (this.state.cashSessions.some((s) => s.registerId === registerId && s.status === 'open')) {
      throw new Error('A cash session is already open for this register.');
    }
    const session: CashSession = {
      id: generateUuid(),
      registerId,
      cashierId: actor.id,
      openingAmount,
      expectedClosingAmount: openingAmount,
      status: 'open',
      openedAt: nowIso(),
    };
    this.state.cashSessions.push(session);
    return session;
  }

  closeCashSession(actorId: string, sessionId: string, countedClosingAmount: MinorUnits): CashSession {
    return this.runInTransaction(() => {
      const business = this.requireBusiness();
      const actor = this.requireUser(actorId);
      assertPermission(actor, 'cash.close_shift');
      const session = this.state.cashSessions.find((s) => s.id === sessionId);
      if (!session || session.status !== 'open') {
        throw new Error('Open cash session not found.');
      }
      const variance = subMoney(countedClosingAmount, session.expectedClosingAmount);
      session.countedClosingAmount = countedClosingAmount;
      session.varianceAmount = variance;
      session.status = 'closed';
      session.closedAt = nowIso();

      if (variance > 0) {
        this.postJournal({
          sourceType: 'cash_variance',
          sourceId: session.id,
          description: 'Cash overage on shift close',
          createdBy: actor.id,
          lines: [
            { accountCode: '1000', debit: variance, credit: minor(0), currency: business.currency },
            { accountCode: '4200', debit: minor(0), credit: variance, currency: business.currency },
          ],
        });
      } else if (variance < 0) {
        const abs = minor(Math.abs(variance));
        this.postJournal({
          sourceType: 'cash_variance',
          sourceId: session.id,
          description: 'Cash shortage on shift close',
          createdBy: actor.id,
          lines: [
            { accountCode: '6200', debit: abs, credit: minor(0), currency: business.currency },
            { accountCode: '1000', debit: minor(0), credit: abs, currency: business.currency },
          ],
        });
      }
      return session;
    });
  }

  recordExpense(params: {
    actorId: string;
    category: string;
    description: string;
    amount: MinorUnits;
    paymentMethod: PaymentMethodType;
  }): Expense {
    return this.runInTransaction(() => {
      const business = this.requireBusiness();
      const actor = this.requireUser(params.actorId);
      assertPermission(actor, 'finance.expenses');
      assertSafePositiveInt(params.amount, 'expense.amount');
      const ts = nowIso();
      const expense: Expense = {
        id: generateUuid(),
        businessId: business.id,
        category: assertNonEmpty(params.category, 'expense.category'),
        description: assertNonEmpty(params.description, 'expense.description'),
        amount: params.amount,
        paymentMethod: params.paymentMethod,
        expenseDate: ts.slice(0, 10),
        createdBy: actor.id,
        createdAt: ts,
      };
      this.state.expenses.push(expense);
      const creditAcc = params.paymentMethod === 'cash' ? '1000' : '1020';
      this.postJournal({
        sourceType: 'expense',
        sourceId: expense.id,
        description: `Expense: ${expense.description}`,
        createdBy: actor.id,
        lines: [
          { accountCode: '6000', debit: params.amount, credit: minor(0), currency: business.currency },
          { accountCode: creditAcc, debit: minor(0), credit: params.amount, currency: business.currency },
        ],
      });
      return expense;
    });
  }

  closeAccountingPeriod(actorId: string, yearMonth: string, approvalId?: string): void {
    const actor = this.requireUser(actorId);
    this.authorizeActionWithApproval(actor, 'finance.reconcile', approvalId);
    if (!/^\d{4}-\d{2}$/.test(yearMonth)) {
      throw new Error('Period must be in YYYY-MM format.');
    }
    if (!this.state.closedPeriods.includes(yearMonth)) {
      this.state.closedPeriods.push(yearMonth);
    }
  }

  getTrialBalance(): TrialBalanceReport {
    return computeTrialBalance(this.state.accounts, this.state.journalEntries);
  }

  getProfitAndLoss(): ProfitAndLossReport {
    return computeProfitAndLoss(this.getTrialBalance());
  }

  getBalanceSheet(): BalanceSheetReport {
    return computeBalanceSheet(this.getTrialBalance());
  }

  getSalesAnalytics(actorId: string, filter?: SalesReportFilter): SalesAnalyticsReport {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'reports.view');
    return buildSalesAnalyticsReport(this.state, filter);
  }

  getInventoryValuationReport(
    actorId: string,
    warehouseId?: string
  ): InventoryValuationReport {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'reports.view');
    return buildInventoryValuationReport(this.state, warehouseId);
  }

  getReorderAlerts(actorId: string, warehouseId?: string): ReorderAlertRow[] {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'reports.view');
    return buildReorderAlertReport(this.state, warehouseId);
  }

  getStockMovementReport(
    actorId: string,
    filter?: StockMovementFilter
  ): StockMovementReport {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'reports.view');
    return buildStockMovementReport(this.state, filter);
  }

  getOutstandingBalancesReport(
    actorId: string,
    asOfDate?: string
  ): OutstandingBalancesReport {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'reports.view');
    return buildOutstandingBalancesReport(this.state, asOfDate);
  }

  rebuildSummarySnapshots(actorId: string, summaryDate: string): SummarySnapshotBundle {
    return this.runInTransaction(() => {
      const actor = this.requireUser(actorId);
      assertPermission(actor, 'reports.view');
      const bundle = buildSummarySnapshotsForDate(this.state, summaryDate);

      this.state.dailySalesSummaries = [
        ...this.state.dailySalesSummaries.filter((d) => d.summaryDate !== summaryDate),
        bundle.dailySalesSummary,
      ];
      this.state.productSalesSummaries = [
        ...this.state.productSalesSummaries.filter((p) => p.summaryDate !== summaryDate),
        ...bundle.productSalesSummaries,
      ];
      this.state.cashierSalesSummaries = [
        ...this.state.cashierSalesSummaries.filter((c) => c.summaryDate !== summaryDate),
        ...bundle.cashierSalesSummaries,
      ];
      this.state.inventoryValuationSnapshots = [
        ...this.state.inventoryValuationSnapshots.filter((v) => v.snapshotDate !== summaryDate),
        ...bundle.inventoryValuationSnapshots,
      ];

      return clone(bundle);
    });
  }

  verifySummarySnapshots(
    actorId: string,
    summaryDate: string
  ): { isReconciled: boolean; discrepancies: string[] } {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'reports.view');
    return verifySnapshotsAgainstLedger(this.state, summaryDate);
  }

  exportReport(
    actorId: string,
    kind: ExportReportKind,
    format: ExportFormat,
    filter?: SalesReportFilter
  ): GeneratedExportFile {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'reports.view');
    const currency = this.state.business?.currency ?? 'LKR';

    if (kind === 'sales_analytics') {
      const report = buildSalesAnalyticsReport(this.state, filter);
      return generateReportExportFile(
        salesReportToExportDoc(report, currency),
        format,
        'sales-analytics'
      );
    }
    if (kind === 'inventory_valuation') {
      const report = buildInventoryValuationReport(this.state);
      return generateReportExportFile(
        inventoryValuationToExportDoc(report, currency),
        format,
        'inventory-valuation'
      );
    }
    const tb = this.getTrialBalance();
    return generateReportExportFile(
      trialBalanceToExportDoc(tb, currency),
      format,
      'trial-balance'
    );
  }

  // ---------------------------------------------------------------------------
  // Queries & Backup / Restore
  // ---------------------------------------------------------------------------

  getSnapshot(): PosStateSnapshot {
    return clone(this.state);
  }

  async exportBackup(crypto?: BackupCryptoAdapter): Promise<BackupEnvelope> {
    const business = this.requireBusiness();
    const deviceId = this.state.devices[0]?.id ?? 'local-device';
    const envelope = await createBackupEnvelope(
      this.state,
      {
        schemaVersion: this.state.schemaVersion,
        businessId: business.id,
        deviceId,
      },
      crypto
    );
    this.state.backupHistory = pruneBackupHistory(
      [...this.state.backupHistory, envelope.manifest],
      20
    );
    return envelope;
  }

  async runScheduledBackup(params: {
    actorId: string;
    intervalHours: number;
    retentionCount?: number;
    nowIsoOverride?: string;
    crypto?: BackupCryptoAdapter;
  }): Promise<{ ran: boolean; envelope?: BackupEnvelope }> {
    const actor = this.requireUser(params.actorId);
    assertPermission(actor, 'backup.manage');
    const latest = this.state.backupHistory[0]?.createdAt;
    if (!isBackupDue(latest, params.intervalHours, params.nowIsoOverride)) {
      return { ran: false };
    }
    const envelope = await this.exportBackup(params.crypto);
    if (params.retentionCount !== undefined) {
      this.state.backupHistory = pruneBackupHistory(
        this.state.backupHistory,
        params.retentionCount
      );
    }
    return { ran: true, envelope };
  }

  async verifyBackupEnvelope(
    envelope: BackupEnvelope,
    crypto?: BackupCryptoAdapter
  ): Promise<{ valid: boolean; manifest?: BackupManifest; error?: string }> {
    try {
      const extracted = await verifyAndExtractBackup<PosStateSnapshot>(envelope, crypto);
      if (!extracted.business || !Array.isArray(extracted.journalEntries)) {
        return { valid: false, error: 'Invalid backup payload structure.' };
      }
      return { valid: true, manifest: envelope.manifest };
    } catch (e) {
      return { valid: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async restoreBackup(envelope: BackupEnvelope, crypto?: BackupCryptoAdapter): Promise<void> {
    const preRestoreCheckpoint = clone(this.state);
    try {
      const extracted = await verifyAndExtractBackup<PosStateSnapshot>(envelope, crypto);
      if (!extracted.business || !Array.isArray(extracted.journalEntries)) {
        throw new Error('Invalid backup payload structure.');
      }
      this.state = clone(extracted);
    } catch (e) {
      this.state = preRestoreCheckpoint;
      throw e;
    }
  }

  async restoreBackupAsActor(
    actorId: string,
    envelope: BackupEnvelope,
    crypto?: BackupCryptoAdapter
  ): Promise<void> {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'backup.manage');
    await this.restoreBackup(envelope, crypto);
  }

  recordSyncEvent(params: {
    actorId: string;
    deviceId: string;
    entityType: string;
    entityId: string;
    eventType: string;
    payload: unknown;
    reversesEventId?: string;
  }): SyncEvent {
    const actor = this.requireUser(params.actorId);
    const ev = enqueueSyncEvent(this.state.syncEvents, {
      deviceId: params.deviceId,
      userId: actor.id,
      entityType: params.entityType,
      entityId: params.entityId,
      eventType: params.eventType,
      payload: params.payload,
      reversesEventId: params.reversesEventId,
    });
    this.state.syncEvents.push(ev);
    this.state.syncSeq = ev.localSeq;
    return clone(ev);
  }

  getSyncQueueSummary(): SyncQueueSummary {
    return summarizeSyncQueue(this.state.syncEvents);
  }

  listSyncEvents(status?: SyncEvent['status']): SyncEvent[] {
    const list = status
      ? this.state.syncEvents.filter((e) => e.status === status)
      : this.state.syncEvents;
    return clone(list);
  }

  listSyncConflicts(onlyUnresolved = false): SyncConflictRecord[] {
    const list = onlyUnresolved
      ? this.state.syncConflicts.filter((c) => !c.resolution)
      : this.state.syncConflicts;
    return clone(list);
  }

  flagSyncConflict(actorId: string, syncEventId: string, conflictReason: string): SyncConflictRecord {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'settings.manage');
    const ev = this.state.syncEvents.find((e) => e.id === syncEventId);
    if (!ev) throw new Error('Sync event not found.');
    ev.status = 'conflict';
    const conflict = createConflictRecord(syncEventId, conflictReason);
    this.state.syncConflicts.push(conflict);
    return clone(conflict);
  }

  resolveSyncConflict(
    actorId: string,
    conflictId: string,
    resolution: SyncConflictResolution
  ): SyncConflictRecord {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'settings.manage');
    const conflict = this.state.syncConflicts.find((c) => c.id === conflictId);
    if (!conflict) throw new Error('Sync conflict not found.');
    conflict.resolution = resolution;
    const ev = this.state.syncEvents.find((e) => e.id === conflict.syncEventId);
    if (ev) {
      ev.status = resolution === 'accept_server' ? 'synced' : 'pending';
    }
    return clone(conflict);
  }

  async flushSyncQueue(
    actorId: string,
    transport?: SyncTransport
  ): Promise<{ pushed: number; conflicts: number; skippedOffline: boolean }> {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'settings.manage');
    if (!transport) {
      return { pushed: 0, conflicts: 0, skippedOffline: true };
    }
    const pending = this.state.syncEvents.filter((e) => e.status === 'pending');
    if (pending.length === 0) {
      return { pushed: 0, conflicts: 0, skippedOffline: false };
    }
    const res = await transport.pushEvents(clone(pending));
    const acceptedSet = new Set(res.acceptedIds);
    for (const ev of this.state.syncEvents) {
      if (acceptedSet.has(ev.id)) {
        ev.status = 'synced';
      }
    }
    for (const c of res.conflicts) {
      const ev = this.state.syncEvents.find((e) => e.id === c.syncEventId);
      if (ev) ev.status = 'conflict';
      this.state.syncConflicts.push(createConflictRecord(c.syncEventId, c.conflictReason));
    }
    if (res.serverCursor > this.state.lastSyncCursor) {
      this.state.lastSyncCursor = res.serverCursor;
    }
    return {
      pushed: res.acceptedIds.length,
      conflicts: res.conflicts.length,
      skippedOffline: false,
    };
  }

  async uploadBackupToRemote(
    actorId: string,
    envelope: BackupEnvelope,
    provider: RemoteBackupProvider
  ): Promise<{ remoteKey: string; uploadedAt: string }> {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'backup.manage');
    return provider.uploadBackup(envelope);
  }
}
