// FILE AKMAL (feat/aslab-lab-management) — SRS-38. Daftar master lab untuk Aslab:
// lihat (real-time), cari, filter aktif/arsip, tambah, ubah, arsipkan / aktifkan kembali.
// Lab diarsipkan dulu; lab arsip bisa dihapus permanen.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import ConfirmModal from '../components/ConfirmModal';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import LoadingState from '../components/LoadingState';
import PrimaryButton from '../components/PrimaryButton';
import { colors, font, layout, radius, text } from '../constants/theme';
import { useAuth } from '../context/AuthContext';
import {
  deleteLab,
  setStatusLab,
  subscribeLabAdmin,
  type LabAdmin,
} from '../services/labManagementService';
import { getFriendlyError } from '../services/serviceUtils';
import { STATUS_LAB } from '../utils/labSchema';

type Filter = 'aktif' | 'arsip' | 'semua';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'aktif', label: 'Aktif' },
  { key: 'arsip', label: 'Arsip' },
  { key: 'semua', label: 'Semua' },
];
/** Batas menunggu data pertama dari server saat belum ada cache. */
const BATAS_MUAT_MS = 12000;

export default function LabManagementScreen() {
  const { role, loading: authLoading } = useAuth();
  const [labs, setLabs] = useState<LabAdmin[] | null>(null);
  const [dariCache, setDariCache] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [filter, setFilter] = useState<Filter>('aktif');
  const [cari, setCari] = useState('');
  const [target, setTarget] = useState<LabAdmin | null>(null);
  const [targetHapus, setTargetHapus] = useState<LabAdmin | null>(null);
  const [sibuk, setSibuk] = useState(false);
  const [info, setInfo] = useState<{ teks: string; ok: boolean } | null>(null);

  useEffect(() => {
    if (authLoading || role !== 'aslab') return;
    let selesai = false;
    const timer = setTimeout(() => {
      if (!selesai) setError('Data lab belum bisa dimuat. Periksa koneksi internet.');
    }, BATAS_MUAT_MS);
    const stop = subscribeLabAdmin(
      (data, meta) => {
        selesai = true;
        clearTimeout(timer);
        setError(null);
        setLabs(data);
        setDariCache(meta.dariCache);
      },
      (e) => {
        selesai = true;
        clearTimeout(timer);
        setError(getFriendlyError(e, 'Gagal memuat data lab.'));
      },
    );
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [authLoading, role, retryKey]);

  const tampil = useMemo(() => {
    const q = cari.trim().toLowerCase();
    return (labs ?? []).filter((l) => {
      if (filter !== 'semua' && l.status !== filter) return false;
      if (!q) return true;
      return (
        l.kode.toLowerCase().includes(q)
        || l.nama.toLowerCase().includes(q)
        || l.lokasi.toLowerCase().includes(q)
        || l.mataKuliah.some((m) => m.toLowerCase().includes(q))
      );
    });
  }, [labs, filter, cari]);

  const jumlah = useMemo(() => {
    const semua = labs ?? [];
    const arsip = semua.filter((l) => l.status === STATUS_LAB.ARSIP).length;
    return { aktif: semua.length - arsip, arsip, semua: semua.length };
  }, [labs]);

  const konfirmasiStatus = async () => {
    if (!target) return;
    const baru = target.status === STATUS_LAB.ARSIP ? STATUS_LAB.AKTIF : STATUS_LAB.ARSIP;
    setSibuk(true);
    try {
      await setStatusLab(target.kode, baru);
      setInfo({
        teks: baru === STATUS_LAB.ARSIP ? `Lab ${target.kode} diarsipkan.` : `Lab ${target.kode} diaktifkan kembali.`,
        ok: true,
      });
    } catch (e) {
      setInfo({ teks: getFriendlyError(e, 'Gagal mengubah status lab. Coba lagi.'), ok: false });
    } finally {
      setSibuk(false);
      setTarget(null);
    }
  };

  const konfirmasiHapus = async () => {
    if (!targetHapus) return;
    setSibuk(true);
    try {
      await deleteLab(targetHapus.kode, targetHapus.namaKey);
      setInfo({ teks: `Lab ${targetHapus.kode} dihapus permanen.`, ok: true });
    } catch (e) {
      setInfo({ teks: getFriendlyError(e, 'Gagal menghapus lab. Coba lagi.'), ok: false });
    } finally {
      setSibuk(false);
      setTargetHapus(null);
    }
  };

  if (authLoading) return <LoadingState message="Memeriksa akun..." />;
  if (role !== 'aslab') {
    return <EmptyState title="Fitur khusus Aslab" message="Hanya akun Aslab yang dapat mengelola data lab." />;
  }
  if (error && !labs) return <ErrorState message={error} onRetry={() => setRetryKey((k) => k + 1)} />;
  if (!labs) return <LoadingState message="Memuat data lab..." />;

  const mengarsipkan = target?.status !== STATUS_LAB.ARSIP;

  return (
    <View style={styles.container}>
      <FlatList
        data={tampil}
        keyExtractor={(l) => l.kode}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View style={styles.header}>
            <Text style={styles.subtitle}>
              Kelola data master lab sebagai dasar distribusi praktikan dan pelaksanaan praktikum.
            </Text>

            {dariCache ? (
              <View style={[styles.banner, { borderColor: colors.warning, backgroundColor: colors.warningTint }]}>
                <Text style={styles.bannerText}>Tidak terhubung ke server. Data mungkin belum terbaru.</Text>
              </View>
            ) : null}
            {info ? (
              <View
                style={[
                  styles.banner,
                  info.ok
                    ? { borderColor: colors.success, backgroundColor: colors.successTint }
                    : { borderColor: colors.danger, backgroundColor: colors.dangerTint },
                ]}
              >
                <Text accessibilityLiveRegion="polite" style={styles.bannerText}>{info.teks}</Text>
              </View>
            ) : null}

            <View style={styles.actions}>
              <PrimaryButton
                label="Tambah Lab"
                icon="add-circle-outline"
                onPress={() => router.push('/aslab/labs/form' as never)}
                style={styles.actionBtn}
              />
              <PrimaryButton
                label="Bulk Lab"
                icon="cloud-upload-outline"
                variant="secondary"
                onPress={() => router.push('/aslab/labs/import' as never)}
                style={styles.actionBtn}
              />
            </View>

            <TextInput
              accessibilityLabel="Cari lab"
              style={styles.search}
              value={cari}
              onChangeText={setCari}
              placeholder="Cari kode, nama, lokasi, atau mata kuliah"
              placeholderTextColor={colors.placeholder}
              autoCapitalize="none"
              autoCorrect={false}
            />

            <View style={styles.filters}>
              {FILTERS.map((f) => {
                const aktif = filter === f.key;
                return (
                  <Pressable
                    key={f.key}
                    onPress={() => setFilter(f.key)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: aktif }}
                    style={[styles.chip, aktif && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, aktif && styles.chipTextActive]}>
                      {f.label} ({jumlah[f.key]})
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        }
        ListEmptyComponent={
          <EmptyState
            compact
            icon="flask-outline"
            title={labs.length === 0 ? 'Belum ada lab' : 'Tidak ada lab yang cocok'}
            message={
              labs.length === 0
                ? 'Tambahkan lab satu per satu atau lewat Bulk Lab.'
                : 'Ubah kata kunci pencarian atau filter status.'
            }
          />
        }
        renderItem={({ item }) => <LabCard lab={item} onArsip={() => setTarget(item)} onHapus={() => setTargetHapus(item)} />}
      />

      <ConfirmModal
        visible={target !== null}
        title={mengarsipkan ? `Arsipkan Lab ${target?.kode ?? ''}?` : `Aktifkan Lab ${target?.kode ?? ''}?`}
        message={
          mengarsipkan
            ? 'Lab tidak bisa dipilih untuk jadwal sesi baru atau perubahan jadwal. Data lab dan sesi yang sudah ada tetap tersimpan dan terbaca, dan sesi yang sudah dijadwalkan di lab ini tetap berjalan. Aplikasi belum bisa memeriksa sesi mendatang di lab ini, jadi pastikan dulu dengan Asprak bahwa tidak ada jadwal baru yang masih membutuhkannya. Kamu bisa mengaktifkannya kembali kapan saja.'
            : 'Lab akan kembali muncul sebagai pilihan untuk sesi baru.'
        }
        confirmLabel={sibuk ? 'Memproses...' : mengarsipkan ? 'Arsipkan' : 'Aktifkan'}
        onConfirm={() => {
          if (!sibuk) void konfirmasiStatus();
        }}
        onCancel={() => {
          if (!sibuk) setTarget(null);
        }}
      />

      <ConfirmModal
        visible={targetHapus !== null}
        title={`Hapus Lab ${targetHapus?.kode ?? ''}?`}
        message="Lab dihapus permanen dan tidak bisa dikembalikan. Sesi lama yang memakai lab ini tidak akan menemukan data lab-nya lagi. Lanjutkan hanya jika lab ini memang tidak dipakai."
        confirmLabel={sibuk ? 'Menghapus...' : 'Hapus'}
        onConfirm={() => {
          if (!sibuk) void konfirmasiHapus();
        }}
        onCancel={() => {
          if (!sibuk) setTargetHapus(null);
        }}
      />
    </View>
  );
}

function LabCard({ lab, onArsip, onHapus }: { lab: LabAdmin; onArsip: () => void; onHapus: () => void }) {
  const arsip = lab.status === STATUS_LAB.ARSIP;
  return (
    <View style={[styles.card, arsip && styles.cardArsip]}>
      <View style={styles.cardTop}>
        <View style={styles.kodeBadge}>
          <Text style={styles.kodeText}>{lab.kode}</Text>
        </View>
        <View style={styles.cardTitleWrap}>
          <Text style={styles.cardTitle} numberOfLines={2}>{lab.nama}</Text>
          {lab.lokasi ? <Text style={styles.cardSub} numberOfLines={2}>{lab.lokasi}</Text> : null}
        </View>
        <View style={[styles.status, arsip ? styles.statusArsip : styles.statusAktif]}>
          <Text style={[styles.statusText, { color: arsip ? colors.textSecondary : colors.success }]}>
            {arsip ? 'Arsip' : 'Aktif'}
          </Text>
        </View>
      </View>

      <View style={styles.meta}>
        <Meta icon="people-outline" label={lab.kapasitas === null ? 'Kapasitas belum diatur' : `Kapasitas ${lab.kapasitas}`} />
        <Meta
          icon="locate-outline"
          label={lab.radiusMeter === null ? 'Radius belum diatur' : `Radius ${lab.radiusMeter} m`}
        />
        {lab.graceMenit !== null ? <Meta icon="time-outline" label={`Toleransi ${lab.graceMenit} menit`} /> : null}
      </View>

      <Text style={styles.mk} numberOfLines={3}>
        {lab.mataKuliah.length > 0 ? `Mata kuliah: ${lab.mataKuliah.join(', ')}` : 'Mata kuliah belum diatur'}
      </Text>

      {!lab.lokasiLengkap ? (
        <Text style={styles.warning}>Koordinat/radius belum lengkap. Lab ini belum bisa dipakai untuk presensi berbasis lokasi.</Text>
      ) : null}

      <View style={styles.cardActions}>
        <PrimaryButton
          label="Ubah"
          icon="create-outline"
          size="sm"
          variant="secondary"
          onPress={() => router.push({ pathname: '/aslab/labs/form', params: { kode: lab.kode } } as never)}
          style={styles.cardBtn}
          accessibilityLabel={`Ubah Lab ${lab.kode}`}
        />
        <PrimaryButton
          label={arsip ? 'Aktifkan' : 'Arsipkan'}
          icon={arsip ? 'arrow-undo-outline' : 'archive-outline'}
          size="sm"
          variant="secondary"
          onPress={onArsip}
          style={styles.cardBtn}
          accessibilityLabel={`${arsip ? 'Aktifkan' : 'Arsipkan'} Lab ${lab.kode}`}
        />
        {arsip ? (
          <PrimaryButton
            label="Hapus"
            icon="trash-outline"
            size="sm"
            variant="secondary"
            onPress={onHapus}
            style={styles.cardBtn}
            accessibilityLabel={`Hapus Lab ${lab.kode}`}
          />
        ) : null}
      </View>
    </View>
  );
}

function Meta({ icon, label }: { icon: ComponentProps<typeof Ionicons>['name']; label: string }) {
  return (
    <View style={styles.metaItem}>
      <Ionicons name={icon} size={14} color={colors.textSecondary} />
      <Text style={styles.metaText}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: layout.screenPadding, paddingTop: 16, paddingBottom: layout.tabBarSpace, gap: 12 },
  header: { gap: 12, marginBottom: 4 },
  title: { ...text.screenTitle, fontSize: 22 },
  subtitle: { ...text.body, lineHeight: 20 },
  banner: { padding: 11, borderWidth: 1, borderRadius: radius.input },
  bannerText: { ...text.bodyStrong },
  actions: { flexDirection: 'row', gap: 10 },
  actionBtn: { flex: 1, paddingHorizontal: 12 },
  search: {
    minHeight: 48,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.input,
    backgroundColor: colors.card,
    color: colors.text,
    fontSize: 14,
    fontFamily: font.medium,
  },
  filters: { flexDirection: 'row', gap: 8 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 12, fontFamily: font.semibold, color: colors.textSecondary },
  chipTextActive: { color: colors.onPrimary },
  card: {
    gap: 10,
    padding: 16,
    backgroundColor: colors.card,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cardArsip: { opacity: 0.75 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  kodeBadge: {
    minWidth: 46,
    height: 46,
    paddingHorizontal: 8,
    borderRadius: radius.icon,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.tint,
  },
  kodeText: { fontSize: 15, fontFamily: font.extraBold, color: colors.primaryText },
  cardTitleWrap: { flex: 1, gap: 2 },
  cardTitle: { fontSize: 15, fontFamily: font.bold, color: colors.text },
  cardSub: text.caption,
  status: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill },
  statusAktif: { backgroundColor: colors.successTint },
  statusArsip: { backgroundColor: colors.surface },
  statusText: { fontSize: 11, fontFamily: font.bold },
  meta: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  metaText: text.caption,
  mk: { ...text.body },
  warning: { ...text.caption, color: colors.warning },
  cardActions: { flexDirection: 'row', gap: 10 },
  cardBtn: { flex: 1 },
});
