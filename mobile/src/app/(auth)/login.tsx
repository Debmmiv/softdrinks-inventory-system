import { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../client/context/AuthContext';

/**
 * Login Screen (FR2, FR3, FR4)
 *
 * Phase 1: Authenticates against mock users or SQLite users_cache.
 * Phase 2: Will try POST /api/auth/login first when online, then fall back to cache.
 *
 * Credentials for Phase 1 testing:
 *   Owner  → username: owner  / password: owner123
 *   Staff  → username: staff  / password: staff123
 *
 * UI redesign: "fizz" theme. Same logic and text, new layout and styles.
 */
export default function LoginScreen() {
  const { login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleLogin() {
    if (!username.trim() || !password.trim()) {
      Alert.alert('Required', 'Please enter your username and password.');
      return;
    }

    setLoading(true);
    const result = await login(username.trim(), password);
    setLoading(false);

    if (!result.success) {
      Alert.alert('Login Failed', result.error ?? 'Invalid credentials.');
    }
    // On success, the RootNavigator in _layout.tsx automatically redirects to (tabs)
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* Decorative bubbles */}
      <View style={styles.bubbleLg} />
      <View style={styles.bubbleMd} />
      <View style={styles.bubbleSm} />

      <View style={styles.card}>
        {/* Logo badge */}
        <View style={styles.logoWrap}>
          <View style={styles.logo}>
            <Ionicons name="cube" size={30} color="#FFFFFF" />
          </View>
        </View>

        {/* Header */}
        <Text style={styles.title}>Softdrinks Inventory</Text>
        <Text style={styles.subtitle}>Gusa Wholesale Depot</Text>

        {/* Form */}
        <View style={styles.inputWrap}>
          <Ionicons name="person-outline" size={20} color="#2563EB" />
          <TextInput
            style={styles.input}
            placeholder="Username"
            placeholderTextColor="#94A3B8"
            autoCapitalize="none"
            autoCorrect={false}
            value={username}
            onChangeText={setUsername}
            editable={!loading}
          />
        </View>
        <View style={styles.inputWrap}>
          <Ionicons name="lock-closed-outline" size={20} color="#2563EB" />
          <TextInput
            style={styles.input}
            placeholder="Password"
            placeholderTextColor="#94A3B8"
            secureTextEntry
            value={password}
            onChangeText={setPassword}
            editable={!loading}
            onSubmitEditing={handleLogin}
            returnKeyType="done"
          />
        </View>

        <TouchableOpacity
          style={[styles.button, loading && styles.buttonDisabled]}
          onPress={handleLogin}
          disabled={loading}
          activeOpacity={0.85}
        >
          {loading ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.buttonText}>Log In</Text>
          )}
        </TouchableOpacity>

        <Text style={styles.note}>
          No public registration. Contact your manager for access.
        </Text>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0B2A5B',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    overflow: 'hidden',
  },

  // ── Decorative bubbles ────────────────────────────────
  bubbleLg: {
    position: 'absolute', right: -70, top: -60, width: 260, height: 260, borderRadius: 130,
    backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.14)',
  },
  bubbleMd: {
    position: 'absolute', left: -50, bottom: 90, width: 160, height: 160, borderRadius: 80,
    backgroundColor: 'rgba(96,165,250,0.1)', borderWidth: 1.5, borderColor: 'rgba(147,197,253,0.28)',
  },
  bubbleSm: {
    position: 'absolute', right: 50, bottom: 70, width: 36, height: 36, borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.08)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.22)',
  },

  // ── Card ──────────────────────────────────────────────
  card: {
    width: '100%',
    backgroundColor: '#fff',
    borderRadius: 28,
    paddingHorizontal: 26,
    paddingTop: 52,
    paddingBottom: 26,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 12 },
    elevation: 10,
  },
  logoWrap: {
    position: 'absolute', top: -34, left: 0, right: 0, alignItems: 'center',
  },
  logo: {
    width: 68, height: 68, borderRadius: 34, backgroundColor: '#2563EB',
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 5, borderColor: '#0B2A5B',
    shadowColor: '#2563EB', shadowOpacity: 0.4, shadowRadius: 10,
    shadowOffset: { width: 0, height: 5 }, elevation: 6,
  },
  title: {
    fontSize: 24,
    fontWeight: '800',
    color: '#0B2A5B',
    textAlign: 'center',
    letterSpacing: -0.4,
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    marginBottom: 28,
  },

  // ── Inputs ────────────────────────────────────────────
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    paddingHorizontal: 16,
    backgroundColor: '#F8FAFC',
    marginBottom: 14,
  },
  input: {
    flex: 1,
    paddingVertical: 15,
    fontSize: 15,
    color: '#0F172A',
  },

  // ── Button ────────────────────────────────────────────
  button: {
    backgroundColor: '#2563EB',
    borderRadius: 28,
    paddingVertical: 17,
    alignItems: 'center',
    marginTop: 8,
    shadowColor: '#2563EB',
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 5,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  note: {
    fontSize: 11,
    color: '#94A3B8',
    textAlign: 'center',
    marginTop: 20,
  },
});