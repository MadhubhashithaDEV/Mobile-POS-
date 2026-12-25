/**
 * Deterministic price resolution for price lists, effective date windows, and quantity tiers.
 *
 * Resolution precedence:
 * 1. Explicit manual line override (`unitPriceOverride`)
 * 2. Active entry in requested `priceListId` (or business default active price list) where:
 *    - `effectiveFrom <= asOfIso` and (`effectiveTo` is unset or `asOfIso <= effectiveTo`)
 *    - `minQtyScaled <= quantityScaled`
 *    Ranked by: highest qualifying `minQtyScaled`, then latest `effectiveFrom`, then latest `createdAt`.
 * 3. `product.basePrice`
 */

import type { MinorUnits } from './money';
import type { PriceList, PriceResolutionResult, Product, ProductPrice } from './types';

export function resolveUnitPrice(params: {
  product: Pick<Product, 'id' | 'basePrice'>;
  quantityScaled: number;
  priceLists: readonly PriceList[];
  productPrices: readonly ProductPrice[];
  priceListId?: string;
  unitPriceOverride?: MinorUnits;
  asOfIso?: string;
}): PriceResolutionResult {
  if (params.unitPriceOverride !== undefined) {
    return {
      unitPrice: params.unitPriceOverride,
      source: 'override',
    };
  }

  const asOf = params.asOfIso ?? new Date().toISOString();
  const targetList = params.priceListId
    ? params.priceLists.find((l) => l.id === params.priceListId && l.isActive)
    : params.priceLists.find((l) => l.isDefault && l.isActive);

  if (targetList) {
    const candidates = params.productPrices.filter((p) => {
      if (p.productId !== params.product.id) return false;
      if (p.priceListId !== targetList.id) return false;
      if (p.effectiveFrom > asOf) return false;
      if (p.effectiveTo && asOf > p.effectiveTo) return false;
      if (p.minQtyScaled > params.quantityScaled) return false;
      return true;
    });

    if (candidates.length > 0) {
      candidates.sort((a, b) => {
        if (b.minQtyScaled !== a.minQtyScaled) return b.minQtyScaled - a.minQtyScaled;
        if (b.effectiveFrom !== a.effectiveFrom) {
          return b.effectiveFrom.localeCompare(a.effectiveFrom);
        }
        return b.createdAt.localeCompare(a.createdAt);
      });
      const winner = candidates[0]!;
      return {
        unitPrice: winner.amount,
        source: 'price_list',
        priceListId: targetList.id,
        productPriceId: winner.id,
      };
    }
  }

  return {
    unitPrice: params.product.basePrice,
    source: 'base_price',
  };
}
