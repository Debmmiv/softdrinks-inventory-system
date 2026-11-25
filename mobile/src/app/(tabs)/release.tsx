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
    <ScrollView style={styles.container} keyboardShouldPersistTaps="handled">
      {/* Workflow Mode Switcher */}
      <View style={styles.modeTabs}>
        <TouchableOpacity
          style={[styles.modeTab, mode === 'DIRECT_SALE' && styles.modeTabActive]}
          onPress={() => setMode('DIRECT_SALE')}
        >
          <Ionicons
            name="cash-outline"
            size={18}
            color={mode === 'DIRECT_SALE' ? '#16A34A' : '#64748B'}
          />
          <Text style={[styles.modeTabText, mode === 'DIRECT_SALE' && styles.modeTabTextActive]}>
            Counter Sale (Paid)
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.modeTab, mode === 'DELIVERY_DISPATCH' && styles.modeTabActive]}
          onPress={() => setMode('DELIVERY_DISPATCH')}
        >
          <Ionicons
            name="car-outline"
            size={18}
            color={mode === 'DELIVERY_DISPATCH' ? '#16A34A' : '#64748B'}
          />
          <Text style={[styles.modeTabText, mode === 'DELIVERY_DISPATCH' && styles.modeTabTextActive]}>
            Route Dispatch
          </Text>
        </TouchableOpacity>
      </View>

      <Text style={styles.sectionLabel}>SELECT PRODUCT</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
        {products.map((p) => (
          <TouchableOpacity
            key={p.id}
            style={[styles.chip, selectedProductId === p.id && styles.chipSelected]}
            onPress={() => {
              setSelectedProductId(p.id);
              setCustomPricePerCase(p.price_per_case ? String(p.price_per_case) : '');
            }}
          >
            <Text style={[styles.chipText, selectedProductId === p.id && styles.chipTextSelected]}>
              {p.brand_name} {p.product_name} · {p.bottle_size}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {selectedProduct && (
        <View style={styles.stockInfo}>
          <Text style={styles.stockInfoText}>
            Available Stock: {formatStock(selectedProduct.local_stock_bottles, selectedProduct.units_per_case)}
          </Text>
          {(activePricePerCase > 0 || activePricePerBottle > 0) && (
            <Text style={styles.stockPriceText}>
              Price: ₱{activePricePerCase.toFixed(2)}/case · ₱{activePricePerBottle.toFixed(2)}/btl
            </Text>
          )}
        </View>
      )}

      <Text style={styles.sectionLabel}>QUANTITY TO RELEASE</Text>
      <View style={styles.inputRow}>
        <View style={styles.inputGroup}>
          <Text style={styles.inputLabel}>Cases</Text>
          <TextInput
            style={styles.input}
            keyboardType="number-pad"
            placeholder="0"
            value={cases}
            onChangeText={setCases}
          />
        </View>
        <View style={styles.inputGroup}>
          <Text style={styles.inputLabel}>Loose Bottles</Text>
          <TextInput
            style={styles.input}
            keyboardType="number-pad"
            placeholder="0"
            value={looseBottles}
            onChangeText={setLooseBottles}
          />
        </View>
      </View>

      {selectedProduct && requestedBottles > 0 && (
        <Text style={[styles.totalCalc, isInsufficient && styles.totalCalcError]}>
          = {requestedBottles} bottles ({formatStock(requestedBottles, selectedProduct.units_per_case)})
          {isInsufficient ? ' — EXCEEDS AVAILABLE STOCK ⛔' : ' ✓'}
        </Text>
      )}

      {/* Cash Calculation Card — always shown when product is selected */}
      {selectedProduct && (
        <View style={styles.cashCard}>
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
              <Text style={styles.inputLabel}>Price per Case (₱)</Text>
              <TextInput
                style={[styles.input, { backgroundColor: '#fff' }]}
                keyboardType="decimal-pad"
                placeholder={defaultPricePerCase > 0 ? defaultPricePerCase.toFixed(2) : '0.00'}
                value={customPricePerCase}
                onChangeText={setCustomPricePerCase}
              />
            </View>

            {mode === 'DIRECT_SALE' && (
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Actual Cash Received (₱)</Text>
                <TextInput
                  style={[styles.input, { backgroundColor: '#fff', fontWeight: '700' }]}
                  keyboardType="decimal-pad"
                  placeholder={expectedAmount > 0 ? expectedAmount.toFixed(2) : '0.00'}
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

      <Text style={styles.sectionLabel}>
        {mode === 'DIRECT_SALE' ? 'CUSTOMER / RECEIPT # (optional)' : 'VEHICLE / DRIVER NAME *'}
      </Text>
      <TextInput
        style={styles.input}
        placeholder={mode === 'DIRECT_SALE' ? 'e.g. Aling Nena Store or Receipt #104' : 'e.g. Truck 1 - Driver Jun'}
        value={referenceTag}
        onChangeText={setReferenceTag}
      />

      <TouchableOpacity
        style={[styles.button, (submitting || isInsufficient) && styles.buttonDisabled]}
        onPress={handleSubmit}
        disabled={submitting || isInsufficient}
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

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC', padding: 16 },
  modeTabs: {
    flexDirection: 'row',
    backgroundColor: '#E2E8F0',
    borderRadius: 12,
    padding: 4,
    marginBottom: 8,
  },
  modeTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 8,
  },
  modeTabActive: {
    backgroundColor: '#fff',
    elevation: 2,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 4,
  },
  modeTabText: { fontSize: 13, fontWeight: '600', color: '#64748B' },
  modeTabTextActive: { color: '#0F172A', fontWeight: '700' },
  sectionLabel: { fontSize: 11, fontWeight: '700', color: '#64748B', letterSpacing: 1, marginTop: 16, marginBottom: 8 },
  chipRow: { flexDirection: 'row', marginBottom: 4 },
  chip: { borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8, marginRight: 8, backgroundColor: '#fff' },
  chipSelected: { backgroundColor: '#16A34A', borderColor: '#16A34A' },
  chipText: { fontSize: 13, color: '#334155' },
  chipTextSelected: { color: '#fff', fontWeight: '600' },
  stockInfo: { backgroundColor: '#F0FDF4', borderRadius: 10, padding: 12, marginTop: 8, borderWidth: 1, borderColor: '#DCFCE7' },
  stockInfoText: { color: '#15803D', fontSize: 13, fontWeight: '700' },
  stockPriceText: { color: '#166534', fontSize: 12, marginTop: 2 },
  inputRow: { flexDirection: 'row', gap: 12 },
  inputGroup: { flex: 1 },
  inputLabel: { fontSize: 12, color: '#64748B', marginBottom: 4, fontWeight: '500' },
  input: { borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, padding: 14, fontSize: 16, backgroundColor: '#fff', color: '#0F172A', marginBottom: 4 },
  totalCalc: { color: '#16A34A', fontWeight: '600', fontSize: 14, marginTop: 6 },
  totalCalcError: { color: '#DC2626' },
  cashCard: {
    backgroundColor: '#EFF6FF',
    borderRadius: 12,
    padding: 14,
    marginTop: 12,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  cashHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  cashTitle: { fontSize: 11, fontWeight: '700', color: '#1E40AF', letterSpacing: 0.5 },
  priceSubHint: { fontSize: 12, color: '#3B82F6', marginTop: 2 },
  priceWarningBox: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#FEF3C7', padding: 8, borderRadius: 8, marginBottom: 8 },
  priceWarningText: { fontSize: 12, color: '#92400E', flex: 1 },
  expectedAmountText: { fontSize: 20, fontWeight: '800', color: '#1E40AF' },
  dispatchHint: { fontSize: 12, color: '#1E40AF', lineHeight: 18 },
  varianceBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    marginTop: 6,
  },
  varianceExact: { backgroundColor: '#DCFCE7' },
  varianceShort: { backgroundColor: '#FEE2E2' },
  varianceOver: { backgroundColor: '#FEF3C7' },
  varianceText: { fontSize: 13, fontWeight: '700' },
  button: { backgroundColor: '#16A34A', borderRadius: 10, padding: 16, alignItems: 'center', marginTop: 20, marginBottom: 40 },
  buttonDisabled: { opacity: 0.4 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
