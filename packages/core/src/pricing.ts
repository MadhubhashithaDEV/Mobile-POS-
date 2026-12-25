/**
 * Pricing, discount, and configurable tax calculation engine.
 * Supports inclusive, exclusive, and no-tax modes.
 * Zero hard-coded Sri Lankan tax rates (per Plan.md §8.3).
 */

import {
  addMoney,
  extractInclusiveTax,
  minor,
  mulQuantity,
  percentOf,
  subMoney,
  sumMoney,
  type BasisPoints,
  type MinorUnits,
} from './money';
import type { TaxMode } from './types';

export interface PricingLineInput {
  productId: string;
  quantityScaled: number;
  unitPrice: MinorUnits;
  discountType?: 'fixed' | 'bps';
  discountValue?: number;
  taxRateBps: BasisPoints;
}

export interface ComputedLinePricing {
  productId: string;
  quantityScaled: number;
  unitPrice: MinorUnits;
  lineSubtotal: MinorUnits;
  lineDiscount: MinorUnits;
  cartDiscountShare: MinorUnits;
  totalDiscount: MinorUnits;
  taxableBase: MinorUnits;
  taxAmount: MinorUnits;
  lineTotal: MinorUnits;
  taxRateBps: BasisPoints;
}

export interface ComputedCartPricing {
  subtotal: MinorUnits;
  discountTotal: MinorUnits;
  taxTotal: MinorUnits;
  grandTotal: MinorUnits;
  lines: ComputedLinePricing[];
}

function computeDiscount(
  baseAmount: MinorUnits,
  type?: 'fixed' | 'bps',
  value?: number
): MinorUnits {
  if (!type || value === undefined || value <= 0) return minor(0);
  if (type === 'fixed') {
    const fixed = minor(value);
    return fixed > baseAmount ? baseAmount : fixed;
  }
  const pct = percentOf(baseAmount, value);
  return pct > baseAmount ? baseAmount : pct;
}

export function calculateCartPricing(
  lines: readonly PricingLineInput[],
  taxMode: TaxMode,
  cartDiscountType?: 'fixed' | 'bps',
  cartDiscountValue?: number
): ComputedCartPricing {
  if (lines.length === 0) {
    return {
      subtotal: minor(0),
      discountTotal: minor(0),
      taxTotal: minor(0),
      grandTotal: minor(0),
      lines: [],
    };
  }

  // Step 1: line subtotals & line-level discounts
  const preliminary = lines.map((line) => {
    const lineSubtotal = mulQuantity(line.unitPrice, line.quantityScaled);
    const lineDiscount = computeDiscount(lineSubtotal, line.discountType, line.discountValue);
    const afterLineDiscount = subMoney(lineSubtotal, lineDiscount);
    return { line, lineSubtotal, lineDiscount, afterLineDiscount };
  });

  const subtotal = sumMoney(preliminary.map((p) => p.lineSubtotal));
  const afterLineDiscountsTotal = sumMoney(preliminary.map((p) => p.afterLineDiscount));

  // Step 2: allocate cart-level discount proportionally across lines (last line absorbs rounding remainder)
  const cartDiscountTotal = computeDiscount(
    afterLineDiscountsTotal,
    cartDiscountType,
    cartDiscountValue
  );

  let allocatedSoFar = minor(0);
  const computedLines: ComputedLinePricing[] = preliminary.map((p, index) => {
    let cartDiscountShare = minor(0);
    if (cartDiscountTotal > 0 && afterLineDiscountsTotal > 0) {
      if (index === preliminary.length - 1) {
        cartDiscountShare = subMoney(cartDiscountTotal, allocatedSoFar);
      } else {
        const share = minor(
          Number(
            (BigInt(cartDiscountTotal) * BigInt(p.afterLineDiscount)) /
              BigInt(afterLineDiscountsTotal)
          )
        );
        cartDiscountShare = share > p.afterLineDiscount ? p.afterLineDiscount : share;
        allocatedSoFar = addMoney(allocatedSoFar, cartDiscountShare);
      }
    }

    const totalDiscount = addMoney(p.lineDiscount, cartDiscountShare);
    const netAmount = subMoney(p.lineSubtotal, totalDiscount);

    let taxableBase = netAmount;
    let taxAmount = minor(0);
    let lineTotal = netAmount;

    if (taxMode === 'exclusive' && p.line.taxRateBps > 0) {
      taxAmount = percentOf(netAmount, p.line.taxRateBps);
      lineTotal = addMoney(netAmount, taxAmount);
    } else if (taxMode === 'inclusive' && p.line.taxRateBps > 0) {
      taxAmount = extractInclusiveTax(netAmount, p.line.taxRateBps);
      taxableBase = subMoney(netAmount, taxAmount);
      lineTotal = netAmount;
    }

    return {
      productId: p.line.productId,
      quantityScaled: p.line.quantityScaled,
      unitPrice: p.line.unitPrice,
      lineSubtotal: p.lineSubtotal,
      lineDiscount: p.lineDiscount,
      cartDiscountShare,
      totalDiscount,
      taxableBase,
      taxAmount,
      lineTotal,
      taxRateBps: taxMode === 'none' ? 0 : p.line.taxRateBps,
    };
  });

  return {
    subtotal,
    discountTotal: sumMoney(computedLines.map((l) => l.totalDiscount)),
    taxTotal: sumMoney(computedLines.map((l) => l.taxAmount)),
    grandTotal: sumMoney(computedLines.map((l) => l.lineTotal)),
    lines: computedLines,
  };
}
