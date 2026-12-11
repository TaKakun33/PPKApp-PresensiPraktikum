// Dashboard khusus Aslab (SRS-42): memantau lab dalam cakupan, jumlah praktikan,
// status praktikum per lab, lokasi & waktu, sesi berjalan/berikutnya, riwayat, dan ringkasan denda.
import Ionicons from '@expo/vector-icons/Ionicons';
import { Redirect, router, type Href } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import LoadingState from '../components/LoadingState';
import Segmen from '../components/Segmen';
import StatusBadge from '../components/StatusBadge';
import { colors, font, layout, radius, status as statusTokens, text } from '../constants/theme';
import { useAuth } from '../context/AuthContext';
import LogoutButton from '../navigation/LogoutButton';
import NotificationButton from '../navigation/NotificationButton';
import { TINGGI_ISI_HEADER } from '../components/ScreenHeader';
import ProfileButton from '../navigation/ProfileButton';
import { namaRingkas } from '../utils/namaRingkas';
import TemaButton from '../navigation/TemaButton';
import {
  buildAslabDashboardData,
  subscribeAslabDashboardSource,
  type AslabRawSnapshot,
  type DashboardSessionItem,
  type FilterWaktuDashboard,
  type LabStatusItem,
} from '../services/aslabDashboardService';
import { bebaskanDenda, type LateFeeInvoice } from '../services/lateFeeService';
import { slugPraktikum } from '../services/classService';
import { labelTanggal, labelWaktu } from '../services/sessionService';

const FILTER_OPTIONS: { key: FilterWaktuDashboard; label: string }[] = [
  { key: 'hari', label: 'Hari' },
  { key: 'minggu', label: 'Minggu' },
  { key: 'bulan', label: 'Bulan' },
];

const LAB_STATUS_STYLE: Record<
  LabStatusItem['statusPraktikum'],
  { label: string; bg: string; text: string }
> = {
  berlangsung: { label: 'Berlangsung', ...statusTokens.active },
  terjadwal: { label: 'Terjadwal', ...statusTokens.info },
  kosong: { label: 'Kosong', ...statusTokens.neutral },
};

function formatRupiah(nominal: number): string {
  const bulat = Math.round(nominal);
  const formatted = bulat.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `Rp ${formatted}`;
}

function sapaan(): string {
  const jam = new Date().getHours();
  if (jam < 11) return 'Selamat pagi';
  if (jam < 15) return 'Selamat siang';
  if (jam < 19) return 'Selamat sore';
  return 'Selamat malam';
}

function labelStatusDenda(status: LateFeeInvoice['status']): { label: string; lunas: boolean } {
  if (status === 'paid') return { label: 'Lunas', lunas: true };
  if (status === 'waived') return { label: 'Dibebaskan', lunas: true };
  if (status === 'pending') return { label: 'Menunggu Bayar', lunas: false };
  return { label: 'Belum Lunas', lunas: false };
}

function SessionRowCard({
  item,
  badgeMode,
}: {
  item: DashboardSessionItem;
  badgeMode: 'session' | 'history';
}) {
  const { session } = item;
  return (
    <View style={styles.sessionCard}>
      <View style={styles.sessionCardTop}>
        <View style={styles.sessionCardInfo}>
          <Text style={styles.sessionTitle} numberOfLines={1}>
            {session.praktikum}
          </Text>
          <Text style={styles.sessionSub} numberOfLines={1}>
            {item.kelasNama}
          </Text>
        </View>
        {badgeMode === 'history' ? (
          <View
            style={[
              styles.historyPill,
              item.terlewat ? styles.historyPillMissed : styles.historyPillDone,
            ]}
          >
            <Text
              style={[
                styles.historyPillText,
                item.terlewat ? styles.historyPillTextMissed : styles.historyPillTextDone,
              ]}
            >
              {item.terlewat ? 'Terlewat' : 'Selesai'}
            </Text>
          </View>
        ) : (
          <StatusBadge status={session.status} />
        )}
      </View>

      <View style={styles.metaRow}>
        <View style={styles.metaItem}>
          <Ionicons name="calendar-outline" size={13} color={colors.textSecondary} />
          <Text style={styles.metaText}>{labelTanggal(session.tanggal)}</Text>
        </View>
        <View style={styles.metaItem}>
          <Ionicons name="time-outline" size={13} color={colors.textSecondary} />
          <Text style={styles.metaText}>{labelWaktu(session)} WIB</Text>
        </View>
        <View style={styles.metaItem}>
          <Ionicons name="location-outline" size={13} color={colors.textSecondary} />
          <Text style={styles.metaText}>{item.labNama}</Text>
        </View>
      </View>
    </View>
  );
}

/** Jumlah item yang tampil sebelum "Lihat semua" supaya dashboard tidak memanjang. */
/** Bagian dashboard yang ditampilkan (dipilih lewat Segmen). */
type BagianDashboard = 'sesi' | 'denda' | 'lab' | 'riwayat';

const BATAS_RINGKAS = 3;

/** Lab utama yang selalu tampil di dashboard (kode lab), sesuai urutan ini. */
const LAB_PRIORITAS = ['B', 'C', 'D', 'AP'];

function TombolLihat({ buka, total, onPress }: { buka: boolean; total: number; onPress: () => void }) {
  if (total <= BATAS_RINGKAS) return null;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.lihatBtn, pressed && styles.pressed]}
      accessibilityRole="button"
    >
      <Text style={styles.lihatText}>{buka ? 'Tampilkan lebih sedikit' : `Lihat semua (${total})`}</Text>
      <Ionicons name={buka ? 'chevron-up' : 'chevron-down'} size={14} color={colors.primaryText} />
    </Pressable>
  );
}

/** Baris lab ringkas; ketuk untuk membuka detail (lokasi, sesi aktif/berikutnya, statistik). */
function LabRow({ item, buka, onToggle }: { item: LabStatusItem; buka: boolean; onToggle: () => void }) {
  const badge = LAB_STATUS_STYLE[item.statusPraktikum];
  return (
    <View>
      <Pressable
        onPress={onToggle}
        style={({ pressed }) => [styles.labRow, buka && styles.labRowBuka, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityState={{ expanded: buka }}
        accessibilityLabel={`${item.lab.nama}, ${badge.label}, ${item.jumlahSesiPeriode} sesi`}
      >
        <View style={styles.labTitleWrap}>
          <Text style={styles.labName} numberOfLines={1}>
            {item.lab.nama}
          </Text>
          <Text style={styles.labMeta} numberOfLines={1}>
            {item.jumlahPraktikan} praktikan · {item.jumlahSesiPeriode} sesi
          </Text>
        </View>
        <View style={[styles.labStatusBadge, { backgroundColor: badge.bg }]}>
          <Text style={[styles.labStatusText, { color: badge.text }]}>{badge.label}</Text>
        </View>
        <Ionicons name={buka ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textSecondary} />
      </Pressable>
      {buka ? <LabCard item={item} /> : null}
    </View>
  );
}

type TindakLanjut = { key: string; icon: keyof typeof Ionicons.glyphMap; teks: string; href: Href };

function KartuTindakLanjut({ items }: { items: TindakLanjut[] }) {
  if (items.length === 0) return null;
  return (
    <View style={styles.tindakCard}>
      <View style={styles.tindakKepala}>
        <Ionicons name="alert-circle" size={18} color={colors.warning} />
        <Text style={styles.sectionTitle}>Perlu Ditindaklanjuti</Text>
      </View>
      {items.map((t) => (
        <Pressable
          key={t.key}
          onPress={() => router.push(t.href)}
          style={({ pressed }) => [styles.tindakRow, pressed && styles.pressed]}
          accessibilityRole="button"
        >
          <Ionicons name={t.icon} size={16} color={colors.secondaryText} />
          <Text style={styles.tindakText}>{t.teks}</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
        </Pressable>
      ))}
    </View>
  );
}

function LabCard({ item }: { item: LabStatusItem }) {
  const badge = LAB_STATUS_STYLE[item.statusPraktikum];
  const lokasiTeks = item.lab.koordinat
    ? `${item.lab.koordinat.lat.toFixed(5)}, ${item.lab.koordinat.lng.toFixed(5)}${
        item.lab.radiusMeter ? ` · Radius ${item.lab.radiusMeter} m` : ''
      }`
    : 'Koordinat lokasi belum diatur';

  const aktif = item.sesiBerlangsung ?? item.sesiBerikutnya;

  return (
    <View style={styles.labCard}>
      <View style={styles.labTopRow}>
        <View style={styles.labTitleWrap}>
          <Text style={styles.labName} numberOfLines={1}>
            {item.lab.nama}
          </Text>
          <Text style={styles.labMeta} numberOfLines={1}>
            Kode {item.lab.kode}
            {item.lab.kapasitas > 0 ? ` · Kapasitas ${item.lab.kapasitas}` : ''}
            {` · ${item.jumlahPraktikan} praktikan`}
          </Text>
        </View>
        <View style={[styles.labStatusBadge, { backgroundColor: badge.bg }]}>
          <Text style={[styles.labStatusText, { color: badge.text }]}>{badge.label}</Text>
        </View>
      </View>

      <View style={styles.labInfoBox}>
        <View style={styles.metaItem}>
          <Ionicons name="location-outline" size={14} color={colors.secondaryText} />
          <Text style={styles.labInfoText} numberOfLines={2}>
            {lokasiTeks}
          </Text>
        </View>

        {aktif ? (
          <View style={styles.metaItem}>
            <Ionicons name="time-outline" size={14} color={colors.secondaryText} />
            <Text style={styles.labInfoText} numberOfLines={2}>
              {item.sesiBerlangsung ? 'Berlangsung: ' : 'Berikutnya: '}
              {aktif.session.praktikum} ({aktif.kelasNama}) · {labelTanggal(aktif.session.tanggal)},{' '}
              {labelWaktu(aktif.session)} WIB
            </Text>
          </View>
        ) : (
          <View style={styles.metaItem}>
            <Ionicons name="time-outline" size={14} color={colors.textSecondary} />
            <Text style={styles.labInfoMuted}>Belum ada praktikum berjalan atau terjadwal</Text>
          </View>
        )}
      </View>

      <View style={styles.labStatsRow}>
        <Text style={styles.labStatText}>{item.jumlahSesiPeriode} sesi pada periode ini</Text>
        <Text style={styles.labStatText}>{item.jumlahRiwayatPeriode} riwayat selesai</Text>
      </View>
    </View>
  );
}

export default function AslabDashboardScreen() {
  const { profile } = useAuth();
  const insets = useSafeAreaInsets();

  const [filter, setFilter] = useState<FilterWaktuDashboard>('hari');
  const [raw, setRaw] = useState<AslabRawSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [sekarangMs, setSekarangMs] = useState(() => Date.now());
  // Bagian yang dibuka penuh oleh pengguna (default ringkas).
  const [bukaBerikutnya, setBukaBerikutnya] = useState(false);
  const [bukaRiwayat, setBukaRiwayat] = useState(false);
  const [bukaDenda, setBukaDenda] = useState(false);
  // ID tagihan yang sedang dibebaskan (menonaktifkan tombolnya selama permintaan ke server berjalan).
  const [membebaskanId, setMembebaskanId] = useState<string | null>(null);
  const [labTerbuka, setLabTerbuka] = useState<string | null>(null);
  const [bukaLab, setBukaLab] = useState(false);
  const [bagian, setBagian] = useState<BagianDashboard>('sesi');

  useEffect(() => {
    const timer = setInterval(() => setSekarangMs(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  // Bebaskan denda (hanya tagihan "Belum Lunas"): konfirmasi dulu, lalu panggil backend. Daftar dan ringkasan
  // otomatis diperbarui karena dashboard mendengarkan koleksi lateFees secara real-time.
  const konfirmasiBebaskan = (inv: LateFeeInvoice) => {
    if (membebaskanId) return;
    Alert.alert(
      'Bebaskan denda?',
      `${inv.nama || 'Praktikan'} (${inv.nim || '—'}) · ${formatRupiah(inv.amount)}\n\n` +
        'Tagihan ditandai Dibebaskan dan praktikan diberi tahu. Status kehadiran tidak berubah, dan ' +
        'tindakan ini tidak bisa dibatalkan dari aplikasi.',
      [
        { text: 'Batal', style: 'cancel' },
        {
          text: 'Bebaskan',
          style: 'destructive',
          onPress: () => {
            setMembebaskanId(inv.id);
            bebaskanDenda(inv.id)
              .catch((e: unknown) => {
                Alert.alert(
                  'Gagal membebaskan denda',
                  e instanceof Error ? e.message : 'Terjadi kesalahan. Coba lagi.',
                );
              })
              .finally(() => setMembebaskanId(null));
          },
        },
      ],
    );
  };

  useEffect(() => {
    if (!profile || profile.role !== 'aslab') return;

    return subscribeAslabDashboardSource(
      (snapshot) => {
        setRaw(snapshot);
        setError(null);
      },
      (msg) => setError(msg),
    );
  }, [profile, retryKey]);

  const dashboard = useMemo(() => {
    if (!profile || !raw) return null;
    return buildAslabDashboardData({
      profile,
      allLabs: raw.labs,
      allClasses: raw.classes,
      allSessions: raw.sessions,
      allLateFees: raw.lateFees,
      lateFeesRestricted: raw.lateFeesRestricted,
      filter,
      sekarangMs,
    });
  }, [profile, raw, filter, sekarangMs]);

  // "Perlu Ditindaklanjuti": kelas induk (A–D) yang masih berisi praktikan dan kelompok tanpa Asprak.
  const tindakLanjut = useMemo<TindakLanjut[]>(() => {
    if (!raw) return [];
    const scope = profile?.praktikumIds ?? [];
    const kelas = raw.classes.filter(
      (c) => scope.length === 0 || scope.includes('*') || scope.includes(c.praktikumId || slugPraktikum(c.praktikum)),
    );
    const kode = (c: (typeof kelas)[number]) => (c.kode || c.namaKelas || '').trim().toUpperCase();
    const induk = kelas.filter((c) => /^[A-Z]$/.test(kode(c)) && c.pesertaIds.length > 0);
    const kelompok = kelas.filter((c) => /^[A-Z][0-9]$/.test(kode(c)));
    const tanpaAsprak = kelompok.filter((c) => c.asistenIds.length === 0);
    const hasil: TindakLanjut[] = [];
    // Satu baris per mata kuliah supaya kelas A–D milik matkul berbeda tidak tercampur.
    const perMatkul = <T extends (typeof kelas)[number]>(list: T[]) => {
      const m = new Map<string, T[]>();
      list.forEach((c) => m.set(c.praktikum, [...(m.get(c.praktikum) ?? []), c]));
      return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'id'));
    };
    // Maks. 2 baris (satu per jenis masalah); rincian per mata kuliah supaya A–D milik matkul berbeda tidak tercampur.
    const singkat = (nama: string) => nama.replace(/^Praktikum\s+/i, '');
    const indukPerMatkul = perMatkul(induk);
    if (indukPerMatkul.length > 0) {
      const total = induk.reduce((n, c) => n + c.pesertaIds.length, 0);
      const rincian = indukPerMatkul
        .map(([m, list]) => `${singkat(m)} ${list.reduce((n, c) => n + c.pesertaIds.length, 0)}`)
        .join(' · ');
      hasil.push({
        key: 'induk',
        icon: 'shuffle-outline',
        teks: `${total} praktikan belum dibagi ke kelompok (${rincian})`,
        href: '/distribusi/kelompok',
      });
    }
    const asprakPerMatkul = perMatkul(tanpaAsprak);
    if (asprakPerMatkul.length > 0) {
      const rincian = asprakPerMatkul
        .map(([m, list]) => `${singkat(m)} ${list.length}/${kelompok.filter((c) => c.praktikum === m).length}`)
        .join(' · ');
      hasil.push({
        key: 'asprak',
        icon: 'id-card-outline',
        teks: `${tanpaAsprak.length} kelompok belum punya Asprak (${rincian})`,
        href: '/distribusi/papan-asprak',
      });
    }
    return hasil;
  }, [raw, profile?.praktikumIds]);

  // Lab prioritas (selalu tampil, urut B, C, D, AP). Lab lain hanya tampil bila sedang berlangsung/terjadwal;
  // sisanya disembunyikan di balik "Lihat lab lainnya".
  const labUrut = useMemo(() => {
    const semuaLab = dashboard?.statusPerLab ?? [];
    const kunci = (l: LabStatusItem) => (l.lab.kode || '').trim().toUpperCase();
    const urutan = (l: LabStatusItem) => {
      const i = LAB_PRIORITAS.indexOf(kunci(l));
      return i < 0 ? LAB_PRIORITAS.length : i;
    };
    const semua = [...semuaLab].sort((a, b) => urutan(a) - urutan(b) || a.lab.nama.localeCompare(b.lab.nama, 'id'));
    const utama = semua.filter((l) => LAB_PRIORITAS.includes(kunci(l)) || l.statusPraktikum !== 'kosong');
    return { semua, utama, lainnya: semua.length - utama.length };
  }, [dashboard?.statusPerLab]);

  if (!profile) return <Redirect href="/" />;

  if (profile.role !== 'aslab') {
    return (
      <View style={styles.stateWrap}>
        <EmptyState
          icon="lock-closed-outline"
          title="Halaman khusus Aslab"
          message="Dashboard ini hanya tersedia untuk akun dengan peran Aslab."
        />
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.stateWrap}>
        <ErrorState
          message={error}
          onRetry={() => {
            setError(null);
            setRaw(null);
            setRetryKey((k) => k + 1);
          }}
        />
      </View>
    );
  }

  if (!dashboard) {
    return <LoadingState message="Memuat dashboard Aslab..." />;
  }

  const labelRentang =
    dashboard.rentang.dari === dashboard.rentang.sampai
      ? labelTanggal(dashboard.rentang.dari)
      : `${labelTanggal(dashboard.rentang.dari)} – ${labelTanggal(dashboard.rentang.sampai)}`;

  return (
    <View style={styles.container}>
      {/* Header profil tetap diam dengan latar kartu, seragam dengan header tab lain. */}
      <View style={[styles.headerBand, { paddingTop: insets.top + 10 }]}>
        <View style={styles.profileRow}>
          <ProfileButton size={40} />
          <View style={styles.profileText}>
            <Text style={styles.greeting} numberOfLines={1}>
              {sapaan()} · Aslab
            </Text>
            <Text style={styles.name} numberOfLines={1} ellipsizeMode="tail">
            {namaRingkas(profile.nama)}
          </Text>
          </View>
          {/* Kelompok aksi sama persis dengan ScreenHeader (jarak 10) supaya posisi ikon identik di semua tab. */}
          <View style={styles.headerAksi}>
            <NotificationButton />
            <TemaButton />
            <LogoutButton />
          </View>
        </View>
      </View>
      <ScrollView
        style={styles.container}
        contentContainerStyle={[styles.content, { paddingTop: 16, paddingBottom: layout.tabBarSpace }]}
        showsVerticalScrollIndicator={false}
      >

        <View style={styles.hero}>
          <View style={styles.heroCircleLarge} />
          <View style={styles.heroCircleSmall} />
          <Text style={styles.heroOverline}>RINGKASAN CAKUPAN LAB</Text>
          <View style={styles.heroMetricsRow}>
            <View style={styles.heroMetricItem}>
              <Text style={styles.heroMetricValue}>{dashboard.jumlahLab}</Text>
              <Text style={styles.heroMetricLabel}>Lab Dikelola</Text>
            </View>
            <View style={styles.heroDivider} />
            <View style={styles.heroMetricItem}>
              <Text style={styles.heroMetricValue}>{dashboard.jumlahPraktikan}</Text>
              <Text style={styles.heroMetricLabel}>Praktikan</Text>
            </View>
            <View style={styles.heroDivider} />
            <View style={styles.heroMetricItem}>
              <Text style={styles.heroMetricValue}>{dashboard.sesiBerjalan.length}</Text>
              <Text style={styles.heroMetricLabel}>Sesi Aktif</Text>
            </View>
          </View>
        </View>

        <KartuTindakLanjut items={tindakLanjut} />

        {dashboard.jumlahLab === 0 ? (
          <View style={styles.emptyCard}>
            <EmptyState
              icon="business-outline"
              title={
                dashboard.cakupanTerkonfigurasi
                  ? 'Tidak ada lab di cakupan akun ini'
                  : 'Cakupan lab Aslab belum diatur'
              }
              message="Belum ada data lab yang ditugaskan ke akun Aslab ini. Data akan tampil otomatis setelah penugasan lab tersedia."
            />
          </View>
        ) : (
          <>
            {/* Pilih satu bagian saja supaya dashboard tidak memanjang; ringkasan & tindak lanjut tetap di atas. */}
            <Segmen
              opsi={[
                {
                  key: 'sesi',
                  label: 'Sesi',
                  sub: String(dashboard.sesiBerjalan.length + dashboard.sesiBerikutnya.length),
                },
                { key: 'denda', label: 'Denda', sub: String(dashboard.ringkasanDenda.totalKejadian) },
                { key: 'lab', label: 'Lab', sub: String(dashboard.statusPerLab.length) },
                { key: 'riwayat', label: 'Riwayat', sub: String(dashboard.riwayatKegiatan.length) },
              ]}
              aktif={bagian}
              onPilih={(k) => setBagian(k as BagianDashboard)}
            />

            {/* Filter periode berlaku untuk bagian yang sedang dipilih (sesi berjalan selalu "sekarang"). */}
            <View style={styles.filterWrap}>
              {FILTER_OPTIONS.map((opt) => {
                const active = filter === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => setFilter(opt.key)}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={`Filter ${opt.label}`}
                    style={({ pressed }) => [
                      styles.filterButton,
                      active && styles.filterButtonActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={[styles.filterText, active && styles.filterTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={styles.rangeCaption}>
              Periode {dashboard.rentang.label}: {labelRentang}
            </Text>
            {bagian === 'sesi' ? (
              <>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Sesi Sedang Berjalan</Text>
                <Text style={styles.sectionCount}>{dashboard.sesiBerjalan.length}</Text>
              </View>
              {dashboard.sesiBerjalan.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyBoxText}>
                    Tidak ada sesi praktikum yang sedang berlangsung pada periode ini.
                  </Text>
                </View>
              ) : (
                <View style={styles.listGap}>
                  {dashboard.sesiBerjalan.map((item) => (
                    <SessionRowCard key={item.session.id} item={item} badgeMode="session" />
                  ))}
                </View>
              )}

              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Sesi Berikutnya</Text>
                <Text style={styles.sectionCount}>{dashboard.sesiBerikutnya.length}</Text>
              </View>
              {dashboard.sesiBerikutnya.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyBoxText}>
                    Tidak ada jadwal sesi berikutnya pada periode {dashboard.rentang.label.toLowerCase()}.
                  </Text>
                </View>
              ) : (
                <View style={styles.listGap}>
                  {(bukaBerikutnya ? dashboard.sesiBerikutnya : dashboard.sesiBerikutnya.slice(0, BATAS_RINGKAS)).map(
                    (item) => (
                      <SessionRowCard key={item.session.id} item={item} badgeMode="session" />
                    ),
                  )}
                  <TombolLihat
                    buka={bukaBerikutnya}
                    total={dashboard.sesiBerikutnya.length}
                    onPress={() => setBukaBerikutnya((v) => !v)}
                  />
                </View>
              )}
              </>
            ) : null}
            {bagian === 'denda' ? (
              <>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Ringkasan Denda</Text>
                <Text style={styles.sectionCount}>{dashboard.ringkasanDenda.totalKejadian} kejadian</Text>
              </View>

              <View style={styles.fineCard}>
                <View style={styles.fineTopRow}>
                  <View>
                    <Text style={styles.fineCaption}>Total Denda ({dashboard.rentang.label})</Text>
                    <Text style={styles.fineTotalValue}>
                      {formatRupiah(dashboard.ringkasanDenda.totalNominal)}
                    </Text>
                  </View>
                  <View style={styles.fineIconWrap}>
                    <Ionicons name="receipt-outline" size={20} color={colors.secondaryText} />
                  </View>
                </View>

                <View style={styles.fineGrid}>
                  <View style={styles.fineStatBox}>
                    <Text style={styles.fineStatLabel}>Belum Lunas</Text>
                    <Text style={[styles.fineStatValue, { color: colors.danger }]}>
                      {formatRupiah(dashboard.ringkasanDenda.belumLunasNominal)}
                    </Text>
                    <Text style={styles.fineStatSub}>
                      {dashboard.ringkasanDenda.belumLunasCount} tagihan
                    </Text>
                  </View>
                  <View style={styles.fineStatBox}>
                    <Text style={styles.fineStatLabel}>Lunas</Text>
                    <Text style={[styles.fineStatValue, { color: colors.success }]}>
                      {formatRupiah(dashboard.ringkasanDenda.lunasNominal)}
                    </Text>
                    <Text style={styles.fineStatSub}>{dashboard.ringkasanDenda.lunasCount} tagihan</Text>
                  </View>
                </View>

                {dashboard.ringkasanDenda.aksesTerbatas ? (
                  <Text style={styles.fineHint}>
                    Koleksi tagihan denda belum dapat diakses pada aturan keamanan saat ini.
                  </Text>
                ) : dashboard.ringkasanDenda.daftarTerbaru.length === 0 ? (
                  <Text style={styles.fineHint}>
                    Belum ada denda praktikum pada periode {dashboard.rentang.label.toLowerCase()}.
                  </Text>
                ) : !bukaDenda ? (
                  <Pressable
                    onPress={() => setBukaDenda(true)}
                    style={({ pressed }) => [styles.lihatBtn, pressed && styles.pressed]}
                    accessibilityRole="button"
                  >
                    <Text style={styles.lihatText}>
                      Lihat tagihan terbaru ({Math.min(5, dashboard.ringkasanDenda.daftarTerbaru.length)})
                    </Text>
                    <Ionicons name="chevron-down" size={14} color={colors.primaryText} />
                  </Pressable>
                ) : (
                  <View style={styles.fineList}>
                    {dashboard.ringkasanDenda.daftarTerbaru.slice(0, 5).map((inv) => {
                      const st = labelStatusDenda(inv.status);
                      return (
                        <View key={inv.id} style={styles.fineRow}>
                          <View style={styles.fineRowInfo}>
                            <Text style={styles.fineRowName} numberOfLines={1}>
                              {inv.nama || 'Praktikan'} ({inv.nim || '—'})
                            </Text>
                            <Text style={styles.fineRowMeta} numberOfLines={1}>
                              {inv.praktikum} ·{' '}
                              {inv.eventType === 'absent_alpha'
                                ? 'Alpha (Tanpa Izin)'
                                : `Telat ${inv.lateMinutes} mnt`}{' '}
                              · {labelTanggal(inv.tanggalSesi)}
                            </Text>
                          </View>
                          <View style={styles.fineRowRight}>
                            <Text style={styles.fineRowAmount}>{formatRupiah(inv.amount)}</Text>
                            <Text
                              style={[
                                styles.fineRowStatus,
                                { color: st.lunas ? colors.success : colors.danger },
                              ]}
                            >
                              {st.label}
                            </Text>
                            {inv.status === 'unpaid' ? (
                              <Pressable
                                onPress={() => konfirmasiBebaskan(inv)}
                                disabled={membebaskanId !== null}
                                style={({ pressed }) => [
                                  styles.bebaskanBtn,
                                  (pressed || membebaskanId !== null) && styles.pressed,
                                ]}
                                accessibilityRole="button"
                                accessibilityLabel={`Bebaskan denda ${inv.nama || 'praktikan'}`}
                              >
                                {membebaskanId === inv.id ? (
                                  <ActivityIndicator size="small" color={colors.primaryText} />
                                ) : (
                                  <Text style={styles.bebaskanText}>Bebaskan</Text>
                                )}
                              </Pressable>
                            ) : null}
                          </View>
                        </View>
                      );
                    })}
                    <TombolLihat buka total={BATAS_RINGKAS + 1} onPress={() => setBukaDenda(false)} />
                  </View>
                )}
              </View>
              </>
            ) : null}
            {bagian === 'lab' ? (
              <>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Status Praktikum per Lab</Text>
                <Text style={styles.sectionCount}>{dashboard.statusPerLab.length} lab</Text>
              </View>
              <View style={styles.listGap}>
                {(bukaLab ? labUrut.semua : labUrut.utama).map((item) => (
                  <LabRow
                    key={item.lab.kode}
                    item={item}
                    buka={labTerbuka === item.lab.kode}
                    onToggle={() => setLabTerbuka(labTerbuka === item.lab.kode ? null : item.lab.kode)}
                  />
                ))}
                {labUrut.lainnya > 0 ? (
                  <Pressable
                    onPress={() => setBukaLab((v) => !v)}
                    style={({ pressed }) => [styles.lihatBtn, pressed && styles.pressed]}
                    accessibilityRole="button"
                  >
                    <Text style={styles.lihatText}>
                      {bukaLab ? 'Sembunyikan lab lainnya' : `Lihat lab lainnya (${labUrut.lainnya})`}
                    </Text>
                    <Ionicons name={bukaLab ? 'chevron-up' : 'chevron-down'} size={14} color={colors.primaryText} />
                  </Pressable>
                ) : null}
              </View>
              </>
            ) : null}
            {bagian === 'riwayat' ? (
              <>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Riwayat Kegiatan Praktikum</Text>
                <Text style={styles.sectionCount}>{dashboard.riwayatKegiatan.length}</Text>
              </View>
              {dashboard.riwayatKegiatan.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyBoxText}>
                    Belum ada riwayat kegiatan praktikum pada periode {dashboard.rentang.label.toLowerCase()}.
                  </Text>
                </View>
              ) : (
                <View style={styles.listGap}>
                  {(bukaRiwayat ? dashboard.riwayatKegiatan : dashboard.riwayatKegiatan.slice(0, BATAS_RINGKAS)).map((item) => (
                    <SessionRowCard key={item.session.id} item={item} badgeMode="history" />
                  ))}
                  <TombolLihat
                    buka={bukaRiwayat}
                    total={dashboard.riwayatKegiatan.length}
                    onPress={() => setBukaRiwayat((v) => !v)}
                  />
                </View>
              )}
              </>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  content: {
    paddingHorizontal: layout.screenPadding,
    paddingBottom: 40,
    gap: 12,
  },
  stateWrap: { flex: 1, backgroundColor: colors.bg },
  headerBand: {
    paddingHorizontal: 20,
    paddingBottom: 12,
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerAksi: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  profileRow: {
    minHeight: TINGGI_ISI_HEADER,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  profileText: { flex: 1, gap: 2 },
  greeting: { ...text.caption, fontFamily: font.medium },
  name: {
    fontSize: 20,
    lineHeight: 25,
    fontFamily: font.extraBold,
    color: colors.text,
    letterSpacing: -0.4,
  },
  filterWrap: {
    flexDirection: 'row',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.input,
    padding: 4,
    gap: 4,
  },
  filterButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: 14,
  },
  filterButtonActive: { backgroundColor: colors.primary },
  filterText: { fontSize: 13, fontFamily: font.semibold, color: colors.textSecondary },
  filterTextActive: { color: colors.onPrimary, fontFamily: font.bold },
  pressed: { opacity: 0.85 },
  rangeCaption: {
    ...text.caption,
    marginTop: -4,
  },
  hero: {
    overflow: 'hidden',
    backgroundColor: colors.secondary,
    borderRadius: 22,
    padding: 18,
    gap: 12,
  },
  heroCircleLarge: {
    position: 'absolute',
    right: -54,
    top: -58,
    width: 170,
    height: 170,
    borderRadius: 85,
    borderWidth: 22,
    borderColor: 'rgba(255,255,255,0.07)',
  },
  heroCircleSmall: {
    position: 'absolute',
    right: 48,
    bottom: -34,
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  heroOverline: {
    fontSize: 10,
    letterSpacing: 1,
    fontFamily: font.bold,
    color: 'rgba(255,255,255,0.72)',
  },
  heroMetricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  heroMetricItem: { flex: 1, alignItems: 'center', gap: 2 },
  heroMetricValue: {
    fontSize: 24,
    lineHeight: 29,
    fontFamily: font.extraBold,
    color: colors.onSecondary,
  },
  heroMetricLabel: {
    fontSize: 11.5,
    fontFamily: font.medium,
    color: 'rgba(255,255,255,0.8)',
  },
  heroDivider: {
    width: 1,
    height: 36,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  sectionTitle: { ...text.sectionTitle, fontSize: 15 },
  sectionCount: { ...text.caption, fontFamily: font.semibold },
  listGap: { gap: 8 },
  fineCard: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 18,
    padding: 14,
    gap: 12,
  },
  fineTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  fineCaption: { ...text.caption },
  fineTotalValue: {
    fontSize: 22,
    lineHeight: 28,
    fontFamily: font.extraBold,
    color: colors.text,
  },
  fineIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.tint,
  },
  fineGrid: { flexDirection: 'row', gap: 8 },
  fineStatBox: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: 10,
    gap: 2,
  },
  fineStatLabel: { fontSize: 11, fontFamily: font.semibold, color: colors.textSecondary },
  fineStatValue: { fontSize: 15, fontFamily: font.extraBold },
  fineStatSub: { fontSize: 11, fontFamily: font.medium, color: colors.textSecondary },
  fineHint: { ...text.caption, color: colors.textSecondary },
  fineList: {
    gap: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  fineRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  fineRowInfo: { flex: 1, gap: 1 },
  fineRowName: { fontSize: 12.5, fontFamily: font.bold, color: colors.text },
  fineRowMeta: { fontSize: 11, fontFamily: font.medium, color: colors.textSecondary },
  fineRowRight: { alignItems: 'flex-end', gap: 1 },
  fineRowAmount: { fontSize: 12.5, fontFamily: font.bold, color: colors.text },
  fineRowStatus: { fontSize: 10.5, fontFamily: font.semibold },
  bebaskanBtn: {
    marginTop: 4,
    minWidth: 72,
    minHeight: 26,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
  },
  bebaskanText: { fontSize: 11, fontFamily: font.bold, color: colors.primaryText },
  labCard: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 18,
    padding: 14,
    gap: 10,
  },
  labTopRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  labTitleWrap: { flex: 1, gap: 2 },
  labName: { fontSize: 15, fontFamily: font.bold, color: colors.text },
  labMeta: { ...text.caption },
  labStatusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  labStatusText: { fontSize: 11, fontFamily: font.bold },
  labInfoBox: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 10,
    gap: 6,
  },
  labInfoText: { flex: 1, fontSize: 12, lineHeight: 17, fontFamily: font.medium, color: colors.text },
  labInfoMuted: { flex: 1, fontSize: 12, fontFamily: font.medium, color: colors.textSecondary },
  labStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  labStatText: { fontSize: 11.5, fontFamily: font.semibold, color: colors.secondaryText },
  sessionCard: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 18,
    padding: 14,
    gap: 8,
  },
  sessionCardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  sessionCardInfo: { flex: 1, gap: 2 },
  sessionTitle: { fontSize: 14, fontFamily: font.bold, color: colors.text },
  sessionSub: { ...text.caption },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 4 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  metaText: { fontSize: 11.5, fontFamily: font.medium, color: colors.textSecondary },
  historyPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  historyPillDone: { backgroundColor: statusTokens.success.bg },
  historyPillMissed: { backgroundColor: statusTokens.warning.bg },
  historyPillText: { fontSize: 11, fontFamily: font.bold },
  historyPillTextDone: { color: statusTokens.success.text },
  historyPillTextMissed: { color: statusTokens.warning.text },
  emptyCard: { marginTop: 8 },
  lihatBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 8,
  },
  lihatText: { fontSize: 12.5, fontFamily: font.bold, color: colors.primaryText },
  labRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  labRowBuka: { borderColor: colors.primary, marginBottom: 6 },
  tindakCard: {
    gap: 6,
    padding: 14,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.warning,
    backgroundColor: colors.warningTint,
  },
  tindakKepala: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 },
  tindakRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  tindakText: { flex: 1, fontSize: 12.5, lineHeight: 18, fontFamily: font.semibold, color: colors.text },
  emptyBox: {
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.dashed,
    backgroundColor: colors.card,
  },
  emptyBoxText: { ...text.caption, textAlign: 'center' },
});
