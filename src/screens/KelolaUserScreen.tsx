// Tab Kelola Pengguna (Aslab): lihat Asprak & praktikan, tangguhkan/aktifkan akun, dan hapus permanen.
// Mode "Pilih": centang beberapa pengguna (atau Pilih semua hasil filter) lalu tangguhkan/aktifkan/hapus sekaligus.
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
  const [modePilih, setModePilih] = useState(false);
  const [terpilih, setTerpilih] = useState<Set<string>>(new Set());
  const [progres, setProgres] = useState<{ selesai: number; total: number } | null>(null);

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

  const sibukMassal = progres !== null;
  const semuaTerpilih = tampil.length > 0 && tampil.every((u) => terpilih.has(u.uid));
  const dipilih = (users ?? []).filter((u) => terpilih.has(u.uid));
  const jmlTangguhkan = dipilih.filter((u) => !u.suspended).length;
  const jmlAktifkan = dipilih.filter((u) => u.suspended).length;

  const keluarModePilih = () => {
    setModePilih(false);
    setTerpilih(new Set());
  };
  const togglePilih = (uid: string) =>
    setTerpilih((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  const togglePilihSemua = () =>
    setTerpilih((prev) => {
      const next = new Set(prev);
      if (semuaTerpilih) tampil.forEach((u) => next.delete(u.uid));
      else tampil.forEach((u) => next.add(u.uid));
      return next;
    });

  /** Jalankan aksi untuk banyak pengguna (maks. 3 bersamaan), lalu tampilkan ringkasan hasil. */
  const jalankanMassal = async (
    target: Pengguna[],
    aksi: (u: Pengguna) => Promise<unknown>,
    judulHasil: string,
  ) => {
    const gagal: string[] = [];
    let selesai = 0;
    let berhasil = 0;
    let i = 0;
    setProgres({ selesai: 0, total: target.length });
    const pekerja = async () => {
      while (i < target.length) {
        const u = target[i++];
        try {
          await aksi(u);
          berhasil += 1;
        } catch (e) {
          gagal.push(`${u.nama}: ${(e as Error)?.message || 'gagal'}`);
        }
        selesai += 1;
        setProgres({ selesai, total: target.length });
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, target.length) }, pekerja));
    setProgres(null);
    await muat('refresh');
    setTerpilih(new Set());
    Alert.alert(
      judulHasil,
      `${berhasil} berhasil${gagal.length ? `, ${gagal.length} gagal:\n• ${gagal.slice(0, 5).join('\n• ')}${gagal.length > 5 ? '\n• ...' : ''}` : '.'}`,
    );
  };

  const massalTangguh = (tangguhkan: boolean) => {
    const target = dipilih.filter((u) => u.suspended !== tangguhkan);
    if (target.length === 0) return;
    Alert.alert(
      tangguhkan ? `Tangguhkan ${target.length} akun?` : `Aktifkan ${target.length} akun?`,
      tangguhkan
        ? 'Akun-akun ini tidak akan bisa login dan sesi yang sedang terbuka akan dikeluarkan. Data tetap tersimpan dan bisa diaktifkan kembali.'
        : 'Akun-akun ini akan bisa login dan memakai aplikasi lagi.',
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: tangguhkan ? 'Tangguhkan' : 'Aktifkan',
          style: tangguhkan ? 'destructive' : 'default',
          onPress: () =>
            jalankanMassal(target, (u) => tangguhkanPengguna(u.uid, tangguhkan), tangguhkan ? 'Penangguhan selesai' : 'Aktivasi selesai'),
        },
      ],
    );
  };

  const massalHapus = () => {
    if (dipilih.length === 0) return;
    Alert.alert(
      `Hapus ${dipilih.length} pengguna permanen?`,
      'Semua akun terpilih akan dihapus dari Firebase Authentication dan Firestore, termasuk keanggotaan kelasnya. Tindakan ini TIDAK dapat dibatalkan. Riwayat presensi yang sudah tercatat tetap disimpan sebagai arsip.',
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Hapus Permanen',
          style: 'destructive',
          onPress: () => jalankanMassal(dipilih, (u) => hapusPengguna(u.uid), 'Penghapusan selesai'),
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
        contentContainerStyle={[styles.content, { paddingTop: insets.top + 16, paddingBottom: layout.tabBarSpace + (modePilih ? 90 : 0) }]}
        data={tampil}
        extraData={`${modePilih}:${terpilih.size}:${sibukMassal}`}
        keyExtractor={(u) => u.uid}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => muat('refresh')} />}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListHeaderComponent={
          <View style={styles.headerBlock}>
            <View style={styles.titleRow}>
              <Text style={[styles.title, styles.flex]} accessibilityRole="header">
                Kelola Pengguna
              </Text>
              <Pressable
                onPress={() => (modePilih ? keluarModePilih() : setModePilih(true))}
                disabled={sibukMassal}
                style={({ pressed }) => [styles.pilihBtn, modePilih && styles.pilihBtnAktif, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={modePilih ? 'Selesai memilih' : 'Pilih beberapa pengguna'}
              >
                <Ionicons
                  name={modePilih ? 'close' : 'checkbox-outline'}
                  size={15}
                  color={modePilih ? colors.onPrimary : colors.primaryText}
                />
                <Text style={[styles.pilihText, modePilih && { color: colors.onPrimary }]}>
                  {modePilih ? 'Selesai' : 'Pilih'}
                </Text>
              </Pressable>
            </View>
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

            {modePilih ? (
              <Pressable
                onPress={togglePilihSemua}
                disabled={tampil.length === 0 || sibukMassal}
                style={styles.semuaRow}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: semuaTerpilih }}
                accessibilityLabel="Pilih semua pengguna yang tampil"
              >
                <Ionicons
                  name={semuaTerpilih ? 'checkbox' : 'square-outline'}
                  size={22}
                  color={semuaTerpilih ? colors.primary : colors.textSecondary}
                />
                <Text style={styles.semuaText}>
                  Pilih semua ({tampil.length}) · {terpilih.size} terpilih
                </Text>
              </Pressable>
            ) : null}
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
            <Pressable
              onPress={modePilih ? () => togglePilih(u.uid) : undefined}
              disabled={!modePilih || sibukMassal}
              style={[styles.card, u.suspended && styles.cardTangguh, modePilih && terpilih.has(u.uid) && styles.cardDipilih]}
              accessibilityRole={modePilih ? 'checkbox' : undefined}
              accessibilityState={modePilih ? { checked: terpilih.has(u.uid) } : undefined}
            >
              <View style={styles.cardTop}>
                {modePilih ? (
                  <Ionicons
                    name={terpilih.has(u.uid) ? 'checkbox' : 'square-outline'}
                    size={24}
                    color={terpilih.has(u.uid) ? colors.primary : colors.textSecondary}
                  />
                ) : null}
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

              {modePilih ? null : (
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
              )}
            </Pressable>
          );
        }}
      />

      {modePilih ? (
        <View style={[styles.bar, { bottom: insets.bottom + 92 }]}>
          {sibukMassal ? (
            <View style={styles.barBusy}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={styles.barText}>
                Memproses {progres?.selesai}/{progres?.total}...
              </Text>
            </View>
          ) : (
            <>
              <Text style={styles.barText}>{terpilih.size} dipilih</Text>
              <View style={styles.barActions}>
                <Pressable
                  onPress={() => massalTangguh(true)}
                  disabled={jmlTangguhkan === 0}
                  style={({ pressed }) => [styles.barBtn, pressed && styles.pressed, jmlTangguhkan === 0 && styles.disabled]}
                  accessibilityRole="button"
                >
                  <Ionicons name="ban-outline" size={15} color={colors.primaryText} />
                  <Text style={styles.barBtnText} numberOfLines={1} adjustsFontSizeToFit>Tangguhkan ({jmlTangguhkan})</Text>
                </Pressable>
                <Pressable
                  onPress={() => massalTangguh(false)}
                  disabled={jmlAktifkan === 0}
                  style={({ pressed }) => [styles.barBtn, pressed && styles.pressed, jmlAktifkan === 0 && styles.disabled]}
                  accessibilityRole="button"
                >
                  <Ionicons name="checkmark-circle-outline" size={15} color={colors.primaryText} />
                  <Text style={styles.barBtnText} numberOfLines={1} adjustsFontSizeToFit>Aktifkan ({jmlAktifkan})</Text>
                </Pressable>
                <Pressable
                  onPress={massalHapus}
                  disabled={terpilih.size === 0}
                  style={({ pressed }) => [
                    styles.barBtn,
                    styles.actionDanger,
                    pressed && styles.pressed,
                    terpilih.size === 0 && styles.disabled,
                  ]}
                  accessibilityRole="button"
                >
                  <Ionicons name="trash-outline" size={15} color={colors.danger} />
                  <Text style={[styles.barBtnText, { color: colors.danger }]} numberOfLines={1} adjustsFontSizeToFit>Hapus ({terpilih.size})</Text>
                </Pressable>
              </View>
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  content: { paddingHorizontal: layout.screenPadding },
  headerBlock: { gap: 10, marginBottom: 14 },
  title: { ...text.screenTitle, fontSize: 22 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  pilihBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    minHeight: 36,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  pilihBtnAktif: { backgroundColor: colors.primary, borderColor: colors.primary },
  pilihText: { fontSize: 13, fontFamily: font.bold, color: colors.primaryText },
  semuaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: radius.input,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  semuaText: { fontSize: 13, fontFamily: font.semibold, color: colors.text },
  cardDipilih: { borderColor: colors.primary, borderWidth: 2 },
  bar: {
    position: 'absolute',
    left: layout.screenPadding,
    right: layout.screenPadding,
    padding: 12,
    gap: 10,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  barBusy: { flexDirection: 'row', alignItems: 'center', gap: 10, justifyContent: 'center', paddingVertical: 8 },
  barText: { fontSize: 13, fontFamily: font.semibold, color: colors.text },
  barBtnText: { fontSize: 12, fontFamily: font.bold, color: colors.primaryText, flexShrink: 1 },
  barActions: { flexDirection: 'row', gap: 8 },
  barBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: 40,
    paddingHorizontal: 4,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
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
