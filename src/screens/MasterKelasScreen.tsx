// Tab & layar Master Kelas untuk Aslab:
// - Lihat seluruh kelas per mata kuliah (real-time dari Firestore, disaring sesuai cakupan Aslab).
// - Tambah kelas baru (satuan maupun beberapa kode sekaligus, mendukung A1–F2 / A–E) lewat backend Admin SDK.
// - Hapus kelas (otomatis membersihkan peserta & enrollment; ditolak bila ada sesi aktif).
// - Masukkan praktikan yang sudah terdaftar ke kelas berdasarkan NIM (aturan 1 kelas per matkul).
import Ionicons from '@expo/vector-icons/Ionicons';
import { collection, onSnapshot, type FirestoreError } from '@react-native-firebase/firestore';
import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import LoadingState from '../components/LoadingState';
import PrimaryButton from '../components/PrimaryButton';
import { colors, font, layout, radius, text } from '../constants/theme';
import { useAuth } from '../context/AuthContext';
import { KODE_KELAS, kodeKelasValid, MAKS_ASISTEN_KELAS } from '../lib/constants';
import { db } from '../lib/firebase';
import type { ClassDoc } from '../lib/types';
import { asistenIdsKelas, labelKelas, pesanFirestore, slugPraktikum } from '../services/classService';
import {
  assignPraktikanExisting,
  buatKelasBackend,
  hapusKelasBackend,
} from '../services/labDistributionService';

function mapClassDoc(id: string, raw: Record<string, unknown> | undefined): ClassDoc {
  const d = (raw ?? {}) as Partial<ClassDoc>;
  return {
    id,
    namaKelas: typeof d.namaKelas === 'string' ? d.namaKelas : '',
    praktikum: typeof d.praktikum === 'string' ? d.praktikum : '',
    asistenId: typeof d.asistenId === 'string' ? d.asistenId : '',
    asistenIds: asistenIdsKelas(d),
    pesertaIds: Array.isArray(d.pesertaIds) ? d.pesertaIds : [],
    kode: typeof d.kode === 'string' ? d.kode : undefined,
    praktikumId: typeof d.praktikumId === 'string' ? d.praktikumId : undefined,
  };
}

function slugDariKelas(cls: ClassDoc): string {
  if (cls.praktikumId) return cls.praktikumId;
  if (cls.praktikum) return slugPraktikum(cls.praktikum);
  const idx = cls.id.lastIndexOf('_');
  return idx > 0 ? cls.id.slice(0, idx) : '';
}

function TambahKelasModal({
  saranPraktikum,
  onClose,
}: {
  saranPraktikum: string[];
  onClose: () => void;
}) {
  const [praktikum, setPraktikum] = useState(saranPraktikum[0] ?? '');
  const [kodeDipilih, setKodeDipilih] = useState<string[]>(['A1']);
  const [kodeManual, setKodeManual] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleKode = (k: string) => {
    setKodeDipilih((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));
  };

  const tambahKodeManual = () => {
    const bersih = kodeManual.trim().toUpperCase();
    if (!bersih) return;
    if (!kodeKelasValid(bersih)) {
      setError('Kode kelas tidak valid. Gunakan 1 huruf atau huruf+angka (contoh: A1–F2, G1, A–E).');
      return;
    }
    setError(null);
    setKodeDipilih((prev) => (prev.includes(bersih) ? prev : [...prev, bersih]));
    setKodeManual('');
  };

  const simpan = async () => {
    const nama = praktikum.trim().replace(/\s+/g, ' ');
    const targetKodes = [...kodeDipilih];
    const manualBersih = kodeManual.trim().toUpperCase();
    if (manualBersih && kodeKelasValid(manualBersih) && !targetKodes.includes(manualBersih)) {
      targetKodes.push(manualBersih);
    }

    if (!nama) {
      setError('Nama mata kuliah praktikum wajib diisi.');
      return;
    }
    if (targetKodes.length === 0) {
      setError('Pilih atau ketik minimal satu kode kelas (contoh: A1, A2, B1).');
      return;
    }

    setSaving(true);
    setError(null);
    const gagal: string[] = [];
    let berhasil = 0;

    for (const kode of targetKodes) {
      try {
        await buatKelasBackend({ praktikum: nama, kode });
        berhasil += 1;
      } catch (e) {
        gagal.push(`Kelas ${kode}: ${(e as Error)?.message || 'gagal dibuat'}`);
      }
    }

    setSaving(false);
    if (gagal.length === 0) {
      onClose();
      return;
    }

    setError(
      (berhasil > 0 ? `${berhasil} kelas berhasil dibuat.\n` : '') +
        `${gagal.length} gagal:\n• ${gagal.join('\n• ')}`,
    );
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}
      >
        <View style={styles.modal}>
          <Text style={styles.modalTitle}>Tambah Master Kelas</Text>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalBody}>
            <Text style={styles.label}>Mata Kuliah Praktikum</Text>
            <TextInput
              style={styles.input}
              value={praktikum}
              onChangeText={setPraktikum}
              placeholder="Contoh: Basis Data"
              placeholderTextColor={colors.placeholder}
            />
            {saranPraktikum.length > 0 ? (
              <View style={styles.chipWrap}>
                {saranPraktikum.slice(0, 8).map((item) => (
                  <Pressable
                    key={item}
                    onPress={() => setPraktikum(item)}
                    style={[styles.saranChip, praktikum === item && styles.saranChipAktif]}
                    accessibilityRole="button"
                  >
                    <Text
                      style={[styles.saranChipText, praktikum === item && styles.saranChipTextAktif]}
                      numberOfLines={1}
                    >
                      {item}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}

            <Text style={styles.label}>Pilih Kode Kelas (bisa pilih lebih dari satu)</Text>
            <View style={styles.chipWrap}>
              {KODE_KELAS.map((k) => {
                const aktif = kodeDipilih.includes(k);
                return (
                  <Pressable
                    key={k}
                    onPress={() => toggleKode(k)}
                    style={[styles.kodeChip, aktif && styles.kodeChipAktif]}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: aktif }}
                  >
                    <Text style={[styles.kodeChipText, aktif && styles.kodeChipTextAktif]}>{k}</Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.label}>Atau tambah kode lain (mis. G1, H2)</Text>
            <View style={styles.inlineRow}>
              <TextInput
                style={[styles.input, styles.flex]}
                value={kodeManual}
                onChangeText={(v) => setKodeManual(v.trim().toUpperCase().slice(0, 2))}
                placeholder="G1"
                placeholderTextColor={colors.placeholder}
                autoCapitalize="characters"
              />
              <Pressable
                onPress={tambahKodeManual}
                style={({ pressed }) => [styles.smallBtn, pressed && styles.pressed]}
                accessibilityRole="button"
              >
                <Text style={styles.smallBtnText}>Tambahkan</Text>
              </Pressable>
            </View>

            {kodeDipilih.length > 0 ? (
              <Text style={styles.helperText}>
                Dipilih ({kodeDipilih.length}): {kodeDipilih.join(', ')}
              </Text>
            ) : null}

            {error ? <Text style={styles.errorText}>{error}</Text> : null}
          </ScrollView>

          <View style={styles.modalActions}>
            <PrimaryButton
              label="Batal"
              variant="secondary"
              onPress={onClose}
              disabled={saving}
              style={styles.modalBtn}
            />
            <PrimaryButton
              label={kodeDipilih.length > 1 ? `Buat ${kodeDipilih.length} Kelas` : 'Buat Kelas'}
              onPress={() => void simpan()}
              loading={saving}
              disabled={saving}
              style={styles.modalBtn}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function AssignPraktikanModal({
  cls,
  onClose,
}: {
  cls: ClassDoc;
  onClose: () => void;
}) {
  const [nim, setNim] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sukses, setSukses] = useState<string | null>(null);

  const kode = (cls.kode || cls.namaKelas).trim().toUpperCase();

  const simpan = async () => {
    const nimBersih = nim.trim();
    if (!/^[0-9]{5,20}$/.test(nimBersih)) {
      setError('NIM harus berupa 5–20 digit angka.');
      return;
    }

    setSaving(true);
    setError(null);
    setSukses(null);
    try {
      const hasil = await assignPraktikanExisting({
        praktikum: cls.praktikum,
        rows: [{ nim: nimBersih, kelas: kode }],
      });
      const baris = hasil.results[0];
      if (baris?.status === 'success') {
        setSukses(`Praktikan NIM ${nimBersih} berhasil dimasukkan ke ${labelKelas(cls)}.`);
        setNim('');
      } else {
        setError(baris?.reason || 'Gagal memasukkan praktikan ke kelas.');
      }
    } catch (e) {
      setError((e as Error)?.message || 'Gagal menghubungi server.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}
      >
        <View style={styles.modal}>
          <Text style={styles.modalTitle}>Masukkan Praktikan ke {labelKelas(cls)}</Text>
          <Text style={styles.helperText}>
            {cls.praktikum} · Untuk praktikan yang sudah punya akun (daftar sendiri atau ikut matkul lain). Aturan 1 kelas per matkul &amp; cek bentrok jadwal dicek otomatis di server.
          </Text>

          <Text style={styles.label}>NIM Praktikan</Text>
          <TextInput
            style={styles.input}
            value={nim}
            onChangeText={(v) => setNim(v.replace(/[^0-9]/g, ''))}
            keyboardType="number-pad"
            placeholder="Contoh: 24060123120001"
            placeholderTextColor={colors.placeholder}
          />

          {error ? <Text style={styles.errorText}>{error}</Text> : null}
          {sukses ? <Text style={styles.successText}>{sukses}</Text> : null}

          <View style={styles.modalActions}>
            <PrimaryButton
              label="Tutup"
              variant="secondary"
              onPress={onClose}
              disabled={saving}
              style={styles.modalBtn}
            />
            <PrimaryButton
              label="Masukkan"
              onPress={() => void simpan()}
              loading={saving}
              disabled={saving}
              style={styles.modalBtn}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export default function MasterKelasScreen() {
  const { profile } = useAuth();
  const insets = useSafeAreaInsets();
  const [allClasses, setAllClasses] = useState<ClassDoc[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [filterMatkul, setFilterMatkul] = useState<string>('semua');
  const [tambahOpen, setTambahOpen] = useState(false);
  const [assignTarget, setAssignTarget] = useState<ClassDoc | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    return onSnapshot(
      collection(db, 'classes'),
      (snap) => {
        const list = snap.docs
          .map((d) => mapClassDoc(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => `${a.praktikum} ${a.kode ?? a.namaKelas}`.localeCompare(`${b.praktikum} ${b.kode ?? b.namaKelas}`, 'id'));
        setAllClasses(list);
        setError(null);
      },
      (err: FirestoreError) => setError(pesanFirestore(err, 'Gagal memuat daftar master kelas.')),
    );
  }, [retryKey]);

  const scopeSlugs = useMemo(() => profile?.praktikumIds ?? [], [profile?.praktikumIds]);
  const hasRestrictedScope = scopeSlugs.length > 0 && !scopeSlugs.includes('*');

  const scopedClasses = useMemo(() => {
    if (!allClasses) return [];
    if (!hasRestrictedScope) return allClasses;
    return allClasses.filter((cls) => scopeSlugs.includes(slugDariKelas(cls)));
  }, [allClasses, hasRestrictedScope, scopeSlugs]);

  const daftarMatkul = useMemo(() => {
    const map = new Map<string, string>();
    for (const cls of scopedClasses) {
      const slug = slugDariKelas(cls);
      if (slug && cls.praktikum && !map.has(slug)) {
        map.set(slug, cls.praktikum);
      }
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], 'id'));
  }, [scopedClasses]);

  const classesTampil = useMemo(() => {
    if (filterMatkul === 'semua') return scopedClasses;
    return scopedClasses.filter((cls) => slugDariKelas(cls) === filterMatkul);
  }, [scopedClasses, filterMatkul]);

  const konfirmasiHapus = (cls: ClassDoc) => {
    Alert.alert(
      'Hapus kelas?',
      `${labelKelas(cls)} (${cls.praktikum}) akan dihapus beserta ${cls.pesertaIds.length} keanggotaan peserta. Sesi yang sudah ada tetap aman, tetapi kelas dengan sesi aktif (dibuka) tidak dapat dihapus.`,
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Hapus',
          style: 'destructive',
          onPress: async () => {
            setDeletingId(cls.id);
            try {
              await hapusKelasBackend(cls.id);
            } catch (e) {
              Alert.alert('Gagal menghapus', (e as Error)?.message || 'Kelas tidak dapat dihapus.');
            } finally {
              setDeletingId(null);
            }
          },
        },
      ],
    );
  };

  if (error) {
    return (
      <View style={styles.screen}>
        <ErrorState
          message={error}
          onRetry={() => {
            setError(null);
            setAllClasses(null);
            setRetryKey((k) => k + 1);
          }}
        />
      </View>
    );
  }

  if (allClasses === null) {
    return <LoadingState message="Memuat master kelas..." />;
  }

  return (
    <View style={styles.screen}>
      <FlatList
        style={styles.flex}
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 16, paddingBottom: layout.tabBarSpace },
        ]}
        data={classesTampil}
        keyExtractor={(item) => item.id}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListHeaderComponent={
          <View style={styles.headerBlock}>
            <View style={styles.headerRow}>
              <View style={styles.flex}>
                <Text style={styles.title} accessibilityRole="header">
                  Master Kelas
                </Text>
                <Text style={styles.subtitle}>
                  {scopedClasses.length} kelas · {daftarMatkul.length} mata kuliah
                </Text>
              </View>
              <PrimaryButton
                label="Kelas"
                size="sm"
                icon="add"
                onPress={() => setTambahOpen(true)}
                accessibilityLabel="Tambah kelas baru"
                style={styles.addBtn}
              />
            </View>

            {scopeSlugs.length === 0 && (profile?.labCodes ?? []).length === 0 ? (
              <View style={styles.warnBanner}>
                <Ionicons name="alert-circle-outline" size={16} color={colors.warning} />
                <Text style={styles.warnBannerText}>
                  Profil Aslab belum memiliki field users.praktikumIds atau labCodes. Tetapkan cakupan mata kuliah/lab agar operasi tulis di server diizinkan.
                </Text>
              </View>
            ) : null}

            {daftarMatkul.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filterRow}
              >
                <Pressable
                  onPress={() => setFilterMatkul('semua')}
                  style={[styles.filterChip, filterMatkul === 'semua' && styles.filterChipAktif]}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: filterMatkul === 'semua' }}
                >
                  <Text
                    style={[
                      styles.filterText,
                      filterMatkul === 'semua' && styles.filterTextAktif,
                    ]}
                  >
                    Semua ({scopedClasses.length})
                  </Text>
                </Pressable>
                {daftarMatkul.map(([slug, nama]) => {
                  const aktif = filterMatkul === slug;
                  const jumlah = scopedClasses.filter((c) => slugDariKelas(c) === slug).length;
                  return (
                    <Pressable
                      key={slug}
                      onPress={() => setFilterMatkul(slug)}
                      style={[styles.filterChip, aktif && styles.filterChipAktif]}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: aktif }}
                    >
                      <Text style={[styles.filterText, aktif && styles.filterTextAktif]}>
                        {nama} ({jumlah})
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          <EmptyState
            icon="school-outline"
            title="Belum ada kelas"
            message="Tekan tombol + Kelas di atas untuk membuat kelas baru (mendukung kode A1–F2 maupun A–E)."
          />
        }
        renderItem={({ item }) => {
          const sedangHapus = deletingId === item.id;
          return (
            <View style={styles.card}>
              <View style={styles.cardTop}>
                <View style={styles.flex}>
                  <Text style={styles.cardTitle}>{labelKelas(item)}</Text>
                  <Text style={styles.cardSubtitle} numberOfLines={1}>
                    {item.praktikum || slugDariKelas(item)}
                  </Text>
                </View>
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{item.id}</Text>
                </View>
              </View>

              <View style={styles.metaRow}>
                <View style={styles.metaItem}>
                  <Ionicons name="people-outline" size={14} color={colors.textSecondary} />
                  <Text style={styles.metaText}>{item.pesertaIds.length} praktikan</Text>
                </View>
                <View style={styles.metaItem}>
                  <Ionicons name="id-card-outline" size={14} color={colors.textSecondary} />
                  <Text style={styles.metaText}>
                    {item.asistenIds.length}/{MAKS_ASISTEN_KELAS} Asprak
                  </Text>
                </View>
              </View>

              <View style={styles.actions}>
                <Pressable
                  onPress={() => setAssignTarget(item)}
                  style={({ pressed }) => [styles.actionBtn, styles.actionPrimary, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityLabel={`Masukkan praktikan ke ${labelKelas(item)}`}
                >
                  <Ionicons name="person-add-outline" size={14} color={colors.primaryText} />
                  <Text style={[styles.actionText, { color: colors.primaryText }]}>
                    + Praktikan (NIM)
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => konfirmasiHapus(item)}
                  disabled={sedangHapus}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    styles.actionDanger,
                    pressed && styles.pressed,
                    sedangHapus && styles.disabled,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Hapus ${labelKelas(item)}`}
                >
                  <Ionicons name="trash-outline" size={14} color={colors.danger} />
                  <Text style={[styles.actionText, { color: colors.danger }]}>
                    {sedangHapus ? 'Menghapus...' : 'Hapus'}
                  </Text>
                </Pressable>
              </View>
            </View>
          );
        }}
      />

      {tambahOpen ? (
        <TambahKelasModal
          saranPraktikum={daftarMatkul.map(([, nama]) => nama)}
          onClose={() => setTambahOpen(false)}
        />
      ) : null}

      {assignTarget ? (
        <AssignPraktikanModal cls={assignTarget} onClose={() => setAssignTarget(null)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: layout.screenPadding },
  headerBlock: { gap: 12, marginBottom: 14 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { ...text.screenTitle, fontSize: 22 },
  subtitle: { ...text.caption },
  addBtn: { minHeight: 40, paddingHorizontal: 14 },
  warnBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderRadius: 14,
    backgroundColor: colors.warningTint,
  },
  warnBannerText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    fontFamily: font.medium,
    color: colors.text,
  },
  filterRow: { gap: 8, paddingVertical: 2 },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  filterChipAktif: {
    backgroundColor: colors.tint,
    borderColor: colors.primary,
  },
  filterText: { fontSize: 12, fontFamily: font.semibold, color: colors.textSecondary },
  filterTextAktif: { fontFamily: font.bold, color: colors.primaryText },
  separator: { height: 10 },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 15,
    gap: 10,
  },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  cardTitle: { fontSize: 16, fontFamily: font.extraBold, color: colors.text },
  cardSubtitle: { fontSize: 12.5, fontFamily: font.semibold, color: colors.secondaryText },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  badgeText: { fontSize: 10.5, fontFamily: font.medium, color: colors.textSecondary },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  metaText: { fontSize: 12, fontFamily: font.medium, color: colors.textSecondary },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  actionPrimary: { backgroundColor: colors.tint, borderColor: colors.tint },
  actionDanger: { backgroundColor: colors.surface, borderColor: colors.border },
  actionText: { fontSize: 12, fontFamily: font.semibold },
  pressed: { opacity: 0.8 },
  disabled: { opacity: 0.5 },
  backdrop: { flex: 1, justifyContent: 'center', padding: 20, backgroundColor: colors.overlay },
  modal: { maxHeight: '86%', backgroundColor: colors.card, borderRadius: 24, padding: 20, gap: 10 },
  modalTitle: { fontSize: 18, fontFamily: font.extraBold, color: colors.text },
  modalBody: { gap: 8 },
  label: { ...text.bodyStrong, color: colors.textSecondary, marginTop: 4 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.input,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    fontFamily: font.medium,
    color: colors.text,
    backgroundColor: colors.card,
  },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  smallBtn: {
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: radius.input,
    backgroundColor: colors.tint,
  },
  smallBtnText: { fontSize: 12, fontFamily: font.bold, color: colors.primaryText },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  saranChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  saranChipAktif: { backgroundColor: colors.tint, borderColor: colors.primary },
  saranChipText: { fontSize: 12, fontFamily: font.semibold, color: colors.textSecondary },
  saranChipTextAktif: { color: colors.primaryText },
  kodeChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  kodeChipAktif: { borderColor: colors.primary, backgroundColor: colors.primary },
  kodeChipText: { fontSize: 12, fontFamily: font.semibold, color: colors.text },
  kodeChipTextAktif: { color: colors.onPrimary },
  helperText: { ...text.caption, lineHeight: 17 },
  errorText: { fontSize: 12, lineHeight: 18, fontFamily: font.medium, color: colors.danger },
  successText: { fontSize: 12, lineHeight: 18, fontFamily: font.semibold, color: colors.success },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 6 },
  modalBtn: { flex: 1, minHeight: 46, paddingHorizontal: 12 },
});
