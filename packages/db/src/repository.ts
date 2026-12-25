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
  addMoney,
  computeWeightedAverageCost,
  minor,
  subMoney,
  sumMoney,
  type CurrencyCode,
  type MinorUnits,
} from '../../core/src/money';
import { transitionPaymentState } from '../../core/src/payment-state-machine';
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
  AuditLogEntry,
  Branch,
  Business,
  BusinessMode,
  BusinessSettings,
  CartLineInput,
  CashSession,
  Category,
  Customer,
  DefaultRoleName,
  DeviceRecord,
  Expense,
  HeldOrder,
  JournalEntry,
  JournalLineInput,
  LocaleCode,
  PaymentAllocationInput,
  PaymentMethodType,
  Product,
  ProductTrackingType,
  Register,
  Sale,
  SaleItem,
  SalePayment,
  SaleReturn,
  SaleReturnItem,
  StockBalance,
  StockMovement,
  StockMovementType,
  Supplier,
  SyncEvent,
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
import { createBackupEnvelope, verifyAndExtractBackup, type BackupCryptoAdapter, type BackupEnvelope } from './backup';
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
  warehouses: Warehouse[];
  stockBalances: StockBalance[];
  stockMovements: StockMovement[];
  customers: Customer[];
  suppliers: Supplier[];
  accounts: Account[];
  journalEntries: JournalEntry[];
  journalSeq: number;
  sales: Sale[];
  saleReturns: SaleReturn[];
  heldOrders: HeldOrder[];
  activeCart: CartLineInput[];
  cashSessions: CashSession[];
  expenses: Expense[];
  auditLogs: AuditLogEntry[];
  syncEvents: SyncEvent[];
  syncSeq: number;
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
    warehouses: [],
    stockBalances: [],
    stockMovements: [],
    customers: [],
    suppliers: [],
    accounts: [],
    journalEntries: [],
    journalSeq: 0,
    sales: [],
    saleReturns: [],
    heldOrders: [],
    activeCart: [],
    cashSessions: [],
    expenses: [],
    auditLogs: [],
    syncEvents: [],
    syncSeq: 0,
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
  lines: readonly CartLineInput[];
  payments: readonly PaymentAllocationInput[];
  cartDiscountType?: 'fixed' | 'bps';
  cartDiscountValue?: number;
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

  receiveOpeningStock(params: {
    actorId: string;
    productId: string;
    warehouseId: string;
    quantityScaled: number;
    unitCost: MinorUnits;
    batchNo?: string;
    expiryDate?: string;
  }): StockMovement {
    return this.runInTransaction(() => {
      const actor = this.requireUser(params.actorId);
      assertPermission(actor, 'inventory.adjust');
      assertSafePositiveInt(params.quantityScaled, 'quantityScaled');
      const business = this.requireBusiness();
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

  // ---------------------------------------------------------------------------
  // M9: Customers & Suppliers (M8)
  // ---------------------------------------------------------------------------

  createCustomer(params: {
    name: string;
    phone?: string;
    email?: string;
    creditLimit?: MinorUnits;
  }): Customer {
    const business = this.requireBusiness();
    const customer: Customer = {
      id: generateUuid(),
      businessId: business.id,
      name: assertNonEmpty(params.name, 'customer.name'),
      phone: params.phone,
      email: params.email,
      creditLimit: params.creditLimit ?? minor(0),
      loyaltyPoints: 0,
      createdAt: nowIso(),
    };
    this.state.customers.push(customer);
    return customer;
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

  /** M8.3: Goods Received Note atomically updating stock, weighted-average cost & AP ledger. */
  receiveGoods(params: {
    actorId: string;
    supplierId: string;
    warehouseId: string;
    lines: readonly { productId: string; quantityScaled: number; unitCost: MinorUnits; batchNo?: string; expiryDate?: string }[];
  }): { grnNo: string; totalCost: MinorUnits } {
    return this.runInTransaction(() => {
      const actor = this.requireUser(params.actorId);
      assertPermission(actor, 'purchasing.manage');
      const business = this.requireBusiness();
      const supplier = this.state.suppliers.find((s) => s.id === params.supplierId);
      if (!supplier) throw new Error(`Supplier not found: ${params.supplierId}`);
      if (params.lines.length === 0) throw new Error('GRN must contain at least one line.');

      const grnId = generateUuid();
      const grnNo = formatDocumentNumber('GRN', this.state.stockMovements.length + 1);
      let totalCost = minor(0);

      for (const line of params.lines) {
        assertSafePositiveInt(line.quantityScaled, 'quantityScaled');
        assertSafeNonNegativeInt(line.unitCost, 'unitCost');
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
      }

      if (totalCost > 0) {
        this.postJournal({
          sourceType: 'grn',
          sourceId: grnId,
          description: `Goods receipt ${grnNo} from ${supplier.name}`,
          createdBy: actor.id,
          lines: [
            { accountCode: '1200', debit: totalCost, credit: minor(0), currency: business.currency },
            { accountCode: '2000', debit: minor(0), credit: totalCost, currency: business.currency },
          ],
        });
      }
      this.recordAuditAndSync(actor.id, 'grn.received', 'grn', grnId, { grnNo, totalCost });
      return { grnNo, totalCost };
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

      // Build pricing inputs capturing price & tax snapshots
      const pricingInputs = input.lines.map((line) => {
        assertSafePositiveInt(line.quantityScaled, 'quantityScaled');
        const product = this.state.products.find((p) => p.id === line.productId);
        if (!product) throw new Error(`Product not found: ${line.productId}`);
        const taxRule = product.taxId
          ? this.state.taxRules.find((t) => t.id === product.taxId && t.isActive)
          : undefined;
        return {
          productId: product.id,
          quantityScaled: line.quantityScaled,
          unitPrice: line.unitPriceOverride ?? product.basePrice,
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

      const pricing = calculateCartPricing(
        pricingInputs,
        settings.taxMode,
        input.cartDiscountType,
        input.cartDiscountValue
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
          if (p.amount > customer.creditLimit) {
            throw new Error(`Customer credit limit (${customer.creditLimit}) exceeded.`);
          }
          finalState = 'PENDING';
          pendingPaymentTotal = addMoney(pendingPaymentTotal, p.amount);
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
      const saleItems: SaleItem[] = pricing.lines.map((computed) => {
        const product = this.state.products.find((p) => p.id === computed.productId)!;
        const bal = this.getOrCreateBalance(product.id, input.warehouseId);
        const unitCost = bal.avgUnitCost;

        this.applyStockMovement({
          productId: product.id,
          warehouseId: input.warehouseId,
          movementType: 'sale_issue',
          quantityDeltaScaled: -computed.quantityScaled,
          unitCost,
          referenceType: 'sale',
          referenceId: saleId,
          createdBy: cashier.id,
        });

        if (product.trackingType !== 'service' && unitCost > 0) {
          const lineCogs = minor(
            Number((BigInt(unitCost) * BigInt(computed.quantityScaled) + 500n) / 1000n)
          );
          totalCogs = addMoney(totalCogs, lineCogs);
        }

        return {
          id: generateUuid(),
          saleId,
          productId: product.id,
          skuSnapshot: product.sku,
          nameSnapshot: product.name,
          quantityScaled: computed.quantityScaled,
          unitPrice: computed.unitPrice,
          unitCost,
          lineSubtotal: computed.lineSubtotal,
          discountAmount: computed.totalDiscount,
          taxAmount: computed.taxAmount,
          lineTotal: computed.lineTotal,
          taxRateBps: computed.taxRateBps,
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
        createdAt: ts,
      };
      this.state.sales.push(sale);
      this.state.activeCart = [];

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

      // Accrue loyalty points (1 point per LKR 100 spent)
      if (input.customerId && status === 'completed') {
        const customer = this.state.customers.find((c) => c.id === input.customerId);
        if (customer) {
          customer.loyaltyPoints += Math.floor(pricing.grandTotal / 10000);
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
  }): SaleReturn {
    return this.runInTransaction(() => {
      const business = this.requireBusiness();
      const actor = this.requireUser(params.actorId);
      assertPermission(actor, 'sales.refund');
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
            createdBy: actor.id,
          });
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

  closeAccountingPeriod(actorId: string, yearMonth: string): void {
    const actor = this.requireUser(actorId);
    assertPermission(actor, 'finance.reconcile');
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

  // ---------------------------------------------------------------------------
  // Queries & Backup / Restore
  // ---------------------------------------------------------------------------

  getSnapshot(): PosStateSnapshot {
    return clone(this.state);
  }

  async exportBackup(crypto?: BackupCryptoAdapter): Promise<BackupEnvelope> {
    const business = this.requireBusiness();
    const deviceId = this.state.devices[0]?.id ?? 'local-device';
    return createBackupEnvelope(
      this.state,
      {
        schemaVersion: this.state.schemaVersion,
        businessId: business.id,
        deviceId,
      },
      crypto
    );
  }

  async restoreBackup(envelope: BackupEnvelope, crypto?: BackupCryptoAdapter): Promise<void> {
    const extracted = await verifyAndExtractBackup<PosStateSnapshot>(envelope, crypto);
    if (!extracted.business || !Array.isArray(extracted.journalEntries)) {
      throw new Error('Invalid backup payload structure.');
    }
    this.state = clone(extracted);
  }
}
