/**
 * Sri Lanka Payment Provider Adapters (Plan.md §5.3 & §8.2).
 * Enforces:
 * - Zero storage of card PAN/CVV
 * - Tokenized provider references only
 * - Strict offline/online verification distinction (no screenshot settlement)
 */

import type { MinorUnits } from '../../core/src/money';
import type { PaymentMethodType, PaymentState } from '../../core/src/types';
import { generateUuid } from '../../core/src/uuid';

export interface PaymentProviderResult {
  providerTxnId: string;
  reference: string;
  state: PaymentState;
  method: PaymentMethodType;
  qrPayload?: string;
  offlineTerminalApproval: boolean;
  message: string;
}

export interface LankaQrProvider {
  readonly providerId: string;
  createDynamicQr(params: {
    merchantId: string;
    amount: MinorUnits;
    currency: string;
    reference: string;
  }): Promise<PaymentProviderResult>;
  verifyPayment(reference: string): Promise<PaymentProviderResult>;
}

/**
 * Generates an EMVCo-style merchant QR placeholder payload for testing until
 * certified Sri Lankan acquirer/LANKAQR onboarding supplies production specs.
 */
export function buildDraftLankaQrPayload(params: {
  merchantId: string;
  amountMinor: number;
  currency: string;
  reference: string;
}): string {
  const safeMerchant = params.merchantId.trim().slice(0, 32);
  const amountStr = (params.amountMinor / 100).toFixed(2);
  return `LANKAQR|MID=${safeMerchant}|AMT=${amountStr}|CUR=${params.currency}|REF=${params.reference}`;
}

export class MockLankaQrProvider implements LankaQrProvider {
  readonly providerId = 'mock-lankaqr-acquirer';
  private readonly statuses = new Map<string, PaymentState>();

  simulateProviderSettlement(reference: string, state: PaymentState): void {
    this.statuses.set(reference, state);
  }

  async createDynamicQr(params: {
    merchantId: string;
    amount: MinorUnits;
    currency: string;
    reference: string;
  }): Promise<PaymentProviderResult> {
    this.statuses.set(params.reference, 'PENDING');
    return {
      providerTxnId: `lqr-${generateUuid().slice(0, 8)}`,
      reference: params.reference,
      state: 'PENDING',
      method: 'lankaqr',
      qrPayload: buildDraftLankaQrPayload({
        merchantId: params.merchantId,
        amountMinor: params.amount,
        currency: params.currency,
        reference: params.reference,
      }),
      offlineTerminalApproval: false,
      message: 'Awaiting acquirer confirmation. Do not release goods on screenshot alone.',
    };
  }

  async verifyPayment(reference: string): Promise<PaymentProviderResult> {
    const state = this.statuses.get(reference) ?? 'UNKNOWN';
    return {
      providerTxnId: `lqr-${reference}`,
      reference,
      state,
      method: 'lankaqr',
      offlineTerminalApproval: false,
      message: state === 'VERIFIED' ? 'Confirmed by acquiring provider.' : `Payment state: ${state}`,
    };
  }
}

export function createPendingBankTransferResult(reference: string): PaymentProviderResult {
  return {
    providerTxnId: `bank-${generateUuid().slice(0, 8)}`,
    reference,
    state: 'PENDING',
    method: 'bank_transfer',
    offlineTerminalApproval: false,
    message: 'Recorded as pending bank reconciliation.',
  };
}
