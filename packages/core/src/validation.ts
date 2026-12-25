/**
 * Runtime input validation helpers (dependency-free mirror of Zod domain schemas).
 */

export class ValidationError extends Error {
  constructor(
    public readonly field: string,
    message: string
  ) {
    super(`Validation error [${field}]: ${message}`);
    this.name = 'ValidationError';
  }
}

export function assertNonEmpty(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ValidationError(field, 'must be a non-empty string');
  }
  return value.trim();
}

export function assertSafeNonNegativeInt(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new ValidationError(field, 'must be a non-negative safe integer');
  }
  return value;
}

export function assertSafePositiveInt(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new ValidationError(field, 'must be a positive safe integer');
  }
  return value;
}

export function assertPinFormat(pin: string): string {
  const trimmed = pin.trim();
  if (!/^\d{4,8}$/.test(trimmed)) {
    throw new ValidationError('pin', 'must be 4 to 8 digits');
  }
  return trimmed;
}

export function assertBasisPoints(bps: number, field: string, maxBps: number = 10000): number {
  if (!Number.isSafeInteger(bps) || bps < 0 || bps > maxBps) {
    throw new ValidationError(field, `must be an integer between 0 and ${maxBps} bps`);
  }
  return bps;
}

export function assertOneOf<T extends string>(
  value: string,
  allowed: readonly T[],
  field: string
): T {
  if (!allowed.includes(value as T)) {
    throw new ValidationError(field, `must be one of: ${allowed.join(', ')}`);
  }
  return value as T;
}
