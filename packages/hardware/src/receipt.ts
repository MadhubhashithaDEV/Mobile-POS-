/**
 * Platform-independent receipt model & formatter (Plan.md §5.4).
 * Automatically detects Sinhala/Tamil characters so native printer drivers can
 * route non-Latin receipts through bitmap rasterization when required.
 */

import { formatMoney } from '../../core/src/money';
import type { Business, Sale } from '../../core/src/types';
import { DEFAULT_80MM_PROFILE, EscPosBuilder } from './escpos';
import type { PrinterCapabilityProfile } from './types';

export type ReceiptKind = 'sale' | 'tax_invoice' | 'refund' | 'duplicate' | 'kitchen_ticket';

export interface ReceiptModel {
  kind: ReceiptKind;
  businessName: string;
  businessAddress?: string;
  taxRegistrationNo?: string;
  receiptNo: string;
  issuedAt: string;
  currency: string;
  lines: { name: string; qtyLabel: string; amountLabel: string }[];
  subtotalLabel: string;
  discountLabel: string;
  taxLabel: string;
  totalLabel: string;
  payments: { label: string; amountLabel: string; pending: boolean }[];
  qrPayload?: string;
  footer: string;
  requiresRasterRendering: boolean;
}

const INDIC_SCRIPT_RE = /[\u0D80-\u0DFF\u0B80-\u0BFF]/; // Sinhala & Tamil Unicode blocks

export function containsSinhalaOrTamil(text: string): boolean {
  return INDIC_SCRIPT_RE.test(text);
}

export function buildSaleReceiptModel(
  business: Pick<Business, 'name' | 'taxRegistrationNo' | 'currency'>,
  sale: Sale,
  options?: { isDuplicate?: boolean; footer?: string; businessAddress?: string }
): ReceiptModel {
  const lines = sale.items.map((item) => ({
    name: item.nameSnapshot,
    qtyLabel: `${item.quantityScaled / 1000} x ${formatMoney(item.unitPrice, sale.currency)}`,
    amountLabel: formatMoney(item.lineTotal, sale.currency),
  }));

  const payments = sale.payments.map((p) => ({
    label: p.method.toUpperCase() + (p.offlineTerminalApproval ? ' (OFFLINE AUTH)' : ''),
    amountLabel: formatMoney(p.amount, sale.currency),
    pending: p.state !== 'VERIFIED',
  }));

  const footer = options?.footer ?? 'Thank you for your business!';
  const combinedText = [business.name, footer, ...lines.map((l) => l.name)].join(' ');

  return {
    kind: options?.isDuplicate ? 'duplicate' : 'sale',
    businessName: business.name,
    businessAddress: options?.businessAddress,
    taxRegistrationNo: business.taxRegistrationNo,
    receiptNo: sale.receiptNo,
    issuedAt: sale.createdAt,
    currency: sale.currency,
    lines,
    subtotalLabel: formatMoney(sale.subtotal, sale.currency),
    discountLabel: formatMoney(sale.discountTotal, sale.currency),
    taxLabel: formatMoney(sale.taxTotal, sale.currency),
    totalLabel: formatMoney(sale.grandTotal, sale.currency),
    payments,
    qrPayload: `POS:${sale.receiptNo}:${sale.grandTotal}:${sale.currency}`,
    footer,
    requiresRasterRendering: containsSinhalaOrTamil(combinedText),
  };
}

export function renderReceiptToEscPos(
  model: ReceiptModel,
  profile: PrinterCapabilityProfile = DEFAULT_80MM_PROFILE
): Uint8Array {
  const b = new EscPosBuilder(profile)
    .init()
    .align('center')
    .bold(true)
    .textSize(2, 2)
    .textLine(model.businessName)
    .textSize(1, 1)
    .bold(false);

  if (model.businessAddress) b.textLine(model.businessAddress);
  if (model.taxRegistrationNo) b.textLine(`TAX ID: ${model.taxRegistrationNo}`);
  if (model.kind === 'duplicate') {
    b.bold(true).textLine('*** DUPLICATE RECEIPT ***').bold(false);
  }

  b.align('left')
    .divider()
    .keyValueLine('Receipt:', model.receiptNo)
    .keyValueLine('Date:', model.issuedAt.slice(0, 19).replace('T', ' '))
    .divider();

  for (const line of model.lines) {
    b.textLine(line.name);
    b.keyValueLine(`  ${line.qtyLabel}`, line.amountLabel);
  }

  b.divider()
    .keyValueLine('Subtotal', model.subtotalLabel)
    .keyValueLine('Discount', model.discountLabel)
    .keyValueLine('Tax', model.taxLabel)
    .bold(true)
    .keyValueLine('TOTAL', model.totalLabel)
    .bold(false)
    .divider();

  for (const p of model.payments) {
    const label = p.pending ? `${p.label} [PENDING]` : p.label;
    b.keyValueLine(label, p.amountLabel);
  }

  b.align('center').feed(1);
  if (model.qrPayload) b.qrCode(model.qrPayload, 5);
  b.feed(1).textLine(model.footer).feed(3).cut();
  return b.build();
}
