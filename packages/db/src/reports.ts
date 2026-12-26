/**
 * Authoritative Sales Analytics & Reporting Query Layer (Plan.md §5.8).
 *
 * Reads directly from committed sales, returns, stock/recipe COGS, and
 * journal entries using BigInt intermediates so report totals reconcile
 * exactly with the double-entry General Ledger (zero float drift).
 */

import { minor, type MinorUnits } from '../../core/src/money';
import type { PaymentMethodType } from '../../core/src/types';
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
