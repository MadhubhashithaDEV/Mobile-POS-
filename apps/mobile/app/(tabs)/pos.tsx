import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  formatMoney,
  minor,
  parseMoney,
  subMoney,
  sumMoney,
  type MinorUnits,
} from '../../../../packages/core/src/money';
import { resolveUnitPrice } from '../../../../packages/core/src/price-resolution';
import { calculateCartPricing } from '../../../../packages/core/src/pricing';
import type {
  PaymentAllocationInput,
  PaymentMethodType,
  Sale,
} from '../../../../packages/core/src/types';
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

type PosTab = 'checkout' | 'held' | 'history';

const PAYMENT_METHODS: readonly PaymentMethodType[] = [
  'cash',
  'lankaqr',
  'bank_transfer',
  'card',
  'nfc_softpos',
  'external_terminal',
  'customer_credit',
];

export default function PosScreen(): React.ReactElement {
  const router = useRouter();
  const { repo, colors, themeMode, tr, bumpVersion } = useApp();
  const snap = repo.getSnapshot();
  const currency = snap.business?.currency ?? 'LKR';
  const defaultWarehouseId = snap.warehouses[0]?.id ?? '';
  const defaultRegisterId = snap.registers[0]?.id ?? '';
  const actorId = snap.users[0]?.id ?? '';

  const [tab, setTab] = useState<PosTab>('checkout');
  const [query, setQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [selectedPriceListId, setSelectedPriceListId] = useState<string>('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState('');

  // Cart-level discount state
  const [discountModalOpen, setDiscountModalOpen] = useState(false);
  const [discountType, setDiscountType] = useState<'fixed' | 'bps'>('fixed');
  const [discountInput, setDiscountInput] = useState('');
  const [appliedDiscount, setAppliedDiscount] = useState<{
    type: 'fixed' | 'bps';
    value: number;
  } | null>(null);
  const [discountError, setDiscountError] = useState('');

  // Hold order sheet
  const [holdModalOpen, setHoldModalOpen] = useState(false);
  const [holdLabel, setHoldLabel] = useState('');
  const [holdError, setHoldError] = useState('');

  // Split payment sheet
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [allocations, setAllocations] = useState<PaymentAllocationInput[]>([]);
  const [payMethod, setPayMethod] = useState<PaymentMethodType>('cash');
  const [payAmountText, setPayAmountText] = useState('');
  const [payTenderedText, setPayTenderedText] = useState('');
  const [payRefText, setPayRefText] = useState('');
  const [payErrors, setPayErrors] = useState<string[]>([]);

  // Refund sheet
  const [refundSale, setRefundSale] = useState<Sale | null>(null);
  const [refundItemId, setRefundItemId] = useState('');
  const [refundQtyText, setRefundQtyText] = useState('1');
  const [refundReason, setRefundReason] = useState('');
  const [refundRestock, setRefundRestock] = useState(true);
  const [refundErrors, setRefundErrors] = useState<string[]>([]);

  const cart = snap.activeCart;

  const filteredProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return snap.products.filter((p) => {
      if (!p.isActive) return false;
      if (selectedCategoryId !== 'all' && p.categoryId !== selectedCategoryId) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcodes.some((b) => b.toLowerCase().includes(q))
      );
    });
  }, [snap.products, query, selectedCategoryId]);

  const pricing = useMemo(
    () =>
      calculateCartPricing(
        cart.map((line) => {
          const product = snap.products.find((p) => p.id === line.productId);
          const taxRule = product?.taxId
            ? snap.taxRules.find((t) => t.id === product.taxId && t.isActive)
            : undefined;
          const resolved = product
            ? resolveUnitPrice({
                product,
                quantityScaled: line.quantityScaled,
                priceLists: snap.priceLists,
                productPrices: snap.productPrices,
                priceListId: selectedPriceListId || undefined,
                unitPriceOverride: line.unitPriceOverride,
              }).unitPrice
            : minor(0);
          return {
            productId: line.productId,
            quantityScaled: line.quantityScaled,
            unitPrice: resolved,
            discountType: line.discountType,
            discountValue: line.discountValue,
            taxRateBps: taxRule?.rateBps ?? 0,
          };
        }),
        snap.settings?.taxMode ?? 'exclusive',
        appliedDiscount?.type,
        appliedDiscount?.value
      ),
    [
      cart,
      snap.products,
      snap.taxRules,
      snap.priceLists,
      snap.productPrices,
      snap.settings?.taxMode,
      selectedPriceListId,
      appliedDiscount,
    ]
  );

  const methodLabel = (method: PaymentMethodType): string => {
    switch (method) {
      case 'cash':
        return tr('pos.cash');
      case 'lankaqr':
        return tr('pos.lankaqr');
      case 'bank_transfer':
        return tr('pos.bankTransfer');
      case 'card':
        return tr('pos.card');
      case 'nfc_softpos':
        return tr('pos.nfcSoftpos');
      case 'external_terminal':
        return tr('pos.externalTerminal');
      case 'customer_credit':
        return tr('pos.credit');
      default:
        return method;
    }
  };

  const updateCartQty = (productId: string, deltaScaled: number): void => {
    const existing = cart.find((l) => l.productId === productId);
    let next;
    if (!existing && deltaScaled > 0) {
      next = [...cart, { productId, quantityScaled: deltaScaled }];
    } else {
      next = cart
        .map((l) =>
          l.productId === productId
            ? { ...l, quantityScaled: l.quantityScaled + deltaScaled }
            : l
        )
        .filter((l) => l.quantityScaled > 0);
    }
    repo.setActiveCart(next);
    bumpVersion();
  };

  const removeFromCart = (productId: string): void => {
    repo.setActiveCart(cart.filter((l) => l.productId !== productId));
    bumpVersion();
  };

  const applyCartDiscount = (): void => {
    setDiscountError('');
    if (!discountInput.trim()) {
      setAppliedDiscount(null);
      setDiscountModalOpen(false);
      return;
    }
    try {
      if (discountType === 'fixed') {
        const value = parseMoney(discountInput, currency);
        setAppliedDiscount({ type: 'fixed', value });
      } else {
        const pct = Number(discountInput.trim());
        if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
          setDiscountError('Enter a percentage between 0 and 100.');
          return;
        }
        setAppliedDiscount({ type: 'bps', value: Math.round(pct * 100) });
      }
      setDiscountModalOpen(false);
    } catch {
      setDiscountError('Enter a valid amount (e.g. 100.00).');
    }
  };

  const handleHoldOrder = (): void => {
    if (!holdLabel.trim()) {
      setHoldError('Enter a short label for this held order.');
      return;
    }
    repo.holdOrder({
      actorId,
      registerId: defaultRegisterId,
      label: holdLabel.trim(),
      customerId: selectedCustomerId || undefined,
      lines: cart,
    });
    repo.setActiveCart([]);
    setHoldLabel('');
    setHoldError('');
    setHoldModalOpen(false);
    setAppliedDiscount(null);
    bumpVersion();
  };

  const handleResumeHeld = (heldOrderId: string): void => {
    const order = repo.resumeHeldOrder(heldOrderId);
    repo.setActiveCart(order.lines);
    if (order.customerId) setSelectedCustomerId(order.customerId);
    setTab('checkout');
    bumpVersion();
  };

  const allocatedTotal = sumMoney(allocations.map((a) => a.amount));
  const remainingDue: MinorUnits =
    pricing.grandTotal > allocatedTotal
      ? subMoney(pricing.grandTotal, allocatedTotal)
      : minor(0);

  const openPaymentSheet = (): void => {
    setAllocations([]);
    setPayMethod('cash');
    setPayAmountText((pricing.grandTotal / 100).toFixed(2));
    setPayTenderedText((pricing.grandTotal / 100).toFixed(2));
    setPayRefText('');
    setPayErrors([]);
    setPayModalOpen(true);
  };

  const handleAddAllocation = (): void => {
    setPayErrors([]);
    let amount: MinorUnits;
    try {
      amount = parseMoney(payAmountText, currency);
      if (amount <= 0) {
        setPayErrors(['Payment amount must be greater than zero.']);
        return;
      }
    } catch {
      setPayErrors(['Enter a valid payment amount (e.g. 500.00).']);
      return;
    }

    let tendered: MinorUnits | undefined;
    if (payMethod === 'cash') {
      try {
        tendered = parseMoney(payTenderedText || payAmountText, currency);
        if (tendered < amount) {
          setPayErrors(['Cash tendered cannot be less than the payment amount.']);
          return;
        }
      } catch {
        setPayErrors(['Enter a valid cash tendered amount.']);
        return;
      }
    }

    // Plan.md §1 safety rule: unverified digital payments are strictly added as isVerified: false
    const isVerified = payMethod === 'cash';
    const next: PaymentAllocationInput[] = [
      ...allocations,
      {
        method: payMethod,
        amount,
        tenderedAmount: tendered,
        reference: payRefText.trim() || undefined,
        isVerified,
      },
    ];
    setAllocations(next);
    const nextSum = sumMoney(next.map((a) => a.amount));
    const nextRemaining =
      pricing.grandTotal > nextSum ? subMoney(pricing.grandTotal, nextSum) : minor(0);
    setPayAmountText((nextRemaining / 100).toFixed(2));
    setPayTenderedText((nextRemaining / 100).toFixed(2));
    setPayRefText('');
  };

  const handleCompleteSale = (): void => {
    setPayErrors([]);
    if (allocations.length === 0) {
      setPayErrors(['Add at least one payment method before completing the sale.']);
      return;
    }
    if (allocatedTotal !== pricing.grandTotal) {
      setPayErrors([
        `Payment total (${formatMoney(allocatedTotal, currency)}) must equal grand total (${formatMoney(pricing.grandTotal, currency)}).`,
      ]);
      return;
    }
    try {
      const sale = repo.completeSale({
        cashierId: actorId,
        registerId: defaultRegisterId,
        warehouseId: defaultWarehouseId,
        customerId: selectedCustomerId || undefined,
        priceListId: selectedPriceListId || undefined,
        lines: cart,
        payments: allocations,
        cartDiscountType: appliedDiscount?.type,
        cartDiscountValue: appliedDiscount?.value,
      });
      setPayModalOpen(false);
      setAppliedDiscount(null);
      setAllocations([]);
      setStatusMessage(`${sale.receiptNo} (${sale.status})`);
      bumpVersion();
      router.push({ pathname: '/receipt', params: { saleId: sale.id } });
    } catch (e) {
      setPayErrors([e instanceof Error ? e.message : tr('common.error')]);
    }
  };

  const openRefundSheet = (sale: Sale): void => {
    setRefundSale(sale);
    setRefundItemId(sale.items[0]?.id ?? '');
    setRefundQtyText('1');
    setRefundReason('');
    setRefundRestock(true);
    setRefundErrors([]);
  };

  const handleProcessRefund = (): void => {
    if (!refundSale) return;
    const errs: string[] = [];
    const qtyNum = Number(refundQtyText.trim());
    if (!refundItemId) errs.push('Select an item to refund.');
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) errs.push('Enter a positive refund quantity.');
    if (!refundReason.trim()) errs.push('Enter a reason for the refund.');
    if (errs.length > 0) {
      setRefundErrors(errs);
      return;
    }
    try {
      repo.processRefund({
        actorId,
        saleId: refundSale.id,
        warehouseId: defaultWarehouseId,
        reason: refundReason.trim(),
        refundMethod: 'cash',
        items: [
          {
            saleItemId: refundItemId,
            quantityScaled: Math.round(qtyNum * 1000),
            restock: refundRestock,
          },
        ],
      });
      setRefundSale(null);
      bumpVersion();
    } catch (e) {
      setRefundErrors([e instanceof Error ? e.message : tr('common.error')]);
    }
  };

  const salesHistory = useMemo(() => [...snap.sales].reverse(), [snap.sales]);
  const unverifiedWarningVisible =
    payMethod === 'lankaqr' || payMethod === 'bank_transfer';

  return (
    <SafeAreaView edges={['bottom']} style={[styles.safe, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.maxWidthWrap}>
          <SegmentedControl
            colors={colors}
            value={tab}
            onChange={setTab}
            items={[
              { key: 'checkout', label: tr('pos.tabCheckout') },
              { key: 'held', label: `${tr('pos.tabHeld')} (${snap.heldOrders.length})` },
              { key: 'history', label: `${tr('pos.tabHistory')} (${snap.sales.length})` },
            ]}
          />

          {tab === 'checkout' ? (
            <View style={styles.section}>
              <PosInput
                label={tr('pos.searchProducts')}
                value={query}
                onChangeText={setQuery}
                placeholder={tr('pos.searchProducts')}
                colors={colors}
              />
              <PosButton
                label={tr('pos.scanBarcode')}
                variant="secondary"
                onPress={() => router.push('/scanner')}
                theme={themeMode}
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

              {snap.priceLists.length > 0 ? (
                <View style={styles.wrapRow}>
                  <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                    {tr('pos.priceList')}:
                  </Text>
                  <FilterChip
                    label="Default"
                    selected={!selectedPriceListId}
                    onPress={() => setSelectedPriceListId('')}
                    colors={colors}
                  />
                  {snap.priceLists.map((pl) => (
                    <FilterChip
                      key={pl.id}
                      label={pl.name}
                      selected={selectedPriceListId === pl.id}
                      onPress={() => setSelectedPriceListId(pl.id)}
                      colors={colors}
                    />
                  ))}
                </View>
              ) : null}

              {filteredProducts.map((p) => {
                const qtyScaled = defaultWarehouseId
                  ? repo.getStockBalance(p.id, defaultWarehouseId)
                  : 0;
                const price = resolveUnitPrice({
                  product: p,
                  quantityScaled: 1000,
                  priceLists: snap.priceLists,
                  productPrices: snap.productPrices,
                  priceListId: selectedPriceListId || undefined,
                }).unitPrice;
                const stockTone =
                  p.trackingType === 'service'
                    ? 'neutral'
                    : qtyScaled <= 0
                      ? 'danger'
                      : p.reorderPointScaled > 0 && qtyScaled <= p.reorderPointScaled
                        ? 'warning'
                        : 'success';
                const stockLabel =
                  p.trackingType === 'service'
                    ? tr('inv.serviceItem')
                    : qtyScaled <= 0
                      ? tr('inv.outOfStock')
                      : `${qtyScaled / 1000}`;

                return (
                  <PosCard key={p.id} colors={colors}>
                    <View style={styles.rowBetween}>
                      <View style={styles.flex1}>
                        <Text style={[styles.productName, { color: colors.textPrimary }]}>
                          {p.name}
                        </Text>
                        <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                          {p.sku} · {formatMoney(price, currency)}
                        </Text>
                      </View>
                      <StatusBadge label={stockLabel} tone={stockTone} colors={colors} />
                      <PosButton
                        label={tr('pos.addItem')}
                        onPress={() => updateCartQty(p.id, 1000)}
                        theme={themeMode}
                      />
                    </View>
                  </PosCard>
                );
              })}

              {/* Cart summary */}
              <PosCard colors={colors} style={styles.cartCard}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
                    {tr('pos.cartLabel')} ({cart.length})
                  </Text>
                  {cart.length > 0 ? (
                    <PosButton
                      label={tr('pos.clearCart')}
                      variant="secondary"
                      onPress={() => {
                        repo.setActiveCart([]);
                        setAppliedDiscount(null);
                        bumpVersion();
                      }}
                      theme={themeMode}
                    />
                  ) : null}
                </View>

                {snap.customers.length > 0 ? (
                  <View style={styles.wrapRow}>
                    <FilterChip
                      label={tr('pos.walkIn')}
                      selected={!selectedCustomerId}
                      onPress={() => setSelectedCustomerId('')}
                      colors={colors}
                    />
                    {snap.customers.map((c) => (
                      <FilterChip
                        key={c.id}
                        label={c.name}
                        selected={selectedCustomerId === c.id}
                        onPress={() => setSelectedCustomerId(c.id)}
                        colors={colors}
                      />
                    ))}
                  </View>
                ) : null}

                {cart.length === 0 ? (
                  <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                    {tr('pos.cartEmpty')}
                  </Text>
                ) : (
                  <>
                    {cart.map((line) => {
                      const prod = snap.products.find((p) => p.id === line.productId);
                      const computed = pricing.lines.find((l) => l.productId === line.productId);
                      return (
                        <View
                          key={line.productId}
                          style={[styles.cartLine, { borderBottomColor: colors.border }]}
                        >
                          <View style={styles.flex1}>
                            <Text style={[styles.productName, { color: colors.textPrimary }]}>
                              {prod?.name ?? line.productId}
                            </Text>
                            <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                              {line.quantityScaled / 1000} ·{' '}
                              {formatMoney(computed?.lineTotal ?? minor(0), currency)}
                            </Text>
                          </View>
                          <PosButton
                            label="-"
                            variant="secondary"
                            onPress={() => updateCartQty(line.productId, -1000)}
                            theme={themeMode}
                          />
                          <PosButton
                            label="+"
                            variant="secondary"
                            onPress={() => updateCartQty(line.productId, 1000)}
                            theme={themeMode}
                          />
                          <PosButton
                            label={tr('pos.removeItem')}
                            variant="danger"
                            onPress={() => removeFromCart(line.productId)}
                            theme={themeMode}
                          />
                        </View>
                      );
                    })}

                    <View style={styles.totalsBox}>
                      <View style={styles.rowBetween}>
                        <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                          {tr('pos.subtotal')}
                        </Text>
                        <Text style={[styles.metaText, { color: colors.textPrimary }]}>
                          {formatMoney(pricing.subtotal, currency)}
                        </Text>
                      </View>
                      <View style={styles.rowBetween}>
                        <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                          {tr('pos.discount')}
                        </Text>
                        <Text style={[styles.metaText, { color: colors.textPrimary }]}>
                          -{formatMoney(pricing.discountTotal, currency)}
                        </Text>
                      </View>
                      <View style={styles.rowBetween}>
                        <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                          {tr('pos.tax')}
                        </Text>
                        <Text style={[styles.metaText, { color: colors.textPrimary }]}>
                          {formatMoney(pricing.taxTotal, currency)}
                        </Text>
                      </View>
                      <View style={styles.rowBetween}>
                        <Text style={[styles.totalLabel, { color: colors.textPrimary }]}>
                          {tr('pos.total')}
                        </Text>
                        <Text style={[styles.totalValue, { color: colors.primary }]}>
                          {formatMoney(pricing.grandTotal, currency)}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.wrapRow}>
                      <PosButton
                        label={tr('pos.addDiscount')}
                        variant="secondary"
                        onPress={() => {
                          setDiscountError('');
                          setDiscountModalOpen(true);
                        }}
                        theme={themeMode}
                      />
                      <PosButton
                        label={tr('pos.holdOrder')}
                        variant="secondary"
                        onPress={() => {
                          setHoldError('');
                          setHoldModalOpen(true);
                        }}
                        theme={themeMode}
                      />
                    </View>
                    <PosButton
                      label={tr('pos.payNow')}
                      onPress={openPaymentSheet}
                      theme={themeMode}
                    />
                  </>
                )}

                {statusMessage ? (
                  <Text style={[styles.metaText, { color: colors.success }]}>{statusMessage}</Text>
                ) : null}
              </PosCard>
            </View>
          ) : null}

          {tab === 'held' ? (
            <View style={styles.section}>
              {snap.heldOrders.length === 0 ? (
                <EmptyState message={tr('pos.noHeldOrders')} colors={colors} />
              ) : (
                snap.heldOrders.map((h) => (
                  <PosCard key={h.id} colors={colors}>
                    <View style={styles.rowBetween}>
                      <View style={styles.flex1}>
                        <Text style={[styles.productName, { color: colors.textPrimary }]}>
                          {h.label}
                        </Text>
                        <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                          {h.lines.length} items · {h.createdAt.slice(0, 16).replace('T', ' ')}
                        </Text>
                      </View>
                      <PosButton
                        label={tr('pos.resumeOrder')}
                        onPress={() => handleResumeHeld(h.id)}
                        theme={themeMode}
                      />
                    </View>
                  </PosCard>
                ))
              )}
            </View>
          ) : null}

          {tab === 'history' ? (
            <View style={styles.section}>
              {salesHistory.length === 0 ? (
                <EmptyState message={tr('pos.noSalesYet')} colors={colors} />
              ) : (
                salesHistory.map((s) => {
                  const tone =
                    s.status === 'completed'
                      ? 'success'
                      : s.status === 'pending_payment' || s.status === 'partially_paid'
                        ? 'warning'
                        : 'danger';
                  return (
                    <PosCard key={s.id} colors={colors}>
                      <View style={styles.rowBetween}>
                        <View style={styles.flex1}>
                          <Text style={[styles.productName, { color: colors.textPrimary }]}>
                            {s.receiptNo}
                          </Text>
                          <Text style={[styles.metaText, { color: colors.textSecondary }]}>
                            {formatMoney(s.grandTotal, s.currency)} ·{' '}
                            {s.createdAt.slice(0, 16).replace('T', ' ')}
                          </Text>
                        </View>
                        <StatusBadge label={s.status} tone={tone} colors={colors} />
                      </View>
                      <View style={styles.wrapRow}>
                        <PosButton
                          label={tr('pos.viewReceipt')}
                          variant="secondary"
                          onPress={() => router.push({ pathname: '/receipt', params: { saleId: s.id } })}
                          theme={themeMode}
                        />
                        {s.status !== 'refunded' ? (
                          <PosButton
                            label={tr('pos.refund')}
                            variant="danger"
                            onPress={() => openRefundSheet(s)}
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
        </View>
      </ScrollView>

      {/* Discount Sheet */}
      <SheetModal
        visible={discountModalOpen}
        title={tr('pos.addDiscount')}
        onClose={() => setDiscountModalOpen(false)}
        colors={colors}
      >
        <SegmentedControl
          colors={colors}
          value={discountType}
          onChange={setDiscountType}
          items={[
            { key: 'fixed', label: tr('pos.discountFixed') },
            { key: 'bps', label: tr('pos.discountPercent') },
          ]}
        />
        <PosInput
          label={discountType === 'fixed' ? tr('pos.discountFixed') : tr('pos.discountPercent')}
          value={discountInput}
          onChangeText={setDiscountInput}
          placeholder="0"
          keyboardType="decimal-pad"
          colors={colors}
          error={discountError}
        />
        <PosButton label={tr('common.confirm')} onPress={applyCartDiscount} theme={themeMode} />
        <PosButton
          label={tr('common.cancel')}
          variant="secondary"
          onPress={() => setDiscountModalOpen(false)}
          theme={themeMode}
        />
      </SheetModal>

      {/* Hold Order Sheet */}
      <SheetModal
        visible={holdModalOpen}
        title={tr('pos.holdOrder')}
        onClose={() => setHoldModalOpen(false)}
        colors={colors}
      >
        <PosInput
          label={tr('pos.holdLabel')}
          value={holdLabel}
          onChangeText={setHoldLabel}
          placeholder="e.g. Table 4 / Customer A"
          colors={colors}
          error={holdError}
        />
        <PosButton label={tr('common.save')} onPress={handleHoldOrder} theme={themeMode} />
      </SheetModal>

      {/* Payment & Split-Payment Sheet */}
      <SheetModal
        visible={payModalOpen}
        title={`${tr('pos.payNow')} · ${formatMoney(pricing.grandTotal, currency)}`}
        onClose={() => setPayModalOpen(false)}
        colors={colors}
      >
        <ErrorSummary title={tr('inv.fixErrors')} errors={payErrors} colors={colors} />

        <View
          style={[
            styles.balanceBanner,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.metaText, { color: colors.textSecondary }]}>
            {tr('pos.remainingDue')}
          </Text>
          <Text style={[styles.totalValue, { color: remainingDue === 0 ? colors.success : colors.warning }]}>
            {formatMoney(remainingDue, currency)}
          </Text>
        </View>

        <Text style={[styles.subLabel, { color: colors.textPrimary }]}>
          {tr('pos.paymentMethod')}
        </Text>
        <View style={styles.wrapRow}>
          {PAYMENT_METHODS.map((m) => (
            <FilterChip
              key={m}
              label={methodLabel(m)}
              selected={payMethod === m}
              onPress={() => setPayMethod(m)}
              colors={colors}
            />
          ))}
        </View>

        {unverifiedWarningVisible ? (
          <View
            accessibilityRole="alert"
            style={[styles.warningBox, { backgroundColor: colors.offlineBadgeBg }]}
          >
            <Text style={[styles.warningText, { color: colors.offlineBadgeText }]}>
              {tr('pos.unverifiedWarning')}
            </Text>
          </View>
        ) : null}

        <PosInput
          label={tr('pos.paymentAmount')}
          value={payAmountText}
          onChangeText={setPayAmountText}
          keyboardType="decimal-pad"
          colors={colors}
        />
        {payMethod === 'cash' ? (
          <PosInput
            label={tr('pos.tendered')}
            value={payTenderedText}
            onChangeText={setPayTenderedText}
            keyboardType="decimal-pad"
            colors={colors}
          />
        ) : (
          <PosInput
            label={tr('pos.paymentReference')}
            value={payRefText}
            onChangeText={setPayRefText}
            placeholder="Provider / Slip reference"
            colors={colors}
          />
        )}

        <PosButton
          label={tr('pos.addPayment')}
          variant="secondary"
          onPress={handleAddAllocation}
          theme={themeMode}
        />

        {allocations.map((alloc, idx) => (
          <PosCard key={idx} colors={colors}>
            <View style={styles.rowBetween}>
              <Text style={[styles.productName, { color: colors.textPrimary }]}>
                {methodLabel(alloc.method)} · {formatMoney(alloc.amount, currency)}
              </Text>
              <StatusBadge
                label={alloc.isVerified ? 'VERIFIED' : tr('pos.pendingVerification')}
                tone={alloc.isVerified ? 'success' : 'warning'}
                colors={colors}
              />
            </View>
          </PosCard>
        ))}

        <PosButton
          label={tr('common.confirm')}
          onPress={handleCompleteSale}
          disabled={remainingDue !== 0 || allocations.length === 0}
          theme={themeMode}
        />
      </SheetModal>

      {/* Refund Sheet */}
      <SheetModal
        visible={Boolean(refundSale)}
        title={`${tr('pos.refund')}: ${refundSale?.receiptNo ?? ''}`}
        onClose={() => setRefundSale(null)}
        colors={colors}
      >
        <ErrorSummary title={tr('inv.fixErrors')} errors={refundErrors} colors={colors} />
        {refundSale?.items.map((item) => (
          <FilterChip
            key={item.id}
            label={`${item.nameSnapshot} (${item.quantityScaled / 1000})`}
            selected={refundItemId === item.id}
            onPress={() => setRefundItemId(item.id)}
            colors={colors}
          />
        ))}
        <PosInput
          label="Quantity"
          value={refundQtyText}
          onChangeText={setRefundQtyText}
          keyboardType="decimal-pad"
          colors={colors}
        />
        <PosInput
          label={tr('pos.refundReason')}
          value={refundReason}
          onChangeText={setRefundReason}
          placeholder="Damaged / returned item"
          colors={colors}
        />
        <FilterChip
          label={tr('pos.restockItem')}
          selected={refundRestock}
          onPress={() => setRefundRestock((v) => !v)}
          colors={colors}
        />
        <PosButton
          label={tr('common.confirm')}
          variant="danger"
          onPress={handleProcessRefund}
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
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SPACING.sm },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  flex1: { flex: 1, gap: SPACING.xs },
  productName: { fontSize: TYPOGRAPHY.size.md, fontWeight: '700' },
  metaText: { fontSize: TYPOGRAPHY.size.sm },
  sectionTitle: { fontSize: TYPOGRAPHY.size.lg, fontWeight: '700' },
  subLabel: { fontSize: TYPOGRAPHY.size.sm, fontWeight: '600' },
  cartCard: { gap: SPACING.md },
  cartLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingBottom: SPACING.sm,
    borderBottomWidth: 1,
  },
  totalsBox: { gap: SPACING.xs, paddingTop: SPACING.xs },
  totalLabel: { fontSize: TYPOGRAPHY.size.lg, fontWeight: '700' },
  totalValue: { fontSize: TYPOGRAPHY.size.xxl, fontWeight: '700' },
  balanceBanner: {
    padding: SPACING.md,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    gap: SPACING.xs,
  },
  warningBox: { padding: SPACING.md, borderRadius: 10 },
  warningText: { fontSize: TYPOGRAPHY.size.xs, fontWeight: '600' },
});
