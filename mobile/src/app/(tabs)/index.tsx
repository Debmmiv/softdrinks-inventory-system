import { useState, useCallback } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, TextInput,
  StyleSheet, ActivityIndicator, RefreshControl,
} from 'react-native';
import { useRouter, useNavigation, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../client/context/AuthContext';
import { useInventory } from '../../client/context/InventoryContext';
import { useSync } from '../../client/context/SyncContext';
import { formatStock } from '../../client/utils/calculations';
import { fetchDiscrepanciesApi } from '../../client/api/syncApi';
import type { Product } from '../../client/types/inventory';

/**
 * Dashboard / Home Screen (FR15, FR16, FR26, FR27, NFR1, NFR5)
 * Shows stock summary, low-stock alerts, real-time search, and quick-action buttons.
 *
 * UI redesign: "fizz" theme. Same logic and text, new layout and styles.
 * The whole screen now scrolls together (header content lives in the list header).
 */
export default function DashboardScreen() {
  const router = useRouter();
  const navigation = useNavigation<any>();
  const { user } = useAuth();
  const { products, lowStockProducts, isLoading, refresh, search } = useInventory();
  const { pendingCount, isOnline, syncNow } = useSync();

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Product[]>([]);
  const [searching, setSearching] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [openDiscrepancies, setOpenDiscrepancies] = useState(0);

  // NFR13: owners see unresolved concurrency deficits the moment they open the dashboard.
  // Best-effort: silent when offline or when the call fails, the screen itself shows errors.
  useFocusEffect(
    useCallback(() => {
      if (user?.role !== 'owner/manager' || !isOnline) return;
      let active = true;
      fetchDiscrepanciesApi('open')
        .then((res) => active && setOpenDiscrepancies(res.open_count))
        .catch(() => {});
      return () => {
        active = false;
      };
    }, [user?.role, isOnline])
  );

  // FR27: Real-time search with debounce-like approach
  const handleSearch = useCallback(async (text: string) => {
    setSearchQuery(text);
    if (!text.trim()) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const results = await search(text);
    setSearchResults(results);
    setSearching(false);
  }, [search]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      if (isOnline) {
        await syncNow();
      } else {
        await refresh();
      }
    } finally {
      setRefreshing(false);
    }
  }, [isOnline, syncNow, refresh]);

  const displayList = searchQuery.trim() ? searchResults : products;

  const header = (
    <View>
      {/* Hero: greeting, role, status and low-stock alert */}
      <View style={styles.hero}>
        <View style={styles.bubbleLg} />
        <View style={styles.bubbleMd} />
        <View style={styles.bubbleSm} />

        <View style={[styles.statusPill, isOnline ? styles.pillOnline : styles.pillOffline]}>
          <Ionicons
            name={isOnline ? 'wifi' : 'wifi-outline'}
            size={13}
            color={isOnline ? '#86EFAC' : '#FCA5A5'}
          />
          <Text style={[styles.statusText, { color: isOnline ? '#86EFAC' : '#FCA5A5' }]}>
            {isOnline ? 'Online' : 'Offline'}
            {pendingCount > 0 && ` · ${pendingCount} pending sync`}
          </Text>
        </View>

        <View style={styles.headerRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.greeting}>Hello, {user?.full_name?.split(' ')[0]} 👋</Text>
            <Text style={styles.role}>{user?.role}</Text>
          </View>
          {lowStockProducts.length > 0 && (
            <View style={styles.alertBadge}>
              <Ionicons name="warning-outline" size={14} color="#DC2626" />
              <Text style={styles.alertText}>{lowStockProducts.length} low stock</Text>
            </View>
          )}
        </View>
      </View>

      {/* Owner-only: unresolved stock discrepancies (NFR13) */}
      {user?.role === 'owner/manager' && openDiscrepancies > 0 && (
        <TouchableOpacity
          style={styles.discrepancyBanner}
          onPress={() => router.push('/(owner)/discrepancies' as any)}
          activeOpacity={0.8}
        >
          <Ionicons name="alert-circle" size={20} color="#B91C1C" />
          <Text style={styles.discrepancyText}>
            {openDiscrepancies} stock discrepanc{openDiscrepancies === 1 ? 'y needs' : 'ies need'} review
          </Text>
          <Ionicons name="chevron-forward" size={16} color="#B91C1C" />
        </TouchableOpacity>
      )}

      {/* Quick actions */}
      <View style={styles.actionsRow}>
        <QuickAction label="Delivery" icon="archive-outline" color="#2563EB" onPress={() => navigation.navigate('delivery')} />
        <QuickAction label="Release" icon="exit-outline" color="#2563EB" onPress={() => navigation.navigate('release')} />
        <QuickAction label="Adjust" icon="swap-vertical-outline" color="#2563EB" onPress={() => navigation.navigate('adjustment')} />
        <QuickAction label="History" icon="time-outline" color="#2563EB" onPress={() => navigation.navigate('history')} />
      </View>

      {/* Owner: Demand Forecasting Banner */}
      {user?.role === 'owner/manager' && (
        <TouchableOpacity
          style={styles.forecastBannerCard}
          onPress={() => router.push('/(owner)/forecast' as any)}
          activeOpacity={0.85}
        >
          <View style={styles.forecastIconWrap}>
            <Ionicons name="trending-up" size={20} color="#FFFFFF" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.forecastBannerTitle}>Demand Forecasting</Text>
            <Text style={styles.forecastBannerSub}>Predict daily consumption & stockout dates</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color="#BFDBFE" />
        </TouchableOpacity>
      )}

      {/* Real-time search bar (FR27) */}
      <View style={styles.searchBar}>
        <Ionicons name="search-outline" size={18} color="#2563EB" />
        <TextInput
          style={styles.searchInput}
          placeholder="Search products…"
          placeholderTextColor="#94A3B8"
          value={searchQuery}
          onChangeText={handleSearch}
          clearButtonMode="while-editing"
        />
        {searching && <ActivityIndicator size="small" color="#2563EB" />}
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <FlatList
        data={isLoading ? [] : displayList}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => <ProductCard product={item} />}
        ListHeaderComponent={header}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
        ListEmptyComponent={
          isLoading ? (
            <ActivityIndicator style={styles.loader} color="#2563EB" size="large" />
          ) : (
            <Text style={styles.empty}>
              {searchQuery ? 'No products match your search.' : 'No products found.'}
            </Text>
          )
        }
        contentContainerStyle={styles.list}
      />
    </View>
  );
}

function QuickAction({
  label, icon, color, onPress,
}: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity
      style={[styles.action, { borderBottomColor: color }]}
      onPress={onPress}
      activeOpacity={0.8}
    >
      <View style={[styles.actionIconWrap, { backgroundColor: color + '1A' }]}>
        <Ionicons name={icon} size={22} color={color} />
      </View>
      <Text style={styles.actionLabel}>{label}</Text>
    </TouchableOpacity>
  );
}

function ProductCard({ product }: { product: Product }) {
  const stock = formatStock(product.local_stock_bottles, product.units_per_case);
  const isLow = product.local_stock_bottles <= product.reorder_threshold_bottles;

  return (
    <View style={[styles.card, isLow && styles.cardLow]}>
      <View style={styles.cardLeft}>
        <Text style={styles.cardBrand}>{product.brand_name}</Text>
        <Text style={styles.cardName}>{product.product_name} · {product.bottle_size}</Text>
        {isLow && (
          <Text style={styles.lowLabel}>⚠ Low stock — reorder needed</Text>
        )}
      </View>
      <View style={styles.cardRight}>
        <View style={[styles.stockPill, isLow && styles.stockPillLow]}>
          <Text style={[styles.cardStock, isLow && styles.cardStockLow]}>{stock}</Text>
        </View>
        <Text style={styles.cardPack}>{product.units_per_case} btls/case</Text>
      </View>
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
  list: { paddingHorizontal: 16, paddingBottom: 28 },
  loader: { marginTop: 48 },
  empty: { textAlign: 'center', color: '#94A3B8', marginTop: 40 },

  // ── Hero ──────────────────────────────────────────────
  hero: {
    marginTop: 14,
    backgroundColor: '#0B2A5B',
    borderRadius: 26,
    padding: 18,
    overflow: 'hidden',
    shadowColor: '#0B2A5B',
    shadowOpacity: 0.3,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  bubbleLg: {
    position: 'absolute', right: -34, top: -40, width: 150, height: 150, borderRadius: 75,
    backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.14)',
  },
  bubbleMd: {
    position: 'absolute', right: 70, bottom: -26, width: 72, height: 72, borderRadius: 36,
    backgroundColor: 'rgba(96,165,250,0.12)', borderWidth: 1.5, borderColor: 'rgba(147,197,253,0.3)',
  },
  bubbleSm: {
    position: 'absolute', right: 26, bottom: 30, width: 22, height: 22, borderRadius: 11,
    backgroundColor: 'rgba(255,255,255,0.1)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.25)',
  },
  statusPill: {
    alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: 20, marginBottom: 16,
  },
  pillOnline: { backgroundColor: 'rgba(34,197,94,0.18)' },
  pillOffline: { backgroundColor: 'rgba(248,113,113,0.2)' },
  statusText: { fontSize: 12, fontWeight: '600' },
  headerRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  greeting: { fontSize: 24, fontWeight: '800', color: '#FFFFFF', letterSpacing: -0.4 },
  role: { fontSize: 13, color: '#93C5FD', textTransform: 'capitalize', marginTop: 2 },
  alertBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: '#FEE2E2', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 20,
  },
  alertText: { fontSize: 12, color: '#DC2626', fontWeight: '700' },

  // ── Discrepancy banner ────────────────────────────────
  discrepancyBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#FEF2F2', borderLeftColor: '#DC2626', borderLeftWidth: 4,
    marginTop: 12, paddingHorizontal: 12, paddingVertical: 12,
    borderRadius: 12,
  },
  discrepancyText: { flex: 1, fontSize: 13, fontWeight: '600', color: '#B91C1C' },

  // ── Quick actions ─────────────────────────────────────
  actionsRow: { flexDirection: 'row', gap: 10, marginTop: 14 },
  action: {
    flex: 1, alignItems: 'center', gap: 8,
    backgroundColor: '#FFFFFF', borderRadius: 18,
    paddingVertical: 14, borderBottomWidth: 3,
    ...softShadow,
  },
  actionIconWrap: {
    width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center',
  },
  actionLabel: { fontSize: 12, fontWeight: '700', color: '#334155' },

  // ── Forecast banner ───────────────────────────────────
  forecastBannerCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: '#2563EB', marginTop: 14,
    paddingHorizontal: 14, paddingVertical: 14, borderRadius: 16,
    shadowColor: '#2563EB', shadowOpacity: 0.3, shadowRadius: 10,
    shadowOffset: { width: 0, height: 5 }, elevation: 4,
  },
  forecastIconWrap: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center', justifyContent: 'center',
  },
  forecastBannerTitle: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
  forecastBannerSub: { fontSize: 11, color: '#BFDBFE', marginTop: 2 },

  // ── Search ────────────────────────────────────────────
  searchBar: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: '#FFFFFF', marginTop: 14, marginBottom: 14,
    borderRadius: 28, paddingHorizontal: 16, paddingVertical: 11,
    ...softShadow,
  },
  searchInput: { flex: 1, fontSize: 15, color: '#0F172A', padding: 0 },

  // ── Product cards ─────────────────────────────────────
  card: {
    backgroundColor: '#FFFFFF', borderRadius: 14, padding: 14,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginBottom: 10, borderLeftWidth: 5, borderLeftColor: '#2563EB',
    ...softShadow,
  },
  cardLow: { borderLeftColor: '#DC2626', backgroundColor: '#FFF7F7' },
  cardLeft: { flex: 1, paddingRight: 10 },
  cardBrand: { fontSize: 12, color: '#64748B', fontWeight: '600', letterSpacing: 0.3 },
  cardName: { fontSize: 15, fontWeight: '700', color: '#0F172A', marginTop: 2 },
  lowLabel: { fontSize: 11, color: '#DC2626', fontWeight: '600', marginTop: 5 },
  cardRight: { alignItems: 'flex-end', gap: 5 },
  stockPill: {
    backgroundColor: '#EFF6FF', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10,
  },
  stockPillLow: { backgroundColor: '#FEE2E2' },
  cardStock: { fontSize: 14, fontWeight: '800', color: '#2563EB' },
  cardStockLow: { color: '#DC2626' },
  cardPack: { fontSize: 11, color: '#94A3B8' },
});