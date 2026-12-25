/**
 * Double-entry accounting primitives & financial statement calculators.
 * Pulls core balanced ledger enforcement forward into M2 so M4 checkout
 * posts balanced journal entries in the very same atomic transaction.
 */

import { minor, sumMoney, type MinorUnits } from '../../core/src/money';
import type {
  Account,
  AccountType,
  JournalEntry,
  JournalLine,
  JournalLineInput,
} from '../../core/src/types';
import { formatDocumentNumber, generateUuid, nowIso } from '../../core/src/uuid';

export interface DefaultAccountTemplate {
  code: string;
  name: string;
  type: AccountType;
}

export const DEFAULT_SRI_LANKA_COA: readonly DefaultAccountTemplate[] = [
  // Assets (1xxx)
  { code: '1000', name: 'Cash on Hand', type: 'asset' },
  { code: '1010', name: 'Petty Cash', type: 'asset' },
  { code: '1020', name: 'Bank Account', type: 'asset' },
  { code: '1030', name: 'Clearing — Digital Payments Pending', type: 'asset' },
  { code: '1100', name: 'Accounts Receivable', type: 'asset' },
  { code: '1200', name: 'Inventory', type: 'asset' },
  // Liabilities (2xxx)
  { code: '2000', name: 'Accounts Payable', type: 'liability' },
  { code: '2100', name: 'Tax Payable (VAT/SSCL)', type: 'liability' },
  { code: '2200', name: 'Gift Card Liability', type: 'liability' },
  { code: '2300', name: 'Customer Deposits / Credits', type: 'liability' },
  // Equity (3xxx)
  { code: '3000', name: 'Owner Capital', type: 'equity' },
  { code: '3100', name: 'Retained Earnings', type: 'equity' },
  // Revenue (4xxx)
  { code: '4000', name: 'Sales Revenue', type: 'revenue' },
  { code: '4100', name: 'Sales Returns & Allowances', type: 'revenue' },
  { code: '4200', name: 'Cash Over / Short Income', type: 'revenue' },
  // COGS (5xxx)
  { code: '5000', name: 'Cost of Goods Sold', type: 'cogs' },
  // Expenses (6xxx)
  { code: '6000', name: 'Operating Expenses', type: 'expense' },
  { code: '6100', name: 'Payment Processing Fees', type: 'expense' },
  { code: '6200', name: 'Cash Short / Variance Expense', type: 'expense' },
  { code: '6300', name: 'Inventory Adjustment Loss', type: 'expense' },
];

export function seedDefaultAccounts(businessId: string): Account[] {
  return DEFAULT_SRI_LANKA_COA.map((tpl) => ({
    id: generateUuid(),
    businessId,
    code: tpl.code,
    name: tpl.name,
    type: tpl.type,
    isSystem: true,
  }));
}

export function validateBalancedLines(lines: readonly JournalLineInput[]): {
  debitTotal: MinorUnits;
  creditTotal: MinorUnits;
} {
  if (lines.length < 2) {
    throw new Error('Journal entry must have at least two lines.');
  }
  for (const line of lines) {
    if (line.debit < 0 || line.credit < 0) {
      throw new Error(`Journal line amounts cannot be negative (account ${line.accountCode}).`);
    }
    if (line.debit === 0 && line.credit === 0) {
      throw new Error(`Journal line cannot have both zero debit and zero credit (${line.accountCode}).`);
    }
    if (line.debit > 0 && line.credit > 0) {
      throw new Error(`Journal line cannot have both debit and credit populated (${line.accountCode}).`);
    }
  }
  const debitTotal = sumMoney(lines.map((l) => l.debit));
  const creditTotal = sumMoney(lines.map((l) => l.credit));
  if (debitTotal !== creditTotal) {
    throw new Error(
      `Unbalanced journal entry: total debits (${debitTotal}) !== total credits (${creditTotal}).`
    );
  }
  return { debitTotal, creditTotal };
}

export function buildJournalEntry(
  params: {
    businessId: string;
    accountsByCode: ReadonlyMap<string, Account>;
    sequence: number;
    sourceType: string;
    sourceId: string;
    description: string;
    createdBy: string;
    postingDate?: string;
    reversesEntryId?: string;
    lines: readonly JournalLineInput[];
  }
): JournalEntry {
  validateBalancedLines(params.lines);
  const ts = nowIso();
  const postingDate = params.postingDate ?? ts.slice(0, 10);
  const entryId = generateUuid();

  const resolvedLines: JournalLine[] = params.lines.map((line) => {
    const account = params.accountsByCode.get(line.accountCode);
    if (!account) {
      throw new Error(`Account code "${line.accountCode}" does not exist in Chart of Accounts.`);
    }
    return {
      id: generateUuid(),
      journalEntryId: entryId,
      accountId: account.id,
      accountCode: account.code,
      debit: line.debit,
      credit: line.credit,
      currency: line.currency,
      memo: line.memo,
    };
  });

  return {
    id: entryId,
    businessId: params.businessId,
    entryNo: formatDocumentNumber('JE', params.sequence, postingDate),
    sourceType: params.sourceType,
    sourceId: params.sourceId,
    status: 'posted',
    postingDate,
    description: params.description,
    reversesEntryId: params.reversesEntryId,
    createdBy: params.createdBy,
    createdAt: ts,
    lines: resolvedLines,
  };
}

export function buildReversalLines(entry: JournalEntry): JournalLineInput[] {
  return entry.lines.map((line) => ({
    accountCode: line.accountCode,
    debit: line.credit,
    credit: line.debit,
    currency: line.currency,
    memo: `Reversal of ${entry.entryNo}${line.memo ? `: ${line.memo}` : ''}`,
  }));
}

export interface TrialBalanceRow {
  accountCode: string;
  accountName: string;
  accountType: AccountType;
  debitTotal: MinorUnits;
  creditTotal: MinorUnits;
  netDebit: MinorUnits; // positive = debit balance, negative = credit balance
}

export interface TrialBalanceReport {
  rows: TrialBalanceRow[];
  totalDebits: MinorUnits;
  totalCredits: MinorUnits;
  isBalanced: boolean;
}

export function computeTrialBalance(
  accounts: readonly Account[],
  entries: readonly JournalEntry[]
): TrialBalanceReport {
  const debitMap = new Map<string, number>();
  const creditMap = new Map<string, number>();

  for (const entry of entries) {
    if (entry.status !== 'posted' && entry.status !== 'reversed') continue;
    for (const line of entry.lines) {
      debitMap.set(line.accountCode, (debitMap.get(line.accountCode) ?? 0) + line.debit);
      creditMap.set(line.accountCode, (creditMap.get(line.accountCode) ?? 0) + line.credit);
    }
  }

  const rows: TrialBalanceRow[] = [...accounts]
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((acc) => {
      const dr = minor(debitMap.get(acc.code) ?? 0);
      const cr = minor(creditMap.get(acc.code) ?? 0);
      return {
        accountCode: acc.code,
        accountName: acc.name,
        accountType: acc.type,
        debitTotal: dr,
        creditTotal: cr,
        netDebit: minor(dr - cr),
      };
    });

  const totalDebits = sumMoney(rows.map((r) => r.debitTotal));
  const totalCredits = sumMoney(rows.map((r) => r.creditTotal));

  return {
    rows,
    totalDebits,
    totalCredits,
    isBalanced: totalDebits === totalCredits,
  };
}

export interface ProfitAndLossReport {
  revenue: MinorUnits;
  cogs: MinorUnits;
  grossProfit: MinorUnits;
  expenses: MinorUnits;
  netProfit: MinorUnits;
}

export function computeProfitAndLoss(trialBalance: TrialBalanceReport): ProfitAndLossReport {
  let revenue = 0;
  let cogs = 0;
  let expenses = 0;
  for (const row of trialBalance.rows) {
    if (row.accountType === 'revenue') revenue += row.creditTotal - row.debitTotal;
    if (row.accountType === 'cogs') cogs += row.debitTotal - row.creditTotal;
    if (row.accountType === 'expense') expenses += row.debitTotal - row.creditTotal;
  }
  const grossProfit = revenue - cogs;
  const netProfit = grossProfit - expenses;
  return {
    revenue: minor(revenue),
    cogs: minor(cogs),
    grossProfit: minor(grossProfit),
    expenses: minor(expenses),
    netProfit: minor(netProfit),
  };
}

export interface BalanceSheetReport {
  assets: MinorUnits;
  liabilities: MinorUnits;
  equity: MinorUnits;
  currentPeriodEarnings: MinorUnits;
  liabilitiesPlusEquity: MinorUnits;
  isBalanced: boolean;
}

export function computeBalanceSheet(trialBalance: TrialBalanceReport): BalanceSheetReport {
  let assets = 0;
  let liabilities = 0;
  let equity = 0;
  for (const row of trialBalance.rows) {
    if (row.accountType === 'asset') assets += row.debitTotal - row.creditTotal;
    if (row.accountType === 'liability') liabilities += row.creditTotal - row.debitTotal;
    if (row.accountType === 'equity') equity += row.creditTotal - row.debitTotal;
  }
  const pnl = computeProfitAndLoss(trialBalance);
  const liabilitiesPlusEquity = liabilities + equity + pnl.netProfit;
  return {
    assets: minor(assets),
    liabilities: minor(liabilities),
    equity: minor(equity),
    currentPeriodEarnings: pnl.netProfit,
    liabilitiesPlusEquity: minor(liabilitiesPlusEquity),
    isBalanced: assets === liabilitiesPlusEquity,
  };
}
