/**
 * Integer minor-unit monetary math.
 * Authoritative rule from Plan.md §4.1:
 * NEVER use JavaScript floating-point numbers as the authoritative
 * monetary calculation mechanism. All amounts are stored and computed
 * in integer minor units (e.g. LKR cents: LKR 100.50 === 10050).
 */

export type CurrencyCode = 'LKR' | 'USD' | 'EUR' | 'GBP' | string;

/** Branded integer representing minor currency units (e.g. cents for LKR). */
export type MinorUnits = number & { readonly __brand: 'MinorUnits' };

/** Basis points: 100 bps = 1.00%, 1800 bps = 18.00%, 10000 bps = 100.00%. */
export type BasisPoints = number;

/** Fixed-point quantity scale (default 1000 = 3 decimal places, e.g. 1.250 kg === 1250). */
export const QTY_SCALE = 1000;

export const CURRENCY_DECIMALS: Readonly<Record<string, number>> = {
  LKR: 2,
  USD: 2,
  EUR: 2,
  GBP: 2,
};

export function getCurrencyDecimals(currency: CurrencyCode): number {
  return CURRENCY_DECIMALS[currency] ?? 2;
}

export function minor(value: number): MinorUnits {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`Money amount must be a safe integer in minor units, got: ${value}`);
  }
  return value as MinorUnits;
}

/**
 * Parses a decimal string like "1234.50" or "-5.25" into exact integer minor units
 * without passing through IEEE-754 floating point.
 */
export function parseMoney(input: string, currency: CurrencyCode = 'LKR'): MinorUnits {
  const decimals = getCurrencyDecimals(currency);
  const trimmed = input.trim().replace(/,/g, '');
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) {
    throw new SyntaxError(`Invalid money string: "${input}"`);
  }
  const sign = match[1] === '-' ? -1n : 1n;
  const whole = BigInt(match[2] ?? '0');
  const fracRaw = match[3] ?? '';
  if (fracRaw.length > decimals) {
    throw new RangeError(
      `Money string "${input}" exceeds ${decimals} decimal places for ${currency}`
    );
  }
  const fracPadded = fracRaw.padEnd(decimals, '0');
  const factor = 10n ** BigInt(decimals);
  const result = sign * (whole * factor + BigInt(fracPadded || '0'));
  const num = Number(result);
  if (!Number.isSafeInteger(num)) {
    throw new RangeError(`Money amount overflows safe integer range: "${input}"`);
  }
  return minor(num);
}

/** Formats minor units to a plain decimal string (e.g. 10050 -> "100.50"). */
export function formatMinorPlain(amount: MinorUnits, currency: CurrencyCode = 'LKR'): string {
  const decimals = getCurrencyDecimals(currency);
  const isNeg = amount < 0;
  const abs = Math.abs(amount);
  const factor = 10 ** decimals;
  const whole = Math.floor(abs / factor);
  const frac = (abs % factor).toString().padStart(decimals, '0');
  return `${isNeg ? '-' : ''}${whole}.${frac}`;
}

/** Formats minor units for display (e.g. 125050, 'LKR' -> "LKR 1,250.50"). */
export function formatMoney(amount: MinorUnits, currency: CurrencyCode = 'LKR'): string {
  const plain = formatMinorPlain(amount, currency);
  const isNeg = plain.startsWith('-');
  const unsigned = isNeg ? plain.slice(1) : plain;
  const [whole = '0', frac = '00'] = unsigned.split('.');
  const withCommas = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${currency} ${isNeg ? '-' : ''}${withCommas}.${frac}`;
}

export function addMoney(a: MinorUnits, b: MinorUnits): MinorUnits {
  return minor(a + b);
}

export function subMoney(a: MinorUnits, b: MinorUnits): MinorUnits {
  return minor(a - b);
}

export function sumMoney(amounts: readonly MinorUnits[]): MinorUnits {
  let total = 0n;
  for (const a of amounts) {
    if (!Number.isSafeInteger(a)) {
      throw new RangeError(`Invalid minor unit in sum: ${a}`);
    }
    total += BigInt(a);
  }
  const num = Number(total);
  return minor(num);
}

/**
 * Half-up integer division using BigInt intermediates to prevent overflow and float drift.
 */
function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new RangeError(`Denominator must be positive, got ${denominator}`);
  }
  const negative = numerator < 0n;
  const absNum = negative ? -numerator : numerator;
  const q = absNum / denominator;
  const r = absNum % denominator;
  const rounded = r * 2n >= denominator ? q + 1n : q;
  return negative ? -rounded : rounded;
}

/**
 * Multiplies unit price (minor units) by a scaled quantity (qtyScaled / qtyScale).
 * Example: unit price 25000 (LKR 250.00), qty 1.500 kg (qtyScaled = 1500, scale = 1000) -> 37500.
 */
export function mulQuantity(
  unitPrice: MinorUnits,
  qtyScaled: number,
  qtyScale: number = QTY_SCALE
): MinorUnits {
  if (!Number.isSafeInteger(qtyScaled) || !Number.isSafeInteger(qtyScale) || qtyScale <= 0) {
    throw new RangeError(`Invalid scaled quantity: ${qtyScaled} / ${qtyScale}`);
  }
  const result = divRoundHalfUp(BigInt(unitPrice) * BigInt(qtyScaled), BigInt(qtyScale));
  return minor(Number(result));
}

/**
 * Calculates percentage of amount using basis points (1% = 100 bps, 18% = 1800 bps).
 */
export function percentOf(amount: MinorUnits, bps: BasisPoints): MinorUnits {
  if (!Number.isSafeInteger(bps)) {
    throw new RangeError(`Basis points must be an integer, got: ${bps}`);
  }
  const result = divRoundHalfUp(BigInt(amount) * BigInt(bps), 10000n);
  return minor(Number(result));
}

/**
 * Extracts tax component from a tax-inclusive gross amount.
 * tax = gross * rateBps / (10000 + rateBps)
 */
export function extractInclusiveTax(grossAmount: MinorUnits, rateBps: BasisPoints): MinorUnits {
  if (!Number.isSafeInteger(rateBps) || rateBps < 0) {
    throw new RangeError(`Tax rate bps must be a non-negative integer, got: ${rateBps}`);
  }
  if (rateBps === 0) return minor(0);
  const result = divRoundHalfUp(BigInt(grossAmount) * BigInt(rateBps), BigInt(10000 + rateBps));
  return minor(Number(result));
}

/**
 * Weighted-average unit cost update using BigInt intermediates.
 */
export function computeWeightedAverageCost(
  existingQtyScaled: number,
  existingUnitCost: MinorUnits,
  incomingQtyScaled: number,
  incomingUnitCost: MinorUnits
): MinorUnits {
  if (incomingQtyScaled <= 0) return existingUnitCost;
  const baseQty = Math.max(0, existingQtyScaled);
  const totalQty = BigInt(baseQty) + BigInt(incomingQtyScaled);
  if (totalQty === 0n) return minor(0);
  const totalValue =
    BigInt(baseQty) * BigInt(existingUnitCost) +
    BigInt(incomingQtyScaled) * BigInt(incomingUnitCost);
  return minor(Number(divRoundHalfUp(totalValue, totalQty)));
}

/** Converts a decimal quantity string like "1.5" to scaled integer (1500 at QTY_SCALE=1000). */
export function parseQuantity(input: string, scale: number = QTY_SCALE): number {
  const decimals = Math.round(Math.log10(scale));
  const trimmed = input.trim();
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) {
    throw new SyntaxError(`Invalid quantity string: "${input}"`);
  }
  const sign = match[1] === '-' ? -1 : 1;
  const whole = Number(match[2] ?? '0');
  const fracRaw = match[3] ?? '';
  if (fracRaw.length > decimals) {
    throw new RangeError(`Quantity "${input}" exceeds ${decimals} decimal places`);
  }
  const frac = Number(fracRaw.padEnd(decimals, '0') || '0');
  const result = sign * (whole * scale + frac);
  if (!Number.isSafeInteger(result)) {
    throw new RangeError(`Quantity overflows safe integer: "${input}"`);
  }
  return result;
}
