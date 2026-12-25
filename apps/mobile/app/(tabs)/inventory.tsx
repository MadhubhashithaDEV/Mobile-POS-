import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatMoney, parseMoney, parseQuantity } from '../../../../packages/core/src/money';
import type { Product, ProductTrackingType } from '../../../../packages/core/src/types';
import { SPACING, TYPOGRAPHY } from '../../../../packages/ui/src/tokens';
import { PosButton } from '../../src/components/PosButton';
import {
  EmptyState,
  ErrorSummary,
  FilterChip,
  PosCard,
  PosInput,
  SegmentedControl,
  SheetModal,
  StatusBadge,
} from '../../src/components/PosPrimitives';
import { useApp } from '../../src/context/AppContext';

type InventoryTab = 'products' | 'categories' | 'movements';

const TRACKING_TYPES: readonly ProductTrackingType[] = [
  'standard',
  'batch_expiry',
  'serial',
  'weighted',
  'service',
];

export default function InventoryScreen(): React.ReactElement {
  const { repo, colors, themeMode, tr, bumpVersion } = useApp();
  const snap = repo.getSnapshot();
  const currency = snap.business?.currency ?? 'LKR';
  const defaultWarehouseId = snap.warehouses[0]?.id ?? '';
  const actorId = snap.users[0]?.id ?? '';

  const [tab, setTab] = useState<InventoryTab>('products');
  const [query, setQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');

  // Create Product modal state
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [sku, setSku] = useState('');
  const [productName, setProductName] = useState('');
  const [barcode, setBarcode] = useState('');
  const [costText, setCostText] = useState('');
  const [priceText, setPriceText] = useState('');
  const [productCategoryId, setProductCategoryId] = useState<string>('');
  const [trackingType, setTrackingType] = useState<ProductTrackingType>('standard');
  const [productErrors, setProductErrors] = useState<Record<string, string>>({});

  // Create Category modal state
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [categoryName, setCategoryName] = useState('');
  const [categoryError, setCategoryError] = useState('');

  // Stock Adjustment modal state
  const [adjustTarget, setAdjustTarget] = useState<Product | null>(null);
  const [adjustWarehouseId, setAdjustWarehouseId] = useState<string>(defaultWarehouseId);
  const [adjustDeltaText, setAdjustDeltaText] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustErrors, setAdjustErrors] = useState<Record<string, string>>({});

  const filteredProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return snap.products.filter((p) => {
      if (selectedCategoryId !== 'all' && p.categoryId !== selectedCategoryId) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcodes.some((b) => b.toLowerCase().includes(q))
      );
    });
  }, [snap.products, query, selectedCategoryId]);

  const movements = useMemo(
    () => [...repo.getStockMovements()].reverse().slice(0, 50),
    [snap.stockMovements.length]
  );

  const resetProductForm = (): void => {
    setSku('');
    setProductName('');
    setBarcode('');
    setCostText('');
    setPriceText('');
    setProductCategoryId(snap.categories[0]?.id ?? '');
    setTrackingType('standard');
    setProductErrors({});
  };

  const handleSaveProduct = (): void => {
    const errs: Record<string, string> = {};
    if (!sku.trim()) errs.sku = 'SKU is required.';
    if (!productName.trim()) errs.name = 'Product name is required.';
    let costMinor = 0;
    let priceMinor = 0;
    try {
      costMinor = parseMoney(costText || '0', currency);
      if (costMinor < 0) errs.cost = 'Cost cannot be negative.';
    } catch {
      errs.cost = 'Enter a valid amount (e.g. 250.00).';
    }
    try {
      priceMinor = parseMoney(priceText, currency);
      if (priceMinor < 0) errs.price = 'Price cannot be negative.';
    } catch {
      errs.price = 'Enter a valid selling price (e.g. 350.00).';
    }
    if (Object.keys(errs).length > 0) {
      setProductErrors(errs);
      return;
    }
    try {
      repo.createProduct({
        actorId,
        sku: sku.trim(),
        name: productName.trim(),
        costPrice: costMinor as ReturnType<typeof parseMoney>,
        basePrice: priceMinor as ReturnType<typeof parseMoney>,
        categoryId: productCategoryId || undefined,
        trackingType,
        barcodes: barcode.trim() ? [barcode.trim()] : [],
      });
      setProductModalOpen(false);
      resetProductForm();
      bumpVersion();
    } catch (e) {
      setProductErrors({ form: e instanceof Error ? e.message : tr('common.error') });
    }
  };

  const handleSaveCategory = (): void => {
    if (!categoryName.trim()) {
      setCategoryError('Category name is required.');
      return;
    }
    try {
      repo.createCategory(categoryName.trim());
      setCategoryName('');
      setCategoryError('');
      setCategoryModalOpen(false);
      bumpVersion();
    } catch (e) {
      setCategoryError(e instanceof Error ? e.message : tr('common.error'));
    }
  };

  const openAdjustModal = (product: Product): void => {
    setAdjustTarget(product);
    setAdjustWarehouseId(defaultWarehouseId);
    setAdjustDeltaText('');
    setAdjustReason('');
    setAdjustErrors({});
  };

  const handleSaveAdjustment = (): void => {
    if (!adjustTarget) return;
    const errs: Record<string, string> = {};
    let deltaScaled = 0;
    try {
      deltaScaled = parseQuantity(adjustDeltaText);
      if (deltaScaled === 0) errs.delta = 'Enter a non-zero quantity change.';
    } catch {
      errs.delta = 'Enter a valid number (e.g. 10 or -2.5).';
    }
    if (!adjustReason.trim()) errs.reason = 'Reason is required for audit trail.';
    if (!adjustWarehouseId) errs.warehouse = 'Select a warehouse.';
    if (Object.keys(errs).length > 0) {
      setAdjustErrors(errs);
      return;
    }
    try {
      repo.adjustStock({
        actorId,
        productId: adjustTarget.id,
        warehouseId: adjustWarehouseId,
        quantityDeltaScaled: deltaScaled,
        reason: adjustReason.trim(),
      });
      setAdjustTarget(null);
      bumpVersion();
    } catch (e) {
      setAdjustErrors({ form: e instanceof Error ? e.message : tr('common.error') });
    }
  };

  const getStockBadge = (
    product: Product,
    qtyScaled: number
  ): { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' } => {
    if (product.trackingType === 'service') {
      return { label: tr('inv.serviceItem'), tone: 'neutral' };
    }
    if (qtyScaled <= 0) {
      return { label: tr('inv.outOfStock'), tone: 'danger' };
    }
    if (product.reorderPointScaled > 0 && qtyScaled <= product.reorderPointScaled) {
      return { label: tr('inv.lowStock'), tone: 'warning' };
    }
    return { label: tr('inv.inStock'), tone: 'success' };
  };

  return (
    <SafeAreaView edges={['bottom']} style={[styles.safe, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.maxWidthWrap}>
          <SegmentedControl
            colors={colors}
            value={tab}
            onChange={setTab}
            items={[
              { key: 'products', label: `${tr('inv.tabProducts')} (${snap.products.length})` },
              { key: 'categories', label: `${tr('inv.tabCategories')} (${snap.categories.length})` },
              { key: 'movements', label: tr('inv.tabMovements') },
            ]}
          />

          {tab === 'products' ? (
            <View style={styles.section}>
              <PosInput
                label={tr('inv.tabProducts')}
                value={query}
                onChangeText={setQuery}
                placeholder={tr('inv.searchPlaceholder')}
                colors={colors}
              />

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
              >
                <FilterChip
                  label={tr('inv.allCategories')}
                  selected={selectedCategoryId === 'all'}
                  onPress={() => setSelectedCategoryId('all')}
                  colors={colors}
                />
                {snap.categories.map((cat) => (
                  <FilterChip
                    key={cat.id}
                    label={cat.name}
                    selected={selectedCategoryId === cat.id}
                    onPress={() => setSelectedCategoryId(cat.id)}
                    colors={colors}
                  />
                ))}
              </ScrollView>

              <PosButton
                label={tr('inv.addProduct')}
                onPress={() => {
                  resetProductForm();
                  setProductModalOpen(true);
                }}
                theme={themeMode}
              />

              {filteredProducts.length === 0 ? (
                <EmptyState message={tr('inv.noProducts')} colors={colors} />
              ) : (
                filteredProducts.map((p) => {
                  const qtyScaled = defaultWarehouseId
                    ? repo.getStockBalance(p.id, defaultWarehouseId)
                    : 0;
                  const badge = getStockBadge(p, qtyScaled);
                  return (
                    <PosCard key={p.id} colors={colors} style={styles.productCard}>
                      <View style={styles.cardHeaderRow}>
                        <View style={styles.flex1}>
                          <Text style={[styles.productName, { color: colors.textPrimary }]}>
                            {p.name}
                          </Text>
                          <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                            {tr('inv.sku')}: {p.sku} · {formatMoney(p.basePrice, currency)}
                          </Text>
                        </View>
                        <StatusBadge label={badge.label} tone={badge.tone} colors={colors} />
                      </View>

                      <View style={styles.cardFooterRow}>
                        <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                          {p.trackingType === 'service'
                            ? tr('inv.serviceItem')
                            : `Qty: ${qtyScaled / 1000}`}
                        </Text>
                        {p.trackingType !== 'service' ? (
                          <PosButton
                            label={tr('inv.adjustStock')}
                            variant="secondary"
                            onPress={() => openAdjustModal(p)}
                            theme={themeMode}
                          />
                        ) : null}
                      </View>
                    </PosCard>
                  );
                })
              )}
            </View>
          ) : null}

          {tab === 'categories' ? (
            <View style={styles.section}>
              <PosButton
                label={tr('inv.addCategory')}
                onPress={() => {
                  setCategoryName('');
                  setCategoryError('');
                  setCategoryModalOpen(true);
                }}
                theme={themeMode}
              />
              {snap.categories.length === 0 ? (
                <EmptyState message={tr('inv.noCategories')} colors={colors} />
              ) : (
                snap.categories.map((cat) => {
                  const count = snap.products.filter((p) => p.categoryId === cat.id).length;
                  return (
                    <PosCard key={cat.id} colors={colors}>
                      <View style={styles.cardHeaderRow}>
                        <Text style={[styles.productName, { color: colors.textPrimary }]}>
                          {cat.name}
                        </Text>
                        <StatusBadge label={`${count}`} tone="neutral" colors={colors} />
                      </View>
                    </PosCard>
                  );
                })
              )}
            </View>
          ) : null}

          {tab === 'movements' ? (
            <View style={styles.section}>
              {movements.length === 0 ? (
                <EmptyState message={tr('inv.noMovements')} colors={colors} />
              ) : (
                movements.map((m) => {
                  const prod = snap.products.find((p) => p.id === m.productId);
                  const isPositive = m.quantityScaled >= 0;
                  return (
                    <PosCard key={m.id} colors={colors}>
                      <View style={styles.cardHeaderRow}>
                        <View style={styles.flex1}>
                          <Text style={[styles.productName, { color: colors.textPrimary }]}>
                            {prod?.name ?? m.productId}
                          </Text>
                          <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                            {m.movementType} · {m.createdAt.slice(0, 16).replace('T', ' ')}
                          </Text>
                          {m.notes ? (
                            <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                              {m.notes}
                            </Text>
                          ) : null}
                        </View>
                        <StatusBadge
                          label={`${isPositive ? '+' : ''}${m.quantityScaled / 1000}`}
                          tone={isPositive ? 'success' : 'warning'}
                          colors={colors}
                        />
                      </View>
                    </PosCard>
                  );
                })
              )}
            </View>
          ) : null}
        </View>
      </ScrollView>

      {/* Create Product Sheet */}
      <SheetModal
        visible={productModalOpen}
        title={tr('inv.addProduct')}
        onClose={() => setProductModalOpen(false)}
        colors={colors}
      >
        <ErrorSummary
          title={tr('inv.fixErrors')}
          errors={Object.values(productErrors)}
          colors={colors}
        />
        <PosInput
          label={tr('inv.sku')}
          value={sku}
          onChangeText={setSku}
          placeholder="e.g. RICE-5KG"
          autoCapitalize="characters"
          colors={colors}
          error={productErrors.sku}
        />
        <PosInput
          label={tr('inv.productName')}
          value={productName}
          onChangeText={setProductName}
          placeholder="e.g. Samba Rice 5kg"
          colors={colors}
          error={productErrors.name}
        />
        <PosInput
          label={tr('inv.barcode')}
          value={barcode}
          onChangeText={setBarcode}
          placeholder="EAN-13 / QR"
          keyboardType="number-pad"
          colors={colors}
        />
        <PosInput
          label={tr('inv.costPrice')}
          value={costText}
          onChangeText={setCostText}
          placeholder="0.00"
          keyboardType="decimal-pad"
          colors={colors}
          error={productErrors.cost}
        />
        <PosInput
          label={tr('inv.sellingPrice')}
          value={priceText}
          onChangeText={setPriceText}
          placeholder="0.00"
          keyboardType="decimal-pad"
          colors={colors}
          error={productErrors.price}
        />
        <Text style={[styles.subLabel, { color: colors.textPrimary }]}>
          {tr('inv.trackingType')}
        </Text>
        <View style={styles.wrapRow}>
          {TRACKING_TYPES.map((tt) => (
            <FilterChip
              key={tt}
              label={tt}
              selected={trackingType === tt}
              onPress={() => setTrackingType(tt)}
              colors={colors}
            />
          ))}
        </View>
        {snap.categories.length > 0 ? (
          <>
            <Text style={[styles.subLabel, { color: colors.textPrimary }]}>
              {tr('inv.tabCategories')}
            </Text>
            <View style={styles.wrapRow}>
              {snap.categories.map((cat) => (
                <FilterChip
                  key={cat.id}
                  label={cat.name}
                  selected={productCategoryId === cat.id}
                  onPress={() => setProductCategoryId(cat.id)}
                  colors={colors}
                />
              ))}
            </View>
          </>
        ) : null}
        <PosButton label={tr('common.save')} onPress={handleSaveProduct} theme={themeMode} />
        <PosButton
          label={tr('common.cancel')}
          variant="secondary"
          onPress={() => setProductModalOpen(false)}
          theme={themeMode}
        />
      </SheetModal>

      {/* Create Category Sheet */}
      <SheetModal
        visible={categoryModalOpen}
        title={tr('inv.addCategory')}
        onClose={() => setCategoryModalOpen(false)}
        colors={colors}
      >
        <PosInput
          label={tr('inv.categoryName')}
          value={categoryName}
          onChangeText={setCategoryName}
          placeholder="e.g. Beverages"
          colors={colors}
          error={categoryError}
        />
        <PosButton label={tr('common.save')} onPress={handleSaveCategory} theme={themeMode} />
        <PosButton
          label={tr('common.cancel')}
          variant="secondary"
          onPress={() => setCategoryModalOpen(false)}
          theme={themeMode}
        />
      </SheetModal>

      {/* Stock Adjustment Sheet */}
      <SheetModal
        visible={Boolean(adjustTarget)}
        title={`${tr('inv.adjustStock')}: ${adjustTarget?.name ?? ''}`}
        onClose={() => setAdjustTarget(null)}
        colors={colors}
      >
        <ErrorSummary
          title={tr('inv.fixErrors')}
          errors={Object.values(adjustErrors)}
          colors={colors}
        />
        <Text style={[styles.subLabel, { color: colors.textPrimary }]}>
          {tr('inv.warehouse')}
        </Text>
        <View style={styles.wrapRow}>
          {snap.warehouses.map((wh) => (
            <FilterChip
              key={wh.id}
              label={wh.name}
              selected={adjustWarehouseId === wh.id}
              onPress={() => setAdjustWarehouseId(wh.id)}
              colors={colors}
            />
          ))}
        </View>
        <PosInput
          label={tr('inv.deltaQty')}
          value={adjustDeltaText}
          onChangeText={setAdjustDeltaText}
          placeholder="e.g. 10 or -2"
          keyboardType="numbers-and-punctuation"
          colors={colors}
          error={adjustErrors.delta}
        />
        <PosInput
          label={tr('inv.reason')}
          value={adjustReason}
          onChangeText={setAdjustReason}
          placeholder="e.g. Damaged stock or recount"
          colors={colors}
          error={adjustErrors.reason}
        />
        <PosButton label={tr('common.confirm')} onPress={handleSaveAdjustment} theme={themeMode} />
        <PosButton
          label={tr('common.cancel')}
          variant="secondary"
          onPress={() => setAdjustTarget(null)}
          theme={themeMode}
        />
      </SheetModal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { padding: SPACING.lg, paddingBottom: SPACING.xxxl },
  maxWidthWrap: { width: '100%', maxWidth: 840, alignSelf: 'center', gap: SPACING.md },
  section: { gap: SPACING.md },
  chipRow: { gap: SPACING.sm, paddingVertical: SPACING.xs },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  productCard: { gap: SPACING.sm },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  cardFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  flex1: { flex: 1, gap: SPACING.xs },
  productName: { fontSize: TYPOGRAPHY.size.md, fontWeight: '700' },
  metaText: { fontSize: TYPOGRAPHY.size.sm },
  subLabel: { fontSize: TYPOGRAPHY.size.sm, fontWeight: '600', marginTop: SPACING.xs },
});
