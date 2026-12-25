import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { buildSaleReceiptModel } from '../../../packages/hardware/src/receipt';
import { RADII, SPACING, TYPOGRAPHY } from '../../../packages/ui/src/tokens';
import { PosButton } from '../src/components/PosButton';
import { useApp } from '../src/context/AppContext';

export default function ReceiptModal(): React.ReactElement {
  const { saleId } = useLocalSearchParams<{ saleId?: string }>();
  const router = useRouter();
  const { repo, colors, themeMode } = useApp();
  const snap = repo.getSnapshot();
  const sale = snap.sales.find((s) => s.id === saleId) ?? snap.sales[snap.sales.length - 1];

  if (!sale || !snap.business) {
    return (
      <View style={[styles.empty, { backgroundColor: colors.background }]}>
        <Text style={{ color: colors.textPrimary }}>No receipt selected.</Text>
        <PosButton label="Close" onPress={() => router.back()} theme={themeMode} />
      </View>
    );
  }

  const model = buildSaleReceiptModel(snap.business, sale);

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
      <View style={[styles.paper, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.centerBold, { color: colors.textPrimary }]}>{model.businessName}</Text>
        <Text style={{ color: colors.textSecondary, textAlign: 'center' }}>{model.receiptNo}</Text>
        {model.requiresRasterRendering ? (
          <Text style={{ color: colors.warning, fontSize: TYPOGRAPHY.size.xs, textAlign: 'center' }}>
            Raster rendering enabled for Sinhala/Tamil script
          </Text>
        ) : null}
        {model.lines.map((l, idx) => (
          <View key={idx} style={styles.row}>
            <Text style={{ color: colors.textPrimary }}>{l.name}</Text>
            <Text style={{ color: colors.textPrimary }}>{l.amountLabel}</Text>
          </View>
        ))}
        <View style={styles.row}>
          <Text style={[styles.bold, { color: colors.textPrimary }]}>TOTAL</Text>
          <Text style={[styles.bold, { color: colors.textPrimary }]}>{model.totalLabel}</Text>
        </View>
      </View>
      <PosButton label="Done" onPress={() => router.back()} theme={themeMode} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: SPACING.xl, gap: SPACING.md },
  content: { padding: SPACING.lg, gap: SPACING.md },
  paper: { padding: SPACING.lg, borderRadius: RADII.md, borderWidth: 1, gap: SPACING.sm },
  centerBold: { textAlign: 'center', fontSize: TYPOGRAPHY.size.lg, fontWeight: '700' },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  bold: { fontWeight: '700', fontSize: TYPOGRAPHY.size.md },
});
