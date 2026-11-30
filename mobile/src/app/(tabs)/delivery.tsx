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

/**
 * Record Delivery Screen (FR11, FR15, FR16, FR17, FR30, NFR1, NFR5, NFR12)
 *
 * Staff enter cases + loose bottles received from a supplier.
 * Total bottles are calculated automatically, stock is incremented in SQLite,
 * and the transaction is queued as PENDING for later sync to MongoDB.
 *
 * UI redesign: "fizz" theme. Same logic and text, new layout and styles.
 */
export default function DeliveryScreen() {
  const { user, deviceId } = useAuth();
  const { products, refresh } = useInventory();
  const { refreshPendingCount, isOnline, syncNow } = useSync();

  const [selectedProductId, setSelectedProductId] = useState('');
  const [cases, setCases] = useState('');
  const [looseBottles, setLooseBottles] = useState('');
  const [referenceTag, setReferenceTag] = useState(''); // FR30: Supplier DR / Waybill
  const [submitting, setSubmitting] = useState(false);

  const selectedProduct = products.find((p) => p.id === selectedProductId);
  const casesNum = parseInt(cases) || 0;
  const looseNum = parseInt(looseBottles) || 0;
  const totalBottles = selectedProduct
    ? toTotalBottles(casesNum, looseNum, selectedProduct.units_per_case)
    : 0;

  async function handleSubmit() {
    if (!selectedProductId) {
      Alert.alert('Required', 'Please select a product.');
      return;
    }
    if (!isValidQuantity(casesNum, looseNum)) {
      Alert.alert('Invalid Quantity', 'Enter at least 1 case or 1 bottle.');
      return;
    }

    setSubmitting(true);
    try {
      const product = await getProductById(selectedProductId);
      if (!product) throw new Error('Product not found');

      await recordTransaction(
        {
          product_id: selectedProductId,
          transaction_type: 'DELIVERY',
          cases: casesNum,
          loose_bottles: looseNum,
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
        syncNow().catch((err) => console.warn('[Delivery] Background sync error:', err));
      }

      // Reset form
      setCases('');
      setLooseBottles('');
      setReferenceTag('');
      setSelectedProductId('');

      Alert.alert(
        'Delivery Recorded ✓',
        `Added ${formatStock(totalBottles, product.units_per_case)} of ${product.brand_name} ${product.product_name}.`
      );
    } catch (err) {
      Alert.alert('Error', 'Failed to record delivery. Please try again.');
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
      {/* ── Product picker ── */}
      <View style={styles.card}>
        <SectionLabel text="SELECT PRODUCT" icon="pricetag-outline" />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
          {products.map((p) => (
            <TouchableOpacity
              key={p.id}
              style={[styles.chip, selectedProductId === p.id && styles.chipSelected]}
              onPress={() => setSelectedProductId(p.id)}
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
            <Ionicons name="cube-outline" size={16} color="#1D4ED8" />
            <Text style={styles.stockInfoText}>
              Current stock: {formatStock(selectedProduct.local_stock_bottles, selectedProduct.units_per_case)}
            </Text>
          </View>
        )}
      </View>

      {/* ── Quantity ── */}
      <View style={styles.card}>
        <SectionLabel text="QUANTITY RECEIVED" icon="layers-outline" />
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

        {selectedProduct && totalBottles > 0 && (
          <View style={styles.totalPill}>
            <Ionicons name="checkmark-circle" size={18} color="#16A34A" />
            <Text style={styles.totalCalc}>
              = {totalBottles} bottles total ({formatStock(totalBottles, selectedProduct.units_per_case)})
            </Text>
          </View>
        )}
      </View>

      {/* ── Supplier reference ── */}
      <View style={styles.card}>
        <SectionLabel text="SUPPLIER REFERENCE (optional)" icon="document-text-outline" />
        <TextInput
          style={styles.input}
          placeholder="DR #, Waybill # or Supplier name"
          placeholderTextColor="#94A3B8"
          value={referenceTag}
          onChangeText={setReferenceTag}
        />
      </View>

      <TouchableOpacity
        style={[styles.button, submitting && styles.buttonDisabled]}
        onPress={handleSubmit}
        disabled={submitting}
        activeOpacity={0.85}
      >
        {submitting ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <>
            <Text style={styles.buttonText}>Record Delivery</Text>
          </>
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
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: '#EFF6FF', borderLeftWidth: 4, borderLeftColor: '#2563EB',
    borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, marginTop: 14,
  },
  stockInfoText: { color: '#1D4ED8', fontSize: 13, fontWeight: '600' },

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
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: '#DCFCE7', borderRadius: 12,
    paddingHorizontal: 12, paddingVertical: 10, marginTop: 14,
  },
  totalCalc: { color: '#15803D', fontWeight: '700', fontSize: 14, flex: 1 },

  // ── Reference input ───────────────────────────────────
  input: {
    borderWidth: 1.5, borderColor: '#E2E8F0', borderRadius: 14,
    paddingHorizontal: 14, paddingVertical: 14, fontSize: 15,
    backgroundColor: '#F8FAFC', color: '#0F172A',
  },

  // ── Submit button ─────────────────────────────────────
  button: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
    backgroundColor: '#2563EB', borderRadius: 28, paddingVertical: 17, marginTop: 6,
    shadowColor: '#2563EB', shadowOpacity: 0.35, shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 }, elevation: 5,
  },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});