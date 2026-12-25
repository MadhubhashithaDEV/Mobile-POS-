import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { formatMoney, minor } from '../../../../packages/core/src/money';
import { calculateCartPricing } from '../../../../packages/core/src/pricing';
import { RADII, SPACING, TYPOGRAPHY } from '../../../../packages/ui/src/tokens';
import { PosButton } from '../../src/components/PosButton';
import { useApp } from '../../src/context/AppContext';

export default function PosScreen(): React.ReactElement {
  const router = useRouter();
  const { repo, colors, themeMode, tr, bumpVersion } = useApp();
  const snap = repo.getSnapshot();
  const [query, setQuery] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const cart = snap.activeCart;
  const currency = snap.business?.currency ?? 'LKR';

  const filteredProducts = snap.products.filter(
    (p) =>
      p.isActive &&
      (p.name.toLowerCase().includes(query.toLowerCase()) ||
        p.sku.toLowerCase().includes(query.toLowerCase()) ||
        p.barcodes.some((b) => b.includes(query)))
  );

  const pricing = calculateCartPricing(
    cart.map((line) => {
      const product = snap.products.find((p) => p.id === line.productId)!;
      const taxRule = product?.taxId ? snap.taxRules.find((t) => t.id === product.taxId) : undefined;
      return {
        productId: line.productId,
        quantityScaled: line.quantityScaled,
        unitPrice: line.unitPriceOverride ?? product?.basePrice ?? minor(0),
        taxRateBps: taxRule?.rateBps ?? 0,
      };
    }),
    snap.settings?.taxMode ?? 'exclusive'
  );

  const addToCart = (productId: string): void => {
    const existing = cart.find((l) => l.productId === productId);
    const next = existing
      ? cart.map((l) =>
          l.productId === productId ? { ...l, quantityScaled: l.quantityScaled + 1000 } : l
        )
      : [...cart, { productId, quantityScaled: 1000 }];
    repo.setActiveCart(next);
    bumpVersion();
  };

  const completeCashSale = (): void => {
    try {
      const owner = snap.users[0];
      const register = snap.registers[0];
      const warehouse = snap.warehouses[0];
      if (!owner || !register || !warehouse) return;
      const sale = repo.completeSale({
        cashierId: owner.id,
        registerId: register.id,
        warehouseId: warehouse.id,
        lines: cart,
        payments: [
          {
            method: 'cash',
            amount: pricing.grandTotal,
            tenderedAmount: pricing.grandTotal,
            isVerified: true,
          },
        ],
      });
      setStatusMsg(`Completed ${sale.receiptNo}`);
      bumpVersion();
      router.push({ pathname: '/receipt', params: { saleId: sale.id } });
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : tr('common.error'));
    }
  };

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder={tr('pos.searchProducts')}
        placeholderTextColor={colors.textSecondary}
        style={[
          styles.search,
          { backgroundColor: colors.surface, borderColor: colors.border, color: colors.textPrimary },
        ]}
      />
      <PosButton
        label="Scan Barcode"
        variant="secondary"
        onPress={() => router.push('/scanner')}
        theme={themeMode}
      />

      {filteredProducts.map((p) => (
        <View
          key={p.id}
          style={[styles.productRow, { backgroundColor: colors.surface, borderColor: colors.border }]}
        >
          <View style={{ flex: 1 }}>
            <Text style={[styles.productName, { color: colors.textPrimary }]}>{p.name}</Text>
            <Text style={{ color: colors.textSecondary, fontSize: TYPOGRAPHY.size.xs }}>
              {p.sku} · {formatMoney(p.basePrice, currency)}
            </Text>
          </View>
          <PosButton label="+ Add" onPress={() => addToCart(p.id)} theme={themeMode} />
        </View>
      ))}

      <View style={[styles.summary, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.summaryTitle, { color: colors.textPrimary }]}>
          {tr('pos.total')}: {formatMoney(pricing.grandTotal, currency)}
        </Text>
        {cart.length === 0 ? (
          <Text style={{ color: colors.textSecondary }}>{tr('pos.cartEmpty')}</Text>
        ) : (
          <PosButton
            label={`${tr('pos.payNow')} (${tr('pos.cash')})`}
            onPress={completeCashSale}
            theme={themeMode}
          />
        )}
        {statusMsg ? (
          <Text style={{ color: colors.textSecondary, fontSize: TYPOGRAPHY.size.sm }}>{statusMsg}</Text>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: SPACING.lg, gap: SPACING.md },
  search: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: RADII.md,
    paddingHorizontal: SPACING.md,
    fontSize: TYPOGRAPHY.size.md,
  },
  productRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    padding: SPACING.md,
    borderRadius: RADII.md,
    borderWidth: 1,
  },
  productName: { fontSize: TYPOGRAPHY.size.md, fontWeight: '600' },
  summary: { padding: SPACING.lg, borderRadius: RADII.lg, borderWidth: 1, gap: SPACING.md },
  summaryTitle: { fontSize: TYPOGRAPHY.size.xl, fontWeight: '700' },
});
