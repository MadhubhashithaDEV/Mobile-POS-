/**
 * Platform-agnostic CSV, Excel (SpreadsheetML), and PDF 1.4 export generators
 * (Plan.md §5.8). Zero external dependencies; runs identically in Node.js,
 * Android Hermes, and iOS JSC.
 */

import { formatMoney, type CurrencyCode } from '../../core/src/money';
import { encodeUtf8 } from '../../core/src/security';
import type { TrialBalanceReport } from './accounting';
import type { InventoryValuationReport, SalesAnalyticsReport } from './reports';

export type ExportFormat = 'csv' | 'xlsx' | 'pdf';
export type ExportReportKind = 'sales_analytics' | 'inventory_valuation' | 'trial_balance';

export interface TabularExportDocument {
  title: string;
  subtitle?: string;
  headers: readonly string[];
  rows: readonly (readonly (string | number)[])[];
  footerRow?: readonly (string | number)[];
}

export interface GeneratedExportFile {
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
}

export interface ExportFileWriter {
  writeAndShare(file: GeneratedExportFile): Promise<{ uri: string }>;
}

export function salesReportToExportDoc(
  report: SalesAnalyticsReport,
  currency: CurrencyCode = 'LKR'
): TabularExportDocument {
  return {
    title: 'Daily Sales & Profit Summary',
    subtitle: `${report.fromDate ?? 'All'} to ${report.toDate ?? 'Present'}`,
    headers: ['Date', 'Sales', 'Gross Sales', 'Discounts', 'Tax', 'Refunds', 'Net Sales'],
    rows: report.byDay.map((d) => [
      d.date,
      d.saleCount,
      formatMoney(d.grossSales, currency),
      formatMoney(d.discountTotal, currency),
      formatMoney(d.taxTotal, currency),
      formatMoney(d.refundsTotal, currency),
      formatMoney(d.netSales, currency),
    ]),
    footerRow: [
      'TOTAL',
      report.saleCount,
      formatMoney(report.grossSales, currency),
      formatMoney(report.discountsTotal, currency),
      formatMoney(report.taxTotal, currency),
      formatMoney(report.refundsTotal, currency),
      formatMoney(report.netSales, currency),
    ],
  };
}

export function inventoryValuationToExportDoc(
  report: InventoryValuationReport,
  currency: CurrencyCode = 'LKR'
): TabularExportDocument {
  return {
    title: 'Inventory Valuation Report',
    subtitle: report.warehouseId ? `Warehouse: ${report.warehouseId}` : 'All Warehouses',
    headers: ['SKU', 'Product', 'Warehouse', 'Qty', 'Avg Unit Cost', 'Total Value'],
    rows: report.rows.map((r) => [
      r.sku,
      r.name,
      r.warehouseName,
      (r.quantityScaled / 1000).toFixed(3),
      formatMoney(r.avgUnitCost, currency),
      formatMoney(r.totalValue, currency),
    ]),
    footerRow: [
      'TOTAL',
      '',
      '',
      (report.totalUnitsScaled / 1000).toFixed(3),
      '',
      formatMoney(report.totalValue, currency),
    ],
  };
}

export function trialBalanceToExportDoc(
  report: TrialBalanceReport,
  currency: CurrencyCode = 'LKR'
): TabularExportDocument {
  return {
    title: 'Trial Balance',
    subtitle: report.isBalanced ? 'Status: Balanced' : 'Status: OUT OF BALANCE',
    headers: ['Code', 'Account', 'Type', 'Debit', 'Credit', 'Net'],
    rows: report.rows
      .filter((r) => r.debitTotal !== 0 || r.creditTotal !== 0)
      .map((r) => [
        r.accountCode,
        r.accountName,
        r.accountType.toUpperCase(),
        formatMoney(r.debitTotal, currency),
        formatMoney(r.creditTotal, currency),
        formatMoney(r.netDebit, currency),
      ]),
    footerRow: [
      'TOTAL',
      '',
      '',
      formatMoney(report.totalDebits, currency),
      formatMoney(report.totalCredits, currency),
      formatMoney((report.totalDebits - report.totalCredits) as TrialBalanceReport['totalDebits'], currency),
    ],
  };
}

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates RFC 4180 CSV bytes with a UTF-8 BOM (\uFEFF) so Sinhala & Tamil
 * characters render cleanly when opened in Microsoft Excel on Windows.
 */
export function exportToCsv(doc: TabularExportDocument): Uint8Array {
  const lines: string[] = [
    escapeCsvCell(doc.title),
    ...(doc.subtitle ? [escapeCsvCell(doc.subtitle)] : []),
    doc.headers.map(escapeCsvCell).join(','),
    ...doc.rows.map((row) => row.map(escapeCsvCell).join(',')),
    ...(doc.footerRow ? [doc.footerRow.map(escapeCsvCell).join(',')] : []),
  ];
  return encodeUtf8(`\uFEFF${lines.join('\r\n')}\r\n`);
}

function escapeXml(value: string | number): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Generates a valid Excel SpreadsheetML (.xlsx-compatible) UTF-8 XML workbook. */
export function exportToXlsxSpreadsheetXml(doc: TabularExportDocument): Uint8Array {
  const renderRow = (cells: readonly (string | number)[], styleId?: string): string => {
    const sAttr = styleId ? ` ss:StyleID="${styleId}"` : '';
    const cellXml = cells
      .map((val) => {
        const type = typeof val === 'number' ? 'Number' : 'String';
        return `<Cell${sAttr}><Data ss:Type="${type}">${escapeXml(val)}</Data></Cell>`;
      })
      .join('');
    return `<Row>${cellXml}</Row>`;
  };

  const rowsXml = [
    renderRow([doc.title], 'sHeader'),
    ...(doc.subtitle ? [renderRow([doc.subtitle])] : []),
    renderRow(doc.headers, 'sHeader'),
    ...doc.rows.map((r) => renderRow(r)),
    ...(doc.footerRow ? [renderRow(doc.footerRow, 'sHeader')] : []),
  ].join('');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="sHeader"><Font ss:Bold="1"/></Style>
 </Styles>
 <Worksheet ss:Name="Report">
  <Table>${rowsXml}</Table>
 </Worksheet>
</Workbook>`;

  return encodeUtf8(xml);
}

function sanitizePdfAscii(text: string): string {
  // PDF Type1 Helvetica supports Latin-1; replace non-Latin-1 glyphs safely while preserving ASCII
  return text
    .replace(/[^\x20-\x7E]/g, '?')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/**
 * Generates a valid, self-contained PDF 1.4 binary document with exact xref
 * byte offsets so any PDF viewer on Android, iOS, or desktop can open it offline.
 */
export function exportToPdfBytes(doc: TabularExportDocument): Uint8Array {
  const lines: string[] = [
    doc.title,
    ...(doc.subtitle ? [doc.subtitle] : []),
    '------------------------------------------------------------------------',
    doc.headers.join(' | '),
    '------------------------------------------------------------------------',
    ...doc.rows.map((r) => r.map(String).join(' | ')),
    ...(doc.footerRow
      ? [
          '------------------------------------------------------------------------',
          doc.footerRow.map(String).join(' | '),
        ]
      : []),
  ];

  // Build text stream (start at top-left y=760, 14pt leading)
  const ops: string[] = ['BT', '/F1 10 Tf', '40 760 Td', '14 TL'];
  for (let i = 0; i < lines.length; i++) {
    const safe = sanitizePdfAscii(lines[i]!);
    if (i === 0) ops.push(`(${safe}) Tj`);
    else ops.push(`T* (${safe}) Tj`);
  }
  ops.push('ET');
  const streamContent = ops.join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${streamContent.length} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
  ];

  const header = '%PDF-1.4\n';
  let body = '';
  const offsets: number[] = [0];
  let cursor = header.length;

  for (const obj of objects) {
    offsets.push(cursor);
    body += obj;
    cursor += obj.length;
  }

  const xrefOffset = cursor;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    xref += `${String(offsets[i]!).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return encodeUtf8(`${header}${body}${xref}${trailer}`);
}

export function generateReportExportFile(
  doc: TabularExportDocument,
  format: ExportFormat,
  baseFilename: string = 'pos-report'
): GeneratedExportFile {
  const safeBase = baseFilename.replace(/[^a-zA-Z0-9_-]/g, '-');
  if (format === 'csv') {
    return {
      filename: `${safeBase}.csv`,
      mimeType: 'text/csv;charset=utf-8',
      bytes: exportToCsv(doc),
    };
  }
  if (format === 'xlsx') {
    return {
      filename: `${safeBase}.xls`,
      mimeType: 'application/vnd.ms-excel',
      bytes: exportToXlsxSpreadsheetXml(doc),
    };
  }
  return {
    filename: `${safeBase}.pdf`,
    mimeType: 'application/pdf',
    bytes: exportToPdfBytes(doc),
  };
}
