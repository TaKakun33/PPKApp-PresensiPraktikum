// FILE MILIK ZHAFRAN (feat/midtrans-payment) — SRS-45 & SRS-46.
// Layar daftar tagihan denda keterlambatan praktikan & pembayaran melalui Midtrans Sandbox.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import LoadingState from '../components/LoadingState';
import PrimaryButton from '../components/PrimaryButton';
import { colors, font, layout, radius, status as statusTokens, text } from '../constants/theme';
import { useAuth } from '../context/AuthContext';
import {
  createAndOpenPayment,
  isPaymentBackendConfigured,
  subscribeMyInvoices,
  subscribeMyPayments,
  syncPaymentStatus,
  type LateFeeInvoiceItem,
  type PaymentRecord,
} from '../services/paymentService';
import { getErrorCode } from '../services/serviceUtils';
import { labelTanggal } from '../services/sessionService';
import { formatTanggalJam } from '../utils/format';
import {
  formatMetodePembayaran,
  formatRupiah,
  formatSisaWaktuPembayaran,
  PAYMENT_EXPIRY_MINUTES,
  resolveInvoiceDisplayStatus,
  statusHariPembayaran,
  type DisplayInvoiceStatus,
} from '../utils/paymentFormat';

type InvoiceFilter = 'semua' | 'belum_lunas' | 'lunas';

const FILTER_TABS: { key: InvoiceFilter; label: string }[] = [
  { key: 'semua', label: 'Semua' },
  { key: 'belum_lunas', label: 'Belum Lunas' },
  { key: 'lunas', label: 'Lunas' },
];

const STATUS_CHIP: Record<
  DisplayInvoiceStatus,
  { label: string; bg: string; text: string }
> = {
  unpaid: { label: 'Belum Dibayar', ...statusTokens.danger },
  pending: { label: 'Pending', ...statusTokens.warning },
  success: { label: 'Success', ...statusTokens.success },
  failed: { label: 'Failed', ...statusTokens.danger },
  waived: { label: 'Dibebaskan', ...statusTokens.neutral },
};

function formatMillis(ms: number | null | undefined): string {
  if (!ms || ms <= 0) return '-';
  return formatTanggalJam(new Date(ms).toISOString());
}

export default function PaymentScreen() {
  const { invoiceId: focusInvoiceId } = useLocalSearchParams<{ invoiceId?: string }>();
  const { profile } = useAuth();
  const uid = profile?.id ?? '';
  const insets = useSafeAreaInsets();

  const [filter, setFilter] = useState<InvoiceFilter>('semua');
  const [invoices, setInvoices] = useState<LateFeeInvoiceItem[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [invoicesLoaded, setInvoicesLoaded] = useState(false);
  const [paymentsLoaded, setPaymentsLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!uid) return;

    const unsubInvoices = subscribeMyInvoices(
      uid,
      (items) => {
        setInvoices(items);
        setInvoicesLoaded(true);
      },
      (err) => {
        setError(err.message);
        setInvoicesLoaded(true);
      },
    );

    const unsubPayments = subscribeMyPayments(
      uid,
      (items) => {
        setPayments(items);
        setPaymentsLoaded(true);
      },
      () => {
        setPayments([]);
        setPaymentsLoaded(true);
      },
      { silentPermissionDenied: true },
    );

    return () => {
      unsubInvoices();
      unsubPayments();
    };
  }, [uid, reloadKey]);

  // Transaksi terbaru untuk setiap invoiceId (payments sudah terurut terbaru di depan).
  const latestPaymentByInvoice = useMemo(() => {
    const map = new Map<string, PaymentRecord>();
    for (const p of payments) {
      if (p.invoiceId && !map.has(p.invoiceId)) {
        map.set(p.invoiceId, p);
      }
    }
    return map;
  }, [payments]);

  const hasActiveUnsettled = useMemo(
    () =>
      invoices.some((inv) => inv.status !== 'paid' && inv.status !== 'waived') ||
      payments.some((p) => p.status === 'pending'),
    [invoices, payments],
  );

  // Perbarui jam lokal tiap 15 detik selama ada tagihan aktif agar batas 10 menit & batas hari (23:59 WIB) langsung terpantau.
  useEffect(() => {
    if (!hasActiveUnsettled) return;
    const timer = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [hasActiveUnsettled]);

  const ringkasan = useMemo(() => {
    let totalBelumLunasNominal = 0;
    let belumLunasCount = 0;
    let pendingCount = 0;
    let lunasCount = 0;

    for (const inv of invoices) {
      const latestPayment = latestPaymentByInvoice.get(inv.id);
      const displayStatus = resolveInvoiceDisplayStatus(
        inv.status,
        latestPayment?.status,
        latestPayment?.expiresAtMs,
        nowMs,
      );
      if (inv.status === 'paid') {
        lunasCount += 1;
      } else if (inv.status !== 'waived') {
        belumLunasCount += 1;
        totalBelumLunasNominal += inv.amount;
        if (displayStatus === 'pending') pendingCount += 1;
      }
    }

    return { totalBelumLunasNominal, belumLunasCount, pendingCount, lunasCount };
  }, [invoices, latestPaymentByInvoice, nowMs]);

  const filteredInvoices = useMemo(() => {
    const list = invoices.filter((inv) => {
      if (filter === 'lunas') return inv.status === 'paid' || inv.status === 'waived';
      if (filter === 'belum_lunas') return inv.status !== 'paid' && inv.status !== 'waived';
      return true;
    });

    if (!focusInvoiceId) return list;
    // Jika dibuka dari notifikasi tagihan tertentu, tampilkan tagihan tersebut paling atas.
    return [...list].sort((a, b) => {
      if (a.id === focusInvoiceId) return -1;
      if (b.id === focusInvoiceId) return 1;
      return 0;
    });
  }, [invoices, filter, focusInvoiceId]);

  const handlePay = async (inv: LateFeeInvoiceItem) => {
    if (processingId || syncingId) return;
    setInfoNotice(null);
    setProcessingId(inv.id);
    try {
      // Selalu lewat backend `/api/payments/create` agar server memverifikasi transaksi pending sebelumnya:
      // jika masih aktif akan dilanjutkan (reuse), jika sudah kedaluwarsa otomatis dibuatkan transaksi baru 10 menit.
      await createAndOpenPayment(inv.id);
      setInfoNotice(
        'Memverifikasi status pembayaran dari server Midtrans... Status tagihan akan diperbarui otomatis.',
      );
    } catch (err) {
      if (getErrorCode(err) === 'payment/already-settled') {
        setInfoNotice('Tagihan ini sudah terverifikasi lunas atau telah dibebaskan.');
        return;
      }
      const msg = err instanceof Error ? err.message : 'Gagal memulai pembayaran Midtrans.';
      Alert.alert('Pembayaran Gagal Dimulai', msg);
    } finally {
      setProcessingId(null);
    }
  };

  const handleSync = async (inv: LateFeeInvoiceItem, latestPayment?: PaymentRecord) => {
    if (processingId || syncingId) return;
    setInfoNotice(null);
    setSyncingId(inv.id);
    try {
      const res = await syncPaymentStatus({
        orderId: inv.paymentOrderId ?? latestPayment?.orderId ?? undefined,
        invoiceId: inv.id,
      });
      if (res.status === 'success') {
        setInfoNotice('Pembayaran telah terverifikasi LUNAS oleh server Midtrans.');
      } else if (res.status === 'failed') {
        setInfoNotice('Transaksi sebelumnya gagal atau kedaluwarsa. Silakan klik Bayar Ulang.');
      } else {
        setInfoNotice('Pembayaran masih berstatus pending di Midtrans Sandbox. Selesaikan pembayaran terlebih dahulu.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memverifikasi status ke server.';
      Alert.alert('Gagal Sinkronisasi', msg);
    } finally {
      setSyncingId(null);
    }
  };

  if (!invoicesLoaded || !paymentsLoaded) {
    return <LoadingState message="Memuat tagihan denda praktikum..." />;
  }

  if (error) {
    return (
      <View style={styles.stateWrap}>
        <ErrorState
          message={error}
          onRetry={() => {
            setError(null);
            setInvoicesLoaded(false);
            setPaymentsLoaded(false);
            setReloadKey((k) => k + 1);
          }}
        />
      </View>
    );
  }

  const backendReady = isPaymentBackendConfigured();

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}
      showsVerticalScrollIndicator={false}
    >
      {/* Hero Ringkasan Tagihan */}
      <View style={styles.hero}>
        <View style={styles.heroCircleLarge} />
        <View style={styles.heroCircleSmall} />
        <Text style={styles.heroOverline}>TAGIHAN DENDA PRAKTIKUM</Text>
        <Text style={styles.heroAmount}>{formatRupiah(ringkasan.totalBelumLunasNominal)}</Text>
        <Text style={styles.heroSub}>
          {ringkasan.belumLunasCount > 0
            ? `${ringkasan.belumLunasCount} tagihan belum lunas${
                ringkasan.pendingCount > 0 ? ` (${ringkasan.pendingCount} menunggu pembayaran)` : ''
              }`
            : 'Tidak ada tunggakan denda praktikum saat ini'}
        </Text>

        <View style={styles.heroFooter}>
          <View style={styles.heroStatPill}>
            <Ionicons name="checkmark-circle-outline" size={14} color={colors.onSecondary} />
            <Text style={styles.heroStatText}>{ringkasan.lunasCount} lunas</Text>
          </View>
          <Pressable
            onPress={() => router.push('/pembayaran/riwayat' as never)}
            style={({ pressed }) => [styles.historyButton, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Lihat riwayat pembayaran"
          >
            <Ionicons name="receipt-outline" size={14} color={colors.onHighlight} />
            <Text style={styles.historyButtonText}>Riwayat Pembayaran</Text>
          </Pressable>
        </View>
      </View>

      {!backendReady ? (
        <View style={styles.warningBox}>
          <Ionicons name="warning-outline" size={18} color={colors.warning} />
          <Text style={styles.warningText}>
            EXPO_PUBLIC_PAYMENT_API_URL belum diatur pada file .env aplikasi. Isi dengan URL Vercel backend Next.js agar tombol pembayaran aktif.
          </Text>
        </View>
      ) : null}

      {infoNotice ? (
        <View style={styles.infoBox}>
          <Ionicons name="information-circle-outline" size={18} color={colors.secondaryText} />
          <Text style={styles.infoText}>{infoNotice}</Text>
        </View>
      ) : null}

      {/* Filter Tab */}
      <View style={styles.segmented}>
        {FILTER_TABS.map((tab) => {
          const active = filter === tab.key;
          return (
            <Pressable
              key={tab.key}
              onPress={() => setFilter(tab.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={[styles.segment, active && styles.segmentActive]}
            >
              <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.policyHint}>
        <Ionicons name="shield-checkmark-outline" size={15} color={colors.textSecondary} />
        <Text style={styles.policyHintText}>
          Pembayaran dapat dilakukan di luar jam praktikum selama masih di hari yang sama (maks. 23:59 WIB). Tiap transaksi berlaku {PAYMENT_EXPIRY_MINUTES} menit &amp; bisa bayar ulang jika kedaluwarsa.
        </Text>
      </View>

      {filteredInvoices.length === 0 ? (
        <View style={styles.emptyWrap}>
          <EmptyState
            icon="wallet-outline"
            title={
              filter === 'belum_lunas'
                ? 'Tidak Ada Tagihan Belum Lunas'
                : filter === 'lunas'
                  ? 'Belum Ada Tagihan Lunas'
                  : 'Belum Ada Tagihan Denda'
            }
            message="Tagihan denda keterlambatan atau ketidakhadiran tanpa izin (alpha) akan muncul di halaman ini."
          />
        </View>
      ) : (
        <View style={styles.list}>
          {filteredInvoices.map((inv) => {
            const latestPayment = latestPaymentByInvoice.get(inv.id);
            const displayStatus = resolveInvoiceDisplayStatus(
              inv.status,
              latestPayment?.status,
              latestPayment?.expiresAtMs,
              nowMs,
            );
            const badge = STATUS_CHIP[displayStatus];
            const highlighted = Boolean(focusInvoiceId && inv.id === focusInvoiceId);
            const busyPay = processingId === inv.id;
            const busySync = syncingId === inv.id;

            const canPay = inv.status !== 'paid' && inv.status !== 'waived';
            const dayStatus = statusHariPembayaran(inv.tanggalSesi, nowMs);
            const dayExpired = dayStatus === 'after_day';
            const dayNotYet = dayStatus === 'before_day';
            const canPayToday = canPay && !dayExpired && !dayNotYet;
            const isPending = displayStatus === 'pending' && !dayExpired;
            const isRetry = displayStatus === 'failed';
            const sisaWaktu =
              isPending && latestPayment?.expiresAtMs
                ? formatSisaWaktuPembayaran(latestPayment.expiresAtMs, nowMs)
                : null;

            return (
              <View
                key={inv.id}
                style={[styles.card, highlighted && styles.cardHighlighted]}
              >
                <View style={styles.cardTop}>
                  <View style={styles.cardTitleWrap}>
                    <Text style={styles.invoiceNo}>{inv.invoiceNumber}</Text>
                    <Text style={styles.cardTitle} numberOfLines={2}>
                      {inv.praktikum}
                    </Text>
                  </View>
                  <View style={[styles.badge, { backgroundColor: badge.bg }]}>
                    <View style={[styles.badgeDot, { backgroundColor: badge.text }]} />
                    <Text style={[styles.badgeText, { color: badge.text }]}>{badge.label}</Text>
                  </View>
                </View>

                <View style={styles.detailBox}>
                  <View style={styles.detailRow}>
                    <Text style={styles.detailLabel}>Tanggal &amp; Jam Sesi</Text>
                    <Text style={styles.detailValue}>
                      {inv.tanggalSesi ? labelTanggal(inv.tanggalSesi) : '-'}
                      {inv.waktuMulaiSesi ? ` • ${inv.waktuMulaiSesi} WIB` : ''}
                    </Text>
                  </View>
                  {inv.ruangan ? (
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>Laboratorium</Text>
                      <Text style={styles.detailValue}>{inv.ruangan}</Text>
                    </View>
                  ) : null}
                  {inv.eventType === 'absent_alpha' ? (
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>Jenis Denda</Text>
                      <Text style={[styles.detailValue, { color: colors.danger }]}>
                        Alpha (Tidak Hadir Tanpa Izin)
                      </Text>
                    </View>
                  ) : (
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>Keterlambatan</Text>
                      <Text style={[styles.detailValue, { color: colors.warning }]}>
                        {inv.lateMinutes} menit (batas toleransi {inv.gracePeriodMinutes} mnt)
                      </Text>
                    </View>
                  )}
                  {latestPayment?.paymentType ? (
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>Metode Terakhir</Text>
                      <Text style={styles.detailValue}>
                        {formatMetodePembayaran(latestPayment.paymentType)}
                      </Text>
                    </View>
                  ) : null}
                  {canPay && inv.tanggalSesi ? (
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>Batas Hari Bayar</Text>
                      <Text
                        style={[
                          styles.detailValue,
                          dayExpired ? { color: colors.danger } : undefined,
                        ]}
                      >
                        {dayExpired
                          ? `Berakhir (${labelTanggal(inv.tanggalSesi)}, 23:59 WIB)`
                          : `${labelTanggal(inv.tanggalSesi)}, maks. 23:59 WIB`}
                      </Text>
                    </View>
                  ) : null}
                  {isPending && latestPayment?.expiresAtMs ? (
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>Batas Transaksi</Text>
                      <Text style={[styles.detailValue, { color: colors.warning }]}>
                        {formatMillis(latestPayment.expiresAtMs)}
                        {sisaWaktu ? ` (${sisaWaktu})` : ''}
                      </Text>
                    </View>
                  ) : null}
                  {inv.status === 'paid' && inv.paidAtMs ? (
                    <View style={styles.detailRow}>
                      <Text style={styles.detailLabel}>Waktu Lunas</Text>
                      <Text style={[styles.detailValue, { color: colors.success }]}>
                        {formatMillis(inv.paidAtMs)}
                      </Text>
                    </View>
                  ) : null}
                </View>

                <View style={styles.amountRow}>
                  <Text style={styles.amountLabel}>Nominal Denda</Text>
                  <Text style={styles.amountValue}>{formatRupiah(inv.amount)}</Text>
                </View>

                {canPay ? (
                  <View style={styles.actionsWrap}>
                    {canPayToday ? (
                      <PrimaryButton
                        label={
                          busyPay
                            ? 'Membuka Midtrans...'
                            : isPending
                              ? 'Lanjutkan Pembayaran'
                              : isRetry
                                ? 'Bayar Ulang'
                                : 'Bayar dengan Midtrans'
                        }
                        icon={isPending ? 'open-outline' : 'card-outline'}
                        loading={busyPay}
                        disabled={busyPay || busySync}
                        onPress={() => void handlePay(inv)}
                      />
                    ) : dayExpired ? (
                      <View style={styles.expiredDayBox}>
                        <Ionicons name="time-outline" size={16} color={colors.danger} />
                        <Text style={styles.expiredDayText}>
                          Batas pembayaran di hari praktikum (23:59 WIB) telah berakhir. Pembayaran hanya dapat dilakukan pada hari yang sama dengan praktikum.
                        </Text>
                      </View>
                    ) : (
                      <View style={styles.infoBox}>
                        <Ionicons name="calendar-outline" size={16} color={colors.secondaryText} />
                        <Text style={styles.infoText}>
                          Pembayaran baru dapat dilakukan pada hari praktikum ({labelTanggal(inv.tanggalSesi)}).
                        </Text>
                      </View>
                    )}
                    {isPending || inv.paymentOrderId || latestPayment ? (
                      <PrimaryButton
                        label={busySync ? 'Memeriksa Server...' : 'Cek Status Pembayaran'}
                        variant="secondary"
                        size="sm"
                        icon="sync-outline"
                        loading={busySync}
                        disabled={busyPay || busySync}
                        onPress={() => void handleSync(inv, latestPayment)}
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  stateWrap: { flex: 1, backgroundColor: colors.bg },
  content: {
    paddingHorizontal: layout.screenPadding,
    paddingTop: 12,
    gap: 14,
  },
  hero: {
    overflow: 'hidden',
    backgroundColor: colors.secondary,
    borderRadius: radius.card,
    padding: 20,
    gap: 6,
  },
  heroCircleLarge: {
    position: 'absolute',
    right: -46,
    top: -54,
    width: 170,
    height: 170,
    borderRadius: 85,
    borderWidth: 22,
    borderColor: 'rgba(255,255,255,0.07)',
  },
  heroCircleSmall: {
    position: 'absolute',
    right: 52,
    bottom: -36,
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  heroOverline: {
    fontSize: 10,
    letterSpacing: 1,
    fontFamily: font.bold,
    color: 'rgba(255,255,255,0.72)',
  },
  heroAmount: {
    fontSize: 28,
    lineHeight: 34,
    fontFamily: font.extraBold,
    color: colors.onSecondary,
    letterSpacing: -0.5,
  },
  heroSub: {
    fontSize: 12.5,
    lineHeight: 18,
    fontFamily: font.medium,
    color: 'rgba(255,255,255,0.82)',
  },
  heroFooter: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  heroStatPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  heroStatText: {
    fontSize: 11.5,
    fontFamily: font.semibold,
    color: colors.onSecondary,
  },
  historyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.highlightOnBrand,
  },
  historyButtonText: {
    fontSize: 12,
    fontFamily: font.bold,
    color: colors.onHighlight,
  },
  pressed: { opacity: 0.84 },
  warningBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.warning,
    backgroundColor: colors.warningTint,
  },
  warningText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    fontFamily: font.medium,
    color: colors.text,
  },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.tint,
  },
  infoText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    fontFamily: font.medium,
    color: colors.text,
  },
  segmented: {
    flexDirection: 'row',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.input,
    padding: 4,
    gap: 4,
  },
  segment: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: 14,
  },
  segmentActive: { backgroundColor: colors.primary },
  segmentText: { fontSize: 12.5, fontFamily: font.semibold, color: colors.textSecondary },
  segmentTextActive: { color: colors.onPrimary, fontFamily: font.bold },
  policyHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 4,
  },
  policyHintText: {
    flex: 1,
    fontSize: 11.5,
    lineHeight: 16,
    fontFamily: font.medium,
    color: colors.textSecondary,
  },
  emptyWrap: { paddingTop: 12 },
  list: { gap: 12 },
  card: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
    padding: 16,
    gap: 12,
  },
  cardHighlighted: {
    borderColor: colors.primary,
    borderWidth: 1.8,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  cardTitleWrap: { flex: 1, gap: 2 },
  invoiceNo: {
    fontSize: 11,
    letterSpacing: 0.4,
    fontFamily: font.bold,
    color: colors.secondaryText,
  },
  cardTitle: {
    fontSize: 16,
    lineHeight: 21,
    fontFamily: font.extraBold,
    color: colors.text,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  badgeDot: { width: 6, height: 6, borderRadius: 3 },
  badgeText: { fontSize: 11, fontFamily: font.bold },
  detailBox: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: 12,
    gap: 6,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  detailLabel: { ...text.caption, flexShrink: 0 },
  detailValue: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    fontFamily: font.semibold,
    color: colors.text,
    textAlign: 'right',
  },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 2,
  },
  amountLabel: { fontSize: 13, fontFamily: font.semibold, color: colors.textSecondary },
  amountValue: { fontSize: 19, fontFamily: font.extraBold, color: colors.text },
  actionsWrap: { gap: 8 },
  expiredDayBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 11,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.danger,
    backgroundColor: colors.dangerTint,
  },
  expiredDayText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    fontFamily: font.medium,
    color: colors.danger,
  },
});
