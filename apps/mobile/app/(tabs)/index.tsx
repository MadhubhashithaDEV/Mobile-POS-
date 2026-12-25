import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { formatMoney, minor, sumMoney } from '../../../../packages/core/src/money';
import { RADII, SPACING, TYPOGRAPHY } from '../../../../packages/ui/src/tokens';
import { PosButton } from '../../src/components/PosButton';
import { useApp } from '../../src/context/AppContext';

export default function DashboardScreen(): React.ReactElement {
  const router = useRouter();
  const { repo, colors, themeMode, tr } = useApp();
  const snap = repo.getSnapshot();
  const totalSales = sumMoney(snap.sales.map((s) => s.grandTotal));
  const pendingDigital = sumMoney(snap.sales.map((s) => s.pendingPaymentTotal));

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
      <View style={[styles.badge, { backgroundColor: colors.offlineBadgeBg }]}>
        <Text style={[styles.badgeText, { color: colors.offlineBadgeText }]}>
          {tr('app.offlineBadge')}
        </Text>
      </View>

      <Text style={[styles.heading, { color: colors.textPrimary }]}>
        {snap.business?.name ?? tr('app.name')}
      </Text>

      <View style={styles.grid}>
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.cardLabel, { color: colors.textSecondary }]}>Total Sales</Text>
          <Text style={[styles.cardValue, { color: colors.textPrimary }]}>
            {formatMoney(totalSales, snap.business?.currency ?? 'LKR')}
          </Text>
        </View>
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <Text style={[styles.cardLabel, { color: colors.textSecondary }]}>
            {tr('pos.pendingVerification')}
          </Text>
          <Text style={[styles.cardValue, { color: colors.warning }]}>
            {formatMoney(pendingDigital || minor(0), snap.business?.currency ?? 'LKR')}
          </Text>
        </View>
      </View>

      <PosButton label={tr('nav.pos')} onPress={() => router.push('/(tabs)/pos')} theme={themeMode} />
      <PosButton
        label={tr('nav.hardware')}
        variant="secondary"
        onPress={() => router.push('/hardware')}
        theme={themeMode}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: SPACING.lg, gap: SPACING.md },
  badge: {
    alignSelf: 'flex-start',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.xs,
    borderRadius: RADII.full,
  },
  badgeText: { fontSize: TYPOGRAPHY.size.xs, fontWeight: '600' },
  heading: { fontSize: TYPOGRAPHY.size.xxl, fontWeight: '700' },
  grid: { flexDirection: 'row', gap: SPACING.md },
  card: { flex: 1, padding: SPACING.lg, borderRadius: RADII.lg, borderWidth: 1, gap: SPACING.xs },
  cardLabel: { fontSize: TYPOGRAPHY.size.xs, fontWeight: '600' },
  cardValue: { fontSize: TYPOGRAPHY.size.lg, fontWeight: '700' },
});
