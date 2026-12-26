/**
 * GS1 EAN-13 check digit & supermarket variable-weight / price-embedded PLU parser.
 *
 * Standard in-store format (13 digits):
 *   PP IIIII VVVVV C
 *   - PP    : 2-digit prefix (default 20–24 = weight in grams, 25–29 = price in minor units)
 *   - IIIII : 5-digit PLU item code
 *   - VVVVV : 5-digit value (grams === QTY_SCALE=1000, or minor currency units)
 *   - C     : GS1 modulo-10 check digit
 */

import { minor, type MinorUnits } from './money';

export interface VariableWeightConfig {
  weightPrefixes?: readonly string[];
  pricePrefixes?: readonly string[];
}

export const DEFAULT_WEIGHT_PREFIXES: readonly string[] = ['20', '21', '22', '23', '24'];
export const DEFAULT_PRICE_PREFIXES: readonly string[] = ['25', '26', '27', '28', '29'];

export function computeEan13CheckDigit(first12Digits: string): number {
  if (!/^\d{12}$/.test(first12Digits)) {
    throw new RangeError(`Expected 12 numeric digits, got: "${first12Digits}"`);
  }
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = first12Digits.charCodeAt(i) - 48;
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidEan13CheckDigit(barcode: string): boolean {
  const clean = barcode.trim();
  if (!/^\d{13}$/.test(clean)) return false;
  const expected = computeEan13CheckDigit(clean.slice(0, 12));
  const actual = clean.charCodeAt(12) - 48;
  return expected === actual;
}

export type ParsedVariableBarcode =
  | {
      kind: 'weight';
      prefix: string;
      pluCode: string;
      quantityScaled: number; // grams (1000 = 1.000 kg)
    }
  | {
      kind: 'price';
      prefix: string;
      pluCode: string;
      embeddedPriceMinor: MinorUnits;
    };

export function parseVariableWeightEan13(
  barcode: string,
  config: VariableWeightConfig = {}
): ParsedVariableBarcode | null {
  const clean = barcode.trim();
  if (!isValidEan13CheckDigit(clean)) return null;

  const prefix = clean.slice(0, 2);
  const pluCode = clean.slice(2, 7);
  const rawValue = Number(clean.slice(7, 12));

  const weightPrefixes = config.weightPrefixes ?? DEFAULT_WEIGHT_PREFIXES;
  const pricePrefixes = config.pricePrefixes ?? DEFAULT_PRICE_PREFIXES;

  if (weightPrefixes.includes(prefix)) {
    if (rawValue <= 0) return null;
    return {
      kind: 'weight',
      prefix,
      pluCode,
      quantityScaled: rawValue,
    };
  }

  if (pricePrefixes.includes(prefix)) {
    if (rawValue <= 0) return null;
    return {
      kind: 'price',
      prefix,
      pluCode,
      embeddedPriceMinor: minor(rawValue),
    };
  }

  return null;
}

/** Helper to construct a valid 13-digit in-store variable-weight/price EAN-13 label barcode. */
export function buildVariableEan13(prefix: string, pluCode: string, valueInt: number): string {
  if (!/^\d{2}$/.test(prefix)) throw new RangeError('Prefix must be 2 digits.');
  if (!/^\d{1,5}$/.test(pluCode)) throw new RangeError('PLU code must be 1 to 5 digits.');
  if (!Number.isInteger(valueInt) || valueInt <= 0 || valueInt > 99999) {
    throw new RangeError('Embedded value must be an integer between 1 and 99999.');
  }
  const body = `${prefix}${pluCode.padStart(5, '0')}${String(valueInt).padStart(5, '0')}`;
  return `${body}${computeEan13CheckDigit(body)}`;
}
