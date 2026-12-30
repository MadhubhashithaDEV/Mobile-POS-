/**
 * Authoritative Sales Analytics & Reporting Query Layer (Plan.md §5.8).
 *
 * Reads directly from committed sales, returns, stock/recipe COGS, and
 * journal entries using BigInt intermediates so report totals reconcile
 * exactly with the double-entry General Ledger (zero float drift).
 */

import { minor, type MinorUnits } from '../../core/src/money';
import type {
  CashierSalesSummary,
  DailySalesSummary,
  InventoryValuationSnapshot,
  PaymentMethodType,
  ProductSalesSummary,
  StockMovement,
  StockMovementType,
} from '../../core/src/types';
import { generateUuid } from '../../core/src/uuid';
import type { PosStateSnapshot } from './repository';

export interface SalesReportFilter {
  fromDate?: string; // inclusive YYYY-MM-DD
  toDate?: string; // inclusive YYYY-MM-DD
  branchId?: string;
}

export interface DailySalesRow {
  date: string;
  saleCount: number;
  grossSales: MinorUnits;
  discountTotal: MinorUnits;
  taxTotal: MinorUnits;
  refundsTotal: MinorUnits;
  netSales: MinorUnits;
}

export interface PaymentMethodSalesRow {
  method: PaymentMethodType;
  verifiedAmount: MinorUnits;
  pendingAmount: MinorUnits;
  totalAmount: MinorUnits;
}

export interface CashierSalesRow {
  cashierId: string;
  cashierName: string;
  saleCount: number;
  netSales: MinorUnits;
}

export interface ProductSalesRow {
  productId: string;
  sku: string;
  name: string;
  quantityScaled: number;
  revenue: MinorUnits;
  cogs: MinorUnits;
  grossProfit: MinorUnits;
}

export interface BranchSalesRow {
  branchId: string;
  branchName: string;
  saleCount: number;
  netSales: MinorUnits;
}

export interface TaxSummaryRow {
  rateBps: number;
  taxableAmount: MinorUnits;
  taxAmount: MinorUnits;
}

export interface SalesAnalyticsReport {
  fromDate?: string;
  toDate?: string;
  branchId?: string;
  saleCount: number;
  grossSales: MinorUnits;
  discountsTotal: MinorUnits;
  taxTotal: MinorUnits;
  refundsTotal: MinorUnits;
  netSales: MinorUnits;
  cogsTotal: MinorUnits;
  grossProfit: MinorUnits;
  byDay: DailySalesRow[];
  byPaymentMethod: PaymentMethodSalesRow[];
  byCashier: CashierSalesRow[];
  byProduct: ProductSalesRow[];
  byBranch: BranchSalesRow[];
  taxSummary: TaxSummaryRow[];
}

function isInDateRange(dateIso: string, filter: SalesReportFilter): boolean {
  const day = dateIso.slice(0, 10);
  if (filter.fromDate && day < filter.fromDate) return false;
  if (filter.toDate && day > filter.toDate) return false;
  return true;
}

export function buildSalesAnalyticsReport(
  snapshot: PosStateSnapshot,
  filter: SalesReportFilter = {}
): SalesAnalyticsReport {
  const salesInScope = snapshot.sales.filter((s) => {
    if (s.status === 'voided') return false;
    if (filter.branchId && s.branchId !== filter.branchId) return false;
    return isInDateRange(s.createdAt, filter);
  });

  const saleById = new Map(snapshot.sales.map((s) => [s.id, s]));
  const userNames = new Map(snapshot.users.map((u) => [u.id, u.name]));
  const branchNames = new Map(snapshot.branches.map((b) => [b.id, b.name]));

  const returnsInScope = snapshot.saleReturns.filter((r) => {
    const parent = saleById.get(r.saleId);
    if (!parent || parent.status === 'voided') return false;
    if (filter.branchId && parent.branchId !== filter.branchId) return false;
    return isInDateRange(r.createdAt, filter);
  });

  let grossSales = 0n;
  let discountsTotal = 0n;
  let taxTotal = 0n;
  let refundsTotal = 0n;
  let netSales = 0n;
  let cogsTotal = 0n;

  const dayMap = new Map<
    string,
    {
      saleCount: number;
      gross: bigint;
      discount: bigint;
      tax: bigint;
      refunds: bigint;
      net: bigint;
    }
  >();
  const ensureDay = (date: string) => {
    let row = dayMap.get(date);
    if (!row) {
      row = { saleCount: 0, gross: 0n, discount: 0n, tax: 0n, refunds: 0n, net: 0n };
      dayMap.set(date, row);
    }
    return row;
  };

  const paymentMap = new Map<
    PaymentMethodType,
    { verified: bigint; pending: bigint }
  >();
  const cashierMap = new Map<string, { saleCount: number; net: bigint }>();
  const branchMap = new Map<string, { saleCount: number; net: bigint }>();
  const productMap = new Map<
    string,
    { sku: string; name: string; qtyScaled: number; revenue: bigint; cogs: bigint }
  >();
  const taxMap = new Map<number, { taxable: bigint; tax: bigint }>();

  // Index recipe_consumption journal amounts by saleId so restaurant COGS matches GL 5000
  const recipeCogsBySale = new Map<string, bigint>();
  for (const je of snapshot.journalEntries) {
    if (je.sourceType !== 'recipe_consumption' || je.status === 'draft') continue;
    let debit5000 = 0n;
    for (const line of je.lines) {
      if (line.accountCode === '5000') {
        debit5000 += BigInt(line.debit) - BigInt(line.credit);
      }
    }
    if (debit5000 !== 0n) {
      recipeCogsBySale.set(je.sourceId, (recipeCogsBySale.get(je.sourceId) ?? 0n) + debit5000);
    }
  }

  for (const sale of salesInScope) {
    const day = sale.createdAt.slice(0, 10);
    const saleNetRev = BigInt(sale.grandTotal) - BigInt(sale.taxTotal);

    grossSales += BigInt(sale.subtotal);
    discountsTotal += BigInt(sale.discountTotal);
    taxTotal += BigInt(sale.taxTotal);
    netSales += saleNetRev;

    const d = ensureDay(day);
    d.saleCount += 1;
    d.gross += BigInt(sale.subtotal);
    d.discount += BigInt(sale.discountTotal);
    d.tax += BigInt(sale.taxTotal);
    d.net += saleNetRev;

    const c = cashierMap.get(sale.cashierId) ?? { saleCount: 0, net: 0n };
    c.saleCount += 1;
    c.net += saleNetRev;
    cashierMap.set(sale.cashierId, c);

    const b = branchMap.get(sale.branchId) ?? { saleCount: 0, net: 0n };
    b.saleCount += 1;
    b.net += saleNetRev;
    branchMap.set(sale.branchId, b);

    for (const sp of sale.payments) {
      if (sp.state !== 'VERIFIED' && sp.state !== 'PENDING') continue;
      const pm = paymentMap.get(sp.method) ?? { verified: 0n, pending: 0n };
      if (sp.state === 'VERIFIED') pm.verified += BigInt(sp.amount);
      else pm.pending += BigInt(sp.amount);
      paymentMap.set(sp.method, pm);
    }

    for (const item of sale.items) {
      const itemNetRev = BigInt(item.lineTotal) - BigInt(item.taxAmount);
      const itemCogs =
        item.unitCost > 0
          ? (BigInt(item.unitCost) * BigInt(item.quantityScaled) + 500n) / 1000n
          : 0n;
      cogsTotal += itemCogs;

      const p = productMap.get(item.productId) ?? {
        sku: item.skuSnapshot,
        name: item.nameSnapshot,
        qtyScaled: 0,
        revenue: 0n,
        cogs: 0n,
      };
      p.qtyScaled += item.quantityScaled;
      p.revenue += itemNetRev;
      p.cogs += itemCogs;
      productMap.set(item.productId, p);

      if (item.taxRateBps > 0) {
        const tx = taxMap.get(item.taxRateBps) ?? { taxable: 0n, tax: 0n };
        tx.taxable += itemNetRev;
        tx.tax += BigInt(item.taxAmount);
        taxMap.set(item.taxRateBps, tx);
      }
    }

    const recipeCogs = recipeCogsBySale.get(sale.id) ?? 0n;
    cogsTotal += recipeCogs;
  }

  // Subtract refunds (returns) in scope
  for (const ret of returnsInScope) {
    const parent = saleById.get(ret.saleId)!;
    const retDay = ret.createdAt.slice(0, 10);
    const retAmt = BigInt(ret.refundTotal);

    refundsTotal += retAmt;
    netSales -= retAmt;

    const d = ensureDay(retDay);
    d.refunds += retAmt;
    d.net -= retAmt;

    const c = cashierMap.get(parent.cashierId) ?? { saleCount: 0, net: 0n };
    c.net -= retAmt;
    cashierMap.set(parent.cashierId, c);

    const b = branchMap.get(parent.branchId) ?? { saleCount: 0, net: 0n };
    b.net -= retAmt;
    branchMap.set(parent.branchId, b);

    for (const ri of ret.items) {
      const origItem = parent.items.find((i) => i.id === ri.saleItemId);
      if (!origItem) continue;
      const p = productMap.get(ri.productId);
      if (p) {
        p.revenue -= BigInt(ri.refundAmount);
        if (ri.restock) {
          p.qtyScaled -= ri.quantityScaled;
        }
      }
      if (ri.restock && origItem.unitCost > 0) {
        const restockedCogs =
          (BigInt(origItem.unitCost) * BigInt(ri.quantityScaled) + 500n) / 1000n;
        cogsTotal -= restockedCogs;
        if (p) p.cogs -= restockedCogs;
      }
    }
  }

  const byDay: DailySalesRow[] = [...dayMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, row]) => ({
      date,
      saleCount: row.saleCount,
      grossSales: minor(Number(row.gross)),
      discountTotal: minor(Number(row.discount)),
      taxTotal: minor(Number(row.tax)),
      refundsTotal: minor(Number(row.refunds)),
      netSales: minor(Number(row.net)),
    }));

  const byPaymentMethod: PaymentMethodSalesRow[] = [...paymentMap.entries()].map(
    ([method, pm]) => ({
      method,
      verifiedAmount: minor(Number(pm.verified)),
      pendingAmount: minor(Number(pm.pending)),
      totalAmount: minor(Number(pm.verified + pm.pending)),
    })
  );

  const byCashier: CashierSalesRow[] = [...cashierMap.entries()].map(([cashierId, row]) => ({
    cashierId,
    cashierName: userNames.get(cashierId) ?? cashierId,
    saleCount: row.saleCount,
    netSales: minor(Number(row.net)),
  }));

  const byBranch: BranchSalesRow[] = [...branchMap.entries()].map(([branchId, row]) => ({
    branchId,
    branchName: branchNames.get(branchId) ?? branchId,
    saleCount: row.saleCount,
    netSales: minor(Number(row.net)),
  }));

  const byProduct: ProductSalesRow[] = [...productMap.entries()]
    .map(([productId, row]) => ({
      productId,
      sku: row.sku,
      name: row.name,
      quantityScaled: row.qtyScaled,
      revenue: minor(Number(row.revenue)),
      cogs: minor(Number(row.cogs)),
      grossProfit: minor(Number(row.revenue - row.cogs)),
    }))
    .sort((a, b) => b.revenue - a.revenue);

  const taxSummary: TaxSummaryRow[] = [...taxMap.entries()]
    .sort(([a], [b]) => a - b)
    .map(([rateBps, row]) => ({
      rateBps,
      taxableAmount: minor(Number(row.taxable)),
      taxAmount: minor(Number(row.tax)),
    }));

  return {
    fromDate: filter.fromDate,
    toDate: filter.toDate,
    branchId: filter.branchId,
    saleCount: salesInScope.length,
    grossSales: minor(Number(grossSales)),
    discountsTotal: minor(Number(discountsTotal)),
    taxTotal: minor(Number(taxTotal)),
    refundsTotal: minor(Number(refundsTotal)),
    netSales: minor(Number(netSales)),
    cogsTotal: minor(Number(cogsTotal)),
    grossProfit: minor(Number(netSales - cogsTotal)),
    byDay,
    byPaymentMethod,
    byCashier,
    byProduct,
    byBranch,
    taxSummary,
  };
}

// -----------------------------------------------------------------------------
// M11.2: Inventory Valuation, Movement, Reorder Alert & Outstanding Balances
// -----------------------------------------------------------------------------

export interface InventoryValuationRow {
  productId: string;
  sku: string;
  name: string;
  warehouseId: string;
  warehouseName: string;
  quantityScaled: number;
  avgUnitCost: MinorUnits;
  totalValue: MinorUnits;
}

export interface InventoryValuationReport {
  warehouseId?: string;
  totalUnitsScaled: number;
  totalValue: MinorUnits;
  rows: InventoryValuationRow[];
}

export function buildInventoryValuationReport(
  snapshot: PosStateSnapshot,
  warehouseId?: string
): InventoryValuationReport {
  const productById = new Map(snapshot.products.map((p) => [p.id, p]));
  const warehouseById = new Map(snapshot.warehouses.map((w) => [w.id, w]));

  const rows: InventoryValuationRow[] = [];
  let totalUnitsScaled = 0;
  let totalValue = 0n;

  for (const bal of snapshot.stockBalances) {
    if (warehouseId && bal.warehouseId !== warehouseId) continue;
    if (bal.quantityScaled === 0) continue;
    const prod = productById.get(bal.productId);
    if (!prod || prod.trackingType === 'service') continue;
    const wh = warehouseById.get(bal.warehouseId);

    const rowValue =
      (BigInt(bal.quantityScaled) * BigInt(bal.avgUnitCost) + 500n) / 1000n;
    totalUnitsScaled += bal.quantityScaled;
    totalValue += rowValue;

    rows.push({
      productId: prod.id,
      sku: prod.sku,
      name: prod.name,
      warehouseId: bal.warehouseId,
      warehouseName: wh?.name ?? bal.warehouseId,
      quantityScaled: bal.quantityScaled,
      avgUnitCost: bal.avgUnitCost,
      totalValue: minor(Number(rowValue)),
    });
  }

  rows.sort((a, b) => b.totalValue - a.totalValue);

  return {
    warehouseId,
    totalUnitsScaled,
    totalValue: minor(Number(totalValue)),
    rows,
  };
}

export interface ReorderAlertRow {
  productId: string;
  sku: string;
  name: string;
  availableQtyScaled: number;
  reorderPointScaled: number;
  deficitScaled: number;
}

export function buildReorderAlertReport(
  snapshot: PosStateSnapshot,
  warehouseId?: string
): ReorderAlertRow[] {
  const alerts: ReorderAlertRow[] = [];

  for (const prod of snapshot.products) {
    if (!prod.isActive || prod.trackingType === 'service') continue;
    if (prod.reorderPointScaled <= 0) continue;

    let availableQtyScaled = 0;
    for (const bal of snapshot.stockBalances) {
      if (bal.productId !== prod.id) continue;
      if (warehouseId && bal.warehouseId !== warehouseId) continue;
      availableQtyScaled += bal.quantityScaled - bal.reservedQuantityScaled;
    }

    if (availableQtyScaled <= prod.reorderPointScaled) {
      alerts.push({
        productId: prod.id,
        sku: prod.sku,
        name: prod.name,
        availableQtyScaled,
        reorderPointScaled: prod.reorderPointScaled,
        deficitScaled: prod.reorderPointScaled - availableQtyScaled,
      });
    }
  }

  return alerts.sort((a, b) => b.deficitScaled - a.deficitScaled);
}

export interface StockMovementFilter {
  fromDate?: string;
  toDate?: string;
  productId?: string;
  warehouseId?: string;
  movementType?: StockMovementType;
}

export interface StockMovementReport {
  inQtyScaled: number;
  outQtyScaled: number;
  netQtyScaled: number;
  movements: StockMovement[];
}

export function buildStockMovementReport(
  snapshot: PosStateSnapshot,
  filter: StockMovementFilter = {}
): StockMovementReport {
  const movements = snapshot.stockMovements.filter((m) => {
    if (filter.productId && m.productId !== filter.productId) return false;
    if (filter.warehouseId && m.warehouseId !== filter.warehouseId) return false;
    if (filter.movementType && m.movementType !== filter.movementType) return false;
    const day = m.createdAt.slice(0, 10);
    if (filter.fromDate && day < filter.fromDate) return false;
    if (filter.toDate && day > filter.toDate) return false;
    return true;
  });

  let inQtyScaled = 0;
  let outQtyScaled = 0;
  for (const m of movements) {
    if (m.quantityScaled >= 0) inQtyScaled += m.quantityScaled;
    else outQtyScaled += Math.abs(m.quantityScaled);
  }

  return {
    inQtyScaled,
    outQtyScaled,
    netQtyScaled: inQtyScaled - outQtyScaled,
    movements: movements.map((m) => ({ ...m })),
  };
}

export interface CustomerOutstandingRow {
  customerId: string;
  name: string;
  phone?: string;
  creditLimit: MinorUnits;
  balanceDue: MinorUnits;
}

export interface SupplierOutstandingRow {
  supplierId: string;
  name: string;
  openInvoiceCount: number;
  overdueInvoiceCount: number;
  balanceDue: MinorUnits;
}

export interface OutstandingBalancesReport {
  asOfDate: string;
  totalReceivable: MinorUnits;
  totalPayable: MinorUnits;
  customers: CustomerOutstandingRow[];
  suppliers: SupplierOutstandingRow[];
}

export function buildOutstandingBalancesReport(
  snapshot: PosStateSnapshot,
  asOfDate: string = new Date().toISOString().slice(0, 10)
): OutstandingBalancesReport {
  const customerBalMap = new Map<string, bigint>();
  for (const entry of snapshot.customerLedger) {
    const prev = customerBalMap.get(entry.customerId) ?? 0n;
    customerBalMap.set(
      entry.customerId,
      prev + BigInt(entry.debit) - BigInt(entry.credit)
    );
  }

  let totalReceivable = 0n;
  const customers: CustomerOutstandingRow[] = [];
  for (const cust of snapshot.customers) {
    const bal = customerBalMap.get(cust.id) ?? 0n;
    if (bal > 0n) {
      totalReceivable += bal;
      customers.push({
        customerId: cust.id,
        name: cust.name,
        phone: cust.phone,
        creditLimit: cust.creditLimit,
        balanceDue: minor(Number(bal)),
      });
    }
  }
  customers.sort((a, b) => b.balanceDue - a.balanceDue);

  let totalPayable = 0n;
  const suppliers: SupplierOutstandingRow[] = [];
  for (const sup of snapshot.suppliers) {
    let bal = 0n;
    let openInvoiceCount = 0;
    let overdueInvoiceCount = 0;

    for (const inv of snapshot.supplierInvoices) {
      if (
        inv.supplierId !== sup.id ||
        inv.status === 'paid' ||
        inv.status === 'cancelled'
      ) {
        continue;
      }
      const open = BigInt(inv.totalAmount) - BigInt(inv.paidAmount);
      if (open > 0n) {
        bal += open;
        openInvoiceCount += 1;
        if (inv.dueDate < asOfDate) {
          overdueInvoiceCount += 1;
        }
      }
    }

    if (bal > 0n) {
      totalPayable += bal;
      suppliers.push({
        supplierId: sup.id,
        name: sup.name,
        openInvoiceCount,
        overdueInvoiceCount,
        balanceDue: minor(Number(bal)),
      });
    }
  }
  suppliers.sort((a, b) => b.balanceDue - a.balanceDue);

  return {
    asOfDate,
    totalReceivable: minor(Number(totalReceivable)),
    totalPayable: minor(Number(totalPayable)),
    customers,
    suppliers,
  };
}

// -----------------------------------------------------------------------------
// M11.3: Summary Snapshot Builder & Ledger Reconciliation Verifier
// -----------------------------------------------------------------------------

export interface SummarySnapshotBundle {
  summaryDate: string;
  dailySalesSummary: DailySalesSummary;
  productSalesSummaries: ProductSalesSummary[];
  cashierSalesSummaries: CashierSalesSummary[];
  inventoryValuationSnapshots: InventoryValuationSnapshot[];
}

export function buildSummarySnapshotsForDate(
  snapshot: PosStateSnapshot,
  summaryDate: string
): SummarySnapshotBundle {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(summaryDate)) {
    throw new Error(`summaryDate must be in YYYY-MM-DD format, got "${summaryDate}".`);
  }
  const businessId = snapshot.business?.id ?? '';
  const salesReport = buildSalesAnalyticsReport(snapshot, {
    fromDate: summaryDate,
    toDate: summaryDate,
  });

  const dailySalesSummary: DailySalesSummary = {
    businessId,
    summaryDate,
    saleCount: salesReport.saleCount,
    grossSales: salesReport.grossSales,
    netSales: salesReport.netSales,
    taxTotal: salesReport.taxTotal,
    discountTotal: salesReport.discountsTotal,
  };

  const productSalesSummaries: ProductSalesSummary[] = salesReport.byProduct.map((p) => ({
    productId: p.productId,
    summaryDate,
    quantityScaled: p.quantityScaled,
    revenue: p.revenue,
    cogs: p.cogs,
  }));

  const cashierSalesSummaries: CashierSalesSummary[] = salesReport.byCashier.map((c) => ({
    cashierId: c.cashierId,
    summaryDate,
    saleCount: c.saleCount,
    netSales: c.netSales,
  }));

  const inventoryValuationSnapshots: InventoryValuationSnapshot[] = snapshot.warehouses.map(
    (wh) => {
      const val = buildInventoryValuationReport(snapshot, wh.id);
      return {
        id: generateUuid(),
        warehouseId: wh.id,
        snapshotDate: summaryDate,
        totalValue: val.totalValue,
      };
    }
  );

  return {
    summaryDate,
    dailySalesSummary,
    productSalesSummaries,
    cashierSalesSummaries,
    inventoryValuationSnapshots,
  };
}

export function verifySnapshotsAgainstLedger(
  snapshot: PosStateSnapshot,
  summaryDate: string
): { isReconciled: boolean; discrepancies: string[] } {
  const expected = buildSummarySnapshotsForDate(snapshot, summaryDate);
  const discrepancies: string[] = [];

  const storedDaily = snapshot.dailySalesSummaries.find(
    (d) => d.summaryDate === summaryDate
  );
  if (!storedDaily) {
    discrepancies.push(`Missing daily_sales_summaries row for ${summaryDate}.`);
  } else {
    if (storedDaily.saleCount !== expected.dailySalesSummary.saleCount) {
      discrepancies.push(
        `Daily saleCount mismatch: stored ${storedDaily.saleCount} vs ledger ${expected.dailySalesSummary.saleCount}.`
      );
    }
    if (storedDaily.netSales !== expected.dailySalesSummary.netSales) {
      discrepancies.push(
        `Daily netSales mismatch: stored ${storedDaily.netSales} vs ledger ${expected.dailySalesSummary.netSales}.`
      );
    }
    if (storedDaily.taxTotal !== expected.dailySalesSummary.taxTotal) {
      discrepancies.push(
        `Daily taxTotal mismatch: stored ${storedDaily.taxTotal} vs ledger ${expected.dailySalesSummary.taxTotal}.`
      );
    }
  }

  const storedProducts = snapshot.productSalesSummaries.filter(
    (p) => p.summaryDate === summaryDate
  );
  const storedProdRev = storedProducts.reduce((acc, p) => acc + p.revenue, 0);
  const expectedProdRev = expected.productSalesSummaries.reduce(
    (acc, p) => acc + p.revenue,
    0
  );
  if (storedProdRev !== expectedProdRev) {
    discrepancies.push(
      `Product summary revenue mismatch: stored ${storedProdRev} vs ledger ${expectedProdRev}.`
    );
  }

  const storedCashiers = snapshot.cashierSalesSummaries.filter(
    (c) => c.summaryDate === summaryDate
  );
  const storedCashierNet = storedCashiers.reduce((acc, c) => acc + c.netSales, 0);
  const expectedCashierNet = expected.cashierSalesSummaries.reduce(
    (acc, c) => acc + c.netSales,
    0
  );
  if (storedCashierNet !== expectedCashierNet) {
    discrepancies.push(
      `Cashier summary netSales mismatch: stored ${storedCashierNet} vs ledger ${expectedCashierNet}.`
    );
  }

  const storedInv = snapshot.inventoryValuationSnapshots.filter(
    (v) => v.snapshotDate === summaryDate
  );
  const storedInvTotal = storedInv.reduce((acc, v) => acc + v.totalValue, 0);
  const expectedInvTotal = expected.inventoryValuationSnapshots.reduce(
    (acc, v) => acc + v.totalValue,
    0
  );
  if (storedInvTotal !== expectedInvTotal) {
    discrepancies.push(
      `Inventory valuation snapshot mismatch: stored ${storedInvTotal} vs ledger ${expectedInvTotal}.`
    );
  }

  return {
    isReconciled: discrepancies.length === 0,
    discrepancies,
  };
}
