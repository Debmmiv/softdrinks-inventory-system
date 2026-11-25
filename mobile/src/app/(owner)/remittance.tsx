import { useState, useCallback } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
  RefreshControl,
  Modal,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../client/context/AuthContext';
import { useSync } from '../../client/context/SyncContext';
import { useInventory } from '../../client/context/InventoryContext';
import {
  fetchRemittancesApi,
  settleRemittanceApi,
  type RemittanceItem,
} from '../../client/api/syncApi';
import {
  getPendingDispatches,
  settleDispatchRemittance,
} from '../../client/database/transactionRepo';
import { formatStock, toTotalBottles } from '../../client/utils/calculations';
import type { Transaction } from '../../client/types/transaction';
import type { Product } from '../../client/types/inventory';

/**
 * Route Delivery Remittance & Cash Reconciliation Screen (Owner only)
 * When a delivery vehicle returns from dropping off cases at multiple stores:
 * 1. Counts any unsold cases/bottles returned to depot (and restores them to stock).
 * 2. Compares expected cash collection for sold items against actual cash handed over.
 * 3. Records cash variance (Exact, Shortage, or Overage).
 */
export default function RemittanceScreen() {
  const { user, deviceId } = useAuth();
  const { products, refresh: refreshInventory } = useInventory();
  const { refreshPendingCount, isOnline, syncNow } = useSync();

  const [dispatches, setDispatches] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Settlement modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [activeDispatch, setActiveDispatch] = useState<Transaction | null>(null);
  const [returnedCasesInput, setReturnedCasesInput] = useState('0');
  const [returnedLooseInput, setReturnedLooseInput] = useState('0');
  const [actualCashInput, setActualCashInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [settling, setSettling] = useState(false);

  const productMap = new Map<string, Product>();
  products.forEach((p) => productMap.set(p.id, p));

  const load = useCallback(async () => {
    try {
      if (isOnline) {
        // Online: fetch authoritative pending dispatches from MongoDB cloud
        const res = await fetchRemittancesApi();
        setDispatches(res.dispatches as any);
      } else {
        // Offline: read local SQLite dispatches
        const items = await getPendingDispatches();
        setDispatches(items);
      }
    } catch (err) {
      console.warn('[RemittanceScreen] Cloud fetch error, falling back to local SQLite:', err);
      try {
        const items = await getPendingDispatches();
        setDispatches(items);
      } catch (localErr) {
        console.warn('[RemittanceScreen] Local fetch error:', localErr);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [isOnline]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  function openSettlement(item: Transaction) {
    setActiveDispatch(item);
    setReturnedCasesInput('0');
    setReturnedLooseInput('0');
    setNotesInput('');

    // Pre-fill actual cash with expected amount as starting suggestion
    setActualCashInput(item.expected_amount ? String(item.expected_amount) : '0');
    setModalOpen(true);
  }

  // Active dispatch calculations
  const activeProduct = activeDispatch ? productMap.get(activeDispatch.product_id) : null;
  const unitsPerCase = activeProduct?.units_per_case || 24;
  const dispatchedCases = activeDispatch?.cases || 0;
  const dispatchedLoose = activeDispatch?.loose_bottles || 0;
  const totalDispatchedBottles = toTotalBottles(dispatchedCases, dispatchedLoose, unitsPerCase);

  const returnedCases = parseInt(returnedCasesInput, 10) || 0;
  const returnedLoose = parseInt(returnedLooseInput, 10) || 0;
  const returnedBottles = toTotalBottles(returnedCases, returnedLoose, unitsPerCase);

  const soldBottles = Math.max(0, totalDispatchedBottles - returnedBottles);
  const soldCases = unitsPerCase > 0 ? Math.floor(soldBottles / unitsPerCase) : 0;
  const soldLoose = unitsPerCase > 0 ? soldBottles % unitsPerCase : 0;

  // Use custom price per case from dispatch if available (dispatch.expected_amount / dispatchedCases), else product price
  const pricePerCase = (activeDispatch?.expected_amount && dispatchedCases > 0)
    ? Math.round((activeDispatch.expected_amount / dispatchedCases) * 100) / 100
    : (activeProduct?.price_per_case || 0);

  const pricePerBottle = activeProduct?.price_per_bottle || (pricePerCase > 0 && unitsPerCase ? pricePerCase / unitsPerCase : 0);

  const expectedSoldAmount = Math.round((soldCases * pricePerCase + soldLoose * pricePerBottle) * 100) / 100;
  const actualCash = parseFloat(actualCashInput) || 0;
  const variance = Math.round((actualCash - expectedSoldAmount) * 100) / 100;

  // Handler when returned cases change: update returned input AND adjust actual cash suggestion automatically
  function handleReturnedCasesChange(text: string) {
    setReturnedCasesInput(text);
    const retCases = parseInt(text, 10) || 0;
    const retLoose = parseInt(returnedLooseInput, 10) || 0;
    const retTotal = toTotalBottles(retCases, retLoose, unitsPerCase);
    const newSoldBottles = Math.max(0, totalDispatchedBottles - retTotal);
    const newSoldCases = unitsPerCase > 0 ? Math.floor(newSoldBottles / unitsPerCase) : 0;
    const newSoldLoose = unitsPerCase > 0 ? newSoldBottles % unitsPerCase : 0;
    const newExpected = Math.round((newSoldCases * pricePerCase + newSoldLoose * pricePerBottle) * 100) / 100;
    setActualCashInput(newExpected > 0 ? String(newExpected) : '0');
  }

  function handleReturnedLooseChange(text: string) {
    setReturnedLooseInput(text);
    const retCases = parseInt(returnedCasesInput, 10) || 0;
    const retLoose = parseInt(text, 10) || 0;
    const retTotal = toTotalBottles(retCases, retLoose, unitsPerCase);
    const newSoldBottles = Math.max(0, totalDispatchedBottles - retTotal);
    const newSoldCases = unitsPerCase > 0 ? Math.floor(newSoldBottles / unitsPerCase) : 0;
    const newSoldLoose = unitsPerCase > 0 ? newSoldBottles % unitsPerCase : 0;
    const newExpected = Math.round((newSoldCases * pricePerCase + newSoldLoose * pricePerBottle) * 100) / 100;
    setActualCashInput(newExpected > 0 ? String(newExpected) : '0');
  }

  async function handleSettle() {
    if (!activeDispatch || !activeProduct) return;

    const dispatchId = activeDispatch.uuid || (activeDispatch as any)._id || (activeDispatch as any).id;
    if (!dispatchId) {
      Alert.alert('Error', 'Missing dispatch identifier. Cannot settle remittance.');
      return;
    }

    if (returnedBottles > totalDispatchedBottles) {
      Alert.alert(
        'Invalid Return',
        `Returned bottles (${returnedBottles}) cannot exceed total dispatched bottles (${totalDispatchedBottles}).`
      );
      return;
    }

    setSettling(true);
    try {
      if (isOnline) {
        // Settle directly in cloud MongoDB Atlas
        await settleRemittanceApi(dispatchId, {
          returned_cases: returnedCases,
          returned_loose_bottles: returnedLoose,
          actual_cash: actualCash,
          notes: notesInput.trim() || undefined,
        });
      }

      // Also record locally in SQLite
      await settleDispatchRemittance({
        dispatchUuid: dispatchId,
        productId: activeProduct.id,
        unitsPerCase,
        currentStockBottles: activeProduct.local_stock_bottles,
        returnedCases,
        returnedLooseBottles: returnedLoose,
        actualCash,
        expectedAmount: expectedSoldAmount,
        notes: notesInput.trim() || undefined,
        userId: user!.id,
        deviceId: deviceId!,
      });

      await Promise.all([refreshInventory(), refreshPendingCount()]);
      if (isOnline) {
        syncNow().catch(() => undefined);
      }

      setModalOpen(false);
      Alert.alert(
        'Remittance Settled ✓',
        `Sold: ${formatStock(soldBottles, unitsPerCase)}\nReturned to stock: ${formatStock(returnedBottles, unitsPerCase)}\nCash: ₱${actualCash.toFixed(2)} (${variance === 0 ? 'Exact' : variance < 0 ? 'Short ₱' + Math.abs(variance).toFixed(2) : 'Over ₱' + variance.toFixed(2)})`
      );
      load();
    } catch (err: any) {
      const serverMsg =
        err?.response?.data?.error ||
        err?.response?.data?.message ||
        err?.message ||
        'Failed to settle remittance.';
      Alert.alert('Settlement Error', serverMsg);
    } finally {
      setSettling(false);
    }
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Route Dispatches Awaiting Cash</Text>
        <Text style={styles.headerSub}>
          Reconcile returned bottles and cash collected across multiple delivery drops.
        </Text>
      </View>

      {loading ? (
        <ActivityIndicator color="#2563EB" style={{ marginTop: 32 }} />
      ) : dispatches.length === 0 ? (
        <View style={styles.emptyCard}>
          <Ionicons name="checkmark-done-circle-outline" size={48} color="#16A34A" />
          <Text style={styles.emptyTitle}>All Dispatches Reconciled</Text>
          <Text style={styles.emptyText}>
            No pending route delivery remittances. When staff dispatches a vehicle under Route Dispatch, it will appear here.
          </Text>
        </View>
      ) : (
        <FlatList
          data={dispatches}
          keyExtractor={(item) => item.uuid}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                load();
              }}
              colors={['#2563EB']}
            />
          }
          renderItem={({ item }) => {
            const prod = productMap.get(item.product_id);
            const units = prod?.units_per_case || 24;
            const stockStr = formatStock(
              toTotalBottles(item.cases, item.loose_bottles, units),
              units
            );

            return (
              <View style={styles.card}>
                <View style={styles.cardHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.truckName}>
                      {item.reference_tag || 'Route Delivery'}
                    </Text>
                    <Text style={styles.productName}>
                      {prod ? `${prod.brand_name} ${prod.product_name} (${prod.bottle_size})` : 'Product'}
                    </Text>
                  </View>
                  <View style={styles.pendingBadge}>
                    <Text style={styles.pendingBadgeText}>PENDING RETURN</Text>
                  </View>
                </View>

                <View style={styles.metricRow}>
                  <View style={styles.metric}>
                    <Text style={styles.metricLabel}>Dispatched</Text>
                    <Text style={styles.metricValue}>{stockStr}</Text>
                  </View>
                  <View style={styles.metric}>
                    <Text style={styles.metricLabel}>Max Expected Cash</Text>
                    <Text style={[styles.metricValue, { color: '#1E40AF' }]}>
                      ₱{(item.expected_amount ?? 0).toFixed(2)}
                    </Text>
                  </View>
                </View>

                <Text style={styles.dateText}>
                  Dispatched: {new Date(item.created_at).toLocaleString()}
                </Text>

                <TouchableOpacity
                  style={styles.settleBtn}
                  onPress={() => openSettlement(item)}
                  activeOpacity={0.8}
                >
                  <Ionicons name="receipt-outline" size={18} color="#fff" />
                  <Text style={styles.settleBtnText}>Reconcile & Remit Cash</Text>
                </TouchableOpacity>
              </View>
            );
          }}
        />
      )}

      {/* Settlement Modal */}
      <Modal visible={modalOpen} transparent animationType="slide" onRequestClose={() => setModalOpen(false)}>
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView contentContainerStyle={styles.modalContent} keyboardShouldPersistTaps="handled">
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>Delivery Remittance</Text>
                <Text style={styles.modalSubtitle}>
                  {activeDispatch?.reference_tag} · {activeProduct?.brand_name} {activeProduct?.product_name}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setModalOpen(false)} hitSlop={8}>
                <Ionicons name="close" size={24} color="#64748B" />
              </TouchableOpacity>
            </View>

            {/* Dispatch Summary */}
            <View style={styles.infoBox}>
              <Text style={styles.infoBoxTitle}>Dispatched from Warehouse:</Text>
              <Text style={styles.infoBoxValue}>
                {dispatchedCases} cases {dispatchedLoose} loose bottles ({totalDispatchedBottles} total bottles)
              </Text>
            </View>

            {/* Step 1: Returned unsold stock */}
            <Text style={styles.fieldSection}>1. UNSOLD BOTTLES RETURNED TO DEPOT</Text>
            <View style={styles.inputRow}>
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Returned Cases</Text>
                <TextInput
                  style={styles.input}
                  keyboardType="number-pad"
                  value={returnedCasesInput}
                  onChangeText={handleReturnedCasesChange}
                />
              </View>
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Returned Loose</Text>
                <TextInput
                  style={styles.input}
                  keyboardType="number-pad"
                  value={returnedLooseInput}
                  onChangeText={handleReturnedLooseChange}
                />
              </View>
            </View>

            <View style={styles.soldSummaryBox}>
              <Text style={styles.soldSummaryLabel}>Total Bottles Sold on Route:</Text>
              <Text style={styles.soldSummaryValue}>
                {soldCases} cases {soldLoose} loose bottles ({soldBottles} bottles)
              </Text>
              <Text style={styles.expectedCashText}>
                Expected Cash: ₱{expectedSoldAmount.toFixed(2)}
              </Text>
            </View>

            {/* Step 2: Cash Handed Over */}
            <Text style={styles.fieldSection}>2. ACTUAL CASH REMITTED BY DRIVER</Text>
            <TextInput
              style={[styles.input, styles.cashInput]}
              keyboardType="decimal-pad"
              placeholder="0.00"
              value={actualCashInput}
              onChangeText={setActualCashInput}
            />

            {/* Variance indicator */}
            <View
              style={[
                styles.varianceBadge,
                variance < 0 ? styles.varianceShort : variance > 0 ? styles.varianceOver : styles.varianceExact,
              ]}
            >
              <Ionicons
                name={variance < 0 ? 'warning' : variance > 0 ? 'alert-circle' : 'checkmark-circle'}
                size={18}
                color={variance < 0 ? '#DC2626' : variance > 0 ? '#D97706' : '#16A34A'}
              />
              <Text
                style={[
                  styles.varianceText,
                  { color: variance < 0 ? '#DC2626' : variance > 0 ? '#D97706' : '#16A34A' },
                ]}
              >
                {variance === 0
                  ? 'Exact Cash Collected ✓'
                  : variance < 0
                    ? `Shortage: -₱${Math.abs(variance).toFixed(2)}`
                    : `Overage: +₱${variance.toFixed(2)}`}
              </Text>
            </View>

            <Text style={[styles.fieldSection, { marginTop: 14 }]}>AUDIT NOTES (optional)</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. 1 case broken on road or customer paid partial"
              value={notesInput}
              onChangeText={setNotesInput}
            />

            <View style={styles.modalButtons}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setModalOpen(false)}
                disabled={settling}
              >
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.saveBtn, settling && styles.disabled]}
                onPress={handleSettle}
                disabled={settling}
              >
                {settling ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.saveText}>Confirm & Settle</Text>
                )}
              </TouchableOpacity>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  header: { padding: 16, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#E2E8F0' },
  headerTitle: { fontSize: 17, fontWeight: '700', color: '#0F172A' },
  headerSub: { fontSize: 13, color: '#64748B', marginTop: 2 },
  list: { padding: 16 },
  card: {
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  truckName: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  productName: { fontSize: 13, color: '#64748B', marginTop: 2 },
  pendingBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  pendingBadgeText: { fontSize: 10, fontWeight: '800', color: '#B45309', letterSpacing: 0.5 },
  metricRow: { flexDirection: 'row', marginTop: 12, backgroundColor: '#F8FAFC', padding: 10, borderRadius: 8 },
  metric: { flex: 1 },
  metricLabel: { fontSize: 11, color: '#64748B' },
  metricValue: { fontSize: 15, fontWeight: '700', color: '#0F172A', marginTop: 2 },
  dateText: { fontSize: 11, color: '#94A3B8', marginTop: 8 },
  settleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#2563EB',
    paddingVertical: 12,
    borderRadius: 10,
    marginTop: 12,
  },
  settleBtnText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  emptyCard: { alignItems: 'center', padding: 32, marginTop: 40 },
  emptyTitle: { fontSize: 17, fontWeight: '700', color: '#0F172A', marginTop: 12 },
  emptyText: { fontSize: 13, color: '#64748B', textAlign: 'center', marginTop: 6, lineHeight: 18 },

  // Modal
  modalOverlay: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.4)', justifyContent: 'flex-end' },
  modalContent: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    maxHeight: '90%',
  },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  modalTitle: { fontSize: 18, fontWeight: '700', color: '#0F172A' },
  modalSubtitle: { fontSize: 13, color: '#64748B', marginTop: 2 },
  infoBox: { backgroundColor: '#EFF6FF', padding: 12, borderRadius: 10, marginBottom: 14 },
  infoBoxTitle: { fontSize: 11, color: '#1E40AF', fontWeight: '600' },
  infoBoxValue: { fontSize: 14, color: '#1E40AF', fontWeight: '700', marginTop: 2 },
  fieldSection: { fontSize: 11, fontWeight: '800', color: '#64748B', letterSpacing: 0.8, marginBottom: 8 },
  inputRow: { flexDirection: 'row', gap: 12, marginBottom: 10 },
  inputGroup: { flex: 1 },
  inputLabel: { fontSize: 12, color: '#64748B', marginBottom: 4 },
  input: {
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 12,
    fontSize: 15,
    backgroundColor: '#F8FAFC',
    color: '#0F172A',
  },
  cashInput: { fontSize: 20, fontWeight: '800', color: '#0F172A', backgroundColor: '#fff' },
  soldSummaryBox: { backgroundColor: '#F0FDF4', padding: 12, borderRadius: 10, marginBottom: 14, borderWidth: 1, borderColor: '#DCFCE7' },
  soldSummaryLabel: { fontSize: 11, color: '#15803D', fontWeight: '600' },
  soldSummaryValue: { fontSize: 14, color: '#15803D', fontWeight: '700', marginTop: 2 },
  expectedCashText: { fontSize: 14, color: '#15803D', fontWeight: '800', marginTop: 4 },
  varianceBadge: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 10, marginTop: 8 },
  varianceExact: { backgroundColor: '#DCFCE7' },
  varianceShort: { backgroundColor: '#FEE2E2' },
  varianceOver: { backgroundColor: '#FEF3C7' },
  varianceText: { fontSize: 14, fontWeight: '700' },
  modalButtons: { flexDirection: 'row', gap: 12, marginTop: 20, marginBottom: 30 },
  cancelBtn: { flex: 1, padding: 14, borderRadius: 10, borderWidth: 1, borderColor: '#CBD5E1', alignItems: 'center' },
  cancelText: { fontSize: 15, fontWeight: '600', color: '#475569' },
  saveBtn: { flex: 1, padding: 14, borderRadius: 10, backgroundColor: '#16A34A', alignItems: 'center' },
  saveText: { fontSize: 15, fontWeight: '700', color: '#fff' },
  disabled: { opacity: 0.5 },
});
