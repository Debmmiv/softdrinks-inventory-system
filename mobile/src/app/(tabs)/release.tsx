import { useState, useMemo } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, Alert, ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../client/context/AuthContext';
import { useInventory } from '../../client/context/InventoryContext';
import { useSync } from '../../client/context/SyncContext';
import { recordTransaction } from '../../client/database/transactionRepo';
import { getProductById } from '../../client/database/productRepo';
import { toTotalBottles, formatStock, isValidQuantity } from '../../client/utils/calculations';

type ReleaseMode = 'DIRECT_SALE' | 'DELIVERY_DISPATCH';

/**
 * Record Release & Sales Screen
 * Supports two operational workflows:
 * 1. Direct Sale: On-the-spot cash collection with expected total and shortage/overage calculation.
 * 2. Delivery Dispatch: Releasing cases to a route vehicle/driver to be sold across multiple stores,
 *    with remittance reconciled when the driver returns.
 *
 * UI redesign: "fizz" theme. Same logic and text, new layout and styles.
 */
export default function ReleaseScreen() {
  const { user, deviceId } = useAuth();
  const { products, refresh } = useInventory();
  const { refreshPendingCount, isOnline, syncNow } = useSync();

  const [mode, setMode] = useState<ReleaseMode>('DIRECT_SALE');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [cases, setCases] = useState('');
  const [looseBottles, setLooseBottles] = useState('');
  const [referenceTag, setReferenceTag] = useState(''); // Customer name or Vehicle/Driver
  const [actualCashInput, setActualCashInput] = useState('');
  const [customPricePerCase, setCustomPricePerCase] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const selectedProduct = products.find((p) => p.id === selectedProductId);
  const casesNum = parseInt(cases) || 0;
  const looseNum = parseInt(looseBottles) || 0;
  const requestedBottles = selectedProduct
    ? toTotalBottles(casesNum, looseNum, selectedProduct.units_per_case)
    : 0;
  const isInsufficient =
    selectedProduct !== undefined && requestedBottles > selectedProduct.local_stock_bottles;

  // Use custom price if entered, or product default price, or 0
  const defaultPricePerCase = selectedProduct?.price_per_case || 0;
  const activePricePerCase = customPricePerCase !== '' ? parseFloat(customPricePerCase) || 0 : defaultPricePerCase;
  const activePricePerBottle = selectedProduct?.price_per_bottle || (activePricePerCase > 0 && selectedProduct?.units_per_case ? activePricePerCase / selectedProduct.units_per_case : 0);

  const expectedAmount = useMemo(() => {
    return Math.round((casesNum * activePricePerCase + looseNum * activePricePerBottle) * 100) / 100;
  }, [casesNum, looseNum, activePricePerCase, activePricePerBottle]);

  const actualCash = parseFloat(actualCashInput) || 0;
  const cashVariance = Math.round((actualCash - expectedAmount) * 100) / 100;

  async function handleSubmit() {
    if (!selectedProductId) {
      Alert.alert('Required', 'Please select a product.');
      return;
    }
    if (!isValidQuantity(casesNum, looseNum)) {
      Alert.alert('Invalid Quantity', 'Enter at least 1 case or 1 bottle.');
      return;
    }

    // Hard block — never allow release to exceed current local stock
    if (isInsufficient) {
      Alert.alert(
        'Insufficient Stock ⛔',
        `You requested ${requestedBottles} bottles but only ${selectedProduct!.local_stock_bottles} are available (${formatStock(selectedProduct!.local_stock_bottles, selectedProduct!.units_per_case)}).`
      );
      return;
    }

    if (mode === 'DELIVERY_DISPATCH' && !referenceTag.trim()) {
      Alert.alert('Vehicle / Driver Required', 'Please enter the delivery truck name or driver for route tracking.');
      return;
    }

    setSubmitting(true);
    try {
      const product = await getProductById(selectedProductId);
      if (!product) throw new Error('Product not found');

      const remittanceStatus = mode === 'DIRECT_SALE'
        ? (Math.abs(cashVariance) < 0.01 ? 'SETTLED' : cashVariance < 0 ? 'SHORTAGE' : 'OVERAGE')
        : 'PENDING';

      await recordTransaction(
        {
          product_id: selectedProductId,
          transaction_type: 'RELEASE',
          release_sub_type: mode,
          cases: casesNum,
          loose_bottles: looseNum,
          expected_amount: expectedAmount,
          actual_cash: mode === 'DIRECT_SALE' ? actualCash : 0,
          cash_variance: mode === 'DIRECT_SALE' ? cashVariance : -expectedAmount,
          remittance_status: remittanceStatus,
          reference_tag: referenceTag.trim() || undefined,
        },
        product.local_stock_bottles,
        product.units_per_case,
        user!.id,
        deviceId!
      );

      await Promise.all([refresh(), refreshPendingCount()]);

      // If online, immediately sync to cloud in the background
      if (isOnline) {
        syncNow().catch((err) => console.warn('[Release] Background sync error:', err));
      }

      setCases('');
      setLooseBottles('');
      setReferenceTag('');
      setActualCashInput('');
      setSelectedProductId('');

      Alert.alert(
        mode === 'DIRECT_SALE' ? 'Sale & Release Recorded ✓' : 'Route Dispatch Recorded 🚚',
        mode === 'DIRECT_SALE'
          ? `Released ${formatStock(requestedBottles, product.units_per_case)} of ${product.brand_name} ${product.product_name}.\nCash Remitted: ₱${actualCash.toFixed(2)} (${cashVariance < 0 ? 'Short ₱' + Math.abs(cashVariance).toFixed(2) : cashVariance > 0 ? 'Over ₱' + cashVariance.toFixed(2) : 'Exact'})`
          : `Dispatched ${formatStock(requestedBottles, product.units_per_case)} to ${referenceTag.trim()}.\nExpected collection: ₱${expectedAmount.toFixed(2)}. Reconcile when truck returns in Remittance.`
      );
    } catch (err) {
      Alert.alert('Error', 'Failed to record release. Please try again.');
      console.error(err);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      {/* Workflow Mode Switcher */}
      <View style={styles.modeTabs}>
        <TouchableOpacity
          style={[styles.modeTab, mode === 'DIRECT_SALE' && styles.modeTabActive]}
          onPress={() => setMode('DIRECT_SALE')}
          activeOpacity={0.85}
        >
          <Ionicons
            name="cash-outline"
            size={18}
            color={mode === 'DIRECT_SALE' ? '#FFFFFF' : '#64748B'}
          />
          <Text style={[styles.modeTabText, mode === 'DIRECT_SALE' && styles.modeTabTextActive]}>
            Counter Sale (Paid)
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.modeTab, mode === 'DELIVERY_DISPATCH' && styles.modeTabActive]}
          onPress={() => setMode('DELIVERY_DISPATCH')}
          activeOpacity={0.85}
        >
          <Ionicons
            name="car-outline"
            size={18}
            color={mode === 'DELIVERY_DISPATCH' ? '#FFFFFF' : '#64748B'}
          />
          <Text style={[styles.modeTabText, mode === 'DELIVERY_DISPATCH' && styles.modeTabTextActive]}>
            Route Dispatch
          </Text>
        </TouchableOpacity>
      </View>

      {/* ── Product picker ── */}
      <View style={styles.card}>
        <SectionLabel text="SELECT PRODUCT" icon="pricetag-outline" />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
          {products.map((p) => (
            <TouchableOpacity
              key={p.id}
              style={[styles.chip, selectedProductId === p.id && styles.chipSelected]}
              onPress={() => {
                setSelectedProductId(p.id);
                setCustomPricePerCase(p.price_per_case ? String(p.price_per_case) : '');
              }}
              activeOpacity={0.8}
            >
              <Text style={[styles.chipText, selectedProductId === p.id && styles.chipTextSelected]}>
                {p.brand_name} {p.product_name} · {p.bottle_size}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        {selectedProduct && (
          <View style={styles.stockInfo}>
            <Ionicons name="cube-outline" size={18} color="#1D4ED8" />
            <View style={{ flex: 1 }}>
              <Text style={styles.stockInfoText}>
                Available Stock: {formatStock(selectedProduct.local_stock_bottles, selectedProduct.units_per_case)}
              </Text>
              {(activePricePerCase > 0 || activePricePerBottle > 0) && (
                <Text style={styles.stockPriceText}>
                  Price: ₱{activePricePerCase.toFixed(2)}/case · ₱{activePricePerBottle.toFixed(2)}/btl
                </Text>
              )}
            </View>
          </View>
        )}
      </View>

      {/* ── Quantity ── */}
      <View style={styles.card}>
        <SectionLabel text="QUANTITY TO RELEASE" icon="layers-outline" />
        <View style={styles.inputRow}>
          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>Cases</Text>
            <TextInput
              style={styles.qtyInput}
              keyboardType="number-pad"
              placeholder="0"
              placeholderTextColor="#CBD5E1"
              value={cases}
              onChangeText={setCases}
            />
          </View>
          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>Loose Bottles</Text>
            <TextInput
              style={styles.qtyInput}
              keyboardType="number-pad"
              placeholder="0"
              placeholderTextColor="#CBD5E1"
              value={looseBottles}
              onChangeText={setLooseBottles}
            />
          </View>
        </View>

        {selectedProduct && requestedBottles > 0 && (
          <View style={[styles.totalPill, isInsufficient && styles.totalPillError]}>
            <Text style={[styles.totalCalc, isInsufficient && styles.totalCalcError]}>
              = {requestedBottles} bottles ({formatStock(requestedBottles, selectedProduct.units_per_case)})
              {isInsufficient ? ' — EXCEEDS AVAILABLE STOCK ⛔' : ' ✓'}
            </Text>
          </View>
        )}
      </View>

      {/* Cash Calculation Card — always shown when product is selected */}
      {selectedProduct && (
        <View style={styles.cashCard}>
          <View style={styles.bubbleLg} />
          <View style={styles.bubbleSm} />

          <View style={styles.cashHeader}>
            <View>
              <Text style={styles.cashTitle}>
                {mode === 'DIRECT_SALE' ? 'CASH COLLECTION' : 'EXPECTED ROUTE COLLECTION'}
              </Text>
              <Text style={styles.priceSubHint}>
                {activePricePerCase > 0 ? `₱${activePricePerCase.toFixed(2)} / case` : 'Price not set'}
              </Text>
            </View>
            <Text style={styles.expectedAmountText}>₱{expectedAmount.toFixed(2)}</Text>
          </View>

          {/* Quick Price override if not set */}
          {activePricePerCase === 0 && (
            <View style={styles.priceWarningBox}>
              <Ionicons name="information-circle-outline" size={16} color="#B45309" />
              <Text style={styles.priceWarningText}>Price not set in catalog. Enter price per case below:</Text>
            </View>
          )}

          <View style={[styles.inputRow, { marginTop: 6 }]}>
            <View style={styles.inputGroup}>
              <Text style={styles.cashInputLabel}>Price per Case (₱)</Text>
              <TextInput
                style={styles.cashInput}
                keyboardType="decimal-pad"
                placeholder={defaultPricePerCase > 0 ? defaultPricePerCase.toFixed(2) : '0.00'}
                placeholderTextColor="#94A3B8"
                value={customPricePerCase}
                onChangeText={setCustomPricePerCase}
              />
            </View>

            {mode === 'DIRECT_SALE' && (
              <View style={styles.inputGroup}>
                <Text style={styles.cashInputLabel}>Actual Cash Received (₱)</Text>
                <TextInput
                  style={[styles.cashInput, styles.cashInputBold]}
                  keyboardType="decimal-pad"
                  placeholder={expectedAmount > 0 ? expectedAmount.toFixed(2) : '0.00'}
                  placeholderTextColor="#94A3B8"
                  value={actualCashInput}
                  onChangeText={setActualCashInput}
                />
              </View>
            )}
          </View>

          {mode === 'DIRECT_SALE' ? (
            actualCashInput.trim().length > 0 && (
              <View
                style={[
                  styles.varianceBadge,
                  cashVariance < 0 ? styles.varianceShort : cashVariance > 0 ? styles.varianceOver : styles.varianceExact,
                ]}
              >
                <Ionicons
                  name={cashVariance < 0 ? 'warning' : cashVariance > 0 ? 'alert-circle' : 'checkmark-circle'}
                  size={16}
                  color={cashVariance < 0 ? '#DC2626' : cashVariance > 0 ? '#D97706' : '#16A34A'}
                />
                <Text
                  style={[
                    styles.varianceText,
                    { color: cashVariance < 0 ? '#DC2626' : cashVariance > 0 ? '#D97706' : '#16A34A' },
                  ]}
                >
                  {cashVariance === 0
                    ? 'Exact Cash Collected ✓'
                    : cashVariance < 0
                      ? `Shortage: -₱${Math.abs(cashVariance).toFixed(2)}`
                      : `Overage: +₱${cashVariance.toFixed(2)}`}
                </Text>
              </View>
            )
          ) : (
            <Text style={styles.dispatchHint}>
              Truck dispatches with {casesNum || 0} cases. Driver collects cash across multiple stores and reconciles when returning in Remittance.
            </Text>
          )}
        </View>
      )}

      {/* ── Reference ── */}
      <View style={styles.card}>
        <SectionLabel
          text={mode === 'DIRECT_SALE' ? 'CUSTOMER / RECEIPT # (optional)' : 'VEHICLE / DRIVER NAME *'}
          icon={mode === 'DIRECT_SALE' ? 'person-outline' : 'car-outline'}
        />
        <TextInput
          style={styles.input}
          placeholder={mode === 'DIRECT_SALE' ? 'e.g. Aling Nena Store or Receipt #104' : 'e.g. Truck 1 - Driver Jun'}
          placeholderTextColor="#94A3B8"
          value={referenceTag}
          onChangeText={setReferenceTag}
        />
      </View>

      <TouchableOpacity
        style={[styles.button, (submitting || isInsufficient) && styles.buttonDisabled]}
        onPress={handleSubmit}
        disabled={submitting || isInsufficient}
        activeOpacity={0.85}
      >
        {submitting ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={styles.buttonText}>
            {mode === 'DIRECT_SALE' ? 'Record Sale & Release' : 'Dispatch Delivery Vehicle'}
          </Text>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
}

function SectionLabel({ text, icon }: { text: string; icon: keyof typeof Ionicons.glyphMap }) {
  return (
    <View style={styles.sectionHeader}>
      <View style={styles.sectionIconWrap}>
        <Ionicons name={icon} size={15} color="#2563EB" />
      </View>
      <Text style={styles.sectionLabel}>{text}</Text>
    </View>
  );
}

const softShadow = {
  shadowColor: '#0F172A',
  shadowOpacity: 0.07,
  shadowRadius: 8,
  shadowOffset: { width: 0, height: 3 },
  elevation: 2,
} as const;

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F1F5F9' },
  content: { padding: 16, paddingBottom: 40 },

  // ── Mode switcher ─────────────────────────────────────
  modeTabs: {
    flexDirection: 'row', backgroundColor: '#E2E8F0',
    borderRadius: 18, padding: 4, marginBottom: 14,
  },
  modeTab: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 6, paddingVertical: 11, borderRadius: 14,
  },
  modeTabActive: {
    backgroundColor: '#2563EB',
    shadowColor: '#2563EB', shadowOpacity: 0.35, shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 }, elevation: 3,
  },
  modeTabText: { fontSize: 13, fontWeight: '600', color: '#64748B' },
  modeTabTextActive: { color: '#FFFFFF', fontWeight: '700' },

  // ── Cards & section headers ───────────────────────────
  card: {
    backgroundColor: '#FFFFFF', borderRadius: 20, padding: 16, marginBottom: 14,
    borderTopWidth: 3, borderTopColor: '#2563EB',
    ...softShadow,
  },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  sectionIconWrap: {
    width: 26, height: 26, borderRadius: 8, backgroundColor: '#EFF6FF',
    alignItems: 'center', justifyContent: 'center',
  },
  sectionLabel: { fontSize: 12, fontWeight: '700', color: '#334155', letterSpacing: 0.6 },

  // ── Product chips ─────────────────────────────────────
  chipRow: { flexDirection: 'row' },
  chip: {
    borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 22,
    paddingHorizontal: 16, paddingVertical: 10, marginRight: 8, backgroundColor: '#F8FAFC',
  },
  chipSelected: {
    backgroundColor: '#0B2A5B', borderColor: '#0B2A5B',
    shadowColor: '#0B2A5B', shadowOpacity: 0.3, shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 }, elevation: 3,
  },
  chipText: { fontSize: 13, color: '#334155' },
  chipTextSelected: { color: '#fff', fontWeight: '700' },
  stockInfo: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#EFF6FF', borderLeftWidth: 4, borderLeftColor: '#2563EB',
    borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, marginTop: 14,
  },
  stockInfoText: { color: '#1D4ED8', fontSize: 13, fontWeight: '700' },
  stockPriceText: { color: '#1E40AF', fontSize: 12, marginTop: 2 },

  // ── Quantity inputs ───────────────────────────────────
  inputRow: { flexDirection: 'row', gap: 12 },
  inputGroup: { flex: 1 },
  inputLabel: { fontSize: 12, color: '#64748B', fontWeight: '600', marginBottom: 6 },
  qtyInput: {
    borderWidth: 1.5, borderColor: '#E2E8F0', borderRadius: 14,
    paddingVertical: 14, fontSize: 26, fontWeight: '800', textAlign: 'center',
    backgroundColor: '#F8FAFC', color: '#0B2A5B',
  },
  totalPill: {
    backgroundColor: '#DCFCE7', borderRadius: 12,
    paddingHorizontal: 12, paddingVertical: 10, marginTop: 14,
  },
  totalPillError: { backgroundColor: '#FEE2E2' },
  totalCalc: { color: '#15803D', fontWeight: '700', fontSize: 14 },
  totalCalcError: { color: '#DC2626' },

  // ── Cash card (navy, the standout element) ────────────
  cashCard: {
    backgroundColor: '#0B2A5B', borderRadius: 22, padding: 16, marginBottom: 14,
    overflow: 'hidden',
    shadowColor: '#0B2A5B', shadowOpacity: 0.3, shadowRadius: 14,
    shadowOffset: { width: 0, height: 8 }, elevation: 6,
  },
  bubbleLg: {
    position: 'absolute', right: -30, top: -36, width: 130, height: 130, borderRadius: 65,
    backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.14)',
  },
  bubbleSm: {
    position: 'absolute', right: 96, top: 62, width: 20, height: 20, borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.1)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.25)',
  },
  cashHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginBottom: 14,
  },
  cashTitle: { fontSize: 12, fontWeight: '700', color: '#93C5FD', letterSpacing: 0.6 },
  priceSubHint: { fontSize: 12, color: '#BFDBFE', marginTop: 3 },
  expectedAmountText: { fontSize: 28, fontWeight: '800', color: '#FFFFFF', letterSpacing: -0.5 },
  priceWarningBox: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#FEF3C7', padding: 10, borderRadius: 10, marginBottom: 8,
  },
  priceWarningText: { fontSize: 12, color: '#92400E', flex: 1 },
  cashInputLabel: { fontSize: 12, color: '#BFDBFE', fontWeight: '600', marginBottom: 6 },
  cashInput: {
    borderRadius: 14, paddingHorizontal: 14, paddingVertical: 13,
    fontSize: 17, backgroundColor: '#FFFFFF', color: '#0F172A',
  },
  cashInputBold: { fontWeight: '800' },
  dispatchHint: { fontSize: 12, color: '#BFDBFE', lineHeight: 18, marginTop: 10 },
  varianceBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, marginTop: 12,
  },
  varianceExact: { backgroundColor: '#DCFCE7' },
  varianceShort: { backgroundColor: '#FEE2E2' },
  varianceOver: { backgroundColor: '#FEF3C7' },
  varianceText: { fontSize: 13, fontWeight: '700' },

  // ── Reference input ───────────────────────────────────
  input: {
    borderWidth: 1.5, borderColor: '#E2E8F0', borderRadius: 14,
    paddingHorizontal: 14, paddingVertical: 14, fontSize: 15,
    backgroundColor: '#F8FAFC', color: '#0F172A',
  },

  // ── Submit button ─────────────────────────────────────
  button: {
    backgroundColor: '#2563EB', borderRadius: 28, paddingVertical: 17,
    alignItems: 'center', justifyContent: 'center', marginTop: 6,
    shadowColor: '#2563EB', shadowOpacity: 0.35, shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 }, elevation: 5,
  },
  buttonDisabled: { opacity: 0.4 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});