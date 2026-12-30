import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatMoney } from '../../../packages/core/src/money';
import type { ExportFormat, ExportReportKind } from '../../../packages/db/src/exports';
import { RADII, SPACING, TYPOGRAPHY } from '../../../packages/ui/src/tokens';
import { PosButton } from '../src/components/PosButton';
import { PosCard, StatusBadge } from '../src/components/PosPrimitives';
import { useApp } from '../src/context/AppContext';

type ReportTab = 'sales' | 'inventory' | 'ledger';
type DateRangeKey = 'today' | '7d' | '30d' | 'all';

function dateDaysAgoIso(days: number): string {
  const dt = new Date(Date.now() - days * 86_400_000);
  return dt.toISOString().slice(0, 10);
}

export default function ReportsScreen(): React.ReactElement {
  const { repo, colors, themeMode, tr, bumpVersion, version } = useApp();
  const snap = repo.getSnapshot();
  const currency = snap.business?.currency ?? 'LKR';
  const activeActorId = snap.users[0]?.id ?? '';
  const todayIso = new Date().toISOString().slice(0, 10);

  const [tab, setTab] = useState<ReportTab>('sales');
  const [range, setRange] = useState<DateRangeKey>('30d');
  const [statusMessage, setStatusMessage] = useState('');

  const dateFilter = useMemo(() => {
    if (range === 'today') return { fromDate: todayIso, toDate: todayIso };
    if (range === '7d') return { fromDate: dateDaysAgoIso(6), toDate: todayIso };
    if (range === '30d') return { fromDate: dateDaysAgoIso(29), toDate: todayIso };
    return undefined;
  }, [range, todayIso]);

  const data = useMemo(() => {
    if (!activeActorId) return null;
    try {
      const sales = repo.getSalesAnalytics(activeActorId, dateFilter);
      const valuation = repo.getInventoryValuationReport(activeActorId);
      const reorderAlerts = repo.getReorderAlerts(activeActorId);
      const outstanding = repo.getOutstandingBalancesReport(activeActorId, todayIso);
      const reconciliation = repo.verifySummarySnapshots(activeActorId, todayIso);
      const trialBalance = repo.getTrialBalance();
      return {
        sales,
        valuation,
        reorderAlerts,
        outstanding,
        reconciliation,
        trialBalance,
      };
    } catch {
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo, activeActorId, dateFilter, todayIso, version]);

  const handleRebuildSnapshots = (): void => {
    if (!activeActorId) return;
    try {
      repo.rebuildSummarySnapshots(activeActorId, todayIso);
      setStatusMessage(`Snapshots rebuilt for ${todayIso}.`);
      bumpVersion();
    } catch (e) {
      setStatusMessage(e instanceof Error ? e.message : tr('common.error'));
    }
  };

  const handleExport = (kind: ExportReportKind, format: ExportFormat): void => {
    if (!activeActorId) return;
    try {
      const file = repo.exportReport(activeActorId, kind, format, dateFilter);
      setStatusMessage(`Exported ${file.filename} (${file.bytes.length} bytes).`);
    } catch (e) {
      setStatusMessage(e instanceof Error ? e.message : tr('common.error'));
    }
  };

  const tabOptions: { key: ReportTab; label: string }[] = [
    { key: 'sales', label: tr('rep.tabSales') },
    { key: 'inventory', label: tr('rep.tabInventory') },
    { key: 'ledger', label: tr('rep.tabLedger') },
  ];

  const rangeOptions: { key: DateRangeKey; label: string }[] = [
    { key: 'today', label: tr('rep.rangeToday') },
    { key: '7d', label: tr('rep.range7d') },
    { key: '30d', label: tr('rep.range30d') },
    { key: 'all', label: tr('rep.rangeAll') },
  ];

  return (
    <SafeAreaView edges={['bottom']} style={[styles.safe, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.maxWidthWrap}>
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>{tr('rep.title')}</Text>

          <View style={styles.chipRow}>
            {tabOptions.map((item) => {
              const selected = tab === item.key;
              return (
                <Pressable
                  key={item.key}
                  onPress={() => setTab(item.key)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  accessibilityLabel={item.label}
                  style={({ pressed }) => [
                    styles.chip,
                    {
                      backgroundColor: selected ? colors.primary : colors.surface,
                      borderColor: selected ? colors.primary : colors.border,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      { color: selected ? colors.textOnPrimary : colors.textPrimary },
                    ]}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.chipRow}>
            {rangeOptions.map((item) => {
              const selected = range === item.key;
              return (
                <Pressable
                  key={item.key}
                  onPress={() => setRange(item.key)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={item.label}
                  style={({ pressed }) => [
                    styles.filterChip,
                    {
                      backgroundColor: selected ? colors.surfaceAlt : colors.surface,
                      borderColor: selected ? colors.primary : colors.border,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}
                >
                  <Text style={[styles.filterText, { color: colors.textPrimary }]}>
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {!data ? (
            <PosCard colors={colors}>
              <Text style={{ color: colors.textSecondary }}>{tr('rep.noData')}</Text>
            </PosCard>
          ) : null}

          {data && tab === 'sales' ? (
            <>
              <PosCard colors={colors} style={styles.card}>
                <View style={styles.kpiGrid}>
                  <View style={styles.kpiBox}>
                    <Text style={[styles.kpiLabel, { color: colors.textSecondary }]}>
                      {tr('rep.netSales')}
                    </Text>
                    <Text style={[styles.kpiValue, { color: colors.primary }]}>
                      {formatMoney(data.sales.netSales, currency)}
                    </Text>
                  </View>
                  <View style={styles.kpiBox}>
                    <Text style={[styles.kpiLabel, { color: colors.textSecondary }]}>
                      {tr('rep.grossProfit')}
                    </Text>
                    <Text style={[styles.kpiValue, { color: colors.success }]}>
                      {formatMoney(data.sales.grossProfit, currency)}
                    </Text>
                  </View>
                </View>

                <View style={styles.rowBetween}>
                  <Text style={{ color: colors.textSecondary }}>{tr('rep.cogsTotal')}</Text>
                  <Text style={{ color: colors.textPrimary }}>
                    {formatMoney(data.sales.cogsTotal, currency)}
                  </Text>
                </View>
                <View style={styles.rowBetween}>
                  <Text style={{ color: colors.textSecondary }}>{tr('rep.taxTotal')}</Text>
                  <Text style={{ color: colors.textPrimary }}>
                    {formatMoney(data.sales.taxTotal, currency)}
                  </Text>
                </View>
                <View style={styles.rowBetween}>
                  <Text style={{ color: colors.textSecondary }}>{tr('rep.refundsTotal')}</Text>
                  <Text style={{ color: colors.danger }}>
                    {formatMoney(data.sales.refundsTotal, currency)}
                  </Text>
                </View>
              </PosCard>

              <PosCard colors={colors} style={styles.card}>
                <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
                  Payment Methods
                </Text>
                {data.sales.byPaymentMethod.length === 0 ? (
                  <Text style={{ color: colors.textSecondary }}>{tr('rep.noData')}</Text>
                ) : (
                  data.sales.byPaymentMethod.map((pm) => (
                    <View key={pm.method} style={styles.rowBetween}>
                      <Text style={{ color: colors.textPrimary }}>{pm.method.toUpperCase()}</Text>
                      <Text style={{ color: colors.textPrimary }}>
                        {formatMoney(pm.totalAmount, currency)}
                      </Text>
                    </View>
                  ))
                )}
              </PosCard>

              <PosCard colors={colors} style={styles.card}>
                <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Export</Text>
                <View style={styles.exportRow}>
                  <PosButton
                    label={tr('rep.exportCsv')}
                    variant="secondary"
                    onPress={() => handleExport('sales_analytics', 'csv')}
                    theme={themeMode}
                  />
                  <PosButton
                    label={tr('rep.exportXlsx')}
                    variant="secondary"
                    onPress={() => handleExport('sales_analytics', 'xlsx')}
                    theme={themeMode}
                  />
                  <PosButton
                    label={tr('rep.exportPdf')}
                    variant="secondary"
                    onPress={() => handleExport('sales_analytics', 'pdf')}
                    theme={themeMode}
                  />
                </View>
              </PosCard>
            </>
          ) : null}

          {data && tab === 'inventory' ? (
            <>
              <PosCard colors={colors} style={styles.card}>
                <Text style={[styles.kpiLabel, { color: colors.textSecondary }]}>
                  {tr('rep.stockValuation')}
                </Text>
                <Text style={[styles.kpiValue, { color: colors.primary }]}>
                  {formatMoney(data.valuation.totalValue, currency)}
                </Text>
                <Text style={{ color: colors.textSecondary }}>
                  {data.valuation.items.length} SKU(s) tracked
                </Text>
              </PosCard>

              <PosCard colors={colors} style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
                    {tr('rep.reorderAlerts')}
                  </Text>
                  <StatusBadge
                    label={`${data.reorderAlerts.length}`}
                    tone={data.reorderAlerts.length > 0 ? 'warning' : 'success'}
                    colors={colors}
                  />
                </View>
                {data.reorderAlerts.length === 0 ? (
                  <Text style={{ color: colors.textSecondary }}>All stock levels above reorder threshold.</Text>
                ) : (
                  data.reorderAlerts.map((alert) => (
                    <View key={`${alert.warehouseId}-${alert.productId}`} style={styles.rowBetween}>
                      <Text style={{ color: colors.textPrimary }}>
                        {alert.productName} ({alert.sku})
                      </Text>
                      <Text style={{ color: colors.danger }}>
                        -{alert.deficitScaled / 1000}
                      </Text>
                    </View>
                  ))
                )}
              </PosCard>
            </>
          ) : null}

          {data && tab === 'ledger' ? (
            <>
              <PosCard colors={colors} style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={{ color: colors.textSecondary }}>{tr('rep.receivables')}</Text>
                  <Text style={[styles.kpiValue, { color: colors.primary }]}>
                    {formatMoney(data.outstanding.totalReceivable, currency)}
                  </Text>
                </View>
                <View style={styles.rowBetween}>
                  <Text style={{ color: colors.textSecondary }}>{tr('rep.payables')}</Text>
                  <Text style={[styles.kpiValue, { color: colors.warning }]}>
                    {formatMoney(data.outstanding.totalPayable, currency)}
                  </Text>
                </View>
              </PosCard>

              <PosCard colors={colors} style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
                    Ledger Reconciliation ({todayIso})
                  </Text>
                  <StatusBadge
                    label={
                      data.reconciliation.isReconciled
                        ? tr('rep.reconcileOk')
                        : tr('rep.reconcileDrift')
                    }
                    tone={data.reconciliation.isReconciled ? 'success' : 'warning'}
                    colors={colors}
                  />
                </View>
                <Text style={{ color: colors.textSecondary }}>
                  Trial Balance: {data.trialBalance.isBalanced ? 'Balanced' : 'Unbalanced'} (DR{' '}
                  {formatMoney(data.trialBalance.totalDebits, currency)} / CR{' '}
                  {formatMoney(data.trialBalance.totalCredits, currency)})
                </Text>
                {data.reconciliation.discrepancies.map((msg, idx) => (
                  <Text key={idx} style={{ color: colors.warning }}>
                    {msg}
                  </Text>
                ))}
                <PosButton
                  label={tr('rep.rebuildSnapshots')}
                  variant="primary"
                  onPress={handleRebuildSnapshots}
                  theme={themeMode}
                />
              </PosCard>
            </>
          ) : null}

          {statusMessage ? (
            <Text style={[styles.statusText, { color: colors.textSecondary }]}>{statusMessage}</Text>
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { padding: SPACING.lg, paddingBottom: SPACING.xxl },
  maxWidthWrap: { width: '100%', maxWidth: 720, alignSelf: 'center', gap: SPACING.md },
  headerTitle: { fontSize: TYPOGRAPHY.size.xl, fontWeight: '700' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  chip: {
    minHeight: 48,
    paddingHorizontal: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  chipText: { fontSize: TYPOGRAPHY.size.sm, fontWeight: '600' },
  filterChip: {
    minHeight: 44,
    paddingHorizontal: SPACING.md,
    borderRadius: RADII.sm,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  filterText: { fontSize: TYPOGRAPHY.size.xs, fontWeight: '600' },
  card: { gap: SPACING.sm },
  kpiGrid: { flexDirection: 'row', gap: SPACING.md },
  kpiBox: { flex: 1, gap: SPACING.xs },
  kpiLabel: { fontSize: TYPOGRAPHY.size.xs, fontWeight: '600' },
  kpiValue: { fontSize: TYPOGRAPHY.size.lg, fontWeight: '700' },
  sectionTitle: { fontSize: TYPOGRAPHY.size.md, fontWeight: '700' },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  exportRow: { gap: SPACING.sm },
  statusText: { fontSize: TYPOGRAPHY.size.xs },
});
