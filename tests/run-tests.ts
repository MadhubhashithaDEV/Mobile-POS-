import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import {
  Logger,
  addMoney,
  buildVariableEan13,
  calculateCartPricing,
  computeWeightedAverageCost,
  extractInclusiveTax,
  formatDocumentNumber,
  formatMoney,
  generateUuid,
  hashPin,
  isModuleEnabled,
  isValidEan13CheckDigit,
  isValidUuid,
  minor,
  mulQuantity,
  parseMoney,
  parseQuantity,
  parseVariableWeightEan13,
  percentOf,
  sha256Hex,
  transitionPaymentState,
  verifyPin,
} from '../packages/core/src';
import {
  MIGRATIONS,
  NoopOfflineRemoteBackupProvider,
  PosRepository,
  createBackupEnvelope,
  createPassphraseBackupCrypto,
  evaluateStorageHealth,
  isBackupDue,
  listDeclaredTables,
  pruneBackupHistory,
  runIntegrityCheck,
  runMigrations,
  type AppliedMigrationRow,
  type RemoteBackupProvider,
  type SqlDatabaseAdapter,
  type SyncTransport,
} from '../packages/db/src';
import {
  DEFAULT_80MM_PROFILE,
  EscPosBuilder,
  MockBluetoothService,
  MockLankaQrProvider,
  MockNfcService,
  MockPrinterService,
  PrintJobQueue,
  buildSaleReceiptModel,
  renderReceiptToEscPos,
} from '../packages/hardware/src';
import { en, si, t, ta, type TranslationKey } from '../packages/i18n/src';
import { DARK_THEME, LIGHT_THEME, wcagContrastRatio } from '../packages/ui/src/tokens';

describe('M1.3 — Integer minor-unit LKR money math', () => {
  it('avoids floating-point drift on 0.10 + 0.20 === 0.30', () => {
    const sum = addMoney(parseMoney('0.10'), parseMoney('0.20'));
    assert.equal(sum, parseMoney('0.30'));
    assert.equal(formatMoney(sum, 'LKR'), 'LKR 0.30');
  });

  it('multiplies scaled quantities and computes bps percentages accurately', () => {
    const qty = parseQuantity('1.500');
    const unit = parseMoney('250.00');
    assert.equal(mulQuantity(unit, qty), parseMoney('375.00'));
    assert.equal(percentOf(parseMoney('10000.00'), 1800), parseMoney('1800.00'));
  });

  it('extracts inclusive tax and computes weighted-average cost', () => {
    // Gross LKR 118.00 at 18% inclusive -> Tax LKR 18.00
    assert.equal(extractInclusiveTax(parseMoney('118.00'), 1800), parseMoney('18.00'));
    // 10 @ 100 + 10 @ 120 -> avg 110
    const avg = computeWeightedAverageCost(10000, parseMoney('100.00'), 10000, parseMoney('120.00'));
    assert.equal(avg, parseMoney('110.00'));
  });
});

describe('M1.4/M1.7 — UUID, sequences, SHA-256, PIN & log redaction', () => {
  it('generates valid UUID v4 and collision-safe receipt numbers', () => {
    const id = generateUuid();
    assert.equal(isValidUuid(id), true);
    assert.equal(formatDocumentNumber('MAIN-R1', 42, '2026-12-26T00:00:00Z'), 'MAIN-R1-2026-000042');
  });

  it('matches NIST SHA-256 test vector for "abc"', () => {
    assert.equal(
      sha256Hex('abc'),
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });

  it('hashes and verifies salted PINs', () => {
    const { hash, salt } = hashPin('4829');
    assert.equal(verifyPin('4829', hash, salt), true);
    assert.equal(verifyPin('9999', hash, salt), false);
  });

  it('redacts sensitive payment credentials and PINs from logs', () => {
    const logger = new Logger();
    logger.info('payment attempt', { pin: '1234', cvv: '999', cardNumber: '4111111111111111', amount: 1000 });
    const ctx = logger.getHistory()[0]?.context as Record<string, unknown>;
    assert.equal(ctx.pin, '[REDACTED]');
    assert.equal(ctx.cvv, '[REDACTED]');
    assert.equal(ctx.cardNumber, '[REDACTED]');
    assert.equal(ctx.amount, 1000);
  });
});

describe('M1.5 & M10.1 — Localization parity & Business Modes', () => {
  it('has complete EN/SI/TA translation coverage with zero missing keys', () => {
    const keys = Object.keys(en) as TranslationKey[];
    for (const k of keys) {
      assert.ok(si[k] && si[k].length > 0, `Missing Sinhala translation for ${k}`);
      assert.ok(ta[k] && ta[k].length > 0, `Missing Tamil translation for ${k}`);
    }
    assert.equal(t('nav.pos', 'en'), 'New Sale');
    assert.equal(t('nav.pos', 'si'), 'නව විකිණුම');
    assert.equal(t('nav.pos', 'ta'), 'புதிய விற்பனை');
  });

  it('enables mode-specific modules across business modes', () => {
    assert.equal(isModuleEnabled('restaurant', 'restaurant'), true);
    assert.equal(isModuleEnabled('retail', 'restaurant'), false);
    assert.equal(isModuleEnabled('pharmacy', 'pharmacy_batches'), true);
    assert.equal(isModuleEnabled('supermarket', 'weighed_goods'), true);
    assert.equal(isModuleEnabled('wholesale', 'wholesale_pricing'), true);
    assert.equal(isModuleEnabled('service', 'services'), true);
  });
});

describe('M4.2 — Pricing, discount & configurable tax engine', () => {
  it('computes exclusive tax and proportional cart discount', () => {
    const result = calculateCartPricing(
      [
        { productId: 'p1', quantityScaled: 2000, unitPrice: parseMoney('500.00'), taxRateBps: 1000 },
        { productId: 'p2', quantityScaled: 1000, unitPrice: parseMoney('1000.00'), taxRateBps: 1000 },
      ],
      'exclusive',
      'fixed',
      parseMoney('200.00')
    );
    assert.equal(result.subtotal, parseMoney('2000.00'));
    assert.equal(result.discountTotal, parseMoney('200.00'));
    assert.equal(result.taxTotal, parseMoney('180.00'));
    assert.equal(result.grandTotal, parseMoney('1980.00'));
  });
});

describe('M6.1 — Payment lifecycle safety invariants', () => {
  it('blocks screenshot verification and unverified QR/bank settlement', () => {
    assert.throws(() =>
      transitionPaymentState('PENDING', 'VERIFIED', {
        method: 'lankaqr',
        source: 'screenshot',
      })
    );
    assert.throws(() =>
      transitionPaymentState('PENDING', 'VERIFIED', {
        method: 'bank_transfer',
        verifiedByProvider: false,
      })
    );
    assert.equal(
      transitionPaymentState('PENDING', 'VERIFIED', {
        method: 'lankaqr',
        verifiedByProvider: true,
        source: 'provider_callback',
      }),
      'VERIFIED'
    );
  });
});

describe('M2.1/M2.2 — SQL schema & migration runner', () => {
  it('declares all 16 domains with 95+ tables and immutability triggers', () => {
    const tables = listDeclaredTables();
    assert.ok(tables.length >= 95, `Expected >= 95 tables, found ${tables.length}`);
    for (const required of [
      'businesses',
      'users',
      'products',
      'stock_balances',
      'stock_movements',
      'sales',
      'sale_payments',
      'payment_transactions',
      'accounts',
      'journal_entries',
      'journal_lines',
      'customers',
      'suppliers',
      'expenses',
      'dining_tables',
      'audit_logs',
      'sync_events',
      'daily_sales_summaries',
    ]) {
      assert.ok(tables.includes(required), `Missing table: ${required}`);
    }
    const triggerSql = MIGRATIONS[1]!.sql;
    assert.ok(triggerSql.includes('trg_journal_entries_no_delete_posted'));
    assert.ok(triggerSql.includes('trg_journal_entries_no_update_posted'));
  });

  it('runs migrations idempotently and rejects checksum tampering', async () => {
    const applied: AppliedMigrationRow[] = [];
    const mockDb: SqlDatabaseAdapter = {
      async execAsync() {},
      async runAsync(sql, params) {
        if (sql.includes('INSERT INTO database_migrations') && params) {
          applied.push({
            version: params[0] as number,
            name: params[1] as string,
            checksum: params[2] as string,
            applied_at: params[3] as string,
          });
        }
        return { changes: 1 };
      },
      async getFirstAsync() { return null; },
      async getAllAsync() { return applied as never[]; },
      async withTransactionAsync(fn) { return fn(); },
    };

    const first = await runMigrations(mockDb);
    assert.deepEqual(first.appliedVersions, [1, 2, 3]);
    const second = await runMigrations(mockDb);
    assert.deepEqual(second.appliedVersions, []);

    applied[0]!.checksum = 'tampered-checksum';
    await assert.rejects(() => runMigrations(mockDb), /checksum mismatch/);
  });
});

describe('M2–M4, M7–M9 — End-to-end offline POS repository', () => {
  it('completes Plan.md §5.5 sale (LKR 10,000 sale, LKR 6,000 COGS -> LKR 4,000 gross profit) and balances all ledgers', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Colombo Mart',
      mode: 'retail',
      language: 'en',
      taxMode: 'exclusive',
      allowCreditSales: true,
      ownerName: 'Nimal Perera',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Colombo Fort',
      branchCode: 'CMB',
      registerName: 'Register 1',
      deviceName: 'Pixel 8',
      platform: 'android',
      openingCapital: parseMoney('50000.00'),
    });

    const authUser = repo.authenticateByPin('owner', '1234');
    assert.equal(authUser.id, setup.owner.id);

    const product = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'RICE-5KG',
      name: 'Samba Rice 5kg',
      costPrice: parseMoney('6000.00'),
      basePrice: parseMoney('10000.00'),
      barcodes: ['4791234567890'],
    });
    assert.equal(repo.findProductByBarcode('4791234567890')?.id, product.id);

    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: product.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 5000, // 5 units
      unitCost: parseMoney('6000.00'),
    });

    const session = repo.openCashSession(setup.owner.id, setup.register.id, parseMoney('5000.00'));

    // Atomic cash sale matching Plan.md §5.5
    const sale = repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      lines: [{ productId: product.id, quantityScaled: 1000 }],
      payments: [
        {
          method: 'cash',
          amount: parseMoney('10000.00'),
          tenderedAmount: parseMoney('12000.00'),
          isVerified: true,
        },
      ],
    });
    assert.equal(sale.status, 'completed');
    assert.equal(sale.payments[0]?.changeGiven, parseMoney('2000.00'));
    assert.equal(repo.getStockBalance(product.id, setup.warehouse.id), 4000);

    const pnl = repo.getProfitAndLoss();
    assert.equal(pnl.revenue, parseMoney('10000.00'));
    assert.equal(pnl.cogs, parseMoney('6000.00'));
    assert.equal(pnl.grossProfit, parseMoney('4000.00'));

    // Rollback verification on failure mid-transaction
    const preSalesCount = repo.getSnapshot().sales.length;
    const preSeq = repo.getSnapshot().registers[0]!.sequence;
    assert.throws(() =>
      repo.completeSale({
        cashierId: setup.owner.id,
        registerId: setup.register.id,
        warehouseId: setup.warehouse.id,
        lines: [{ productId: product.id, quantityScaled: 1000 }],
        payments: [{ method: 'cash', amount: parseMoney('10000.00'), isVerified: true }],
        __simulateFailureBeforeCommit: true,
      })
    );
    assert.equal(repo.getSnapshot().sales.length, preSalesCount);
    assert.equal(repo.getSnapshot().registers[0]!.sequence, preSeq);
    assert.equal(repo.getStockBalance(product.id, setup.warehouse.id), 4000);

    // Unverified LANKAQR must remain pending_payment with balanceDue > 0
    const pendingSale = repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      lines: [{ productId: product.id, quantityScaled: 1000 }],
      payments: [{ method: 'lankaqr', amount: parseMoney('10000.00'), isVerified: false }],
    });
    assert.equal(pendingSale.status, 'pending_payment');
    assert.equal(pendingSale.paidVerifiedTotal, minor(0));
    assert.equal(pendingSale.balanceDue, parseMoney('10000.00'));

    // Goods Receipt Note updates weighted-average cost & AP ledger
    const supplier = repo.createSupplier({ name: 'Lanka Foods Wholesale', paymentTermsDays: 30 });
    const grn = repo.receiveGoods({
      actorId: setup.owner.id,
      supplierId: supplier.id,
      warehouseId: setup.warehouse.id,
      lines: [{ productId: product.id, quantityScaled: 3000, unitCost: parseMoney('7000.00') }],
    });
    assert.equal(grn.totalCost, parseMoney('21000.00'));
    assert.equal(repo.getStockBalance(product.id, setup.warehouse.id), 6000);

    // Expense & Cash session close with balanced Trial Balance and Balance Sheet
    repo.recordExpense({
      actorId: setup.owner.id,
      category: 'Utilities',
      description: 'Electricity bill',
      amount: parseMoney('1500.00'),
      paymentMethod: 'cash',
    });
    repo.closeCashSession(setup.owner.id, session.id, parseMoney('14800.00')); // 200 short variance

    // Refund cap enforcement
    const ret = repo.processRefund({
      actorId: setup.owner.id,
      saleId: sale.id,
      warehouseId: setup.warehouse.id,
      reason: 'Customer returned',
      refundMethod: 'cash',
      items: [{ saleItemId: sale.items[0]!.id, quantityScaled: 1000, restock: true }],
    });
    assert.equal(ret.refundTotal, parseMoney('10000.00'));
    assert.throws(() =>
      repo.processRefund({
        actorId: setup.owner.id,
        saleId: sale.id,
        warehouseId: setup.warehouse.id,
        reason: 'Double refund attempt',
        refundMethod: 'cash',
        items: [{ saleItemId: sale.items[0]!.id, quantityScaled: 1000, restock: true }],
      })
    );

    const tb = repo.getTrialBalance();
    const bs = repo.getBalanceSheet();
    assert.equal(tb.isBalanced, true);
    assert.equal(bs.isBalanced, true);

    // Closed period blocks backdated journal reversal
    const currentMonth = new Date().toISOString().slice(0, 7);
    repo.closeAccountingPeriod(setup.owner.id, currentMonth);
    const jeId = repo.getSnapshot().journalEntries[0]!.id;
    assert.throws(() => repo.reverseJournalEntry(setup.owner.id, jeId, 'Too late'));
  });

  it('locks account after 5 failed PIN attempts', () => {
    const repo = new PosRepository();
    repo.onboardBusiness({
      businessName: 'Lock Test Store',
      mode: 'retail',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '5678',
      branchName: 'Main',
      branchCode: 'MN',
      registerName: 'R1',
      deviceName: 'Phone',
      platform: 'android',
    });
    for (let i = 0; i < 5; i++) {
      assert.throws(() => repo.authenticateByPin('owner', '0000'));
    }
    assert.throws(() => repo.authenticateByPin('owner', '5678'), /locked/);
  });

  it('exports consistent backup, detects tampering, and restores cleanly', async () => {
    const repo = new PosRepository();
    repo.onboardBusiness({
      businessName: 'Backup Test Store',
      mode: 'cafe',
      language: 'si',
      taxMode: 'inclusive',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '2468',
      branchName: 'Kandy',
      branchCode: 'KDY',
      registerName: 'R1',
      deviceName: 'iPad',
      platform: 'ios',
    });
    const envelope = await repo.exportBackup();
    const restored = new PosRepository();
    await restored.restoreBackup(envelope);
    assert.equal(restored.getSnapshot().business?.name, 'Backup Test Store');

    const tampered = { ...envelope, payloadJson: envelope.payloadJson + ' ' };
    await assert.rejects(() => restored.restoreBackup(tampered), /integrity check failed/);
  });
});

describe('M3.3 — Price Lists & effective-dated Product Prices', () => {
  it('resolves default, wholesale, scheduled, expired, tiered, override, and base prices cleanly', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Lanka Wholesale Mart',
      mode: 'wholesale',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Main',
      branchCode: 'M',
      registerName: 'R1',
      deviceName: 'Phone',
      platform: 'android',
    });
    const cashier = repo.createUser({
      actorId: setup.owner.id,
      name: 'Kasun',
      username: 'kasun',
      pin: '4321',
      role: 'cashier',
    });

    const product = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'SUGAR-1KG',
      name: 'White Sugar 1kg',
      costPrice: parseMoney('200.00'),
      basePrice: parseMoney('300.00'),
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: product.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 50000,
      unitCost: parseMoney('200.00'),
    });

    // Cashier lacks inventory.manage
    assert.throws(() =>
      repo.createPriceList({ actorId: cashier.id, name: 'Unauthorized List' })
    );

    const retail = repo.createPriceList({
      actorId: setup.owner.id,
      name: 'Retail',
      isDefault: true,
    });
    const wholesale = repo.createPriceList({
      actorId: setup.owner.id,
      name: 'Wholesale',
      isDefault: false,
    });

    // Invalid date window rejected
    assert.throws(() =>
      repo.setProductPrice({
        actorId: setup.owner.id,
        productId: product.id,
        priceListId: retail.id,
        amount: parseMoney('250.00'),
        effectiveFrom: '2026-12-31T00:00:00Z',
        effectiveTo: '2026-01-01T00:00:00Z',
      })
    );

    // Base retail effective from Jan 2026
    repo.setProductPrice({
      actorId: setup.owner.id,
      productId: product.id,
      priceListId: retail.id,
      amount: parseMoney('290.00'),
      effectiveFrom: '2026-01-01T00:00:00Z',
    });
    // Seasonal promo window (Apr 2026)
    repo.setProductPrice({
      actorId: setup.owner.id,
      productId: product.id,
      priceListId: retail.id,
      amount: parseMoney('260.00'),
      effectiveFrom: '2026-04-01T00:00:00Z',
      effectiveTo: '2026-04-30T23:59:59Z',
    });
    // Future scheduled price (2027)
    repo.setProductPrice({
      actorId: setup.owner.id,
      productId: product.id,
      priceListId: retail.id,
      amount: parseMoney('350.00'),
      effectiveFrom: '2027-01-01T00:00:00Z',
    });
    // Wholesale tiered prices
    repo.setProductPrice({
      actorId: setup.owner.id,
      productId: product.id,
      priceListId: wholesale.id,
      amount: parseMoney('250.00'),
      effectiveFrom: '2026-01-01T00:00:00Z',
      minQtyScaled: 1000,
    });
    repo.setProductPrice({
      actorId: setup.owner.id,
      productId: product.id,
      priceListId: wholesale.id,
      amount: parseMoney('230.00'),
      effectiveFrom: '2026-01-01T00:00:00Z',
      minQtyScaled: 10000, // 10+ kg
    });

    // Before Jan 2026 -> falls back to basePrice
    assert.equal(
      repo.resolveProductPrice({ productId: product.id, asOfIso: '2025-12-01T00:00:00Z' }).unitPrice,
      parseMoney('300.00')
    );
    // During Avurudu promo -> 260.00
    assert.equal(
      repo.resolveProductPrice({ productId: product.id, asOfIso: '2026-04-15T00:00:00Z' }).unitPrice,
      parseMoney('260.00')
    );
    // After promo expired (May 2026) -> falls back to active Jan price (290.00), NOT 2027 (350.00)
    assert.equal(
      repo.resolveProductPrice({ productId: product.id, asOfIso: '2026-05-01T00:00:00Z' }).unitPrice,
      parseMoney('290.00')
    );
    // Wholesale 5 kg -> 250.00; 12 kg -> 230.00
    assert.equal(
      repo.resolveProductPrice({
        productId: product.id,
        priceListId: wholesale.id,
        quantityScaled: 5000,
        asOfIso: '2026-06-01T00:00:00Z',
      }).unitPrice,
      parseMoney('250.00')
    );
    assert.equal(
      repo.resolveProductPrice({
        productId: product.id,
        priceListId: wholesale.id,
        quantityScaled: 12000,
        asOfIso: '2026-06-01T00:00:00Z',
      }).unitPrice,
      parseMoney('230.00')
    );
    // Manual override beats everything
    assert.equal(
      repo.resolveProductPrice({
        productId: product.id,
        priceListId: wholesale.id,
        quantityScaled: 12000,
        unitPriceOverride: parseMoney('210.00'),
        asOfIso: '2026-06-01T00:00:00Z',
      }).unitPrice,
      parseMoney('210.00')
    );

    // Sale captures wholesale tier snapshot & stays immutable after price change
    const sale = repo.completeSale({
      cashierId: cashier.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      priceListId: wholesale.id,
      asOfIso: '2026-06-01T00:00:00Z',
      lines: [{ productId: product.id, quantityScaled: 10000 }],
      payments: [{ method: 'cash', amount: parseMoney('2300.00'), isVerified: true }],
    });
    assert.equal(sale.grandTotal, parseMoney('2300.00'));
    assert.equal(sale.items[0]!.unitPrice, parseMoney('230.00'));

    repo.setProductPrice({
      actorId: setup.owner.id,
      productId: product.id,
      priceListId: wholesale.id,
      amount: parseMoney('280.00'),
      effectiveFrom: '2026-06-01T00:00:00Z',
      minQtyScaled: 10000,
    });
    // Historical sale snapshot unchanged
    const historic = repo.getSnapshot().sales.find((s) => s.id === sale.id)!;
    assert.equal(historic.items[0]!.unitPrice, parseMoney('230.00'));
  });
});

describe('M3.6 — Stock Adjustments, Stock Counts & Warehouse Transfers', () => {
  it('handles adjustments, count->variance->post lifecycle, transfers, and keeps ledger & movement sums consistent', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Colombo Super',
      mode: 'supermarket',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Main',
      branchCode: 'MN',
      registerName: 'R1',
      deviceName: 'Tablet',
      platform: 'android',
    });

    const shopFloor = repo.createWarehouse({
      actorId: setup.owner.id,
      branchId: setup.branch.id,
      name: 'Shop Floor',
    });

    const prod = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'MILK-1L',
      name: 'Fresh Milk 1L',
      costPrice: parseMoney('400.00'),
      basePrice: parseMoney('550.00'),
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: prod.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 20000, // 20 L
      unitCost: parseMoney('400.00'),
    });

    // Reject negative-stock adjustment beyond available
    assert.throws(() =>
      repo.adjustStock({
        actorId: setup.owner.id,
        productId: prod.id,
        warehouseId: setup.warehouse.id,
        quantityDeltaScaled: -25000,
        reason: 'Over-adjustment',
      })
    );

    // Spoilage adjustment (-2 L)
    repo.adjustStock({
      actorId: setup.owner.id,
      productId: prod.id,
      warehouseId: setup.warehouse.id,
      quantityDeltaScaled: -2000,
      reason: 'Spoiled carton',
    });
    assert.equal(repo.getStockBalance(prod.id, setup.warehouse.id), 18000);

    // Transfer 10 L from Main Store -> Shop Floor
    assert.throws(() =>
      repo.transferStock({
        actorId: setup.owner.id,
        fromWarehouseId: setup.warehouse.id,
        toWarehouseId: setup.warehouse.id,
        lines: [{ productId: prod.id, quantityScaled: 1000 }],
      })
    );
    repo.transferStock({
      actorId: setup.owner.id,
      fromWarehouseId: setup.warehouse.id,
      toWarehouseId: shopFloor.id,
      lines: [{ productId: prod.id, quantityScaled: 10000 }],
    });
    assert.equal(repo.getStockBalance(prod.id, setup.warehouse.id), 8000);
    assert.equal(repo.getStockBalance(prod.id, shopFloor.id), 10000);

    // Atomic rollback if transfer asks for more than source has
    assert.throws(() =>
      repo.transferStock({
        actorId: setup.owner.id,
        fromWarehouseId: setup.warehouse.id,
        toWarehouseId: shopFloor.id,
        lines: [{ productId: prod.id, quantityScaled: 9000 }],
      })
    );
    assert.equal(repo.getStockBalance(prod.id, setup.warehouse.id), 8000);
    assert.equal(repo.getStockBalance(prod.id, shopFloor.id), 10000);

    // Stock count lifecycle: draft -> counted -> posted (found 9 L instead of 10 L on Shop Floor)
    const count = repo.createStockCount({
      actorId: setup.owner.id,
      warehouseId: shopFloor.id,
      productIds: [prod.id],
    });
    assert.equal(count.status, 'draft');
    assert.throws(() => repo.postStockCount(setup.owner.id, count.id)); // cannot post before counting

    const counted = repo.recordStockCountLines({
      actorId: setup.owner.id,
      stockCountId: count.id,
      counts: [{ productId: prod.id, countedQtyScaled: 9000 }],
    });
    assert.equal(counted.status, 'counted');
    assert.equal(counted.lines[0]!.varianceQtyScaled, -1000);

    const posted = repo.postStockCount(setup.owner.id, count.id);
    assert.equal(posted.status, 'posted');
    assert.equal(repo.getStockBalance(prod.id, shopFloor.id), 9000);

    // Cannot post twice or cancel posted count
    assert.throws(() => repo.postStockCount(setup.owner.id, count.id));
    assert.throws(() => repo.cancelStockCount(setup.owner.id, count.id));

    // Invariant: sum(stock_movements) === stock_balance for BOTH warehouses
    for (const whId of [setup.warehouse.id, shopFloor.id]) {
      const sum = repo
        .getStockMovements(prod.id, whId)
        .reduce((acc, m) => acc + m.quantityScaled, 0);
      assert.equal(sum, repo.getStockBalance(prod.id, whId));
    }

    // Accounting invariants
    assert.equal(repo.getTrialBalance().isBalanced, true);
    assert.equal(repo.getBalanceSheet().isBalanced, true);
  });
});

describe('M3.7 — Batch, Expiry Date & Serial Number Tracking', () => {
  it('enforces FEFO batch allocation, expiry blocks, recall traceability, and multi-batch restock refunds', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'City Care Pharmacy',
      mode: 'pharmacy',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Main',
      branchCode: 'PHM',
      registerName: 'R1',
      deviceName: 'Tablet',
      platform: 'android',
    });

    const med = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'PARA-500',
      name: 'Paracetamol 500mg Box',
      costPrice: parseMoney('100.00'),
      basePrice: parseMoney('180.00'),
      trackingType: 'batch_expiry',
    });

    // Missing batchNo must fail
    assert.throws(() =>
      repo.receiveOpeningStock({
        actorId: setup.owner.id,
        productId: med.id,
        warehouseId: setup.warehouse.id,
        quantityScaled: 5000,
        unitCost: parseMoney('100.00'),
      })
    );

    // Receive expired batch, soon-expiring batch, and later batch
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: med.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 2000,
      unitCost: parseMoney('90.00'),
      batchNo: 'B-EXPIRED',
      expiryDate: '2025-12-01',
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: med.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 3000,
      unitCost: parseMoney('100.00'),
      batchNo: 'B-SOON',
      expiryDate: '2027-01-10',
    });

    const supplier = repo.createSupplier({ name: 'SPC Distributors', paymentTermsDays: 30 });
    // GRN also enforces batchNo
    assert.throws(() =>
      repo.receiveGoods({
        actorId: setup.owner.id,
        supplierId: supplier.id,
        warehouseId: setup.warehouse.id,
        lines: [{ productId: med.id, quantityScaled: 4000, unitCost: parseMoney('110.00') }],
      })
    );
    repo.receiveGoods({
      actorId: setup.owner.id,
      supplierId: supplier.id,
      warehouseId: setup.warehouse.id,
      lines: [
        {
          productId: med.id,
          quantityScaled: 4000,
          unitCost: parseMoney('110.00'),
          batchNo: 'B-LATER',
          expiryDate: '2028-06-30',
        },
      ],
    });

    // Expiring query flags expired & near-expiry within 30 days of 2026-12-26
    const alerts = repo.getExpiringBatches('2026-12-26', 30);
    assert.equal(alerts.length, 2);
    assert.equal(alerts[0]!.batchNo, 'B-EXPIRED');
    assert.equal(alerts[0]!.isExpired, true);
    assert.equal(alerts[1]!.batchNo, 'B-SOON');
    assert.equal(alerts[1]!.isExpired, false);

    // Explicit expired batch sale blocked
    assert.throws(() =>
      repo.completeSale({
        cashierId: setup.owner.id,
        registerId: setup.register.id,
        warehouseId: setup.warehouse.id,
        asOfIso: '2026-12-26T00:00:00Z',
        lines: [{ productId: med.id, quantityScaled: 1000, batchNo: 'B-EXPIRED' }],
        payments: [{ method: 'cash', amount: parseMoney('180.00'), isVerified: true }],
      })
    );

    // FEFO auto-allocates 5 boxes: skips B-EXPIRED, takes 3 from B-SOON + 2 from B-LATER
    const sale = repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      asOfIso: '2026-12-26T00:00:00Z',
      lines: [{ productId: med.id, quantityScaled: 5000 }],
      payments: [{ method: 'cash', amount: parseMoney('900.00'), isVerified: true }],
    });
    assert.deepEqual(sale.items[0]!.batchAllocations, [
      { batchNo: 'B-SOON', quantityScaled: 3000 },
      { batchNo: 'B-LATER', quantityScaled: 2000 },
    ]);

    // Recall traceability finds sale by batchNo
    assert.equal(repo.traceBatchSales('B-SOON').length, 1);
    assert.equal(repo.traceBatchSales('B-LATER')[0]!.id, sale.id);
    assert.equal(repo.traceBatchSales('B-EXPIRED').length, 0);

    // Partial refund of 4 boxes restores 3 to B-SOON and 1 to B-LATER
    repo.processRefund({
      actorId: setup.owner.id,
      saleId: sale.id,
      warehouseId: setup.warehouse.id,
      reason: 'Customer returned unopened',
      refundMethod: 'cash',
      items: [{ saleItemId: sale.items[0]!.id, quantityScaled: 4000, restock: true }],
    });
    const batches = repo.getBatches(med.id, setup.warehouse.id);
    assert.equal(batches.find((b) => b.batchNo === 'B-SOON')!.quantityScaled, 3000);
    assert.equal(batches.find((b) => b.batchNo === 'B-LATER')!.quantityScaled, 3000);
  });

  it('tracks unique serial numbers across receive, sale, and partial restock return', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Lanka Electronics',
      mode: 'retail',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Main',
      branchCode: 'EL',
      registerName: 'R1',
      deviceName: 'Phone',
      platform: 'ios',
    });

    const phone = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'PHN-X1',
      name: 'Smartphone X1',
      costPrice: parseMoney('50000.00'),
      basePrice: parseMoney('75000.00'),
      trackingType: 'serial',
    });

    // Reject wrong serial count & duplicate serial
    assert.throws(() =>
      repo.receiveOpeningStock({
        actorId: setup.owner.id,
        productId: phone.id,
        warehouseId: setup.warehouse.id,
        quantityScaled: 2000,
        unitCost: parseMoney('50000.00'),
        serialNumbers: ['SN-001'],
      })
    );
    assert.throws(() =>
      repo.receiveOpeningStock({
        actorId: setup.owner.id,
        productId: phone.id,
        warehouseId: setup.warehouse.id,
        quantityScaled: 2000,
        unitCost: parseMoney('50000.00'),
        serialNumbers: ['SN-001', 'SN-001'],
      })
    );

    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: phone.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 2000,
      unitCost: parseMoney('50000.00'),
      serialNumbers: ['SN-001', 'SN-002'],
    });
    assert.equal(repo.listSerials(phone.id, 'in_stock').length, 2);

    // Checkout requires matching serials
    assert.throws(() =>
      repo.completeSale({
        cashierId: setup.owner.id,
        registerId: setup.register.id,
        warehouseId: setup.warehouse.id,
        lines: [{ productId: phone.id, quantityScaled: 1000 }],
        payments: [{ method: 'cash', amount: parseMoney('75000.00'), isVerified: true }],
      })
    );

    const sale = repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      lines: [{ productId: phone.id, quantityScaled: 2000, serialNumbers: ['SN-001', 'SN-002'] }],
      payments: [{ method: 'cash', amount: parseMoney('150000.00'), isVerified: true }],
    });
    assert.equal(repo.findSerial('SN-001')!.status, 'sold');
    assert.equal(repo.findSerial('SN-001')!.saleId, sale.id);

    // Partial return of 1 unit restores 1 serial to in_stock
    repo.processRefund({
      actorId: setup.owner.id,
      saleId: sale.id,
      warehouseId: setup.warehouse.id,
      reason: 'Defective box swap',
      refundMethod: 'cash',
      items: [{ saleItemId: sale.items[0]!.id, quantityScaled: 1000, restock: true }],
    });
    assert.equal(repo.listSerials(phone.id, 'in_stock').length, 1);
    assert.equal(repo.listSerials(phone.id, 'sold').length, 1);
  });
});

describe('M6.7 — Payment Reconciliation & Settlement Recording', () => {
  it('settles pending digital payments with MDR fees, updates split/pending sales, rejects duplicates/RBAC, and balances ledger', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Galle Cafe',
      mode: 'cafe',
      language: 'en',
      taxMode: 'none',
      allowCreditSales: true,
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Galle Fort',
      branchCode: 'GL',
      registerName: 'R1',
      deviceName: 'iPad',
      platform: 'ios',
    });
    const cashier = repo.createUser({
      actorId: setup.owner.id,
      name: 'Amaya',
      username: 'amaya',
      pin: '2222',
      role: 'cashier',
    });
    const customer = repo.createCustomer({ name: 'Dilshan', creditLimit: parseMoney('50000.00') });
    const item = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'COF-1',
      name: 'Iced Coffee',
      costPrice: parseMoney('250.00'),
      basePrice: parseMoney('1000.00'),
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: item.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 50000,
      unitCost: parseMoney('250.00'),
    });

    // Sale 1: Full pending LANKAQR (LKR 5,000)
    const qrSale = repo.completeSale({
      cashierId: cashier.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      customerId: customer.id,
      lines: [{ productId: item.id, quantityScaled: 5000 }],
      payments: [{ method: 'lankaqr', amount: parseMoney('5000.00'), reference: 'LQR-101', isVerified: false }],
    });
    assert.equal(qrSale.status, 'pending_payment');

    // Sale 2: Split payment Cash (LKR 2,000 verified) + Bank Transfer (LKR 3,000 pending)
    const splitSale = repo.completeSale({
      cashierId: cashier.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      lines: [{ productId: item.id, quantityScaled: 5000 }],
      payments: [
        { method: 'cash', amount: parseMoney('2000.00'), isVerified: true },
        { method: 'bank_transfer', amount: parseMoney('3000.00'), reference: 'BT-202', isVerified: false },
      ],
    });
    assert.equal(splitSale.status, 'partially_paid');

    // Sale 3: Customer credit (should NOT appear in acquirer pending list or settle here)
    const creditSale = repo.completeSale({
      cashierId: cashier.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      customerId: customer.id,
      lines: [{ productId: item.id, quantityScaled: 2000 }],
      payments: [{ method: 'customer_credit', amount: parseMoney('2000.00'), isVerified: false }],
    });

    const pendingList = repo.listPendingPayments();
    assert.equal(pendingList.length, 2);

    const qrTxnId = qrSale.payments[0]!.paymentTransactionId;
    const btTxnId = splitSale.payments[1]!.paymentTransactionId;
    const creditTxnId = creditSale.payments[0]!.paymentTransactionId;

    // Cashier lacks finance.reconcile
    assert.throws(() =>
      repo.recordSettlement({
        actorId: cashier.id,
        providerId: 'acquirer-lk',
        settlementReference: 'SET-001',
        lines: [{ paymentTransactionId: qrTxnId }],
      })
    );

    // Reject customer_credit in acquirer settlement
    assert.throws(() =>
      repo.recordSettlement({
        actorId: setup.owner.id,
        providerId: 'acquirer-lk',
        settlementReference: 'SET-CREDIT',
        lines: [{ paymentTransactionId: creditTxnId }],
      })
    );

    // Reject duplicate payment txn in same batch or fee > gross
    assert.throws(() =>
      repo.recordSettlement({
        actorId: setup.owner.id,
        providerId: 'acquirer-lk',
        settlementReference: 'SET-DUP',
        lines: [{ paymentTransactionId: qrTxnId }, { paymentTransactionId: qrTxnId }],
      })
    );
    assert.throws(() =>
      repo.recordSettlement({
        actorId: setup.owner.id,
        providerId: 'acquirer-lk',
        settlementReference: 'SET-FEE',
        lines: [{ paymentTransactionId: qrTxnId, feeAmount: parseMoney('6000.00') }],
      })
    );

    // Valid settlement: LKR 5,000 QR (LKR 75 fee) + LKR 3,000 bank transfer (LKR 0 fee)
    const settlement = repo.recordSettlement({
      actorId: setup.owner.id,
      providerId: 'commercial-bank-lk',
      settlementReference: 'SET-2026-001',
      lines: [
        { paymentTransactionId: qrTxnId, feeAmount: parseMoney('75.00') },
        { paymentTransactionId: btTxnId, feeAmount: minor(0) },
      ],
    });
    assert.equal(settlement.grossAmount, parseMoney('8000.00'));
    assert.equal(settlement.feeAmount, parseMoney('75.00'));
    assert.equal(settlement.netAmount, parseMoney('7925.00'));
    assert.equal(repo.listPendingPayments().length, 0);

    // Duplicate settlement reference and re-settling verified txn rejected
    assert.throws(() =>
      repo.recordSettlement({
        actorId: setup.owner.id,
        providerId: 'commercial-bank-lk',
        settlementReference: 'SET-2026-001',
        lines: [{ paymentTransactionId: qrTxnId }],
      })
    );
    assert.throws(() =>
      repo.recordSettlement({
        actorId: setup.owner.id,
        providerId: 'commercial-bank-lk',
        settlementReference: 'SET-2026-002',
        lines: [{ paymentTransactionId: qrTxnId }],
      })
    );

    // Both sales now completed with zero balance due; loyalty accrued for customer on qrSale (50 pts)
    const snap = repo.getSnapshot();
    const updatedQr = snap.sales.find((s) => s.id === qrSale.id)!;
    const updatedSplit = snap.sales.find((s) => s.id === splitSale.id)!;
    assert.equal(updatedQr.status, 'completed');
    assert.equal(updatedQr.balanceDue, minor(0));
    assert.equal(updatedSplit.status, 'completed');
    assert.equal(updatedSplit.balanceDue, minor(0));
    assert.equal(snap.customers.find((c) => c.id === customer.id)!.loyaltyPoints, 50);

    // Failed pending QR leaves sale unpaid with balance intact
    const failedSale = repo.completeSale({
      cashierId: cashier.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      lines: [{ productId: item.id, quantityScaled: 1000 }],
      payments: [{ method: 'lankaqr', amount: parseMoney('1000.00'), isVerified: false }],
    });
    const afterFail = repo.markPendingPaymentFailed({
      actorId: setup.owner.id,
      paymentTransactionId: failedSale.payments[0]!.paymentTransactionId,
      reason: 'QR expired before payment',
    });
    assert.equal(afterFail.payments[0]!.state, 'FAILED');
    assert.equal(afterFail.balanceDue, parseMoney('1000.00'));

    // Trial balance & clearing account zeroed out cleanly
    const tb = repo.getTrialBalance();
    const bs = repo.getBalanceSheet();
    assert.equal(tb.isBalanced, true);
    assert.equal(bs.isBalanced, true);
    const bankRow = tb.rows.find((r) => r.accountCode === '1020')!;
    const feeRow = tb.rows.find((r) => r.accountCode === '6100')!;
    assert.equal(bankRow.netDebit, parseMoney('7925.00'));
    assert.equal(feeRow.netDebit, parseMoney('75.00'));
  });
});

describe('M7.5 — Accounts Receivable (Customer Ledger, Collections & Aging)', () => {
  it('enforces cumulative credit limits, allocates partial/FIFO collections, computes aging buckets, and matches GL 1100', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Kandy Distributors',
      mode: 'wholesale',
      language: 'en',
      taxMode: 'none',
      allowCreditSales: true,
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Kandy',
      branchCode: 'KD',
      registerName: 'R1',
      deviceName: 'Tablet',
      platform: 'android',
    });

    const customer = repo.createCustomer({
      name: 'Saman Stores',
      creditLimit: parseMoney('10000.00'),
    });
    const item = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'FLOUR-1',
      name: 'Wheat Flour 1kg',
      costPrice: parseMoney('150.00'),
      basePrice: parseMoney('1000.00'),
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: item.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 100000,
      unitCost: parseMoney('150.00'),
    });

    // Sale 1 (oldest, 100 days ago relative to 2026-12-26): LKR 4,000 credit
    const s1 = repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      customerId: customer.id,
      asOfIso: '2026-09-17T00:00:00Z',
      lines: [{ productId: item.id, quantityScaled: 4000 }],
      payments: [{ method: 'customer_credit', amount: parseMoney('4000.00'), isVerified: false }],
    });
    // Sale 2 (45 days ago): LKR 4,000 credit -> total AR = 8,000
    const s2 = repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      customerId: customer.id,
      asOfIso: '2026-11-11T00:00:00Z',
      lines: [{ productId: item.id, quantityScaled: 4000 }],
      payments: [{ method: 'customer_credit', amount: parseMoney('4000.00'), isVerified: false }],
    });
    // Sale 3 (today): LKR 3,000 credit must FAIL cumulative limit (8,000 + 3,000 > 10,000)
    assert.throws(
      () =>
        repo.completeSale({
          cashierId: setup.owner.id,
          registerId: setup.register.id,
          warehouseId: setup.warehouse.id,
          customerId: customer.id,
          asOfIso: '2026-12-26T00:00:00Z',
          lines: [{ productId: item.id, quantityScaled: 3000 }],
          payments: [{ method: 'customer_credit', amount: parseMoney('3000.00'), isVerified: false }],
        }),
      /credit limit/i
    );
    // Sale 3 with LKR 2,000 succeeds -> total AR = 10,000 (exact limit)
    const s3 = repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      customerId: customer.id,
      asOfIso: '2026-12-26T00:00:00Z',
      lines: [{ productId: item.id, quantityScaled: 2000 }],
      payments: [{ method: 'customer_credit', amount: parseMoney('2000.00'), isVerified: false }],
    });
    assert.equal(repo.getCustomerBalance(customer.id), parseMoney('10000.00'));

    // Aging before collection: 2,000 current (0-30d), 4,000 (31-60d), 4,000 (90+d)
    const aging1 = repo.getAccountsReceivableAging('2026-12-26')[0]!;
    assert.equal(aging1.current0To30, parseMoney('2000.00'));
    assert.equal(aging1.days31To60, parseMoney('4000.00'));
    assert.equal(aging1.days61To90, minor(0));
    assert.equal(aging1.over90Days, parseMoney('4000.00'));
    assert.equal(aging1.totalOutstanding, parseMoney('10000.00'));

    // Overpayment rejected
    assert.throws(() =>
      repo.recordCustomerPayment({
        actorId: setup.owner.id,
        customerId: customer.id,
        amount: parseMoney('12000.00'),
        paymentMethod: 'cash',
      })
    );

    // Partial FIFO payment of LKR 5,500 -> fully settles s1 (4,000) & partially settles s2 (1,500)
    const col1 = repo.recordCustomerPayment({
      actorId: setup.owner.id,
      customerId: customer.id,
      amount: parseMoney('5500.00'),
      paymentMethod: 'cash',
    });
    assert.equal(col1.newBalance, parseMoney('4500.00'));
    assert.deepEqual(col1.allocatedSales, [s1.id, s2.id]);

    const snapAfter = repo.getSnapshot();
    assert.equal(snapAfter.sales.find((s) => s.id === s1.id)!.status, 'completed');
    assert.equal(snapAfter.sales.find((s) => s.id === s2.id)!.status, 'partially_paid');
    assert.equal(snapAfter.sales.find((s) => s.id === s2.id)!.balanceDue, parseMoney('2500.00'));
    assert.equal(snapAfter.sales.find((s) => s.id === s3.id)!.status, 'pending_payment');

    // Ledger entry count: 3 debits + 1 credit
    assert.equal(repo.getCustomerLedger(customer.id).length, 4);

    // GL account 1100 matches customer AR balance exactly & statements balance
    const tb = repo.getTrialBalance();
    const bs = repo.getBalanceSheet();
    assert.equal(tb.isBalanced, true);
    assert.equal(bs.isBalanced, true);
    assert.equal(tb.rows.find((r) => r.accountCode === '1100')!.netDebit, parseMoney('4500.00'));
  });
});

describe('M7.6 — Accounts Payable (Supplier Invoices, Payments & Aging)', () => {
  it('auto-creates AP invoices on GRN, handles standalone bills, FIFO partial payments, aging buckets, and matches GL 2000', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Negombo Traders',
      mode: 'retail',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Negombo',
      branchCode: 'NEG',
      registerName: 'R1',
      deviceName: 'Phone',
      platform: 'android',
      openingCapital: parseMoney('100000.00'),
    });

    const supplier = repo.createSupplier({
      name: 'Island Foods PLC',
      paymentTermsDays: 30,
    });
    const prod = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'OIL-1L',
      name: 'Coconut Oil 1L',
      costPrice: parseMoney('500.00'),
      basePrice: parseMoney('750.00'),
    });

    // GRN 1 (75 days ago relative to 2026-12-26): 10 units @ LKR 500 = LKR 5,000
    const grn1 = repo.receiveGoods({
      actorId: setup.owner.id,
      supplierId: supplier.id,
      warehouseId: setup.warehouse.id,
      receivedAt: '2026-10-12T00:00:00Z',
      lines: [{ productId: prod.id, quantityScaled: 10000, unitCost: parseMoney('500.00') }],
    });
    assert.ok(grn1.invoiceId);

    // Standalone supplier invoice (10 days ago): LKR 3,000 utility/service bill
    const inv2 = repo.createSupplierInvoice({
      actorId: setup.owner.id,
      supplierId: supplier.id,
      invoiceNo: 'BILL-2026-09',
      totalAmount: parseMoney('3000.00'),
      invoiceDate: '2026-12-16',
    });

    // Duplicate invoice number rejected
    assert.throws(() =>
      repo.createSupplierInvoice({
        actorId: setup.owner.id,
        supplierId: supplier.id,
        invoiceNo: 'BILL-2026-09',
        totalAmount: parseMoney('1000.00'),
      })
    );

    assert.equal(repo.getSupplierBalance(supplier.id), parseMoney('8000.00'));

    // Aging: 3,000 current (0-30d), 5,000 (61-90d)
    const aging = repo.getAccountsPayableAging('2026-12-26')[0]!;
    assert.equal(aging.current0To30, parseMoney('3000.00'));
    assert.equal(aging.days61To90, parseMoney('5000.00'));
    assert.equal(aging.totalOutstanding, parseMoney('8000.00'));

    // Overpayment rejected
    assert.throws(() =>
      repo.recordSupplierPayment({
        actorId: setup.owner.id,
        supplierId: supplier.id,
        amount: parseMoney('9000.00'),
        paymentMethod: 'cash',
      })
    );

    // FIFO partial payment of LKR 6,200 -> settles grn1 (5,000) + pays 1,200 of inv2
    const pay = repo.recordSupplierPayment({
      actorId: setup.owner.id,
      supplierId: supplier.id,
      amount: parseMoney('6200.00'),
      paymentMethod: 'cash',
    });
    assert.equal(pay.newBalance, parseMoney('1800.00'));
    assert.deepEqual(pay.payment.allocatedInvoiceIds, [grn1.invoiceId!, inv2.id]);

    const invs = repo.listSupplierInvoices(supplier.id);
    assert.equal(invs.find((i) => i.id === grn1.invoiceId)!.status, 'paid');
    assert.equal(invs.find((i) => i.id === inv2.id)!.status, 'partially_paid');
    assert.equal(invs.find((i) => i.id === inv2.id)!.paidAmount, parseMoney('1200.00'));

    // GL 2000 (Accounts Payable) credit balance === LKR 1,800.00
    const tb = repo.getTrialBalance();
    const bs = repo.getBalanceSheet();
    assert.equal(tb.isBalanced, true);
    assert.equal(bs.isBalanced, true);
    assert.equal(tb.rows.find((r) => r.accountCode === '2000')!.netDebit, minor(-180000));
  });
});

describe('M7.7 — Bank Accounts & Bank Reconciliation', () => {
  it('masks account numbers in audit logs, enforces exact GL 1020 matching, detects discrepancies, and finalizes balanced reconciliation', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Matara Retail',
      mode: 'retail',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Matara',
      branchCode: 'MTR',
      registerName: 'R1',
      deviceName: 'Phone',
      platform: 'android',
    });

    const bank = repo.createBankAccount({
      actorId: setup.owner.id,
      name: 'Main Operating Account',
      bankName: 'Commercial Bank',
      accountNumber: '123456789012',
    });
    assert.equal(bank.maskedAccountNumber, '****9012');
    // Audit log must never contain full raw account number
    const rawAuditDump = JSON.stringify(repo.getSnapshot().auditLogs);
    assert.equal(rawAuditDump.includes('123456789012'), false);

    // Post a bank deposit (settlement) and bank withdrawal (expense)
    const prod = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'ITEM-1',
      name: 'Item One',
      costPrice: parseMoney('500.00'),
      basePrice: parseMoney('1000.00'),
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: prod.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 10000,
      unitCost: parseMoney('500.00'),
    });
    const sale = repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      lines: [{ productId: prod.id, quantityScaled: 5000 }],
      payments: [{ method: 'bank_transfer', amount: parseMoney('5000.00'), isVerified: false }],
    });
    repo.recordSettlement({
      actorId: setup.owner.id,
      providerId: 'combank',
      settlementReference: 'SET-B1',
      lines: [{ paymentTransactionId: sale.payments[0]!.paymentTransactionId, feeAmount: parseMoney('50.00') }],
      settledAt: '2026-12-20T00:00:00Z',
    });
    repo.recordExpense({
      actorId: setup.owner.id,
      category: 'Rent',
      description: 'Shop rent',
      amount: parseMoney('1000.00'),
      paymentMethod: 'bank_transfer',
    });

    const entries = repo.getSnapshot().journalEntries;
    const settlementJe = entries.find((e) => e.sourceType === 'settlement')!;
    const expenseJe = entries.find((e) => e.sourceType === 'expense')!;
    const saleJe = entries.find((e) => e.sourceType === 'sale')!;

    // Import statement transactions
    const depTxn = repo.recordBankTransaction({
      actorId: setup.owner.id,
      bankAccountId: bank.id,
      transactionDate: '2026-12-20',
      amount: parseMoney('4950.00'), // net of LKR 50 fee
      reference: 'STMT-001',
      description: 'Settlement SET-B1',
    });
    // Duplicate rejected
    assert.throws(() =>
      repo.recordBankTransaction({
        actorId: setup.owner.id,
        bankAccountId: bank.id,
        transactionDate: '2026-12-20',
        amount: parseMoney('4950.00'),
        reference: 'STMT-001',
        description: 'Duplicate line',
      })
    );
    const wdlTxn = repo.recordBankTransaction({
      actorId: setup.owner.id,
      bankAccountId: bank.id,
      transactionDate: '2026-12-26',
      amount: parseMoney('-1000.00'),
      reference: 'STMT-002',
      description: 'Shop rent payment',
    });

    // Reject matching wrong GL account (saleJe hits 1030, not 1020) or wrong amount
    assert.throws(() =>
      repo.matchBankTransaction({ actorId: setup.owner.id, bankTransactionId: depTxn.id, journalEntryId: saleJe.id })
    );
    assert.throws(() =>
      repo.matchBankTransaction({ actorId: setup.owner.id, bankTransactionId: depTxn.id, journalEntryId: expenseJe.id })
    );

    // Match valid entries
    repo.matchBankTransaction({ actorId: setup.owner.id, bankTransactionId: depTxn.id, journalEntryId: settlementJe.id });
    // Before matching second line, reconciliation detects discrepancy
    const disc = repo.completeBankReconciliation({
      actorId: setup.owner.id,
      bankAccountId: bank.id,
      period: '2026-12',
      statementClosingBalance: parseMoney('3950.00'),
    });
    assert.equal(disc.status, 'discrepancy');
    assert.equal(disc.unreconciledCount, 1);

    repo.matchBankTransaction({ actorId: setup.owner.id, bankTransactionId: wdlTxn.id, journalEntryId: expenseJe.id });
    const balanced = repo.completeBankReconciliation({
      actorId: setup.owner.id,
      bankAccountId: bank.id,
      period: '2026-12',
      statementClosingBalance: parseMoney('3950.00'),
    });
    assert.equal(balanced.status, 'balanced');
    assert.equal(balanced.varianceAmount, minor(0));
    assert.equal(
      repo.listBankTransactions(bank.id).every((t) => t.status === 'reconciled'),
      true
    );
  });
});

describe('M8.2 — Purchase Orders Lifecycle & Partial GRN Receiving', () => {
  it('enforces draft -> approved -> partially_received -> received, blocks over-receipt and invalid cancels, and keeps ledger balanced', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Kurunegala Wholesale',
      mode: 'wholesale',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Main',
      branchCode: 'KR',
      registerName: 'R1',
      deviceName: 'Tablet',
      platform: 'android',
    });

    const supplier = repo.createSupplier({ name: 'Ceylon Mills', paymentTermsDays: 14 });
    const prod = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'DHAL-1KG',
      name: 'Red Dhal 1kg',
      costPrice: parseMoney('280.00'),
      basePrice: parseMoney('360.00'),
    });

    const po = repo.createPurchaseOrder({
      actorId: setup.owner.id,
      supplierId: supplier.id,
      lines: [{ productId: prod.id, orderedQtyScaled: 10000, unitCost: parseMoney('280.00') }],
      notes: 'Weekly restock',
    });
    assert.equal(po.status, 'draft');
    assert.equal(po.totalAmount, parseMoney('2800.00'));

    // Cannot receive against draft PO
    assert.throws(() =>
      repo.receiveGoods({
        actorId: setup.owner.id,
        supplierId: supplier.id,
        warehouseId: setup.warehouse.id,
        purchaseOrderId: po.id,
        lines: [{ productId: prod.id, quantityScaled: 4000, unitCost: parseMoney('280.00') }],
      })
    );

    const approved = repo.approvePurchaseOrder(setup.owner.id, po.id);
    assert.equal(approved.status, 'approved');

    // First partial shipment: 4 kg
    repo.receiveGoods({
      actorId: setup.owner.id,
      supplierId: supplier.id,
      warehouseId: setup.warehouse.id,
      purchaseOrderId: po.id,
      lines: [{ productId: prod.id, quantityScaled: 4000, unitCost: parseMoney('280.00') }],
    });
    assert.equal(repo.listPurchaseOrders(supplier.id)[0]!.status, 'partially_received');

    // Cannot cancel once partially received
    assert.throws(() => repo.cancelPurchaseOrder(setup.owner.id, po.id));

    // Over-receipt blocked (only 6 kg remaining)
    assert.throws(() =>
      repo.receiveGoods({
        actorId: setup.owner.id,
        supplierId: supplier.id,
        warehouseId: setup.warehouse.id,
        purchaseOrderId: po.id,
        lines: [{ productId: prod.id, quantityScaled: 7000, unitCost: parseMoney('280.00') }],
      })
    );

    // Final shipment: 6 kg -> PO becomes received
    repo.receiveGoods({
      actorId: setup.owner.id,
      supplierId: supplier.id,
      warehouseId: setup.warehouse.id,
      purchaseOrderId: po.id,
      lines: [{ productId: prod.id, quantityScaled: 6000, unitCost: parseMoney('280.00') }],
    });
    assert.equal(repo.listPurchaseOrders(supplier.id)[0]!.status, 'received');
    assert.equal(repo.getStockBalance(prod.id, setup.warehouse.id), 10000);
    assert.equal(repo.getSupplierBalance(supplier.id), parseMoney('2800.00'));

    // Cancel draft PO works cleanly
    const po2 = repo.createPurchaseOrder({
      actorId: setup.owner.id,
      supplierId: supplier.id,
      lines: [{ productId: prod.id, orderedQtyScaled: 5000, unitCost: parseMoney('280.00') }],
    });
    assert.equal(repo.cancelPurchaseOrder(setup.owner.id, po2.id).status, 'cancelled');

    assert.equal(repo.getTrialBalance().isBalanced, true);
    assert.equal(repo.getBalanceSheet().isBalanced, true);
  });
});

describe('M8.6 — Supplier Returns & Debit Notes', () => {
  it('deducts stock & batches, reduces AP via debit note matching GL 2000, supports cash refunds, and blocks over-returns', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Anuradhapura Pharmacy',
      mode: 'pharmacy',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Main',
      branchCode: 'AP',
      registerName: 'R1',
      deviceName: 'Tablet',
      platform: 'android',
    });

    const supplier = repo.createSupplier({ name: 'Lanka Pharma Wholesale', paymentTermsDays: 30 });
    const prod = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'AMOX-250',
      name: 'Amoxicillin 250mg Pack',
      costPrice: parseMoney('400.00'),
      basePrice: parseMoney('600.00'),
      trackingType: 'batch_expiry',
    });

    repo.receiveGoods({
      actorId: setup.owner.id,
      supplierId: supplier.id,
      warehouseId: setup.warehouse.id,
      lines: [
        {
          productId: prod.id,
          quantityScaled: 10000,
          unitCost: parseMoney('400.00'),
          batchNo: 'LOT-A1',
          expiryDate: '2027-08-01',
        },
      ],
    });
    assert.equal(repo.getStockBalance(prod.id, setup.warehouse.id), 10000);
    assert.equal(repo.getSupplierBalance(supplier.id), parseMoney('4000.00'));

    // Missing batchNo rejected for batch-tracked return
    assert.throws(() =>
      repo.createSupplierReturn({
        actorId: setup.owner.id,
        supplierId: supplier.id,
        warehouseId: setup.warehouse.id,
        reason: 'Damaged seal',
        settlementMode: 'ap_debit_note',
        lines: [{ productId: prod.id, quantityScaled: 2000 }],
      })
    );

    // Valid AP debit note return: 3 packs @ LKR 400 = LKR 1,200
    const ret = repo.createSupplierReturn({
      actorId: setup.owner.id,
      supplierId: supplier.id,
      warehouseId: setup.warehouse.id,
      reason: 'Damaged outer boxes',
      settlementMode: 'ap_debit_note',
      lines: [{ productId: prod.id, quantityScaled: 3000, batchNo: 'LOT-A1' }],
    });
    assert.equal(ret.totalAmount, parseMoney('1200.00'));
    assert.equal(repo.getStockBalance(prod.id, setup.warehouse.id), 7000);
    assert.equal(repo.getBatches(prod.id)[0]!.quantityScaled, 7000);
    assert.equal(repo.getSupplierBalance(supplier.id), parseMoney('2800.00'));

    // GL 2000 matches supplier balance exactly
    const tb1 = repo.getTrialBalance();
    assert.equal(tb1.isBalanced, true);
    assert.equal(tb1.rows.find((r) => r.accountCode === '2000')!.netDebit, minor(-280000));

    // Settle remaining AP invoice in full, then return 1 more pack as cash_refund
    repo.recordSupplierPayment({
      actorId: setup.owner.id,
      supplierId: supplier.id,
      amount: parseMoney('2800.00'),
      paymentMethod: 'cash',
    });
    // AP debit note must now fail (open balance is 0)
    assert.throws(() =>
      repo.createSupplierReturn({
        actorId: setup.owner.id,
        supplierId: supplier.id,
        warehouseId: setup.warehouse.id,
        reason: 'Extra return',
        settlementMode: 'ap_debit_note',
        lines: [{ productId: prod.id, quantityScaled: 1000, batchNo: 'LOT-A1' }],
      })
    );
    const cashRet = repo.createSupplierReturn({
      actorId: setup.owner.id,
      supplierId: supplier.id,
      warehouseId: setup.warehouse.id,
      reason: 'Short shelf-life return',
      settlementMode: 'cash_refund',
      lines: [{ productId: prod.id, quantityScaled: 1000, batchNo: 'LOT-A1' }],
    });
    assert.equal(cashRet.totalAmount, parseMoney('400.00'));
    assert.equal(repo.getStockBalance(prod.id, setup.warehouse.id), 6000);
    assert.equal(repo.listSupplierReturns(supplier.id).length, 2);
    assert.equal(repo.getTrialBalance().isBalanced, true);
    assert.equal(repo.getBalanceSheet().isBalanced, true);
  });
});

describe('M9.1 — Customer CRUD, Groups, Addresses & Group Discounts', () => {
  it('supports groups, duplicate-phone guard, updates, multiple addresses, search, and auto group discount at checkout', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Colombo Fashion',
      mode: 'retail',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Colombo',
      branchCode: 'CF',
      registerName: 'R1',
      deviceName: 'Phone',
      platform: 'android',
    });
    const cashier = repo.createUser({
      actorId: setup.owner.id,
      name: 'Nethmi',
      username: 'nethmi',
      pin: '1111',
      role: 'cashier',
    });

    const vip = repo.createCustomerGroup({
      actorId: setup.owner.id,
      name: 'VIP Members',
      discountBps: 1000, // 10%
    });
    assert.equal(repo.listCustomerGroups().length, 1);

    const cust = repo.createCustomer({
      name: 'Kavindi Silva',
      phone: '0771234567',
      email: 'kavindi@example.lk',
      groupId: vip.id,
      creditLimit: parseMoney('20000.00'),
    });
    assert.throws(() =>
      repo.createCustomer({ name: 'Duplicate Phone', phone: '0771234567' })
    );

    const addr1 = repo.addCustomerAddress({
      actorId: setup.owner.id,
      customerId: cust.id,
      label: 'Home',
      addressLine: '12 Galle Rd, Colombo 03',
    });
    assert.equal(addr1.isDefault, true);
    const addr2 = repo.addCustomerAddress({
      actorId: setup.owner.id,
      customerId: cust.id,
      label: 'Office',
      addressLine: '45 Union Pl, Colombo 02',
      isDefault: true,
    });
    assert.equal(addr2.isDefault, true);

    repo.updateCustomer({
      actorId: setup.owner.id,
      customerId: cust.id,
      creditLimit: parseMoney('35000.00'),
    });
    assert.equal(repo.searchCustomers('0771234567')[0]!.creditLimit, parseMoney('35000.00'));
    assert.equal(repo.searchCustomers('kavindi')[0]!.addresses!.length, 2);

    const item = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'SHIRT-1',
      name: 'Cotton Shirt',
      costPrice: parseMoney('1000.00'),
      basePrice: parseMoney('2000.00'),
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: item.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 10000,
      unitCost: parseMoney('1000.00'),
    });

    // Cashier (without ad-hoc sales.discount) completes sale; VIP 10% group discount applies automatically!
    const sale = repo.completeSale({
      cashierId: cashier.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      customerId: cust.id,
      lines: [{ productId: item.id, quantityScaled: 1000 }],
      payments: [{ method: 'cash', amount: parseMoney('1800.00'), isVerified: true }],
    });
    assert.equal(sale.subtotal, parseMoney('2000.00'));
    assert.equal(sale.discountTotal, parseMoney('200.00'));
    assert.equal(sale.grandTotal, parseMoney('1800.00'));
    assert.equal(repo.getTrialBalance().isBalanced, true);
  });
});

describe('M9.2 — Loyalty Program, Accrual, Redemption & Immutable Ledger', () => {
  it('supports custom earn/redeem rates, min-redeem & balance guards, refund reversals, and keeps ledger sum exact', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Kandy Bakers',
      mode: 'cafe',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Kandy',
      branchCode: 'KB',
      registerName: 'R1',
      deviceName: 'Tablet',
      platform: 'android',
    });

    const cashier = repo.createUser({
      actorId: setup.owner.id,
      name: 'Nadeesha',
      username: 'nadeesha',
      pin: '5678',
      role: 'cashier',
    });

    // Cashier cannot configure loyalty program (settings.manage required)
    assert.throws(() =>
      repo.configureLoyaltyProgram({
        actorId: cashier.id,
        name: 'Rewards',
        earnMinorPerPoint: parseMoney('50.00'),
        redeemMinorPerPoint: parseMoney('1.00'),
      })
    );

    // 1 point per LKR 50 spent, each point worth LKR 2.00, min redeem 20 points
    const prog = repo.configureLoyaltyProgram({
      actorId: setup.owner.id,
      name: 'Gold Rewards',
      earnMinorPerPoint: parseMoney('50.00'),
      redeemMinorPerPoint: parseMoney('2.00'),
      minRedeemPoints: 20,
      isActive: true,
    });
    assert.equal(repo.getLoyaltyProgram()!.id, prog.id);

    const cust = repo.createCustomer({ name: 'Tharindu', phone: '0719876543' });
    const cake = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'CAKE-1',
      name: 'Ribbon Cake 1kg',
      costPrice: parseMoney('1000.00'),
      basePrice: parseMoney('2500.00'),
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: cake.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 10000,
      unitCost: parseMoney('1000.00'),
    });

    // Sale of 2 cakes = LKR 5,000 -> earns 100 points
    const sale = repo.completeSale({
      cashierId: cashier.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      customerId: cust.id,
      lines: [{ productId: cake.id, quantityScaled: 2000 }],
      payments: [{ method: 'cash', amount: parseMoney('5000.00'), isVerified: true }],
    });
    assert.equal(repo.searchCustomers('Tharindu')[0]!.loyaltyPoints, 100);

    // Below minRedeemPoints (10 < 20) rejected
    assert.throws(() =>
      repo.redeemLoyaltyPoints({ actorId: cashier.id, customerId: cust.id, points: 10 })
    );
    // Above available balance rejected
    assert.throws(() =>
      repo.redeemLoyaltyPoints({ actorId: cashier.id, customerId: cust.id, points: 150 })
    );

    // Redeem 30 points -> worth LKR 60.00, leaves 70 points
    const red = repo.redeemLoyaltyPoints({
      actorId: cashier.id,
      customerId: cust.id,
      points: 30,
    });
    assert.equal(red.discountValue, parseMoney('60.00'));
    assert.equal(red.newBalance, 70);

    // Bonus adjustment +10 points -> 80 points
    repo.adjustLoyaltyPoints({
      actorId: setup.owner.id,
      customerId: cust.id,
      pointsDelta: 10,
      reason: 'Birthday bonus',
    });
    // Cannot adjust below zero
    assert.throws(() =>
      repo.adjustLoyaltyPoints({
        actorId: setup.owner.id,
        customerId: cust.id,
        pointsDelta: -200,
        reason: 'Invalid',
      })
    );
    assert.equal(repo.searchCustomers('Tharindu')[0]!.loyaltyPoints, 80);

    // Partial refund (1 of 2 cakes = 50% of sale) reverses 50 points -> 30 points left
    repo.processRefund({
      actorId: setup.owner.id,
      saleId: sale.id,
      warehouseId: setup.warehouse.id,
      reason: 'Returned one cake',
      refundMethod: 'cash',
      items: [{ saleItemId: sale.items[0]!.id, quantityScaled: 1000, restock: true }],
    });
    const finalBalance = repo.searchCustomers('Tharindu')[0]!.loyaltyPoints;
    assert.equal(finalBalance, 30);

    // Invariant: sum(loyaltyTransactions.pointsDelta) === customer.loyaltyPoints
    const history = repo.getLoyaltyHistory(cust.id);
    assert.equal(history.length, 4);
    const ledgerSum = history.reduce((acc, t) => acc + t.pointsDelta, 0);
    assert.equal(ledgerSum, finalBalance);
  });
});

describe('M9.3 — Gift Cards (Issuance, Balance & GL 2200 Liability)', () => {
  it('recognizes deferred liability on issuance, blocks expired/over-redeem, supports split redemption, and reconciles GL 2200', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Colombo Gift House',
      mode: 'retail',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Main',
      branchCode: 'CG',
      registerName: 'R1',
      deviceName: 'Tablet',
      platform: 'android',
    });

    const prod = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'MUG-1',
      name: 'Ceramic Mug',
      costPrice: parseMoney('300.00'),
      basePrice: parseMoney('1000.00'),
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: prod.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 20000,
      unitCost: parseMoney('300.00'),
    });

    // Issue LKR 5,000 gift card -> DR 1000 Cash, CR 2200 Liability (zero revenue!)
    const card = repo.issueGiftCard({
      actorId: setup.owner.id,
      code: 'gift-2026-01',
      amount: parseMoney('5000.00'),
      paymentMethod: 'cash',
      expiresAt: '2027-12-31',
    });
    assert.equal(card.code, 'GIFT-2026-01');
    assert.throws(() =>
      repo.issueGiftCard({
        actorId: setup.owner.id,
        code: 'GIFT-2026-01',
        amount: parseMoney('1000.00'),
        paymentMethod: 'cash',
      })
    );
    assert.equal(repo.getProfitAndLoss().revenue, minor(0));
    assert.equal(
      repo.getTrialBalance().rows.find((r) => r.accountCode === '2200')!.netDebit,
      minor(-500000)
    );

    // Expired card blocked
    repo.issueGiftCard({
      actorId: setup.owner.id,
      code: 'GIFT-OLD',
      amount: parseMoney('1000.00'),
      paymentMethod: 'cash',
      expiresAt: '2025-01-01',
    });
    assert.throws(
      () =>
        repo.completeSale({
          cashierId: setup.owner.id,
          registerId: setup.register.id,
          warehouseId: setup.warehouse.id,
          asOfIso: '2026-12-26T00:00:00Z',
          lines: [{ productId: prod.id, quantityScaled: 1000 }],
          payments: [{ method: 'gift_card', amount: parseMoney('1000.00'), reference: 'GIFT-OLD', isVerified: false }],
        }),
      /expired/i
    );

    // Over-redemption blocked & rolls back cleanly
    assert.throws(
      () =>
        repo.completeSale({
          cashierId: setup.owner.id,
          registerId: setup.register.id,
          warehouseId: setup.warehouse.id,
          asOfIso: '2026-12-26T00:00:00Z',
          lines: [{ productId: prod.id, quantityScaled: 6000 }],
          payments: [{ method: 'gift_card', amount: parseMoney('6000.00'), reference: 'GIFT-2026-01', isVerified: false }],
        }),
      /insufficient/i
    );
    assert.equal(repo.getGiftCard('GIFT-2026-01')!.balance, parseMoney('5000.00'));

    // Split payment: LKR 2,000 gift card + LKR 1,000 cash for LKR 3,000 sale
    const s1 = repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      asOfIso: '2026-12-26T00:00:00Z',
      lines: [{ productId: prod.id, quantityScaled: 3000 }],
      payments: [
        { method: 'gift_card', amount: parseMoney('2000.00'), reference: 'GIFT-2026-01', isVerified: false },
        { method: 'cash', amount: parseMoney('1000.00'), isVerified: true },
      ],
    });
    assert.equal(s1.status, 'completed');
    assert.equal(repo.getGiftCard('GIFT-2026-01')!.balance, parseMoney('3000.00'));
    assert.equal(repo.getGiftCard('GIFT-2026-01')!.status, 'active');

    // Redeem remaining LKR 3,000 -> status becomes 'redeemed'
    repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      asOfIso: '2026-12-26T00:00:00Z',
      lines: [{ productId: prod.id, quantityScaled: 3000 }],
      payments: [
        { method: 'gift_card', amount: parseMoney('3000.00'), reference: 'GIFT-2026-01', isVerified: false },
      ],
    });
    assert.equal(repo.getGiftCard('GIFT-2026-01')!.balance, minor(0));
    assert.equal(repo.getGiftCard('GIFT-2026-01')!.status, 'redeemed');
    assert.equal(repo.getGiftCardHistory('GIFT-2026-01').length, 3);

    // GL 2200 equals sum of ALL issued unredeemed card balances (GIFT-OLD LKR 1,000)
    const totalCardBalances = repo.listGiftCards().reduce((acc, g) => acc + g.balance, 0);
    const tb = repo.getTrialBalance();
    assert.equal(tb.isBalanced, true);
    assert.equal(repo.getBalanceSheet().isBalanced, true);
    assert.equal(tb.rows.find((r) => r.accountCode === '2200')!.netDebit, minor(-totalCardBalances));
  });
});

describe('M9.4 — Promotions & Coupons Engine', () => {
  it('enforces date windows, min subtotal, redemption caps, atomic rollback, and balanced accounting', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Galle Promo Mart',
      mode: 'supermarket',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Main',
      branchCode: 'GP',
      registerName: 'R1',
      deviceName: 'Tablet',
      platform: 'android',
    });
    const cashier = repo.createUser({
      actorId: setup.owner.id,
      name: 'Ishara',
      username: 'ishara',
      pin: '4321',
      role: 'cashier',
    });

    const prod = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'RICE-10KG',
      name: 'Red Samba 10kg',
      costPrice: parseMoney('1500.00'),
      basePrice: parseMoney('2500.00'),
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: prod.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 50000,
      unitCost: parseMoney('1500.00'),
    });

    // Fixed LKR 500 off orders >= LKR 4,000 valid in Dec 2026, max 1 redemption
    const promo = repo.createPromotion({
      actorId: setup.owner.id,
      name: 'Year-End LKR 500 Off',
      discountType: 'fixed',
      discountValue: parseMoney('500.00'),
      minSubtotal: parseMoney('4000.00'),
      startsAt: '2026-12-01T00:00:00Z',
      endsAt: '2026-12-31T23:59:59Z',
    });
    repo.createCoupon({
      actorId: setup.owner.id,
      promotionId: promo.id,
      code: 'dec500',
      maxRedemptions: 1,
    });

    // Outside window (expired / not started)
    assert.equal(repo.evaluateCoupon('DEC500', parseMoney('5000.00'), '2026-11-30T00:00:00Z').valid, false);
    assert.equal(repo.evaluateCoupon('DEC500', parseMoney('5000.00'), '2027-01-01T00:00:00Z').valid, false);
    // Below minSubtotal
    assert.equal(repo.evaluateCoupon('DEC500', parseMoney('2500.00'), '2026-12-26T00:00:00Z').valid, false);
    // Valid inside window with sufficient spend
    assert.equal(repo.evaluateCoupon('DEC500', parseMoney('5000.00'), '2026-12-26T00:00:00Z').valid, true);

    // Rollback preserves redemptionCount === 0
    assert.throws(() =>
      repo.completeSale({
        cashierId: cashier.id,
        registerId: setup.register.id,
        warehouseId: setup.warehouse.id,
        asOfIso: '2026-12-26T10:00:00Z',
        couponCode: 'DEC500',
        lines: [{ productId: prod.id, quantityScaled: 2000 }],
        payments: [{ method: 'cash', amount: parseMoney('4500.00'), isVerified: true }],
        __simulateFailureBeforeCommit: true,
      })
    );
    assert.equal(repo.listCoupons(promo.id)[0]!.redemptionCount, 0);

    // Valid checkout with cashier (no ad-hoc discount perm needed for promo coupon!)
    const sale = repo.completeSale({
      cashierId: cashier.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      asOfIso: '2026-12-26T10:00:00Z',
      couponCode: 'dec500',
      lines: [{ productId: prod.id, quantityScaled: 2000 }],
      payments: [{ method: 'cash', amount: parseMoney('4500.00'), isVerified: true }],
    });
    assert.equal(sale.subtotal, parseMoney('5000.00'));
    assert.equal(sale.discountTotal, parseMoney('500.00'));
    assert.equal(sale.grandTotal, parseMoney('4500.00'));
    assert.equal(repo.listCoupons(promo.id)[0]!.redemptionCount, 1);
    assert.equal(repo.listPromotionRedemptions(promo.id).length, 1);

    // Second use exceeds maxRedemptions = 1
    assert.throws(
      () =>
        repo.completeSale({
          cashierId: cashier.id,
          registerId: setup.register.id,
          warehouseId: setup.warehouse.id,
          asOfIso: '2026-12-26T11:00:00Z',
          couponCode: 'DEC500',
          lines: [{ productId: prod.id, quantityScaled: 2000 }],
          payments: [{ method: 'cash', amount: parseMoney('4500.00'), isVerified: true }],
        }),
      /redemption limit/i
    );

    assert.equal(repo.getTrialBalance().isBalanced, true);
    assert.equal(repo.getBalanceSheet().isBalanced, true);
  });
});

describe('M9.5 — Employee Management, Custom Permissions & PIN Reset/Unlock', () => {
  it('supports unlock, fresh-salt PIN reset without leakage, inactive login block, custom perms, and last-admin lockout guard', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Jaffna Tech Store',
      mode: 'retail',
      language: 'ta',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Jaffna',
      branchCode: 'JF',
      registerName: 'R1',
      deviceName: 'Tablet',
      platform: 'android',
    });

    const cashier = repo.createUser({
      actorId: setup.owner.id,
      name: 'Arun',
      username: 'arun',
      pin: '1111',
      role: 'cashier',
    });

    // Cannot remove employees.manage or deactivate last active owner
    assert.throws(() =>
      repo.updateUserRoleAndPermissions({
        actorId: setup.owner.id,
        userId: setup.owner.id,
        role: 'cashier',
      })
    );
    assert.throws(() => repo.setUserStatus(setup.owner.id, setup.owner.id, 'inactive'));

    // Cashier lacks employees.manage
    assert.throws(() => repo.unlockUser(cashier.id, setup.owner.id));

    // Lock cashier after 5 failed attempts, then unlock
    for (let i = 0; i < 5; i++) {
      assert.throws(() => repo.authenticateByPin('arun', '0000'));
    }
    assert.throws(() => repo.authenticateByPin('arun', '1111'), /locked/);
    repo.unlockUser(setup.owner.id, cashier.id);
    assert.equal(repo.authenticateByPin('arun', '1111').id, cashier.id);

    // Reset PIN -> old PIN fails, new PIN works, raw PIN never appears in audit log
    repo.resetUserPin({ actorId: setup.owner.id, userId: cashier.id, newPin: '9876' });
    assert.throws(() => repo.authenticateByPin('arun', '1111'));
    assert.equal(repo.authenticateByPin('arun', '9876').id, cashier.id);
    assert.equal(JSON.stringify(repo.getSnapshot().auditLogs).includes('9876'), false);

    // Grant custom permission (sales.discount) without promoting to manager
    const updated = repo.updateUserRoleAndPermissions({
      actorId: setup.owner.id,
      userId: cashier.id,
      role: 'cashier',
      permissions: ['sales.create', 'sales.discount'],
    });
    assert.equal(updated.permissions.includes('sales.discount'), true);

    // Deactivate blocks login even with valid PIN
    repo.setUserStatus(setup.owner.id, cashier.id, 'inactive');
    assert.throws(() => repo.authenticateByPin('arun', '9876'), /inactive/);

    // listUsers never exposes pinHash / pinSalt
    const safeDump = JSON.stringify(repo.listUsers());
    assert.equal(safeDump.includes('pinHash'), false);
    assert.equal(safeDump.includes('pinSalt'), false);
  });
});

describe('M9.6 — Manager Approval Flow & Sale Void', () => {
  it('enforces manager PIN approvals, one-time consumption, zero PIN leakage, wrong-perm denial, and clean sale void reversal', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Colombo Mini Mart',
      mode: 'retail',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '9999',
      branchName: 'Main',
      branchCode: 'CM',
      registerName: 'R1',
      deviceName: 'Phone',
      platform: 'android',
    });

    const cashier = repo.createUser({
      actorId: setup.owner.id,
      name: 'Ruwan',
      username: 'ruwan',
      pin: '1111',
      role: 'cashier',
    });
    const manager = repo.createUser({
      actorId: setup.owner.id,
      name: 'Sitha',
      username: 'sitha',
      pin: '5555',
      role: 'manager',
    });

    const item = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'SOAP-1',
      name: 'Herbal Soap',
      costPrice: parseMoney('100.00'),
      basePrice: parseMoney('250.00'),
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: item.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 10000,
      unitCost: parseMoney('100.00'),
    });

    const session = repo.openCashSession(cashier.id, setup.register.id, parseMoney('2000.00'));
    const sale = repo.completeSale({
      cashierId: cashier.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      lines: [{ productId: item.id, quantityScaled: 2000 }],
      payments: [{ method: 'cash', amount: parseMoney('500.00'), isVerified: true }],
    });
    assert.equal(repo.getStockBalance(item.id, setup.warehouse.id), 8000);

    // Cashier cannot void directly without approval
    assert.throws(() =>
      repo.voidSale({ actorId: cashier.id, saleId: sale.id, reason: 'Wrong item rung up' })
    );

    // Create pending approval request for sales.void
    const req = repo.createApprovalRequest({
      requesterId: cashier.id,
      permissionKey: 'sales.void',
      reason: 'Customer cancelled at counter',
      entityType: 'sale',
      entityId: sale.id,
    });
    assert.equal(req.status, 'pending');

    // Another cashier cannot approve; invalid manager PIN fails
    assert.throws(() =>
      repo.decideApprovalRequest({
        approverId: cashier.id,
        approverPin: '1111',
        requestId: req.id,
        decision: 'approved',
      })
    );
    assert.throws(() =>
      repo.decideApprovalRequest({
        approverId: manager.id,
        approverPin: '0000',
        requestId: req.id,
        decision: 'approved',
      })
    );

    // Manager approves with valid PIN (no raw PIN in audit log)
    const approved = repo.decideApprovalRequest({
      approverId: manager.id,
      approverPin: '5555',
      requestId: req.id,
      decision: 'approved',
      note: 'Verified with customer',
    });
    assert.equal(approved.status, 'approved');
    assert.equal(JSON.stringify(repo.getSnapshot().auditLogs).includes('5555'), false);

    // Wrong permission approval rejected (sales.void approval cannot authorize inventory.adjust)
    assert.throws(() =>
      repo.adjustStock({
        actorId: cashier.id,
        productId: item.id,
        warehouseId: setup.warehouse.id,
        quantityDeltaScaled: -1000,
        reason: 'Sneaky adjust',
        approvalId: req.id,
      })
    );

    // Valid void using one-time approval succeeds, restores stock, ledger, and cash session
    const voided = repo.voidSale({
      actorId: cashier.id,
      saleId: sale.id,
      reason: 'Customer cancelled at counter',
      approvalId: req.id,
    });
    assert.equal(voided.status, 'voided');
    assert.equal(repo.getStockBalance(item.id, setup.warehouse.id), 10000);
    assert.equal(repo.getProfitAndLoss().revenue, minor(0));
    assert.equal(repo.getProfitAndLoss().cogs, minor(0));
    assert.equal(repo.getTrialBalance().isBalanced, true);
    assert.equal(repo.getBalanceSheet().isBalanced, true);

    const openSess = repo.getSnapshot().cashSessions.find((s) => s.id === session.id)!;
    assert.equal(openSess.expectedClosingAmount, parseMoney('2000.00'));

    // Replay of consumed approval must fail
    const sale2 = repo.completeSale({
      cashierId: cashier.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      lines: [{ productId: item.id, quantityScaled: 1000 }],
      payments: [{ method: 'cash', amount: parseMoney('250.00'), isVerified: true }],
    });
    assert.throws(
      () =>
        repo.voidSale({
          actorId: cashier.id,
          saleId: sale2.id,
          reason: 'Replay attempt',
          approvalId: req.id,
        }),
      /already been used/i
    );
    assert.equal(repo.listApprovalRequests('approved').length, 1);
  });
});

describe('M9.7 — Shifts, Attendance Records & Employee Commissions', () => {
  it('blocks overlapping shifts/clock-ins, computes worked minutes, accrues net-of-tax commissions, and reverses on refund/void', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Colombo Salon & Retail',
      mode: 'service',
      language: 'en',
      taxMode: 'exclusive',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Main',
      branchCode: 'CS',
      registerName: 'R1',
      deviceName: 'Tablet',
      platform: 'ios',
    });
    const staff = repo.createUser({
      actorId: setup.owner.id,
      name: 'Dilini',
      username: 'dilini',
      pin: '2222',
      role: 'cashier',
    });
    const tax = repo.createTaxRule('VAT 10%', 'VAT10', 1000);
    const prod = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'SVC-1',
      name: 'Hair Styling Package',
      costPrice: minor(0),
      basePrice: parseMoney('5000.00'),
      taxId: tax.id,
      trackingType: 'service',
    });

    // Shift lifecycle & overlap guard
    const sh = repo.startShift(staff.id, 'Morning shift', '2026-12-26T08:00:00Z');
    assert.throws(() => repo.startShift(staff.id));
    assert.throws(() => repo.endShift(sh.id, '2026-12-26T07:00:00Z'));
    const endedShift = repo.endShift(sh.id, '2026-12-26T16:00:00Z');
    assert.ok(endedShift.endedAt);

    // Attendance clock-in / clock-out & worked minutes (8h 30m = 510 min)
    repo.clockIn(staff.id, '2026-12-26T08:00:00Z');
    assert.throws(() => repo.clockIn(staff.id));
    const attOut = repo.clockOut(staff.id, '2026-12-26T16:30:00Z');
    assert.equal(attOut.workedMinutes, 510);
    assert.throws(() => repo.clockOut(staff.id));

    // Cashier cannot configure commission rate
    assert.throws(() => repo.setUserCommissionRate(staff.id, staff.id, 500));
    repo.setUserCommissionRate(setup.owner.id, staff.id, 500); // 5%

    // Sale: net LKR 5,000 + LKR 500 tax = LKR 5,500 -> commission is 5% of LKR 5,000 = LKR 250!
    const sale1 = repo.completeSale({
      cashierId: staff.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      lines: [{ productId: prod.id, quantityScaled: 1000 }],
      payments: [{ method: 'cash', amount: parseMoney('5500.00'), isVerified: true }],
    });
    assert.equal(repo.getEmployeeCommissionSummary(staff.id).netCommission, parseMoney('250.00'));

    // Second sale voided reverses its commission completely
    const sale2 = repo.completeSale({
      cashierId: staff.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      lines: [{ productId: prod.id, quantityScaled: 1000 }],
      payments: [{ method: 'cash', amount: parseMoney('5500.00'), isVerified: true }],
    });
    assert.equal(repo.getEmployeeCommissionSummary(staff.id).netCommission, parseMoney('500.00'));
    repo.voidSale({ actorId: setup.owner.id, saleId: sale2.id, reason: 'Duplicate ring-up' });
    assert.equal(repo.getEmployeeCommissionSummary(staff.id).netCommission, parseMoney('250.00'));

    // Full refund on sale1 reverses remaining commission to 0
    repo.processRefund({
      actorId: setup.owner.id,
      saleId: sale1.id,
      warehouseId: setup.warehouse.id,
      reason: 'Service cancelled',
      refundMethod: 'cash',
      items: [{ saleItemId: sale1.items[0]!.id, quantityScaled: 1000, restock: false }],
    });
    const finalSummary = repo.getEmployeeCommissionSummary(staff.id);
    assert.equal(finalSummary.totalEarned, parseMoney('500.00'));
    assert.equal(finalSummary.totalReversed, parseMoney('500.00'));
    assert.equal(finalSummary.netCommission, minor(0));
  });
});

describe('M10.2 — Restaurant & Café Mode (Tables, KOT/KDS, Modifiers, Split & Recipes)', () => {
  it('runs reservations, transfers, station-routed KOTs/KDS, guest splits, recipe costing/deduction, and frees table on settlement', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Cinnamon Bistro',
      mode: 'restaurant',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Colombo 07',
      branchCode: 'CB',
      registerName: 'R1',
      deviceName: 'iPad',
      platform: 'ios',
    });
    const waiter = repo.createUser({
      actorId: setup.owner.id,
      name: 'Kasun',
      username: 'kasun',
      pin: '1111',
      role: 'waiter',
    });

    // Ingredients + menu dishes
    const riceRaw = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'RAW-RICE',
      name: 'Basmati Rice (kg)',
      costPrice: parseMoney('600.00'),
      basePrice: parseMoney('600.00'),
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: riceRaw.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 10000, // 10 kg
      unitCost: parseMoney('600.00'),
    });
    const friedRice = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'DISH-FR',
      name: 'Chicken Fried Rice',
      costPrice: minor(0),
      basePrice: parseMoney('1500.00'),
      trackingType: 'service',
    });
    const icedTea = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'DRK-IT',
      name: 'Ceylon Iced Tea',
      costPrice: minor(0),
      basePrice: parseMoney('500.00'),
      trackingType: 'service',
    });

    // Recipe: 0.250 kg rice per plate -> LKR 150.00 ingredient cost
    repo.setProductRecipe({
      actorId: setup.owner.id,
      productId: friedRice.id,
      ingredients: [{ ingredientProductId: riceRaw.id, quantityScaled: 250 }],
    });
    assert.equal(repo.computeRecipeCost(friedRice.id, setup.warehouse.id), parseMoney('150.00'));

    // Floor & reservation
    const area = repo.createDiningArea(setup.owner.id, setup.branch.id, 'Main Hall');
    const t1 = repo.createDiningTable({
      actorId: setup.owner.id,
      diningAreaId: area.id,
      label: 'T1',
      capacity: 4,
    });
    const t2 = repo.createDiningTable({
      actorId: setup.owner.id,
      diningAreaId: area.id,
      label: 'T2',
      capacity: 4,
    });
    const res = repo.createReservation({
      actorId: waiter.id,
      diningTableId: t1.id,
      customerName: 'Perera Family',
      reservedFor: '2026-12-26T19:00:00Z',
      partySize: 3,
    });
    assert.equal(repo.listDiningTables().find((t) => t.id === t1.id)!.status, 'reserved');
    repo.seatReservation(waiter.id, res.id);

    // Open dine-in order, add food + drink with modifiers & guest seats, then transfer T1 -> T2
    const order = repo.openRestaurantOrder({
      actorId: waiter.id,
      branchId: setup.branch.id,
      orderType: 'dine_in',
      diningTableId: t1.id,
    });
    repo.addRestaurantOrderItem({
      actorId: waiter.id,
      orderId: order.id,
      productId: friedRice.id,
      quantityScaled: 2000, // 2 plates (consumes 0.500 kg rice)
      modifiers: [{ name: 'Extra Egg', priceDelta: parseMoney('200.00') }],
      course: 'main',
      station: 'kitchen',
      guestSeat: 1,
    });
    repo.addRestaurantOrderItem({
      actorId: waiter.id,
      orderId: order.id,
      productId: icedTea.id,
      quantityScaled: 1000,
      course: 'beverage',
      station: 'bar',
      guestSeat: 2,
    });

    repo.transferTable(waiter.id, order.id, t2.id);
    assert.equal(repo.listDiningTables().find((t) => t.id === t1.id)!.status, 'available');
    assert.equal(repo.listDiningTables().find((t) => t.id === t2.id)!.status, 'occupied');

    // Fire KOTs -> 1 kitchen ticket + 1 bar ticket
    const tickets = repo.fireKitchenTickets(waiter.id, order.id);
    assert.equal(tickets.length, 2);
    const kot = tickets.find((k) => k.station === 'kitchen')!;
    assert.equal(kot.diningTableLabel, 'T2');
    // Second fire sends zero duplicates
    assert.equal(repo.fireKitchenTickets(waiter.id, order.id).length, 0);

    // KDS state machine: pending -> preparing -> ready -> served (cannot jump straight to served)
    assert.throws(() => repo.updateKitchenTicketStatus(waiter.id, kot.id, 'served'));
    repo.updateKitchenTicketStatus(waiter.id, kot.id, 'preparing');
    repo.updateKitchenTicketStatus(waiter.id, kot.id, 'ready');
    assert.equal(repo.updateKitchenTicketStatus(waiter.id, kot.id, 'served').status, 'served');

    // Split bill by guest: seat 1 = 2 * 1700 = 3400, seat 2 = 500 -> total 3900
    const splits = repo.splitRestaurantOrderByGuest(order.id);
    assert.equal(splits.length, 2);
    assert.equal(splits[0]!.estimatedSubtotal, parseMoney('3400.00'));
    assert.equal(splits[1]!.estimatedSubtotal, parseMoney('500.00'));

    // Settle order (owner acts as cashier) -> deducts 0.500 kg rice (LKR 300 COGS) & frees T2
    const sale = repo.settleRestaurantOrder({
      actorId: setup.owner.id,
      orderId: order.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      payments: [{ method: 'cash', amount: parseMoney('3900.00'), isVerified: true }],
    });
    assert.equal(sale.grandTotal, parseMoney('3900.00'));
    assert.equal(repo.getStockBalance(riceRaw.id, setup.warehouse.id), 9500);
    assert.equal(repo.listDiningTables().find((t) => t.id === t2.id)!.status, 'available');

    const pnl = repo.getProfitAndLoss();
    assert.equal(pnl.revenue, parseMoney('3900.00'));
    assert.equal(pnl.cogs, parseMoney('300.00'));
    assert.equal(pnl.grossProfit, parseMoney('3600.00'));
    assert.equal(repo.getTrialBalance().isBalanced, true);
    assert.equal(repo.getBalanceSheet().isBalanced, true);
  });
});

describe('M10.3 — Supermarket Mode: EAN-13 Variable-Weight & PLU Barcode Parsing', () => {
  it('validates check digits, parses weight/price labels, rejects corrupted labels, and deducts exact scaled stock on checkout', () => {
    const weightBarcode = buildVariableEan13('20', '00421', 1250); // PLU 00421, 1.250 kg
    const priceBarcode = buildVariableEan13('26', '00550', 45000); // PLU 00550, LKR 450.00
    assert.equal(isValidEan13CheckDigit(weightBarcode), true);
    assert.equal(isValidEan13CheckDigit(`${weightBarcode.slice(0, 12)}9`), false);
    assert.equal(parseVariableWeightEan13('4791234567890'), null);

    const parsedW = parseVariableWeightEan13(weightBarcode);
    assert.equal(parsedW?.kind, 'weight');
    if (parsedW?.kind === 'weight') {
      assert.equal(parsedW.pluCode, '00421');
      assert.equal(parsedW.quantityScaled, 1250);
    }

    const parsedP = parseVariableWeightEan13(priceBarcode);
    assert.equal(parsedP?.kind, 'price');
    if (parsedP?.kind === 'price') {
      assert.equal(parsedP.embeddedPriceMinor, parseMoney('450.00'));
    }

    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Lanka Fresh Super',
      mode: 'supermarket',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Main',
      branchCode: 'LF',
      registerName: 'R1',
      deviceName: 'ScannerPOS',
      platform: 'android',
    });

    const carrot = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'PLU-421',
      name: 'Nuwara Eliya Carrots (kg)',
      costPrice: parseMoney('300.00'),
      basePrice: parseMoney('400.00'),
      trackingType: 'weighted',
    });
    const tuna = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'PLU-00550',
      name: 'Tuna Fillet Pack',
      costPrice: parseMoney('300.00'),
      basePrice: parseMoney('1000.00'),
      trackingType: 'weighted',
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: carrot.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 10000,
      unitCost: parseMoney('300.00'),
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: tuna.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 5000,
      unitCost: parseMoney('300.00'),
    });

    const resW = repo.resolveScannedBarcode(weightBarcode)!;
    assert.equal(resW.matchType, 'plu_weight');
    assert.equal(resW.product.id, carrot.id);
    assert.equal(resW.quantityScaled, 1250);

    const resP = repo.resolveScannedBarcode(priceBarcode)!;
    assert.equal(resP.matchType, 'plu_price');
    assert.equal(resP.product.id, tuna.id);
    assert.equal(resP.unitPriceOverride, parseMoney('450.00'));

    // Checkout: 1.250 kg * LKR 400 = LKR 500.00 + LKR 450.00 = LKR 950.00
    const sale = repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      lines: [
        { productId: resW.product.id, quantityScaled: resW.quantityScaled },
        {
          productId: resP.product.id,
          quantityScaled: resP.quantityScaled,
          unitPriceOverride: resP.unitPriceOverride,
        },
      ],
      payments: [{ method: 'cash', amount: parseMoney('950.00'), isVerified: true }],
    });
    assert.equal(sale.grandTotal, parseMoney('950.00'));
    assert.equal(repo.getStockBalance(carrot.id, setup.warehouse.id), 8750);
    assert.equal(repo.getTrialBalance().isBalanced, true);
  });
});

describe('M10.4 — Pharmacy Mode: Mandatory Expiry, Quarantine & Recall Dossier', () => {
  it('blocks missing expiry in pharmacy mode, blocks quarantined & implicit batch dispensing, and builds accurate recall report', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'HealthPlus Pharmacy',
      mode: 'pharmacy',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Pharmacist',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Main',
      branchCode: 'HP',
      registerName: 'R1',
      deviceName: 'Tablet',
      platform: 'android',
    });

    const syrup = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'SYR-100',
      name: 'Cough Syrup 100ml',
      costPrice: parseMoney('200.00'),
      basePrice: parseMoney('350.00'),
      trackingType: 'batch_expiry',
    });

    // Missing expiryDate rejected in pharmacy mode
    assert.throws(
      () =>
        repo.receiveOpeningStock({
          actorId: setup.owner.id,
          productId: syrup.id,
          warehouseId: setup.warehouse.id,
          quantityScaled: 5000,
          unitCost: parseMoney('200.00'),
          batchNo: 'RX-NOEXP',
        }),
      /expiry date is mandatory/i
    );

    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: syrup.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 5000,
      unitCost: parseMoney('200.00'),
      batchNo: 'RX-BAD',
      expiryDate: '2027-06-01',
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: syrup.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 5000,
      unitCost: parseMoney('200.00'),
      batchNo: 'RX-GOOD',
      expiryDate: '2028-01-01',
    });

    // Explicit batch selection enforced when flag is true
    assert.throws(
      () =>
        repo.completeSale({
          cashierId: setup.owner.id,
          registerId: setup.register.id,
          warehouseId: setup.warehouse.id,
          requireExplicitBatchOnSale: true,
          lines: [{ productId: syrup.id, quantityScaled: 1000 }],
          payments: [{ method: 'cash', amount: parseMoney('350.00'), isVerified: true }],
        }),
      /explicit batch selection/i
    );

    // Dispense 2 from RX-BAD before recall notice
    repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      requireExplicitBatchOnSale: true,
      lines: [{ productId: syrup.id, quantityScaled: 2000, batchNo: 'RX-BAD' }],
      payments: [{ method: 'cash', amount: parseMoney('700.00'), isVerified: true }],
    });

    // Quarantine RX-BAD -> blocks both explicit sale and FEFO
    repo.quarantineBatch({
      actorId: setup.owner.id,
      productId: syrup.id,
      warehouseId: setup.warehouse.id,
      batchNo: 'RX-BAD',
      reason: 'Manufacturer recall #44',
    });
    assert.throws(
      () =>
        repo.completeSale({
          cashierId: setup.owner.id,
          registerId: setup.register.id,
          warehouseId: setup.warehouse.id,
          lines: [{ productId: syrup.id, quantityScaled: 1000, batchNo: 'RX-BAD' }],
          payments: [{ method: 'cash', amount: parseMoney('350.00'), isVerified: true }],
        }),
      /quarantined/i
    );

    // FEFO skips RX-BAD and picks RX-GOOD
    const goodSale = repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      lines: [{ productId: syrup.id, quantityScaled: 1000 }],
      payments: [{ method: 'cash', amount: parseMoney('350.00'), isVerified: true }],
    });
    assert.equal(goodSale.items[0]!.batchAllocations![0]!.batchNo, 'RX-GOOD');

    // Recall report shows 3 remaining quarantined units on shelf & 2 sold units affected
    const report = repo.getBatchRecallReport('RX-BAD');
    assert.equal(report.remainingBatches[0]!.quantityScaled, 3000);
    assert.equal(report.remainingBatches[0]!.quarantined, true);
    assert.equal(report.totalAffectedQtyScaled, 2000);
    assert.equal(report.affectedSales.length, 1);
  });
});

describe('M10.5 — Wholesale Mode: Carton/Case Unit Conversion & Commercial Invoices', () => {
  it('converts cases to base units for stock/COGS/tiers and issues credit-term invoices with accurate due dates', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Pettah Wholesale Hub',
      mode: 'wholesale',
      language: 'en',
      taxMode: 'none',
      allowCreditSales: true,
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Pettah',
      branchCode: 'PT',
      registerName: 'R1',
      deviceName: 'Tablet',
      platform: 'android',
    });

    const caseUnit = repo.createUnit('CASE', 'Case (24 PCS)', false, undefined, 24000);
    const soap = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'SOAP-BAR',
      name: 'Bathing Soap Bar',
      costPrice: parseMoney('100.00'),
      basePrice: parseMoney('150.00'),
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: soap.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 100000, // 100 base PCS
      unitCost: parseMoney('100.00'),
    });

    // Wholesale tiered price: >= 24 PCS -> LKR 120.00 per PCS
    const wsList = repo.createPriceList({ actorId: setup.owner.id, name: 'Wholesale', isDefault: true });
    repo.setProductPrice({
      actorId: setup.owner.id,
      productId: soap.id,
      priceListId: wsList.id,
      amount: parseMoney('120.00'),
      effectiveFrom: '2026-01-01T00:00:00Z',
      minQtyScaled: 24000,
    });
    repo.bindProductUnit({
      actorId: setup.owner.id,
      productId: soap.id,
      unitId: caseUnit.id,
      conversionFactorScaled: 24000,
    });

    const customer = repo.createCustomer({
      name: 'Gampaha Mart',
      creditLimit: parseMoney('20000.00'),
    });

    // Sell 2 CASES (= 48 base PCS @ LKR 120.00 tier = LKR 5,760.00, COGS = LKR 4,800.00)
    const sale = repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      customerId: customer.id,
      asOfIso: '2026-12-01T00:00:00Z',
      lines: [{ productId: soap.id, quantityScaled: 2000, unitId: caseUnit.id }],
      payments: [{ method: 'customer_credit', amount: parseMoney('5760.00'), isVerified: false }],
    });
    assert.equal(sale.grandTotal, parseMoney('5760.00'));
    assert.equal(sale.items[0]!.quantityScaled, 48000);
    assert.equal(repo.getStockBalance(soap.id, setup.warehouse.id), 52000); // 100 - 48 = 52

    const inv = repo.issueCommercialInvoice({
      actorId: setup.owner.id,
      saleId: sale.id,
      dueDays: 30,
    });
    assert.equal(inv.issuedAt, '2026-12-01');
    assert.equal(inv.dueDate, '2026-12-31');
    assert.equal(inv.balanceDue, parseMoney('5760.00'));
    assert.equal(repo.listCommercialInvoices().length, 1);

    const pnl = repo.getProfitAndLoss();
    assert.equal(pnl.revenue, parseMoney('5760.00'));
    assert.equal(pnl.cogs, parseMoney('4800.00'));
    assert.equal(repo.getTrialBalance().isBalanced, true);
    assert.equal(repo.getBalanceSheet().isBalanced, true);
  });
});

describe('M10.6 — Service Business Mode: Work Orders, Staff Overlap & Commission Settlement', () => {
  it('blocks non-service items and overlapping bookings, enforces lifecycle transitions, and credits staff commission on settlement', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Colombo Auto Care',
      mode: 'service',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Main',
      branchCode: 'AC',
      registerName: 'R1',
      deviceName: 'Tablet',
      platform: 'android',
    });

    const tech = repo.createUser({
      actorId: setup.owner.id,
      name: 'Roshan',
      username: 'roshan',
      pin: '3333',
      role: 'cashier',
    });
    repo.setUserCommissionRate(setup.owner.id, tech.id, 1000); // 10%

    const filter = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'OIL-FLT',
      name: 'Oil Filter',
      costPrice: parseMoney('500.00'),
      basePrice: parseMoney('1000.00'),
      trackingType: 'standard',
    });
    const fullService = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'SVC-FULL',
      name: 'Full Vehicle Service',
      costPrice: minor(0),
      basePrice: parseMoney('8000.00'),
      trackingType: 'service',
    });

    // Reject physical product as work-order service
    assert.throws(() =>
      repo.createServiceWorkOrder({
        actorId: setup.owner.id,
        productId: filter.id,
        assignedStaffId: tech.id,
        scheduledStart: '2026-12-26T09:00:00Z',
        durationMinutes: 60,
      })
    );

    const wo = repo.createServiceWorkOrder({
      actorId: setup.owner.id,
      productId: fullService.id,
      assignedStaffId: tech.id,
      scheduledStart: '2026-12-26T09:00:00Z',
      durationMinutes: 60,
      customerName: 'Mr. Fernando',
    });
    assert.equal(wo.scheduledEnd, '2026-12-26T10:00:00.000Z');

    // Overlapping booking (09:30–10:30) rejected
    assert.throws(
      () =>
        repo.createServiceWorkOrder({
          actorId: setup.owner.id,
          productId: fullService.id,
          assignedStaffId: tech.id,
          scheduledStart: '2026-12-26T09:30:00Z',
          durationMinutes: 60,
        }),
      /overlapping/i
    );

    // Invalid jump straight to completed blocked
    assert.throws(() => repo.updateServiceWorkOrderStatus(setup.owner.id, wo.id, 'completed'));
    repo.updateServiceWorkOrderStatus(setup.owner.id, wo.id, 'in_progress');

    const sale = repo.settleServiceWorkOrder({
      actorId: setup.owner.id,
      workOrderId: wo.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      payments: [{ method: 'cash', amount: parseMoney('8000.00'), isVerified: true }],
    });
    assert.equal(sale.grandTotal, parseMoney('8000.00'));
    assert.equal(repo.listServiceWorkOrders(tech.id, 'completed').length, 1);
    assert.equal(repo.getEmployeeCommissionSummary(tech.id).netCommission, parseMoney('800.00'));
    assert.equal(repo.getTrialBalance().isBalanced, true);
  });
});

describe('M11.1 — Authoritative Analytics & Reporting Query Layer', () => {
  it('excludes voided sales, nets refunds, filters by date range, enforces RBAC, and reconciles with GL 4000 / 2100 / 5000', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Colombo Analytics Mart',
      mode: 'retail',
      language: 'en',
      taxMode: 'exclusive',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Fort Branch',
      branchCode: 'FT',
      registerName: 'R1',
      deviceName: 'Tablet',
      platform: 'android',
    });
    const cashier = repo.createUser({
      actorId: setup.owner.id,
      name: 'Nimal',
      username: 'nimal',
      pin: '2222',
      role: 'cashier',
    });
    const vat10 = repo.createTaxRule('VAT 10%', 'VAT10', 1000);
    const prod = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'TEA-500',
      name: 'Ceylon Tea 500g',
      costPrice: parseMoney('600.00'),
      basePrice: parseMoney('1000.00'),
      taxId: vat10.id,
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: prod.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 50000,
      unitCost: parseMoney('600.00'),
    });

    // Day 1 (2026-12-20): Sale 1 of 2 units = LKR 2,000 net + LKR 200 tax = LKR 2,200 (COGS 1,200)
    repo.completeSale({
      cashierId: cashier.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      asOfIso: '2026-12-20T10:00:00Z',
      lines: [{ productId: prod.id, quantityScaled: 2000 }],
      payments: [{ method: 'cash', amount: parseMoney('2200.00'), isVerified: true }],
    });

    // Day 2 (2026-12-25): Sale 2 of 3 units = LKR 3,000 net + LKR 300 tax = LKR 3,300 (COGS 1,800) via pending QR
    const sale2 = repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      asOfIso: '2026-12-25T11:00:00Z',
      lines: [{ productId: prod.id, quantityScaled: 3000 }],
      payments: [{ method: 'lankaqr', amount: parseMoney('3300.00'), isVerified: false }],
    });

    // Day 2 voided sale — MUST be completely excluded
    const voided = repo.completeSale({
      cashierId: cashier.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      asOfIso: '2026-12-25T12:00:00Z',
      lines: [{ productId: prod.id, quantityScaled: 1000 }],
      payments: [{ method: 'cash', amount: parseMoney('1100.00'), isVerified: true }],
    });
    repo.voidSale({ actorId: setup.owner.id, saleId: voided.id, reason: 'Mistake' });

    // Refund 1 unit from sale2 (refunds LKR 1,100, restocks 1 unit -> COGS -600)
    repo.processRefund({
      actorId: setup.owner.id,
      saleId: sale2.id,
      warehouseId: setup.warehouse.id,
      reason: 'Damaged tin',
      refundMethod: 'cash',
      items: [{ saleItemId: sale2.items[0]!.id, quantityScaled: 1000, restock: true }],
    });

    // Cashier lacks reports.view
    assert.throws(() => repo.getSalesAnalytics(cashier.id));

    const all = repo.getSalesAnalytics(setup.owner.id);
    assert.equal(all.saleCount, 2); // voided excluded
    assert.equal(all.grossSales, parseMoney('5000.00'));
    assert.equal(all.taxTotal, parseMoney('500.00'));
    assert.equal(all.refundsTotal, parseMoney('1100.00'));
    assert.equal(all.netSales, parseMoney('3900.00')); // 5000 - 1100
    assert.equal(all.cogsTotal, parseMoney('2400.00')); // 1200 + 1800 - 600
    assert.equal(all.grossProfit, parseMoney('1500.00'));

    // Reconcile headline netSales against every breakdown dimension
    const daySum = all.byDay.reduce((a, r) => a + r.netSales, 0);
    const cashierSum = all.byCashier.reduce((a, r) => a + r.netSales, 0);
    const branchSum = all.byBranch.reduce((a, r) => a + r.netSales, 0);
    assert.equal(daySum, all.netSales);
    assert.equal(cashierSum, all.netSales);
    assert.equal(branchSum, all.netSales);

    // Payment method verified vs pending split
    const qrRow = all.byPaymentMethod.find((m) => m.method === 'lankaqr')!;
    assert.equal(qrRow.verifiedAmount, minor(0));
    assert.equal(qrRow.pendingAmount, parseMoney('3300.00'));

    // Date-filtered report (only Dec 20)
    const dec20 = repo.getSalesAnalytics(setup.owner.id, {
      fromDate: '2026-12-20',
      toDate: '2026-12-20',
    });
    assert.equal(dec20.saleCount, 1);
    assert.equal(dec20.netSales, parseMoney('2000.00'));
    assert.equal(dec20.taxSummary[0]!.rateBps, 1000);
    assert.equal(dec20.taxSummary[0]!.taxAmount, parseMoney('200.00'));

    // Full report revenue & COGS reconcile exactly with General Ledger P&L
    const pnl = repo.getProfitAndLoss();
    assert.equal(all.netSales, pnl.revenue);
    assert.equal(all.cogsTotal, pnl.cogs);
    assert.equal(all.grossProfit, pnl.grossProfit);
  });
});

describe('M11.2 — Inventory Valuation, Movement, Reorder Alert & Outstanding Balances Reports', () => {
  it('reconciles valuation to GL 1200, flags reorder deficits, nets movements, and reconciles AR/AP to GL 1100 & 2000', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Colombo Ops Hub',
      mode: 'retail',
      language: 'en',
      taxMode: 'none',
      allowCreditSales: true,
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Main',
      branchCode: 'CO',
      registerName: 'R1',
      deviceName: 'Tablet',
      platform: 'android',
    });

    const lowItem = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'LOW-1',
      name: 'Printer Paper 80mm',
      costPrice: parseMoney('250.00'),
      basePrice: parseMoney('400.00'),
      reorderPointScaled: 5000, // reorder at <= 5 rolls
    });
    const okItem = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'OK-1',
      name: 'Barcode Labels',
      costPrice: parseMoney('500.00'),
      basePrice: parseMoney('800.00'),
      reorderPointScaled: 2000,
    });
    const svcItem = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'SVC-1',
      name: 'Installation',
      costPrice: minor(0),
      basePrice: parseMoney('1500.00'),
      trackingType: 'service',
      reorderPointScaled: 1000, // ignored for service items
    });

    const supplier = repo.createSupplier({ name: 'Paper Mills LK', paymentTermsDays: 15 });
    const customer = repo.createCustomer({
      name: 'Kandy Cafe',
      creditLimit: parseMoney('20000.00'),
    });

    // Receive 6 rolls @ 250 = 1,500 and 10 label packs @ 500 = 5,000 -> total AP = 6,500
    repo.receiveGoods({
      actorId: setup.owner.id,
      supplierId: supplier.id,
      warehouseId: setup.warehouse.id,
      receivedAt: '2026-12-01T00:00:00Z', // due 2026-12-16
      lines: [
        { productId: lowItem.id, quantityScaled: 6000, unitCost: parseMoney('250.00') },
        { productId: okItem.id, quantityScaled: 10000, unitCost: parseMoney('500.00') },
      ],
    });

    // Sell 3 rolls on credit (3 * 400 = 1,200) -> lowItem drops to 3 (<= reorder 5)
    repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      customerId: customer.id,
      lines: [
        { productId: lowItem.id, quantityScaled: 3000 },
        { productId: svcItem.id, quantityScaled: 1000 },
      ],
      payments: [{ method: 'customer_credit', amount: parseMoney('2700.00'), isVerified: false }],
    });

    // 1. Inventory valuation matches GL 1200 exactly: 3 * 250 + 10 * 500 = 5,750
    const val = repo.getInventoryValuationReport(setup.owner.id);
    const tb = repo.getTrialBalance();
    assert.equal(val.totalValue, parseMoney('5750.00'));
    assert.equal(val.totalValue, tb.rows.find((r) => r.accountCode === '1200')!.netDebit);

    // 2. Reorder alerts only flag lowItem (deficit 2), not okItem or svcItem
    const alerts = repo.getReorderAlerts(setup.owner.id);
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0]!.productId, lowItem.id);
    assert.equal(alerts[0]!.deficitScaled, 2000);

    // 3. Movement report nets to 13 units (16 in - 3 out)
    const mov = repo.getStockMovementReport(setup.owner.id);
    assert.equal(mov.inQtyScaled, 16000);
    assert.equal(mov.outQtyScaled, 3000);
    assert.equal(mov.netQtyScaled, 13000);

    // 4. Outstanding AR/AP matches GL 1100 (2,700) and GL 2000 (6,500) + flags overdue supplier invoice
    const out = repo.getOutstandingBalancesReport(setup.owner.id, '2026-12-26');
    assert.equal(out.totalReceivable, parseMoney('2700.00'));
    assert.equal(out.totalPayable, parseMoney('6500.00'));
    assert.equal(out.totalReceivable, tb.rows.find((r) => r.accountCode === '1100')!.netDebit);
    assert.equal(out.totalPayable, minor(-tb.rows.find((r) => r.accountCode === '2000')!.netDebit));
    assert.equal(out.suppliers[0]!.overdueInvoiceCount, 1);
  });
});

describe('M11.3 — Summary Snapshot Builder & Ledger Reconciliation', () => {
  it('builds idempotent daily/product/cashier/inventory snapshots, detects stale drift after refund, and reconciles cleanly after rebuild', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Snapshot Test Store',
      mode: 'retail',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Main',
      branchCode: 'SN',
      registerName: 'R1',
      deviceName: 'Tablet',
      platform: 'android',
    });

    const p1 = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'ITEM-A',
      name: 'Item A',
      costPrice: parseMoney('200.00'),
      basePrice: parseMoney('500.00'),
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: p1.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 10000,
      unitCost: parseMoney('200.00'),
    });

    const sale = repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      asOfIso: '2026-12-26T10:00:00Z',
      lines: [{ productId: p1.id, quantityScaled: 2000 }],
      payments: [{ method: 'cash', amount: parseMoney('1000.00'), isVerified: true }],
    });

    const bundle1 = repo.rebuildSummarySnapshots(setup.owner.id, '2026-12-26');
    assert.equal(bundle1.dailySalesSummary.netSales, parseMoney('1000.00'));
    assert.equal(bundle1.productSalesSummaries[0]!.cogs, parseMoney('400.00'));
    assert.equal(bundle1.cashierSalesSummaries[0]!.saleCount, 1);
    assert.equal(bundle1.inventoryValuationSnapshots[0]!.totalValue, parseMoney('1600.00'));
    assert.equal(repo.verifySummarySnapshots(setup.owner.id, '2026-12-26').isReconciled, true);

    // Void the sale -> stored snapshots become stale and verification MUST flag discrepancies
    repo.voidSale({ actorId: setup.owner.id, saleId: sale.id, reason: 'Cancel' });
    const staleCheck = repo.verifySummarySnapshots(setup.owner.id, '2026-12-26');
    assert.equal(staleCheck.isReconciled, false);
    assert.ok(staleCheck.discrepancies.length >= 3);

    // Idempotent rebuild brings snapshots back into exact ledger reconciliation without duplicates
    repo.rebuildSummarySnapshots(setup.owner.id, '2026-12-26');
    assert.equal(repo.verifySummarySnapshots(setup.owner.id, '2026-12-26').isReconciled, true);
    const snap = repo.getSnapshot();
    assert.equal(snap.dailySalesSummaries.length, 1);
    assert.equal(snap.dailySalesSummaries[0]!.netSales, minor(0));
    assert.equal(snap.inventoryValuationSnapshots[0]!.totalValue, parseMoney('2000.00'));
  });
});

describe('M11.4 — CSV, XLSX (SpreadsheetML) & PDF Export Generators', () => {
  it('generates UTF-8 BOM CSV for Sinhala/Tamil, valid SpreadsheetML XML, valid PDF 1.4 xref bytes, and enforces RBAC', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'සිංහල Export Mart',
      mode: 'retail',
      language: 'si',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Main',
      branchCode: 'EX',
      registerName: 'R1',
      deviceName: 'Tablet',
      platform: 'android',
    });
    const cashier = repo.createUser({
      actorId: setup.owner.id,
      name: 'Cashier',
      username: 'cashier1',
      pin: '1111',
      role: 'cashier',
    });
    const prod = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'TEA-100',
      name: 'තේ කොළ, "Special" 100g',
      costPrice: parseMoney('200.00'),
      basePrice: parseMoney('350.00'),
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: prod.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 10000,
      unitCost: parseMoney('200.00'),
    });
    repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      asOfIso: '2026-12-26T09:00:00Z',
      lines: [{ productId: prod.id, quantityScaled: 2000 }],
      payments: [{ method: 'cash', amount: parseMoney('700.00'), isVerified: true }],
    });

    // Cashier cannot export reports
    assert.throws(() => repo.exportReport(cashier.id, 'sales_analytics', 'csv'));

    // 1. CSV has UTF-8 BOM + RFC 4180 escaped quotes/commas + Sinhala preserved
    const csvFile = repo.exportReport(setup.owner.id, 'inventory_valuation', 'csv');
    assert.equal(csvFile.bytes[0], 0xef);
    assert.equal(csvFile.bytes[1], 0xbb);
    assert.equal(csvFile.bytes[2], 0xbf);
    const csvText = new TextDecoder('utf-8').decode(csvFile.bytes);
    assert.ok(csvText.includes('"තේ කොළ, ""Special"" 100g"'));
    assert.ok(csvText.includes('LKR 1,600.00'));

    // 2. XLSX SpreadsheetML XML
    const xlsFile = repo.exportReport(setup.owner.id, 'sales_analytics', 'xlsx');
    const xlsText = new TextDecoder('utf-8').decode(xlsFile.bytes);
    assert.ok(xlsText.startsWith('<?xml version="1.0"'));
    assert.ok(xlsText.includes('<Workbook'));
    assert.ok(xlsText.includes('LKR 700.00'));

    // 3. PDF 1.4 valid header, xref table & %%EOF
    const pdfFile = repo.exportReport(setup.owner.id, 'trial_balance', 'pdf');
    const pdfText = new TextDecoder('utf-8').decode(pdfFile.bytes);
    assert.ok(pdfText.startsWith('%PDF-1.4\n'));
    assert.ok(pdfText.includes('\nxref\n'));
    assert.ok(pdfText.includes('startxref\n'));
    assert.ok(pdfText.trimEnd().endsWith('%%EOF'));
  });
});

describe('M11.5 — Scheduled Backups, Passphrase Encryption, Retention & Storage Health', () => {
  it('encrypts/decrypts backups with passphrase, rejects wrong passphrase/tampering, schedules & prunes, and evaluates storage health', async () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'සිංහල Backup Store',
      mode: 'retail',
      language: 'si',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Main',
      branchCode: 'BK',
      registerName: 'R1',
      deviceName: 'Phone',
      platform: 'android',
    });

    const crypto = createPassphraseBackupCrypto('LankaPos#2026');
    const wrongCrypto = createPassphraseBackupCrypto('WrongPass');

    // Scheduled backup runs on first call, skips if called immediately before interval
    const first = await repo.runScheduledBackup({
      actorId: setup.owner.id,
      intervalHours: 24,
      retentionCount: 2,
      crypto,
    });
    assert.equal(first.ran, true);
    assert.equal(first.envelope!.manifest.encrypted, true);

    const skipped = await repo.runScheduledBackup({
      actorId: setup.owner.id,
      intervalHours: 24,
      crypto,
    });
    assert.equal(skipped.ran, false);
    assert.equal(isBackupDue('2026-12-25T00:00:00Z', 24, '2026-12-26T00:00:00Z'), true);

    // Wrong passphrase fails verification & leaves live state untouched
    const badVerify = await repo.verifyBackupEnvelope(first.envelope!, wrongCrypto);
    assert.equal(badVerify.valid, false);
    await assert.rejects(() => repo.restoreBackupAsActor(setup.owner.id, first.envelope!, wrongCrypto));
    assert.equal(repo.getSnapshot().business?.name, 'සිංහල Backup Store');

    // Valid passphrase restores cleanly
    const restored = new PosRepository();
    await restored.restoreBackup(first.envelope!, crypto);
    assert.equal(restored.getSnapshot().business?.name, 'සිංහල Backup Store');

    // Retention pruning keeps newest N
    const pruned = pruneBackupHistory(
      [
        { createdAt: '2026-12-20T00:00:00Z' },
        { createdAt: '2026-12-26T00:00:00Z' },
        { createdAt: '2026-12-22T00:00:00Z' },
      ],
      2
    );
    assert.equal(pruned.length, 2);
    assert.equal(pruned[0]!.createdAt, '2026-12-26T00:00:00Z');

    // Storage health tiers
    assert.equal(evaluateStorageHealth(200 * 1024 * 1024, 100_000).status, 'ok');
    assert.equal(evaluateStorageHealth(30 * 1024 * 1024, 100_000).status, 'low');
    assert.equal(evaluateStorageHealth(5 * 1024 * 1024, 100_000).status, 'critical');
  });
});

describe('M3.8 / ui-ux-pro-max — Light & Dark Theme WCAG Contrast Verification', () => {
  it('enforces >= 4.5:1 contrast for all normal text token pairs in both themes', () => {
    for (const [name, theme] of [
      ['LIGHT_THEME', LIGHT_THEME],
      ['DARK_THEME', DARK_THEME],
    ] as const) {
      const pairs: [string, string, string][] = [
        ['textPrimary on background', theme.textPrimary, theme.background],
        ['textPrimary on surface', theme.textPrimary, theme.surface],
        ['textSecondary on background', theme.textSecondary, theme.background],
        ['textSecondary on surface', theme.textSecondary, theme.surface],
        ['onPrimary on primary', theme.onPrimary, theme.primary],
        ['onSuccess on success', theme.onSuccess, theme.success],
        ['onWarning on warning', theme.onWarning, theme.warning],
        ['onDanger on danger', theme.onDanger, theme.danger],
        ['offlineBadgeText on offlineBadgeBg', theme.offlineBadgeText, theme.offlineBadgeBg],
      ];
      for (const [label, fg, bg] of pairs) {
        const ratio = wcagContrastRatio(fg, bg);
        assert.ok(
          ratio >= 4.5,
          `${name} ${label} (${fg} on ${bg}) contrast ${ratio.toFixed(2)} is below 4.5:1`
        );
      }
    }
  });
});

describe('M5 & M6.4 — Printing, ESC/POS, raster detection & LANKAQR mock', () => {
  it('detects Sinhala/Tamil scripts for raster rendering and builds valid ESC/POS bytes', async () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'සිංහල කඩේ',
      mode: 'retail',
      language: 'si',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Main',
      branchCode: 'M',
      registerName: 'R1',
      deviceName: 'Phone',
      platform: 'android',
    });
    const product = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'TEA-1',
      name: 'Ceylon Tea 100g',
      costPrice: parseMoney('300.00'),
      basePrice: parseMoney('450.00'),
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: product.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 10000,
      unitCost: parseMoney('300.00'),
    });
    const sale = repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      lines: [{ productId: product.id, quantityScaled: 2000 }],
      payments: [{ method: 'cash', amount: parseMoney('900.00'), isVerified: true }],
    });

    const model = buildSaleReceiptModel(setup.business, sale);
    assert.equal(model.requiresRasterRendering, true);

    const bytes = renderReceiptToEscPos(model, DEFAULT_80MM_PROFILE);
    assert.equal(bytes[0], 0x1b); // ESC
    assert.equal(bytes[1], 0x40); // @ init

    const bt = new MockBluetoothService();
    const devs = await bt.scanDevices();
    await bt.connect(devs[0]!.id);
    assert.equal(bt.getConnectionState(), 'connected');

    const printer = new MockPrinterService();
    printer.failNextPrint = true;
    const queue = new PrintJobQueue(printer);
    queue.enqueue(sale.receiptNo, new EscPosBuilder().init().textLine('TEST').cut().build());
    const attempt1 = await queue.processPending();
    assert.equal(attempt1.failed, 1);
    const attempt2 = await queue.processPending();
    assert.equal(attempt2.printed, 1);

    assert.equal(new MockNfcService().isBankCardAcceptanceCertified, false);

    const lqr = new MockLankaQrProvider();
    const qrRes = await lqr.createDynamicQr({
      merchantId: 'MERCH001',
      amount: parseMoney('900.00'),
      currency: 'LKR',
      reference: sale.receiptNo,
    });
    assert.equal(qrRes.state, 'PENDING');
    assert.equal((await lqr.verifyPayment(sale.receiptNo)).state, 'PENDING');
    lqr.simulateProviderSettlement(sale.receiptNo, 'VERIFIED');
    assert.equal((await lqr.verifyPayment(sale.receiptNo)).state, 'VERIFIED');
  });
});

describe('M11.6 — Reports Dashboard & Full Ledger Reconciliation', () => {
  it('reconciles sales, tax, COGS, inventory valuation, AR/AP, snapshots, and trial balance across mixed transactions', () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Kandy Super',
      mode: 'supermarket',
      language: 'en',
      taxMode: 'exclusive',
      allowCreditSales: true,
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Kandy',
      branchCode: 'KDY',
      registerName: 'R1',
      deviceName: 'Tablet',
      platform: 'android',
    });

    const taxRate = repo.createTaxRule('VAT 10%', 'VAT10', 1000);
    const prod = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'RICE-5KG',
      name: 'Samba Rice 5kg',
      costPrice: parseMoney('1000.00'),
      basePrice: parseMoney('1500.00'),
      taxId: taxRate.id,
      reorderPointScaled: 5000,
    });

    const supplier = repo.createSupplier({
      name: 'Millers Ltd',
      paymentTermsDays: 30,
    });
    const po = repo.createPurchaseOrder({
      actorId: setup.owner.id,
      supplierId: supplier.id,
      lines: [{ productId: prod.id, orderedQtyScaled: 10000, unitCost: parseMoney('1000.00') }],
    });
    repo.approvePurchaseOrder(setup.owner.id, po.id);
    repo.receiveGoods({
      actorId: setup.owner.id,
      supplierId: supplier.id,
      warehouseId: setup.warehouse.id,
      purchaseOrderId: po.id,
      lines: [{ productId: prod.id, quantityScaled: 10000, unitCost: parseMoney('1000.00') }],
    });

    const customer = repo.createCustomer({
      name: 'Nimal Perera',
      phone: '0771234567',
      creditLimit: parseMoney('20000.00'),
    });

    // 1. Cash sale: 2 units -> 3000 net + 300 tax = 3300
    const sale1 = repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      lines: [{ productId: prod.id, quantityScaled: 2000 }],
      payments: [{ method: 'cash', amount: parseMoney('3300.00'), isVerified: true }],
    });

    // 2. Split credit sale: 3 units -> 4500 net + 450 tax = 4950 (950 cash + 4000 customer_credit AR)
    repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      customerId: customer.id,
      lines: [{ productId: prod.id, quantityScaled: 3000 }],
      payments: [
        { method: 'cash', amount: parseMoney('950.00'), isVerified: true },
        { method: 'customer_credit', amount: parseMoney('4000.00'), isVerified: true },
      ],
    });

    // 3. Voided sale: must be excluded from analytics & GL
    const voidTarget = repo.completeSale({
      cashierId: setup.owner.id,
      registerId: setup.register.id,
      warehouseId: setup.warehouse.id,
      lines: [{ productId: prod.id, quantityScaled: 1000 }],
      payments: [{ method: 'cash', amount: parseMoney('1650.00'), isVerified: true }],
    });
    repo.voidSale({ actorId: setup.owner.id, saleId: voidTarget.id, reason: 'Customer cancelled' });

    // 4. Partial refund on sale1: 1 unit returned to stock
    repo.processRefund({
      actorId: setup.owner.id,
      saleId: sale1.id,
      warehouseId: setup.warehouse.id,
      reason: 'Damaged bag',
      refundMethod: 'cash',
      items: [{ saleItemId: sale1.items[0]!.id, quantityScaled: 1000, restock: true }],
    });

    const todayIso = new Date().toISOString().slice(0, 10);
    const salesReport = repo.getSalesAnalytics(setup.owner.id);
    const valuationReport = repo.getInventoryValuationReport(setup.owner.id);
    const outstandingReport = repo.getOutstandingBalancesReport(setup.owner.id, todayIso);
    const tb = repo.getTrialBalance();
    const pnl = repo.getProfitAndLoss();

    assert.equal(tb.isBalanced, true);
    const gl = (code: string) => tb.rows.find((r) => r.accountCode === code)!;

    assert.equal(salesReport.netSales, pnl.revenue);
    assert.equal(salesReport.cogsTotal, pnl.cogs);
    assert.equal(salesReport.grossProfit, pnl.grossProfit);
    assert.equal(valuationReport.totalValue, gl('1200').netDebit);
    assert.equal(outstandingReport.totalReceivable, gl('1100').netDebit);
    assert.equal(outstandingReport.totalPayable, -gl('2000').netDebit);

    repo.rebuildSummarySnapshots(setup.owner.id, todayIso);
    const reconciliation = repo.verifySummarySnapshots(setup.owner.id, todayIso);
    assert.equal(reconciliation.isReconciled, true);
    assert.equal(reconciliation.discrepancies.length, 0);

    const csvExport = repo.exportReport(setup.owner.id, 'sales_analytics', 'csv');
    assert.ok(csvExport.bytes.length > 0);
  });
});

describe('M12.1 — Optional Backend & Sync API Blueprint', () => {
  it('validates OpenAPI 3.1 sync endpoints, BigInt-only Prisma schema, and conflict resolution protocol docs', () => {
    assert.equal(existsSync('Docs/SyncBlueprint.md'), true);
    assert.equal(existsSync('Docs/openapi-sync.yaml'), true);
    assert.equal(existsSync('Docs/prisma-sync.schema.prisma'), true);

    const openapi = readFileSync('Docs/openapi-sync.yaml', 'utf8');
    assert.ok(openapi.includes('openapi: 3.1.0'));
    assert.ok(openapi.includes('/v1/sync/push:'));
    assert.ok(openapi.includes('/v1/sync/pull:'));
    assert.ok(openapi.includes('/v1/sync/conflicts/{conflictId}/resolve:'));
    assert.ok(openapi.includes('/v1/backups/upload:'));

    const prisma = readFileSync('Docs/prisma-sync.schema.prisma', 'utf8');
    assert.equal(/^\s+\w+\s+Float\b/m.test(prisma), false);
    assert.ok(prisma.includes('BigInt'));
    assert.ok(prisma.includes('model SyncEvent'));
    assert.ok(prisma.includes('model SyncConflict'));

    const blueprint = readFileSync('Docs/SyncBlueprint.md', 'utf8');
    assert.ok(blueprint.includes('strictly optional'));
    assert.ok(blueprint.includes('reverses_event_id'));
  });
});

describe('M12.2 — Sync Queue Inspector, Conflict Manager & Optional Remote Backup', () => {
  it('enqueues outbox events, flushes via optional SyncTransport, resolves conflicts, and uploads encrypted backup', async () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Galle Sync Mart',
      mode: 'retail',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Galle',
      branchCode: 'GAL',
      registerName: 'R1',
      deviceName: 'Phone-1',
      platform: 'android',
    });

    const baseline = repo.getSyncQueueSummary();
    const ev1 = repo.recordSyncEvent({
      actorId: setup.owner.id,
      deviceId: setup.device.id,
      entityType: 'sale',
      entityId: setup.register.id,
      eventType: 'sale.completed',
      payload: { total: 10000 },
    });
    const ev2 = repo.recordSyncEvent({
      actorId: setup.owner.id,
      deviceId: setup.device.id,
      entityType: 'product',
      entityId: setup.warehouse.id,
      eventType: 'product.updated',
      payload: { price: 25000 },
    });
    assert.equal(ev1.localSeq, baseline.lastLocalSeq + 1);
    assert.equal(ev2.localSeq, baseline.lastLocalSeq + 2);
    assert.equal(repo.getSyncQueueSummary().pendingCount, baseline.pendingCount + 2);

    // Offline flush with no transport is a safe no-op
    const offlineRes = await repo.flushSyncQueue(setup.owner.id);
    assert.equal(offlineRes.skippedOffline, true);
    assert.equal(repo.getSyncQueueSummary().pendingCount, baseline.pendingCount + 2);

    // Mock SyncTransport accepts all except ev2 (conflict)
    const mockTransport: SyncTransport = {
      async pushEvents(events) {
        return {
          acceptedIds: events.filter((e) => e.id !== ev2.id).map((e) => e.id),
          conflicts: [{ syncEventId: ev2.id, conflictReason: 'Stale product version' }],
          serverCursor: 42,
        };
      },
      async pullEvents() {
        return { events: [], nextCursor: 42, hasMore: false };
      },
    };
    const pushRes = await repo.flushSyncQueue(setup.owner.id, mockTransport);
    assert.equal(pushRes.pushed, baseline.pendingCount + 1);
    assert.equal(pushRes.conflicts, 1);
    assert.equal(repo.getSyncQueueSummary().syncedCount, baseline.syncedCount + baseline.pendingCount + 1);
    assert.equal(repo.getSyncQueueSummary().conflictCount, 1);

    const conflicts = repo.listSyncConflicts(true);
    assert.equal(conflicts.length, 1);
    const resolved = repo.resolveSyncConflict(setup.owner.id, conflicts[0]!.id, 'keep_local');
    assert.equal(resolved.resolution, 'keep_local');
    assert.equal(repo.listSyncConflicts(true).length, 0);
    assert.equal(repo.getSyncQueueSummary().pendingCount, 1);

    // Optional RemoteBackupProvider: default Noop rejects in offline mode; mock provider succeeds
    const envelope = await repo.exportBackup(createPassphraseBackupCrypto('secret-pass'));
    await assert.rejects(() =>
      repo.uploadBackupToRemote(setup.owner.id, envelope, new NoopOfflineRemoteBackupProvider())
    );
    const mockRemote: RemoteBackupProvider = {
      async uploadBackup(env) {
        return { remoteKey: `backups/${env.manifest.checksumSha256}.enc`, uploadedAt: '2026-12-31T03:30:00Z' };
      },
      async getLatestManifest() {
        return envelope.manifest;
      },
    };
    const uploaded = await repo.uploadBackupToRemote(setup.owner.id, envelope, mockRemote);
    assert.ok(uploaded.remoteKey.includes(envelope.manifest.checksumSha256));
  });
});

describe('M12.3 — Database Stress (10k Products / 50k Sale Lines), Migration Rollback & Crash-Recovery', () => {
  it('queries and reconciles 10,000 products and 50,000 sale lines within performance bounds', async () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Mega Scale Mart',
      mode: 'supermarket',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Main',
      branchCode: 'MS',
      registerName: 'R1',
      deviceName: 'Device-1',
      platform: 'android',
    });

    const snap = repo.getSnapshot();
    const unitCost = parseMoney('100.00');
    const unitPrice = parseMoney('150.00');
    const accId = (code: string) => snap.accounts.find((a) => a.code === code)!.id;

    // Seed 10,000 products & 10,000 opening stock movements (10 units each)
    for (let i = 0; i < 10_000; i++) {
      const prodId = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      snap.products.push({
        id: prodId,
        businessId: setup.business.id,
        sku: `SKU-${i}`,
        name: `Product ${i}`,
        barcodes: [],
        trackingType: 'standard',
        costPrice: unitCost,
        basePrice: unitPrice,
        reorderPointScaled: 0,
        isActive: true,
        createdAt: '2026-12-30T00:00:00Z',
        updatedAt: '2026-12-30T00:00:00Z',
      });
      snap.stockMovements.push({
        id: `00000000-0000-4000-9000-${String(i).padStart(12, '0')}`,
        productId: prodId,
        warehouseId: setup.warehouse.id,
        movementType: 'opening_stock',
        quantityScaled: 10_000,
        unitCost,
        referenceType: 'opening_balance',
        referenceId: setup.warehouse.id,
        createdBy: setup.owner.id,
        createdAt: '2026-12-30T00:00:00Z',
      });
      snap.stockBalances.push({
        productId: prodId,
        warehouseId: setup.warehouse.id,
        quantityScaled: 5_000,
        reservedQuantityScaled: 0,
        avgUnitCost: unitCost,
        updatedAt: '2026-12-31T01:00:00Z',
      });
    }
    const jeOpenId = generateUuid();
    snap.journalEntries.push({
      id: jeOpenId,
      businessId: setup.business.id,
      entryNo: 'JE-OPEN-10K',
      sourceType: 'opening_balance',
      sourceId: setup.warehouse.id,
      description: 'Opening inventory 10k SKUs',
      status: 'posted',
      postingDate: '2026-12-30',
      createdBy: setup.owner.id,
      createdAt: '2026-12-30T00:00:00Z',
      lines: [
        { id: generateUuid(), journalEntryId: jeOpenId, accountId: accId('1200'), accountCode: '1200', debit: minor(10_000 * 10 * 10_000), credit: minor(0), currency: 'LKR' },
        { id: generateUuid(), journalEntryId: jeOpenId, accountId: accId('3000'), accountCode: '3000', debit: minor(0), credit: minor(10_000 * 10 * 10_000), currency: 'LKR' },
      ],
    });

    // Seed 10,000 sales x 5 lines = 50,000 sale lines (1 unit/line @ 150 LKR, COGS 100 LKR)
    for (let s = 0; s < 10_000; s++) {
      const saleId = `00000000-0000-4000-a000-${String(s).padStart(12, '0')}`;
      const items = [];
      for (let l = 0; l < 5; l++) {
        const prodIdx = (s * 5 + l) % 10_000;
        const prodId = `00000000-0000-4000-8000-${String(prodIdx).padStart(12, '0')}`;
        items.push({
          id: `00000000-0000-4000-b000-${String(s * 5 + l).padStart(12, '0')}`,
          saleId,
          productId: prodId,
          skuSnapshot: `SKU-${prodIdx}`,
          nameSnapshot: `Product ${prodIdx}`,
          quantityScaled: 1000,
          unitPrice,
          unitCost,
          discountAmount: minor(0),
          taxAmount: minor(0),
          taxRateBps: 0,
          lineSubtotal: unitPrice,
          lineTotal: unitPrice,
          costTotal: unitCost,
        });
        snap.stockMovements.push({
          id: `00000000-0000-4000-c000-${String(s * 5 + l).padStart(12, '0')}`,
          productId: prodId,
          warehouseId: setup.warehouse.id,
          movementType: 'sale_issue',
          quantityScaled: -1000,
          unitCost,
          referenceType: 'sale',
          referenceId: saleId,
          createdBy: setup.owner.id,
          createdAt: '2026-12-31T01:00:00Z',
        });
      }
      snap.sales.push({
        id: saleId,
        businessId: setup.business.id,
        receiptNo: `R-${String(s + 1).padStart(6, '0')}`,
        branchId: setup.branch.id,
        registerId: setup.register.id,
        cashierId: setup.owner.id,
        status: 'completed',
        currency: 'LKR',
        subtotal: minor(5 * 15_000),
        discountTotal: minor(0),
        taxTotal: minor(0),
        grandTotal: minor(5 * 15_000),
        paidVerifiedTotal: minor(5 * 15_000),
        pendingPaymentTotal: minor(0),
        balanceDue: minor(0),
        items,
        payments: [
          {
            id: `00000000-0000-4000-d000-${String(s).padStart(12, '0')}`,
            saleId,
            paymentTransactionId: `ptx-${s}`,
            method: 'cash',
            amount: minor(5 * 15_000),
            changeGiven: minor(0),
            state: 'VERIFIED',
            offlineTerminalApproval: false,
          },
        ],
        createdAt: '2026-12-31T01:00:00Z',
      });
    }
    const jeSalesId = generateUuid();
    snap.journalEntries.push({
      id: jeSalesId,
      businessId: setup.business.id,
      entryNo: 'JE-SALES-50K',
      sourceType: 'sale',
      sourceId: setup.register.id,
      description: 'Batch 50k sale lines',
      status: 'posted',
      postingDate: '2026-12-31',
      createdBy: setup.owner.id,
      createdAt: '2026-12-31T01:00:00Z',
      lines: [
        { id: generateUuid(), journalEntryId: jeSalesId, accountId: accId('1000'), accountCode: '1000', debit: minor(50_000 * 15_000), credit: minor(0), currency: 'LKR' },
        { id: generateUuid(), journalEntryId: jeSalesId, accountId: accId('4000'), accountCode: '4000', debit: minor(0), credit: minor(50_000 * 15_000), currency: 'LKR' },
        { id: generateUuid(), journalEntryId: jeSalesId, accountId: accId('5000'), accountCode: '5000', debit: minor(50_000 * 10_000), credit: minor(0), currency: 'LKR' },
        { id: generateUuid(), journalEntryId: jeSalesId, accountId: accId('1200'), accountCode: '1200', debit: minor(0), credit: minor(50_000 * 10_000), currency: 'LKR' },
      ],
    });

    const envelope = await createBackupEnvelope(snap, {
      schemaVersion: 1,
      businessId: setup.business.id,
      deviceId: setup.device.id,
    });
    await repo.restoreBackup(envelope);

    const t0 = Date.now();
    const salesReport = repo.getSalesAnalytics(setup.owner.id);
    const valuation = repo.getInventoryValuationReport(setup.owner.id);
    const tb = repo.getTrialBalance();
    const pnl = repo.getProfitAndLoss();
    const elapsedMs = Date.now() - t0;

    assert.equal(repo.getSnapshot().products.length, 10_000);
    assert.equal(salesReport.saleCount, 10_000);
    assert.equal(salesReport.netSales, pnl.revenue);
    assert.equal(salesReport.cogsTotal, pnl.cogs);
    assert.equal(tb.isBalanced, true);
    assert.equal(valuation.totalValue, tb.rows.find((r) => r.accountCode === '1200')!.netDebit);
    assert.ok(elapsedMs < 5000, `Expected <5000ms, got ${elapsedMs}ms`);
  });

  it('rolls back failed migrations cleanly and preserves prior committed state', async () => {
    let applied: AppliedMigrationRow[] = [];
    let snapshot: AppliedMigrationRow[] = [];

    const db: SqlDatabaseAdapter = {
      async execAsync(sql) {
        if (sql.includes('FAIL_MIGRATION')) {
          throw new Error('Simulated SQLite syntax/constraint failure');
        }
      },
      async runAsync(sql, params = []) {
        if (sql.includes('INSERT INTO database_migrations')) {
          applied.push({
            version: params[0] as number,
            name: params[1] as string,
            checksum: params[2] as string,
            applied_at: params[3] as string,
          });
          return { changes: 1 };
        }
        return { changes: 0 };
      },
      async getFirstAsync<T>(sql: string) {
        if (sql.includes('PRAGMA integrity_check')) {
          return { integrity_check: 'ok' } as T;
        }
        return null;
      },
      async getAllAsync<T>() {
        return [...applied] as T[];
      },
      async withTransactionAsync<T>(fn: () => Promise<T>) {
        snapshot = [...applied];
        try {
          return await fn();
        } catch (err) {
          applied = snapshot;
          throw err;
        }
      },
    };

    const migrations = [
      { version: 1, name: 'init', checksum: 'c1', sql: 'CREATE TABLE t1 (id TEXT);' },
      { version: 2, name: 'broken', checksum: 'c2', sql: 'FAIL_MIGRATION;' },
    ];
    await assert.rejects(() => runMigrations(db, { migrations }));
    assert.equal(applied.length, 1);
    assert.equal(applied[0]!.version, 1);
    assert.equal(await runIntegrityCheck(db), true);
  });

  it('recovers cleanly from mid-transaction errors and corrupt backup restores', async () => {
    const repo = new PosRepository();
    const setup = repo.onboardBusiness({
      businessName: 'Crash Safe Store',
      mode: 'retail',
      language: 'en',
      taxMode: 'none',
      ownerName: 'Owner',
      ownerUsername: 'owner',
      ownerPin: '1234',
      branchName: 'Main',
      branchCode: 'CS',
      registerName: 'R1',
      deviceName: 'Phone',
      platform: 'android',
    });
    const prod = repo.createProduct({
      actorId: setup.owner.id,
      sku: 'SAFE-1',
      name: 'Safe Item',
      costPrice: parseMoney('500.00'),
      basePrice: parseMoney('800.00'),
    });
    repo.receiveOpeningStock({
      actorId: setup.owner.id,
      productId: prod.id,
      warehouseId: setup.warehouse.id,
      quantityScaled: 5000,
      unitCost: parseMoney('500.00'),
    });

    const beforeSnap = repo.getSnapshot();
    // Mid-transaction failure on second line must roll back stock & sales completely
    assert.throws(() =>
      repo.completeSale({
        cashierId: setup.owner.id,
        registerId: setup.register.id,
        warehouseId: setup.warehouse.id,
        lines: [
          { productId: prod.id, quantityScaled: 2000 },
          { productId: 'non-existent-id', quantityScaled: 1000 },
        ],
        payments: [{ method: 'cash', amount: parseMoney('1600.00'), isVerified: true }],
      })
    );
    assert.equal(repo.getStockBalance(prod.id, setup.warehouse.id), 5000);
    assert.equal(repo.getSnapshot().sales.length, beforeSnap.sales.length);
    assert.equal(repo.getSnapshot().journalEntries.length, beforeSnap.journalEntries.length);

    // Corrupt backup restore must roll back to pre-restore state
    const env = await repo.exportBackup();
    env.manifest.checksumSha256 = '0'.repeat(64);
    await assert.rejects(() => repo.restoreBackup(env));
    assert.equal(repo.getSnapshot().products.length, 1);
    assert.equal(repo.getStockBalance(prod.id, setup.warehouse.id), 5000);
  });
});

describe('M12.4 — Technical Documentation Deliverables', () => {
  it('verifies DB ERD, accounting posting rules, hardware matrix, and backup/maintenance runbook exist with core references', () => {
    const files = [
      'Docs/DatabaseERD.md',
      'Docs/AccountingPostingRules.md',
      'Docs/HardwareCompatibilityMatrix.md',
      'Docs/BackupRecoveryAndMaintenanceRunbook.md',
    ];
    for (const f of files) {
      assert.equal(existsSync(f), true, `Missing ${f}`);
    }

    const erd = readFileSync('Docs/DatabaseERD.md', 'utf8');
    assert.ok(erd.includes('erDiagram'));
    assert.ok(erd.includes('16 Schema Domains'));

    const coa = readFileSync('Docs/AccountingPostingRules.md', 'utf8');
    for (const code of ['1000', '1100', '1200', '2000', '2100', '4000', '5000']) {
      assert.ok(coa.includes(code));
    }

    const hw = readFileSync('Docs/HardwareCompatibilityMatrix.md', 'utf8');
    assert.ok(hw.includes('LANKAQR'));
    assert.ok(hw.includes('ESC/POS'));

    const runbook = readFileSync('Docs/BackupRecoveryAndMaintenanceRunbook.md', 'utf8');
    assert.ok(runbook.includes('preRestoreCheckpoint'));
    assert.ok(runbook.includes('runMigrations'));
  });
});
