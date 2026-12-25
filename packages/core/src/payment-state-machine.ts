/**
 * Payment lifecycle state machine (Plan.md §5.3).
 * Strict safety rule (§1):
 * An unverified QR payment or bank transfer MUST NEVER be marked VERIFIED
 * simply because a customer displays a screenshot.
 */

import type { PaymentMethodType, PaymentState } from './types';

export const ALLOWED_PAYMENT_TRANSITIONS: Readonly<Record<PaymentState, readonly PaymentState[]>> = {
  CREATED: ['PENDING', 'VERIFIED', 'FAILED', 'CANCELLED'],
  PENDING: ['VERIFIED', 'FAILED', 'UNKNOWN', 'CANCELLED'],
  UNKNOWN: ['VERIFIED', 'FAILED', 'CANCELLED'],
  VERIFIED: [], // Terminal — refunds create separate refund records
  FAILED: [],
  CANCELLED: [],
};

export function canTransitionPayment(from: PaymentState, to: PaymentState): boolean {
  return ALLOWED_PAYMENT_TRANSITIONS[from].includes(to);
}

export function transitionPaymentState(
  from: PaymentState,
  to: PaymentState,
  meta?: {
    method?: PaymentMethodType;
    verifiedByProvider?: boolean;
    source?: 'screenshot' | 'provider_callback' | 'terminal' | 'cashier_cash' | 'bank_reconcile';
  }
): PaymentState {
  if (to === 'VERIFIED' && meta?.source === 'screenshot') {
    throw new Error(
      'Payment safety violation: screenshots cannot verify or settle a QR or bank transfer payment.'
    );
  }
  if (
    to === 'VERIFIED' &&
    meta?.method &&
    (meta.method === 'lankaqr' || meta.method === 'bank_transfer') &&
    meta.verifiedByProvider === false
  ) {
    throw new Error(
      `Payment safety violation: unverified ${meta.method} payment cannot transition to VERIFIED.`
    );
  }
  if (!canTransitionPayment(from, to)) {
    throw new Error(`Invalid payment state transition: ${from} -> ${to}`);
  }
  return to;
}

export interface PaymentExecutionCapability {
  worksOffline: boolean;
  requiresProviderVerification: boolean;
  offlineModeNote: string;
}

export const PAYMENT_OFFLINE_CAPABILITIES: Readonly<
  Record<PaymentMethodType, PaymentExecutionCapability>
> = {
  cash: {
    worksOffline: true,
    requiresProviderVerification: false,
    offlineModeNote: 'Full offline support',
  },
  lankaqr: {
    worksOffline: false,
    requiresProviderVerification: true,
    offlineModeNote: 'Manual/deferred pending provider verification only',
  },
  bank_transfer: {
    worksOffline: false,
    requiresProviderVerification: true,
    offlineModeNote: 'Pending bank/provider verification only',
  },
  card: {
    worksOffline: false,
    requiresProviderVerification: true,
    offlineModeNote: 'Certified terminal-dependent; requires acquirer authorization',
  },
  nfc_softpos: {
    worksOffline: false,
    requiresProviderVerification: true,
    offlineModeNote: 'Provider-dependent certified SoftPOS required',
  },
  external_terminal: {
    worksOffline: true,
    requiresProviderVerification: true,
    offlineModeNote: 'Terminal-governed offline approval does not guarantee settlement',
  },
  customer_credit: {
    worksOffline: true,
    requiresProviderVerification: false,
    offlineModeNote: 'Recorded to local AR customer ledger within credit limit',
  },
  gift_card: {
    worksOffline: true,
    requiresProviderVerification: false,
    offlineModeNote: 'Verified against local installation gift card balance',
  },
};
