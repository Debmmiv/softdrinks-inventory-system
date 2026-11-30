import { useState } from 'react';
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
import { ADJUSTMENT_REASONS } from '../../client/utils/constants';
import type { AdjustmentReason } from '../../client/types/transaction';

/**
 * Stock Adjustment Screen (FR14, FR15, FR16, FR17, NFR1, NFR5, NFR12)
 *
 * Records positive or negative adjustments due to breakage, damage, loss, or count corrections.
 * A mandatory reason must be selected before submission.
 * adjustment_direction: '+' = stock gain (found extra), '-' = stock loss (breakage etc.)
 *
 * UI redesign: "fizz" theme. Same logic and text, new layout and styles.
 */
export default function AdjustmentScreen() {
  const { user, deviceId } = useAuth();
  const { products, refresh } = useInventory();
  const { refreshPendingCount, isOnline, syncNow } = useSync();

  const [selectedProductId, setSelectedProductId] = useState('');
  const [cases, setCases] = useState('');
  const [looseBottles, setLooseBottles] = useState('');
  const [reason, setReason] = useState<AdjustmentReason | ''>('');
  const [direction, setDirection] = useState<'+' | '-'>('-');
  const [remarks, setRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const selectedProduct = products.find((p) => p.id === selectedProductId);
  const casesNum = parseInt(cases) || 0;
  const looseNum = parseInt(looseBottles) || 0;
  const bottleCount = selectedProduct
    ? toTotalBottles(casesNum, looseNum, selectedProduct.units_per_case)
    : 0;
  const signedDelta = direction === '+' ? bottleCount : -bottleCount;

  async function handleSubmit() {
    if (!selectedProductId) { Alert.alert('Required', 'Please select a product.'); return; }
    if (!reason) { Alert.alert('Required', 'Please select an adjustment reason.'); return; }
    if (!isValidQuantity(casesNum, looseNum)) { Alert.alert('Invalid', 'Enter at least 1 case or 1 bottle.'); return; }

    const product = await getProductById(selectedProductId);
    if (!product) return;

    const newStock = product.local_stock_bottles + signedDelta;
    if (newStock < 0) {
      Alert.alert(
        'Invalid Adjustment',
        `This would result in negative stock (${newStock} bottles). Adjust the quantity.`
      );
      return;
    }

    setSubmitting(true);
    try {
      // For adjustments: pass signed cases/bottles via total_bottles_delta
      // The repo calculates the final delta from the direction we pass
      await recordTransaction(
        {
          product_id: selectedProductId,
          transaction_type: 'ADJUSTMENT',
          cases: direction === '+' ? casesNum : -casesNum,
          loose_bottles: direction === '+' ? looseNum : -looseNum,
          reason,
          remarks: remarks.trim() || undefined,
        },
        product.local_stock_bottles,
        product.units_per_case,
        user!.id,
        deviceId!
      );

      await Promise.all([refresh(), refreshPendingCount()]);

      // If online, immediately sync to cloud in the background
      if (isOnline) {
        syncNow().catch((err) => console.warn('[Adjustment] Background sync error:', err));
      }

      setCases(''); setLooseBottles(''); setReason(''); setRemarks(''); setSelectedProductId('');

      Alert.alert(
        'Adjustment Recorded ✓',
        `${direction === '+' ? '+' : '-'}${formatStock(bottleCount, product.units_per_case)} adjusted for ${product.brand_name} ${product.product_name}.`
      );
    } catch (err) {
      Alert.alert('Error', 'Failed to record adjustment.'); console.error(err);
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
      {/* ── Product picker ── */}
      <View style={styles.card}>
        <SectionLabel text="SELECT PRODUCT" icon="pricetag-outline" />
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {products.map((p) => (
            <TouchableOpacity
              key={p.id}
              style={[styles.chip, selectedProductId === p.id && styles.chipSelected]}
              onPress={() => setSelectedProductId(p.id)}
              activeOpacity={0.8}
            >
              <Text style={[styles.chipText, selectedProductId === p.id && styles.chipTextSel]}>
                {p.brand_name} {p.product_name} · {p.bottle_size}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* ── Direction ── */}
      <View style={styles.card}>
        <SectionLabel text="ADJUSTMENT DIRECTION" icon="swap-vertical-outline" />
        <View style={styles.dirRow}>
          {(['+', '-'] as const).map((d) => {
            const active = direction === d;
            const isAdd = d === '+';
            return (
              <TouchableOpacity
                key={d}
                style={[
                  styles.dirBtn,
                  active && (isAdd ? styles.dirBtnAdd : styles.dirBtnRemove),
                ]}
                onPress={() => setDirection(d)}
                activeOpacity={0.85}
              >
                <View
                  style={[
                    styles.radio,
                    active && (isAdd ? styles.radioAdd : styles.radioRemove),
                  ]}
                >
                  {active && <View style={[styles.dot, isAdd ? styles.dotAdd : styles.dotRemove]} />}
                </View>
                <Text
                  style={[
                    styles.dirBtnText,
                    active && (isAdd ? styles.dirBtnTextAdd : styles.dirBtnTextRemove),
                  ]}
                >
                  {d === '+' ? '+ Add Stock (found/returned)' : '− Remove Stock (breakage/loss)'}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* ── Quantity ── */}
      <View style={styles.card}>
        <SectionLabel text="QUANTITY" icon="layers-outline" />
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
        {selectedProduct && bottleCount > 0 && (
          <View style={[styles.calcPill, direction === '-' && styles.calcPillNeg]}>
            <Text style={[styles.calcText, direction === '-' && styles.calcNeg]}>
              {direction}{bottleCount} bottles ({formatStock(bottleCount, selectedProduct.units_per_case)})
            </Text>
          </View>
        )}
      </View>

      {/* ── Reason ── */}
      <View style={styles.card}>
        <SectionLabel text="REASON (required)" icon="alert-circle-outline" />
        <View style={styles.reasons}>
          {ADJUSTMENT_REASONS.map((r) => (
            <TouchableOpacity
              key={r.value}
              style={[styles.reasonBtn, reason === r.value && styles.reasonBtnActive]}
              onPress={() => setReason(r.value)}
              activeOpacity={0.8}
            >
              <Text style={[styles.reasonText, reason === r.value && styles.reasonTextActive]}>
                {r.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* ── Remarks ── */}
      <View style={styles.card}>
        <SectionLabel text="REMARKS (optional)" icon="create-outline" />
        <TextInput
          style={[styles.input, { height: 90, textAlignVertical: 'top' }]}
          multiline
          placeholder="Extra details about this adjustment…"
          placeholderTextColor="#94A3B8"
          value={remarks}
          onChangeText={setRemarks}
        />
      </View>

      <TouchableOpacity
        style={[styles.button, submitting && styles.buttonDisabled]}
        onPress={handleSubmit}
        disabled={submitting}
        activeOpacity={0.85}
      >
        {submitting ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Record Adjustment</Text>}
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
  chipTextSel: { color: '#fff', fontWeight: '700' },

  // ── Direction toggle ──────────────────────────────────
  dirRow: { gap: 10 },
  dirBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    borderWidth: 1.5, borderColor: '#E2E8F0', borderRadius: 14,
    paddingHorizontal: 14, paddingVertical: 14, backgroundColor: '#F8FAFC',
  },
  dirBtnAdd: { backgroundColor: '#F0FDF4', borderColor: '#16A34A' },
  dirBtnRemove: { backgroundColor: '#FEF2F2', borderColor: '#DC2626' },
  dirBtnText: { flex: 1, fontSize: 14, color: '#334155', fontWeight: '500' },
  dirBtnTextAdd: { color: '#15803D', fontWeight: '700' },
  dirBtnTextRemove: { color: '#B91C1C', fontWeight: '700' },
  radio: {
    width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: '#CBD5E1',
    alignItems: 'center', justifyContent: 'center',
  },
  radioAdd: { borderColor: '#16A34A' },
  radioRemove: { borderColor: '#DC2626' },
  dot: { width: 10, height: 10, borderRadius: 5 },
  dotAdd: { backgroundColor: '#16A34A' },
  dotRemove: { backgroundColor: '#DC2626' },

  // ── Quantity inputs ───────────────────────────────────
  inputRow: { flexDirection: 'row', gap: 12 },
  inputGroup: { flex: 1 },
  inputLabel: { fontSize: 12, color: '#64748B', fontWeight: '600', marginBottom: 6 },
  qtyInput: {
    borderWidth: 1.5, borderColor: '#E2E8F0', borderRadius: 14,
    paddingVertical: 14, fontSize: 26, fontWeight: '800', textAlign: 'center',
    backgroundColor: '#F8FAFC', color: '#0B2A5B',
  },
  calcPill: {
    backgroundColor: '#DCFCE7', borderRadius: 12,
    paddingHorizontal: 12, paddingVertical: 10, marginTop: 14,
  },
  calcPillNeg: { backgroundColor: '#FEE2E2' },
  calcText: { color: '#15803D', fontWeight: '700', fontSize: 14 },
  calcNeg: { color: '#DC2626' },

  // ── Reasons ───────────────────────────────────────────
  reasons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  reasonBtn: {
    borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 22,
    paddingHorizontal: 16, paddingVertical: 10, backgroundColor: '#F8FAFC',
  },
  reasonBtnActive: {
    backgroundColor: '#0B2A5B', borderColor: '#0B2A5B',
    shadowColor: '#0B2A5B', shadowOpacity: 0.3, shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 }, elevation: 3,
  },
  reasonText: { fontSize: 13, color: '#334155' },
  reasonTextActive: { color: '#fff', fontWeight: '700' },

  // ── Remarks input ─────────────────────────────────────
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
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});