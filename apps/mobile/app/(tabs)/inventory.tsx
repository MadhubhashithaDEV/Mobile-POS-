import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { formatMoney } from '../../../../packages/core/src/money';
import { RADII, SPACING, TYPOGRAPHY } from '../../../../packages/ui/src/tokens';
import { useApp } from '../../src/context/AppContext';

export default function InventoryScreen(): React.ReactElement {
  const { repo, colors } = useApp();
  const snap = repo.getSnapshot();
  const warehouseId = snap.warehouses[0]?.id ?? '';
  const currency = snap.business?.currency ?? 'LKR';

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
      <Text style={[styles.heading, { color: colors.textPrimary }]}>
        Products ({snap.products.length})
      </Text>
      {snap.products.map((p) => {
        const qty = warehouseId ? repo.getStockBalance(p.id, warehouseId) / 1000 : 0;
        return (
          <View
            key={p.id}
            style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}
          >
            <Text style={[styles.name, { color: colors.textPrimary }]}>{p.name}</Text>
            <Text style={{ color: colors.textSecondary, fontSize: TYPOGRAPHY.size.sm }}>
              SKU: {p.sku} · Stock: {qty} · Price: {formatMoney(p.basePrice, currency)}
            </Text>
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: SPACING.lg, gap: SPACING.md },
  heading: { fontSize: TYPOGRAPHY.size.xl, fontWeight: '700' },
  card: { padding: SPACING.lg, borderRadius: RADII.md, borderWidth: 1, gap: SPACING.xs },
  name: { fontSize: TYPOGRAPHY.size.md, fontWeight: '600' },
});
