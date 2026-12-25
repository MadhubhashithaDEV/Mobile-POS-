import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  formatMoney,
  parseMoney,
  parseQuantity,
  subMoney,
} from '../../../packages/core/src/money';
import type { PurchaseOrder, Supplier } from '../../../packages/core/src/types';
import { SPACING, TYPOGRAPHY } from '../../../packages/ui/src/tokens';
import { PosButton } from '../src/components/PosButton';
import {
  EmptyState,
  ErrorSummary,
  FilterChip,
  PosCard,
  PosInput,
  SegmentedControl,
  SheetModal,
  StatusBadge,
} from '../src/components/PosPrimitives';
import { useApp } from '../src/context/AppContext';

type PurchasingTab = 'suppliers' | 'orders' | 'invoices';

export default function PurchasingScreen(): React.ReactElement {
  const { repo, colors, themeMode, tr, bumpVersion } = useApp();
  const snap = repo.getSnapshot();
  const currency = snap.business?.currency ?? 'LKR';
  const defaultWarehouseId = snap.warehouses[0]?.id ?? '';
  const actorId = snap.users[0]?.id ?? '';

  const [tab, setTab] = useState<PurchasingTab>('suppliers');

  // Add Supplier sheet
  const [supplierModalOpen, setSupplierModalOpen] = useState(false);
  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supTerms, setSupTerms] = useState('30');
  const [supErrors, setSupErrors] = useState<string[]>([]);

  // New PO sheet
  const [poModalOpen, setPoModalOpen] = useState(false);
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poProductId, setPoProductId] = useState('');
  const [poQtyText, setPoQtyText] = useState('10');
  const [poCostText, setPoCostText] = useState('');
  const [poErrors, setPoErrors] = useState<string[]>([]);

  // Receive GRN sheet
  const [receivePo, setReceivePo] = useState<PurchaseOrder | null>(null);
  const [grnQtyText, setGrnQtyText] = useState('');
  const [grnBatchText, setGrnBatchText] = useState('');
  const [grnErrors, setGrnErrors] = useState<string[]>([]);

  // Pay Supplier sheet
  const [paySupplier, setPaySupplier] = useState<Supplier | null>(null);
  const [payAmountText, setPayAmountText] = useState('');
  const [payMethod, setPayMethod] = useState<'cash' | 'bank_transfer'>('cash');
  const [payRef, setPayRef] = useState('');
  const [payErrors, setPayErrors] = useState<string[]>([]);

  // Supplier Return / Debit Note sheet
  const [returnSupplier, setReturnSupplier] = useState<Supplier | null>(null);
  const [retProductId, setRetProductId] = useState('');
  const [retQtyText, setRetQtyText] = useState('1');
  const [retBatchText, setRetBatchText] = useState('');
  const [retReason, setRetReason] = useState('');
  const [retMode, setRetMode] = useState<'ap_debit_note' | 'cash_refund'>('ap_debit_note');
  const [retErrors, setRetErrors] = useState<string[]>([]);

  const orders = useMemo(() => [...snap.purchaseOrders].reverse(), [snap.purchaseOrders]);
  const invoices = useMemo(() => [...snap.supplierInvoices].reverse(), [snap.supplierInvoices]);

  const handleCreateSupplier = (): void => {
    const errs: string[] = [];
    if (!supName.trim()) errs.push('Supplier name is required.');
    const terms = Number(supTerms.trim() || '0');
    if (!Number.isInteger(terms) || terms < 0) errs.push('Payment terms must be a non-negative integer.');
    if (errs.length > 0) {
      setSupErrors(errs);
      return;
    }
    try {
      repo.createSupplier({
        name: supName.trim(),
        phone: supPhone.trim() || undefined,
        paymentTermsDays: terms,
      });
      setSupName('');
      setSupPhone('');
      setSupTerms('30');
      setSupErrors([]);
      setSupplierModalOpen(false);
      bumpVersion();
    } catch (e) {
      setSupErrors([e instanceof Error ? e.message : tr('common.error')]);
    }
  };

  const handleCreatePo = (): void => {
    const errs: string[] = [];
    if (!poSupplierId) errs.push('Select a supplier.');
    if (!poProductId) errs.push('Select a product.');
    let qtyScaled = 0;
    let unitCost = parseMoney('0', currency);
    try {
      qtyScaled = parseQuantity(poQtyText);
      if (qtyScaled <= 0) errs.push('Quantity must be greater than zero.');
    } catch {
      errs.push('Enter a valid quantity.');
    }
    try {
      unitCost = parseMoney(poCostText, currency);
    } catch {
      errs.push('Enter a valid unit cost (e.g. 450.00).');
    }
    if (errs.length > 0) {
      setPoErrors(errs);
      return;
    }
    try {
      repo.createPurchaseOrder({
        actorId,
        supplierId: poSupplierId,
        lines: [{ productId: poProductId, orderedQtyScaled: qtyScaled, unitCost }],
      });
      setPoErrors([]);
      setPoModalOpen(false);
      bumpVersion();
    } catch (e) {
      setPoErrors([e instanceof Error ? e.message : tr('common.error')]);
    }
  };

  const handleReceivePo = (): void => {
    if (!receivePo || !receivePo.lines[0]) return;
    const line = receivePo.lines[0];
    const errs: string[] = [];
    let qtyScaled = 0;
    try {
      qtyScaled = parseQuantity(grnQtyText);
      if (qtyScaled <= 0) errs.push('Quantity must be greater than zero.');
    } catch {
      errs.push('Enter a valid received quantity.');
    }
    if (errs.length > 0) {
      setGrnErrors(errs);
      return;
    }
    try {
      repo.receiveGoods({
        actorId,
        supplierId: receivePo.supplierId,
        warehouseId: defaultWarehouseId,
        purchaseOrderId: receivePo.id,
        lines: [
          {
            productId: line.productId,
            quantityScaled: qtyScaled,
            unitCost: line.unitCost,
            batchNo: grnBatchText.trim() || undefined,
          },
        ],
      });
      setReceivePo(null);
      setGrnErrors([]);
      bumpVersion();
    } catch (e) {
      setGrnErrors([e instanceof Error ? e.message : tr('common.error')]);
    }
  };

  const handlePaySupplier = (): void => {
    if (!paySupplier) return;
    try {
      const amount = parseMoney(payAmountText, currency);
      repo.recordSupplierPayment({
        actorId,
        supplierId: paySupplier.id,
        amount,
        paymentMethod: payMethod,
        reference: payRef.trim() || undefined,
      });
      setPaySupplier(null);
      setPayErrors([]);
      bumpVersion();
    } catch (e) {
      setPayErrors([e instanceof Error ? e.message : tr('common.error')]);
    }
  };

  const handleSupplierReturn = (): void => {
    if (!returnSupplier) return;
    const errs: string[] = [];
    if (!retProductId) errs.push('Select a product.');
    if (!retReason.trim()) errs.push('Enter a return reason.');
    let qtyScaled = 0;
    try {
      qtyScaled = parseQuantity(retQtyText);
      if (qtyScaled <= 0) errs.push('Quantity must be positive.');
    } catch {
      errs.push('Enter a valid quantity.');
    }
    if (errs.length > 0) {
      setRetErrors(errs);
      return;
    }
    try {
      repo.createSupplierReturn({
        actorId,
        supplierId: returnSupplier.id,
        warehouseId: defaultWarehouseId,
        reason: retReason.trim(),
        settlementMode: retMode,
        lines: [
          {
            productId: retProductId,
            quantityScaled: qtyScaled,
            batchNo: retBatchText.trim() || undefined,
          },
        ],
      });
      setReturnSupplier(null);
      setRetErrors([]);
      bumpVersion();
    } catch (e) {
      setRetErrors([e instanceof Error ? e.message : tr('common.error')]);
    }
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
              { key: 'suppliers', label: `${tr('po.tabSuppliers')} (${snap.suppliers.length})` },
              { key: 'orders', label: `${tr('po.tabOrders')} (${orders.length})` },
              { key: 'invoices', label: `${tr('po.tabInvoices')} (${invoices.length})` },
            ]}
          />

          {tab === 'suppliers' ? (
            <View style={styles.section}>
              <PosButton
                label={tr('po.addSupplier')}
                onPress={() => {
                  setSupErrors([]);
                  setSupplierModalOpen(true);
                }}
                theme={themeMode}
              />
              {snap.suppliers.length === 0 ? (
                <EmptyState message={tr('po.noSuppliers')} colors={colors} />
              ) : (
                snap.suppliers.map((sup) => {
                  const balance = repo.getSupplierBalance(sup.id);
                  return (
                    <PosCard key={sup.id} colors={colors}>
                      <View style={styles.rowBetween}>
                        <View style={styles.flex1}>
                          <Text style={[styles.title, { color: colors.textPrimary }]}>{sup.name}</Text>
                          <Text style={[styles.meta, { color: colors.textSecondary }]}>
                            {sup.phone ? `${sup.phone} · ` : ''}Terms: {sup.paymentTermsDays}d
                          </Text>
                        </View>
                        <StatusBadge
                          label={formatMoney(balance, currency)}
                          tone={balance > 0 ? 'warning' : 'success'}
                          colors={colors}
                        />
                      </View>
                      <View style={styles.wrapRow}>
                        {balance > 0 ? (
                          <PosButton
                            label={tr('po.paySupplier')}
                            variant="secondary"
                            onPress={() => {
                              setPaySupplier(sup);
                              setPayAmountText((balance / 100).toFixed(2));
                              setPayRef('');
                              setPayErrors([]);
                            }}
                            theme={themeMode}
                          />
                        ) : null}
                        <PosButton
                          label={tr('po.returnGoods')}
                          variant="danger"
                          onPress={() => {
                            setReturnSupplier(sup);
                            setRetProductId(snap.products[0]?.id ?? '');
                            setRetQtyText('1');
                            setRetBatchText('');
                            setRetReason('');
                            setRetErrors([]);
                          }}
                          theme={themeMode}
                        />
                      </View>
                    </PosCard>
                  );
                })
              )}
            </View>
          ) : null}

          {tab === 'orders' ? (
            <View style={styles.section}>
              <PosButton
                label={tr('po.newOrder')}
                onPress={() => {
                  setPoSupplierId(snap.suppliers[0]?.id ?? '');
                  setPoProductId(snap.products[0]?.id ?? '');
                  setPoCostText(((snap.products[0]?.costPrice ?? 0) / 100).toFixed(2));
                  setPoErrors([]);
                  setPoModalOpen(true);
                }}
                disabled={snap.suppliers.length === 0 || snap.products.length === 0}
                theme={themeMode}
              />
              {orders.length === 0 ? (
                <EmptyState message={tr('po.noOrders')} colors={colors} />
              ) : (
                orders.map((po) => {
                  const sup = snap.suppliers.find((s) => s.id === po.supplierId);
                  const tone =
                    po.status === 'received'
                      ? 'success'
                      : po.status === 'cancelled'
                        ? 'danger'
                        : po.status === 'approved' || po.status === 'partially_received'
                          ? 'warning'
                          : 'neutral';
                  return (
                    <PosCard key={po.id} colors={colors}>
                      <View style={styles.rowBetween}>
                        <View style={styles.flex1}>
                          <Text style={[styles.title, { color: colors.textPrimary }]}>{po.orderNo}</Text>
                          <Text style={[styles.meta, { color: colors.textSecondary }]}>
                            {sup?.name ?? 'Supplier'} · {formatMoney(po.totalAmount, currency)}
                          </Text>
                        </View>
                        <StatusBadge label={po.status} tone={tone} colors={colors} />
                      </View>
                      <View style={styles.wrapRow}>
                        {po.status === 'draft' ? (
                          <PosButton
                            label={tr('po.approve')}
                            onPress={() => {
                              repo.approvePurchaseOrder(actorId, po.id);
                              bumpVersion();
                            }}
                            theme={themeMode}
                          />
                        ) : null}
                        {po.status === 'approved' || po.status === 'partially_received' ? (
                          <PosButton
                            label={tr('po.receiveGrn')}
                            variant="secondary"
                            onPress={() => {
                              const firstLine = po.lines[0];
                              const rem = firstLine
                                ? (firstLine.orderedQtyScaled - firstLine.receivedQtyScaled) / 1000
                                : 1;
                              setReceivePo(po);
                              setGrnQtyText(String(rem));
                              setGrnBatchText('');
                              setGrnErrors([]);
                            }}
                            theme={themeMode}
                          />
                        ) : null}
                        {po.status === 'draft' || po.status === 'approved' ? (
                          <PosButton
                            label={tr('common.cancel')}
                            variant="danger"
                            onPress={() => {
                              repo.cancelPurchaseOrder(actorId, po.id);
                              bumpVersion();
                            }}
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

          {tab === 'invoices' ? (
            <View style={styles.section}>
              {invoices.length === 0 ? (
                <EmptyState message={tr('po.noInvoices')} colors={colors} />
              ) : (
                invoices.map((inv) => {
                  const sup = snap.suppliers.find((s) => s.id === inv.supplierId);
                  const openAmt = subMoney(inv.totalAmount, inv.paidAmount);
                  const tone =
                    inv.status === 'paid'
                      ? 'success'
                      : inv.status === 'partially_paid'
                        ? 'warning'
                        : inv.status === 'cancelled'
                          ? 'danger'
                          : 'neutral';
                  return (
                    <PosCard key={inv.id} colors={colors}>
                      <View style={styles.rowBetween}>
                        <View style={styles.flex1}>
                          <Text style={[styles.title, { color: colors.textPrimary }]}>{inv.invoiceNo}</Text>
                          <Text style={[styles.meta, { color: colors.textSecondary }]}>
                            {sup?.name ?? 'Supplier'} · {tr('po.dueDate')}: {inv.dueDate}
                          </Text>
                          <Text style={[styles.meta, { color: colors.textPrimary }]}>
                            Open: {formatMoney(openAmt, currency)} / {formatMoney(inv.totalAmount, currency)}
                          </Text>
                        </View>
                        <StatusBadge label={inv.status} tone={tone} colors={colors} />
                      </View>
                    </PosCard>
                  );
                })
              )}
            </View>
          ) : null}
        </View>
      </ScrollView>

      {/* Add Supplier Sheet */}
      <SheetModal
        visible={supplierModalOpen}
        title={tr('po.addSupplier')}
        onClose={() => setSupplierModalOpen(false)}
        colors={colors}
      >
        <ErrorSummary title={tr('inv.fixErrors')} errors={supErrors} colors={colors} />
        <PosInput label={tr('po.supplierName')} value={supName} onChangeText={setSupName} colors={colors} />
        <PosInput label={tr('po.phone')} value={supPhone} onChangeText={setSupPhone} keyboardType="phone-pad" colors={colors} />
        <PosInput label={tr('po.paymentTerms')} value={supTerms} onChangeText={setSupTerms} keyboardType="number-pad" colors={colors} />
        <PosButton label={tr('common.save')} onPress={handleCreateSupplier} theme={themeMode} />
      </SheetModal>

      {/* New PO Sheet */}
      <SheetModal
        visible={poModalOpen}
        title={tr('po.newOrder')}
        onClose={() => setPoModalOpen(false)}
        colors={colors}
      >
        <ErrorSummary title={tr('inv.fixErrors')} errors={poErrors} colors={colors} />
        <Text style={[styles.subLabel, { color: colors.textPrimary }]}>{tr('po.tabSuppliers')}</Text>
        <View style={styles.wrapRow}>
          {snap.suppliers.map((s) => (
            <FilterChip key={s.id} label={s.name} selected={poSupplierId === s.id} onPress={() => setPoSupplierId(s.id)} colors={colors} />
          ))}
        </View>
        <Text style={[styles.subLabel, { color: colors.textPrimary }]}>{tr('inv.tabProducts')}</Text>
        <View style={styles.wrapRow}>
          {snap.products.map((p) => (
            <FilterChip
              key={p.id}
              label={p.name}
              selected={poProductId === p.id}
              onPress={() => {
                setPoProductId(p.id);
                setPoCostText((p.costPrice / 100).toFixed(2));
              }}
              colors={colors}
            />
          ))}
        </View>
        <PosInput label="Quantity" value={poQtyText} onChangeText={setPoQtyText} keyboardType="decimal-pad" colors={colors} />
        <PosInput label={tr('inv.costPrice')} value={poCostText} onChangeText={setPoCostText} keyboardType="decimal-pad" colors={colors} />
        <PosButton label={tr('common.save')} onPress={handleCreatePo} theme={themeMode} />
      </SheetModal>

      {/* Receive GRN Sheet */}
      <SheetModal
        visible={Boolean(receivePo)}
        title={`${tr('po.receiveGrn')}: ${receivePo?.orderNo ?? ''}`}
        onClose={() => setReceivePo(null)}
        colors={colors}
      >
        <ErrorSummary title={tr('inv.fixErrors')} errors={grnErrors} colors={colors} />
        <PosInput label="Received Quantity" value={grnQtyText} onChangeText={setGrnQtyText} keyboardType="decimal-pad" colors={colors} />
        <PosInput label={tr('po.batchOptional')} value={grnBatchText} onChangeText={setGrnBatchText} colors={colors} />
        <PosButton label={tr('common.confirm')} onPress={handleReceivePo} theme={themeMode} />
      </SheetModal>

      {/* Pay Supplier Sheet */}
      <SheetModal
        visible={Boolean(paySupplier)}
        title={`${tr('po.paySupplier')}: ${paySupplier?.name ?? ''}`}
        onClose={() => setPaySupplier(null)}
        colors={colors}
      >
        <ErrorSummary title={tr('inv.fixErrors')} errors={payErrors} colors={colors} />
        <SegmentedControl
          colors={colors}
          value={payMethod}
          onChange={setPayMethod}
          items={[
            { key: 'cash', label: tr('pos.cash') },
            { key: 'bank_transfer', label: tr('pos.bankTransfer') },
          ]}
        />
        <PosInput label={tr('pos.paymentAmount')} value={payAmountText} onChangeText={setPayAmountText} keyboardType="decimal-pad" colors={colors} />
        <PosInput label={tr('pos.paymentReference')} value={payRef} onChangeText={setPayRef} colors={colors} />
        <PosButton label={tr('common.confirm')} onPress={handlePaySupplier} theme={themeMode} />
      </SheetModal>

      {/* Return / Debit Note Sheet */}
      <SheetModal
        visible={Boolean(returnSupplier)}
        title={`${tr('po.returnGoods')}: ${returnSupplier?.name ?? ''}`}
        onClose={() => setReturnSupplier(null)}
        colors={colors}
      >
        <ErrorSummary title={tr('inv.fixErrors')} errors={retErrors} colors={colors} />
        <SegmentedControl
          colors={colors}
          value={retMode}
          onChange={setRetMode}
          items={[
            { key: 'ap_debit_note', label: tr('po.debitNote') },
            { key: 'cash_refund', label: tr('po.cashRefund') },
          ]}
        />
        <View style={styles.wrapRow}>
          {snap.products.map((p) => (
            <FilterChip key={p.id} label={p.name} selected={retProductId === p.id} onPress={() => setRetProductId(p.id)} colors={colors} />
          ))}
        </View>
        <PosInput label="Quantity" value={retQtyText} onChangeText={setRetQtyText} keyboardType="decimal-pad" colors={colors} />
        <PosInput label={tr('po.batchOptional')} value={retBatchText} onChangeText={setRetBatchText} colors={colors} />
        <PosInput label={tr('inv.reason')} value={retReason} onChangeText={setRetReason} colors={colors} />
        <PosButton label={tr('common.confirm')} variant="danger" onPress={handleSupplierReturn} theme={themeMode} />
      </SheetModal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { padding: SPACING.lg, paddingBottom: SPACING.xxxl },
  maxWidthWrap: { width: '100%', maxWidth: 840, alignSelf: 'center', gap: SPACING.md },
  section: { gap: SPACING.md },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  flex1: { flex: 1, gap: SPACING.xs },
  title: { fontSize: TYPOGRAPHY.size.md, fontWeight: '700' },
  meta: { fontSize: TYPOGRAPHY.size.sm },
  subLabel: { fontSize: TYPOGRAPHY.size.sm, fontWeight: '600' },
});
