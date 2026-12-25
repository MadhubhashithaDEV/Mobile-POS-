import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { formatMoney } from '../../../../packages/core/src/money';
import { RADII, SPACING, TYPOGRAPHY } from '../../../../packages/ui/src/tokens';
import { useApp } from '../../src/context/AppContext';

export default function FinanceScreen(): React.ReactElement {
  const { repo, colors } = useApp();
  const snap = repo.getSnapshot();
  const currency = snap.business?.currency ?? 'LKR';
  const tb = repo.getTrialBalance();
  const pnl = repo.getProfitAndLoss();

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.label, { color: colors.textSecondary }]}>Trial Balance Status</Text>
        <Text style={[styles.value, { color: tb.isBalanced ? colors.success : colors.danger }]}>
          {tb.isBalanced ? 'Balanced' : 'Out of Balance'}
        </Text>
        <Text style={{ color: colors.textSecondary }}>
          DR {formatMoney(tb.totalDebits, currency)} / CR {formatMoney(tb.totalCredits, currency)}
        </Text>
      </View>

      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.label, { color: colors.textSecondary }]}>Profit & Loss</Text>
        <Text style={{ color: colors.textPrimary }}>Revenue: {formatMoney(pnl.revenue, currency)}</Text>
        <Text style={{ color: colors.textPrimary }}>COGS: {formatMoney(pnl.cogs, currency)}</Text>
        <Text style={{ color: colors.textPrimary }}>
          Gross Profit: {formatMoney(pnl.grossProfit, currency)}
        </Text>
        <Text style={[styles.value, { color: colors.primary }]}>
          Net Profit: {formatMoney(pnl.netProfit, currency)}
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: SPACING.lg, gap: SPACING.md },
  card: { padding: SPACING.lg, borderRadius: RADII.lg, borderWidth: 1, gap: SPACING.xs },
  label: { fontSize: TYPOGRAPHY.size.sm, fontWeight: '600' },
  value: { fontSize: TYPOGRAPHY.size.xl, fontWeight: '700' },
});
