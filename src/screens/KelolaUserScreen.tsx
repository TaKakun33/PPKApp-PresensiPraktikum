// Tab Kelola Pengguna (Aslab): lihat Asprak & praktikan, tangguhkan/aktifkan akun, dan hapus permanen.
// Penghapusan menghapus akun Firebase Auth + data Firestore-nya lewat backend (src/services/userManagementService.ts).
import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import LoadingState from '../components/LoadingState';
import { colors, font, layout, radius, text } from '../constants/theme';
import {
  ambilDaftarPengguna,
  hapusPengguna,
  tangguhkanPengguna,
  type Pengguna,
  type RolePengguna,
} from '../services/userManagementService';

type Filter = 'semua' | RolePengguna | 'ditangguhkan';

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'semua', label: 'Semua' },
  { key: 'praktikan', label: 'Praktikan' },
  { key: 'asisten', label: 'Asisten' },
  { key: 'ditangguhkan', label: 'Ditangguhkan' },
];

const LABEL_ROLE: Record<RolePengguna, string> = { praktikan: 'Praktikan', asisten: 'Asisten' };

export default function KelolaUserScreen() {
  const insets = useSafeAreaInsets();
  const [users, setUsers] = useState<Pengguna[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<Filter>('semua');
  const [cari, setCari] = useState('');
  const [sibukUid, setSibukUid] = useState<string | null>(null);

  const muat = useCallback(async (mode: 'awal' | 'refresh') => {
    if (mode === 'refresh') setRefreshing(true);
    try {
      setUsers(await ambilDaftarPengguna());
      setError(null);
    } catch (e) {
      setError((e as Error)?.message || 'Gagal memuat daftar pengguna.');
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    muat('awal');
  }, [muat]);

  const tampil = useMemo(() => {
    const q = cari.trim().toLowerCase();
    return (users ?? []).filter((u) => {
      if (filter === 'ditangguhkan' ? !u.suspended : filter !== 'semua' && u.role !== filter) return false;
      if (!q) return true;
      return [u.nama, u.email, u.nim ?? ''].some((v) => v.toLowerCase().includes(q));
    });
  }, [users, filter, cari]);

  const jumlah = (f: Filter) =>
    (users ?? []).filter((u) => (f === 'semua' ? true : f === 'ditangguhkan' ? u.suspended : u.role === f)).length;

  const ubahTangguh = (u: Pengguna) => {
    const tangguhkan = !u.suspended;
    Alert.alert(
      tangguhkan ? 'Tangguhkan akun?' : 'Aktifkan kembali akun?',
      tangguhkan
        ? `${u.nama} (${LABEL_ROLE[u.role]}) tidak akan bisa login dan sesi yang sedang terbuka akan dikeluarkan. Data tetap tersimpan dan akun bisa diaktifkan kembali kapan saja.`
        : `${u.nama} akan bisa login dan memakai aplikasi lagi.`,
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: tangguhkan ? 'Tangguhkan' : 'Aktifkan',
          style: tangguhkan ? 'destructive' : 'default',
          onPress: async () => {
            setSibukUid(u.uid);
            try {
              await tangguhkanPengguna(u.uid, tangguhkan);
              setUsers((prev) => prev?.map((x) => (x.uid === u.uid ? { ...x, suspended: tangguhkan } : x)) ?? prev);
            } catch (e) {
              Alert.alert('Gagal', (e as Error)?.message || 'Status akun tidak dapat diubah.');
            } finally {
              setSibukUid(null);
            }
          },
        },
      ],
    );
  };

  const hapus = (u: Pengguna) => {
    Alert.alert(
      'Hapus pengguna permanen?',
      `${u.nama} (${u.email}) akan dihapus dari Firebase Authentication dan Firestore, termasuk keanggotaan kelasnya. Tindakan ini TIDAK dapat dibatalkan. Riwayat presensi yang sudah tercatat tetap disimpan sebagai arsip.`,
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Hapus Permanen',
          style: 'destructive',
          onPress: async () => {
            setSibukUid(u.uid);
            try {
              await hapusPengguna(u.uid);
              setUsers((prev) => prev?.filter((x) => x.uid !== u.uid) ?? prev);
            } catch (e) {
              Alert.alert('Gagal menghapus', (e as Error)?.message || 'Pengguna tidak dapat dihapus.');
            } finally {
              setSibukUid(null);
            }
          },
        },
      ],
    );
  };

  if (error && users === null) {
    return (
      <View style={styles.screen}>
        <ErrorState
          message={error}
          onRetry={() => {
            setError(null);
            muat('awal');
          }}
        />
      </View>
    );
  }
  if (users === null) return <LoadingState message="Memuat daftar pengguna..." />;

  return (
    <View style={styles.screen}>
      <FlatList
        style={styles.flex}
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 16, paddingBottom: layout.tabBarSpace }]}
        data={tampil}
        keyExtractor={(u) => u.uid}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => muat('refresh')} />}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListHeaderComponent={
          <View style={styles.headerBlock}>
            <Text style={styles.title} accessibilityRole="header">
              Kelola Pengguna
            </Text>
            <Text style={styles.subtitle}>
              {jumlah('praktikan')} praktikan · {jumlah('asisten')} asisten · {jumlah('ditangguhkan')} ditangguhkan
            </Text>

            {error ? <Text style={styles.errorText}>{error}</Text> : null}

            <View style={styles.searchBox}>
              <Ionicons name="search-outline" size={16} color={colors.textSecondary} />
              <TextInput
                style={styles.searchInput}
                value={cari}
                onChangeText={setCari}
                placeholder="Cari nama, email, atau NIM"
                placeholderTextColor={colors.placeholder}
                autoCapitalize="none"
                autoCorrect={false}
                accessibilityLabel="Cari pengguna"
              />
            </View>

            <View style={styles.filterRow}>
              {FILTERS.map((f) => {
                const aktif = filter === f.key;
                return (
                  <Pressable
                    key={f.key}
                    onPress={() => setFilter(f.key)}
                    style={[styles.chip, aktif && styles.chipAktif]}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: aktif }}
                  >
                    <Text style={[styles.chipText, aktif && styles.chipTextAktif]}>
                      {f.label} ({jumlah(f.key)})
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        }
        ListEmptyComponent={
          <EmptyState
            icon="people-outline"
            title="Tidak ada pengguna"
            message="Tidak ada pengguna yang cocok dengan pencarian atau filter ini."
          />
        }
        renderItem={({ item: u }) => {
          const sibuk = sibukUid === u.uid;
          return (
            <View style={[styles.card, u.suspended && styles.cardTangguh]}>
              <View style={styles.cardTop}>
                <View style={styles.avatar}>
                  <Text style={styles.avatarText}>{(u.nama || '?').trim().charAt(0).toUpperCase() || '?'}</Text>
                </View>
                <View style={styles.flex}>
                  <Text style={styles.nama} numberOfLines={1}>
                    {u.nama || 'Tanpa nama'}
                  </Text>
                  <Text style={styles.sub} numberOfLines={1}>
                    {u.email}
                  </Text>
                  {u.nim ? (
                    <Text style={styles.sub} numberOfLines={1}>
                      NIM {u.nim}
                    </Text>
                  ) : null}
                </View>
                <View style={styles.badges}>
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{LABEL_ROLE[u.role]}</Text>
                  </View>
                  {u.suspended ? (
                    <View style={[styles.badge, styles.badgeDanger]}>
                      <Text style={[styles.badgeText, styles.badgeDangerText]}>Ditangguhkan</Text>
                    </View>
                  ) : null}
                </View>
              </View>

              <View style={styles.actions}>
                <Pressable
                  onPress={() => ubahTangguh(u)}
                  disabled={sibuk}
                  style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed, sibuk && styles.disabled]}
                  accessibilityRole="button"
                  accessibilityLabel={`${u.suspended ? 'Aktifkan' : 'Tangguhkan'} ${u.nama}`}
                >
                  {sibuk ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : (
                    <Ionicons
                      name={u.suspended ? 'checkmark-circle-outline' : 'ban-outline'}
                      size={15}
                      color={colors.primaryText}
                    />
                  )}
                  <Text style={styles.actionText}>{u.suspended ? 'Aktifkan' : 'Tangguhkan'}</Text>
                </Pressable>
                <Pressable
                  onPress={() => hapus(u)}
                  disabled={sibuk}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    styles.actionDanger,
                    pressed && styles.pressed,
                    sibuk && styles.disabled,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Hapus permanen ${u.nama}`}
                >
                  <Ionicons name="trash-outline" size={15} color={colors.danger} />
                  <Text style={[styles.actionText, { color: colors.danger }]}>Hapus</Text>
                </Pressable>
              </View>
            </View>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  content: { paddingHorizontal: layout.screenPadding },
  headerBlock: { gap: 10, marginBottom: 14 },
  title: { ...text.screenTitle, fontSize: 22 },
  subtitle: { ...text.caption },
  errorText: { ...text.caption, color: colors.danger },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    borderRadius: radius.input,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  searchInput: { flex: 1, paddingVertical: 11, fontFamily: font.medium, fontSize: 14, color: colors.text },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  chipAktif: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 12, fontFamily: font.semibold, color: colors.textSecondary },
  chipTextAktif: { color: colors.onPrimary },
  separator: { height: 10 },
  card: {
    padding: 14,
    gap: 12,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  cardTangguh: { borderColor: colors.dangerBorder, backgroundColor: colors.dangerTint },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.tint,
  },
  avatarText: { fontSize: 16, fontFamily: font.extraBold, color: colors.text },
  nama: { fontSize: 14, fontFamily: font.bold, color: colors.text },
  sub: { ...text.caption },
  badges: { alignItems: 'flex-end', gap: 4 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: colors.tint },
  badgeText: { fontSize: 10, fontFamily: font.bold, color: colors.secondaryText },
  badgeDanger: { backgroundColor: colors.dangerTint, borderWidth: 1, borderColor: colors.dangerBorder },
  badgeDangerText: { color: colors.danger },
  actions: { flexDirection: 'row', gap: 10 },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 40,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  actionDanger: { borderColor: colors.dangerBorder },
  actionText: { fontSize: 13, fontFamily: font.bold, color: colors.primaryText },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.5 },
});
