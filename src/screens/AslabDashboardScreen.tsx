// Dashboard khusus Aslab (SRS-42): memantau lab dalam cakupan, jumlah praktikan,
// status praktikum per lab, lokasi & waktu, sesi berjalan/berikutnya, riwayat, dan ringkasan denda.
import Ionicons from '@expo/vector-icons/Ionicons';
import { Redirect } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import LoadingState from '../components/LoadingState';
import StatusBadge from '../components/StatusBadge';
import { colors, font, layout, radius, status as statusTokens, text } from '../constants/theme';
import { useAuth } from '../context/AuthContext';
import LogoutButton from '../navigation/LogoutButton';
import NotificationButton from '../navigation/NotificationButton';
import ProfileButton from '../navigation/ProfileButton';
import TemaButton from '../navigation/TemaButton';
import {
  buildAslabDashboardData,
  subscribeAslabDashboardSource,
  type AslabRawSnapshot,
  type DashboardSessionItem,
  type FilterWaktuDashboard,
  type LabStatusItem,
} from '../services/aslabDashboardService';
import type { LateFeeInvoice } from '../services/lateFeeService';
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

  useEffect(() => {
    const timer = setInterval(() => setSekarangMs(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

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
    <ScrollView
      style={styles.container}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + 16 }]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.profileRow}>
        <ProfileButton size={46} />
        <View style={styles.profileText}>
          <Text style={styles.greeting} numberOfLines={1}>
            {sapaan()} · Aslab
          </Text>
          <Text style={styles.name} numberOfLines={2}>
            {profile.nama}
          </Text>
        </View>
        <NotificationButton />
        <TemaButton />
        <LogoutButton />
      </View>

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
                Belum ada denda keterlambatan pada periode {dashboard.rentang.label.toLowerCase()}.
              </Text>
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
                          {inv.praktikum} · Telat {inv.lateMinutes} mnt · {labelTanggal(inv.tanggalSesi)}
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
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Status Praktikum per Lab</Text>
            <Text style={styles.sectionCount}>{dashboard.statusPerLab.length} lab</Text>
          </View>
          <View style={styles.listGap}>
            {dashboard.statusPerLab.map((item) => (
              <LabCard key={item.lab.kode} item={item} />
            ))}
          </View>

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
              {dashboard.sesiBerikutnya.map((item) => (
                <SessionRowCard key={item.session.id} item={item} badgeMode="session" />
              ))}
            </View>
          )}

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
              {dashboard.riwayatKegiatan.map((item) => (
                <SessionRowCard key={item.session.id} item={item} badgeMode="history" />
              ))}
            </View>
          )}
        </>
      )}
    </ScrollView>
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
  profileRow: {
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
