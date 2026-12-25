import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  Logger,
  addMoney,
  calculateCartPricing,
  computeWeightedAverageCost,
  extractInclusiveTax,
  formatDocumentNumber,
  formatMoney,
  generateUuid,
  hashPin,
  isModuleEnabled,
  isValidUuid,
  minor,
  mulQuantity,
  parseMoney,
  parseQuantity,
  percentOf,
  sha256Hex,
  transitionPaymentState,
  verifyPin,
} from '../packages/core/src';
import {
  MIGRATIONS,
  PosRepository,
  listDeclaredTables,
  runMigrations,
  type AppliedMigrationRow,
  type SqlDatabaseAdapter,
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
    assert.deepEqual(first.appliedVersions, [1, 2]);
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
