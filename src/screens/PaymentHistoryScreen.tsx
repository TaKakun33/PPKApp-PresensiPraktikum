// FILE MILIK ZHAFRAN (feat/midtrans-payment) — SRS-46.
// Layar riwayat transaksi & pembayaran denda praktikan (persisten di Cloud Firestore).
// Menampilkan informasi sesi, tanggal tagihan, nominal, waktu transaksi, metode, dan status (pending/success/failed).
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import LoadingState from '../components/LoadingState';
import PrimaryButton from '../components/PrimaryButton';
import { colors, font, layout, radius, status as statusTokens, text } from '../constants/theme';
import { useAuth } from '../context/AuthContext';
import {
  reopenPendingPayment,
  subscribeMyPayments,
  syncPaymentStatus,
  type PaymentRecord,
} from '../services/paymentService';
import { labelTanggal } from '../services/sessionService';
import { formatTanggalJam } from '../utils/format';
import {
  formatMetodePembayaran,
  formatRupiah,
  formatSisaWaktuPembayaran,
  isPaymentAllowedToday,
  keteranganStatusTransaksi,
  labelStatusTransaksi,
  resolveEffectivePaymentStatus,
  type PaymentTransactionStatus,
} from '../utils/paymentFormat';

type StatusFilter = 'semua' | PaymentTransactionStatus;

const FILTER_OPTIONS: { key: StatusFilter; label: string }[] = [
  { key: 'semua', label: 'Semua' },
  { key: 'success', label: 'Success' },
  { key: 'pending', label: 'Pending' },
  { key: 'failed', label: 'Failed' },
];

const PAYMENT_BADGE: Record<PaymentTransactionStatus, { bg: string; text: string }> = {
  success: statusTokens.success,
  pending: statusTokens.warning,
  failed: statusTokens.danger,
};

function formatWaktuTransaksi(item: PaymentRecord): string {
  if (item.transactionTime) {
    // Format Midtrans "YYYY-MM-DD HH:mm:ss" WIB -> konversi ke ISO +07:00
    const normalized = item.transactionTime.includes('T')
      ? item.transactionTime
      : `${item.transactionTime.replace(' ', 'T')}+07:00`;
    const d = new Date(normalized);
    if (!Number.isNaN(d.getTime())) return formatTanggalJam(d.toISOString());
    return item.transactionTime;
  }
  if (item.paidAtMs) return formatTanggalJam(new Date(item.paidAtMs).toISOString());
  if (item.createdAtMs) return formatTanggalJam(new Date(item.createdAtMs).toISOString());
  return 'Menunggu sinkronisasi...';
}

function formatTanggalTagihan(item: PaymentRecord): string {
  if (item.tanggalSesi) return labelTanggal(item.tanggalSesi);
  if (item.createdAtMs) return labelTanggal(new Date(item.createdAtMs).toISOString().slice(0, 10));
  return '-';
}

export default function PaymentHistoryScreen() {
  const { profile } = useAuth();
  const uid = profile?.id ?? '';
  const insets = useSafeAreaInsets();

  const [filter, setFilter] = useState<StatusFilter>('semua');
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [selected, setSelected] = useState<PaymentRecord | null>(null);
  const [busyOrder, setBusyOrder] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!uid) return;

    return subscribeMyPayments(
      uid,
      (items) => {
        setPayments(items);
        setLoaded(true);
      },
      (err) => {
        setError(err.message);
        setLoaded(true);
      },
    );
  }, [uid, reloadKey]);

  const hasPendingPayment = useMemo(
    () => payments.some((p) => p.status === 'pending'),
    [payments],
  );

  useEffect(() => {
    if (!hasPendingPayment) return;
    const timer = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [hasPendingPayment]);

  const counts = useMemo(() => {
    let success = 0;
    let pending = 0;
    let failed = 0;
    let totalPaidNominal = 0;

    for (const p of payments) {
      const effectiveStatus = resolveEffectivePaymentStatus(p.status, p.expiresAtMs, nowMs);
      if (effectiveStatus === 'success') {
        success += 1;
        totalPaidNominal += p.amount;
      } else if (effectiveStatus === 'pending') {
        pending += 1;
      } else {
        failed += 1;
      }
    }

    return { success, pending, failed, totalPaidNominal };
  }, [payments, nowMs]);

  const filtered = useMemo(
    () =>
      filter === 'semua'
        ? payments
        : payments.filter(
            (p) => resolveEffectivePaymentStatus(p.status, p.expiresAtMs, nowMs) === filter,
          ),
    [payments, filter, nowMs],
  );

  const activeSelected = useMemo(
    () => (selected ? payments.find((p) => p.id === selected.id) ?? selected : null),
    [payments, selected],
  );
  const activeSelectedStatus = activeSelected
    ? resolveEffectivePaymentStatus(activeSelected.status, activeSelected.expiresAtMs, nowMs)
    : null;

  const handleSync = async (item: PaymentRecord) => {
    if (busyOrder) return;
    setBusyOrder(item.orderId);
    try {
      await syncPaymentStatus({ orderId: item.orderId });
    } catch (err) {
      Alert.alert(
        'Gagal Memverifikasi',
        err instanceof Error ? err.message : 'Tidak dapat menyinkronkan status transaksi.',
      );
    } finally {
      setBusyOrder(null);
    }
  };

  const handleReopen = async (item: PaymentRecord) => {
    if (busyOrder) return;
    setBusyOrder(item.orderId);
    try {
      await reopenPendingPayment(item);
    } catch (err) {
      Alert.alert(
        'Gagal Membuka Pembayaran',
        err instanceof Error ? err.message : 'Tidak dapat membuka halaman pembayaran.',
      );
    } finally {
      setBusyOrder(null);
    }
  };

  if (!loaded) {
    return <LoadingState message="Memuat riwayat pembayaran..." />;
  }

  if (error) {
    return (
      <View style={styles.stateWrap}>
        <ErrorState
          message={error}
          onRetry={() => {
            setError(null);
            setLoaded(false);
            setReloadKey((k) => k + 1);
          }}
        />
      </View>
    );
  }

  return (
    <>
      <ScrollView
        style={styles.container}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Kartu Ringkasan Riwayat */}
        <View style={styles.summaryCard}>
          <View style={styles.summaryTop}>
            <View>
              <Text style={styles.summaryCaption}>Total Denda Terbayar (Success)</Text>
              <Text style={styles.summaryAmount}>{formatRupiah(counts.totalPaidNominal)}</Text>
            </View>
            <Pressable
              onPress={() => router.push('/pembayaran' as never)}
              style={({ pressed }) => [styles.tagihanBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Buka daftar tagihan"
            >
              <Ionicons name="wallet-outline" size={14} color={colors.primaryText} />
              <Text style={styles.tagihanBtnText}>Tagihan</Text>
            </Pressable>
          </View>

          <View style={styles.metricsRow}>
            <View style={styles.metricPill}>
              <Text style={[styles.metricNumber, { color: colors.success }]}>{counts.success}</Text>
              <Text style={styles.metricLabel}>Success</Text>
            </View>
            <View style={styles.metricPill}>
              <Text style={[styles.metricNumber, { color: colors.warning }]}>{counts.pending}</Text>
              <Text style={styles.metricLabel}>Pending</Text>
            </View>
            <View style={styles.metricPill}>
              <Text style={[styles.metricNumber, { color: colors.danger }]}>{counts.failed}</Text>
              <Text style={styles.metricLabel}>Failed</Text>
            </View>
          </View>
        </View>

        {/* Filter Status */}
        <View style={styles.segmented}>
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.key;
            return (
              <Pressable
                key={opt.key}
                onPress={() => setFilter(opt.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={[styles.segment, active && styles.segmentActive]}
              >
                <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {filtered.length === 0 ? (
          <View style={styles.emptyWrap}>
            <EmptyState
              icon="receipt-outline"
              title="Belum Ada Riwayat Pembayaran"
              message="Seluruh transaksi pembayaran denda (pending, success, maupun failed) tersimpan permanen dan akan tampil di halaman ini."
            />
          </View>
        ) : (
          <View style={styles.list}>
            {filtered.map((item) => {
              const effectiveStatus = resolveEffectivePaymentStatus(
                item.status,
                item.expiresAtMs,
                nowMs,
              );
              const badge = PAYMENT_BADGE[effectiveStatus];
              return (
                <Pressable
                  key={item.id}
                  onPress={() => setSelected(item)}
                  style={({ pressed }) => [styles.card, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityLabel={`Detail transaksi ${item.praktikum} ${labelStatusTransaksi(effectiveStatus)}`}
                >
                  <View style={styles.cardTop}>
                    <View style={styles.cardInfo}>
                      <Text style={styles.orderCode} numberOfLines={1}>
                        {item.orderId}
                      </Text>
                      <Text style={styles.sessionTitle} numberOfLines={1}>
                        {item.praktikum}
                        {item.ruangan ? ` • ${item.ruangan}` : ''}
                      </Text>
                    </View>
                    <View style={[styles.badge, { backgroundColor: badge.bg }]}>
                      <View style={[styles.badgeDot, { backgroundColor: badge.text }]} />
                      <Text style={[styles.badgeText, { color: badge.text }]}>
                        {labelStatusTransaksi(effectiveStatus)}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.metaBox}>
                    <View style={styles.metaRow}>
                      <Text style={styles.metaLabel}>Tanggal Tagihan / Sesi</Text>
                      <Text style={styles.metaValue}>
                        {formatTanggalTagihan(item)}
                        {item.waktuMulaiSesi ? ` (${item.waktuMulaiSesi} WIB)` : ''}
                      </Text>
                    </View>
                    <View style={styles.metaRow}>
                      <Text style={styles.metaLabel}>Waktu Transaksi</Text>
                      <Text style={styles.metaValue}>{formatWaktuTransaksi(item)}</Text>
                    </View>
                    <View style={styles.metaRow}>
                      <Text style={styles.metaLabel}>Metode Pembayaran</Text>
                      <Text style={styles.metaValue}>
                        {formatMetodePembayaran(item.paymentType)}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.cardFooter}>
                    <Text style={styles.amountText}>{formatRupiah(item.amount)}</Text>
                    <View style={styles.detailLink}>
                      <Text style={styles.detailLinkText}>Lihat rincian</Text>
                      <Ionicons name="chevron-forward" size={14} color={colors.primaryText} />
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Modal Bukti / Detail Transaksi */}
      <Modal
        visible={activeSelected !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setSelected(null)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            style={styles.modalBackdropHit}
            onPress={() => setSelected(null)}
            accessibilityLabel="Tutup detail pembayaran"
          />
          {activeSelected && activeSelectedStatus ? (
            <View style={styles.modalCard}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Rincian Transaksi</Text>
                <Pressable onPress={() => setSelected(null)} hitSlop={8}>
                  <Ionicons name="close" size={22} color={colors.text} />
                </Pressable>
              </View>

              <View
                style={[
                  styles.modalStatusBanner,
                  { backgroundColor: PAYMENT_BADGE[activeSelectedStatus].bg },
                ]}
              >
                <Text
                  style={[
                    styles.modalStatusTitle,
                    { color: PAYMENT_BADGE[activeSelectedStatus].text },
                  ]}
                >
                  {labelStatusTransaksi(activeSelectedStatus).toUpperCase()}
                </Text>
                <Text style={styles.modalStatusDesc}>
                  {keteranganStatusTransaksi(activeSelectedStatus)}
                </Text>
              </View>

              <View style={styles.receiptRows}>
                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>Order ID</Text>
                  <Text selectable style={styles.metaValue}>{activeSelected.orderId}</Text>
                </View>
                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>No. Tagihan</Text>
                  <Text selectable style={styles.metaValue}>{activeSelected.invoiceNumber}</Text>
                </View>
                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>Sesi Praktikum</Text>
                  <Text style={styles.metaValue}>
                    {activeSelected.praktikum}
                    {activeSelected.ruangan ? ` • ${activeSelected.ruangan}` : ''}
                  </Text>
                </View>
                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>Tanggal Tagihan</Text>
                  <Text style={styles.metaValue}>{formatTanggalTagihan(activeSelected)}</Text>
                </View>
                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>Waktu Transaksi</Text>
                  <Text style={styles.metaValue}>{formatWaktuTransaksi(activeSelected)}</Text>
                </View>
                {activeSelectedStatus === 'pending' && activeSelected.expiresAtMs ? (
                  <View style={styles.metaRow}>
                    <Text style={styles.metaLabel}>Batas Pembayaran</Text>
                    <Text style={[styles.metaValue, { color: colors.warning }]}>
                      {formatTanggalJam(new Date(activeSelected.expiresAtMs).toISOString())}
                      {formatSisaWaktuPembayaran(activeSelected.expiresAtMs, nowMs)
                        ? ` (${formatSisaWaktuPembayaran(activeSelected.expiresAtMs, nowMs)})`
                        : ''}
                    </Text>
                  </View>
                ) : null}
                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>Metode</Text>
                  <Text style={styles.metaValue}>
                    {formatMetodePembayaran(activeSelected.paymentType)}
                  </Text>
                </View>
                <View style={styles.metaRow}>
                  <Text style={styles.metaLabel}>Nominal</Text>
                  <Text style={[styles.metaValue, { fontSize: 15, fontFamily: font.extraBold }]}>
                    {formatRupiah(activeSelected.amount)}
                  </Text>
                </View>
              </View>

              {activeSelectedStatus === 'pending' ? (
                <View style={styles.modalActions}>
                  {isPaymentAllowedToday(activeSelected.tanggalSesi, nowMs) ? (
                    <PrimaryButton
                      label="Lanjutkan Pembayaran"
                      size="sm"
                      loading={busyOrder === activeSelected.orderId}
                      disabled={busyOrder !== null}
                      onPress={() => void handleReopen(activeSelected)}
                    />
                  ) : null}
                  <PrimaryButton
                    label="Verifikasi Status ke Server"
                    variant="secondary"
                    size="sm"
                    loading={busyOrder === activeSelected.orderId}
                    disabled={busyOrder !== null}
                    onPress={() => void handleSync(activeSelected)}
                  />
                </View>
              ) : activeSelectedStatus === 'failed' ? (
                <PrimaryButton
                  label={
                    isPaymentAllowedToday(activeSelected.tanggalSesi, nowMs)
                      ? 'Buka Tagihan untuk Bayar Ulang'
                      : 'Lihat Detail Tagihan'
                  }
                  size="sm"
                  onPress={() => {
                    const invId = activeSelected.invoiceId;
                    setSelected(null);
                    router.push({ pathname: '/pembayaran', params: { invoiceId: invId } } as never);
                  }}
                />
              ) : null}
            </View>
          ) : null}
        </View>
      </Modal>
    </>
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
  summaryCard: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
    padding: 16,
    gap: 14,
  },
  summaryTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  summaryCaption: { ...text.caption },
  summaryAmount: {
    fontSize: 22,
    lineHeight: 28,
    fontFamily: font.extraBold,
    color: colors.text,
  },
  tagihanBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.tint,
  },
  tagihanBtnText: { fontSize: 12, fontFamily: font.bold, color: colors.primaryText },
  metricsRow: { flexDirection: 'row', gap: 8 },
  metricPill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: colors.surface,
    gap: 2,
  },
  metricNumber: { fontSize: 17, fontFamily: font.extraBold },
  metricLabel: { fontSize: 11, fontFamily: font.semibold, color: colors.textSecondary },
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
  segmentText: { fontSize: 12, fontFamily: font.semibold, color: colors.textSecondary },
  segmentTextActive: { color: colors.onPrimary, fontFamily: font.bold },
  emptyWrap: { paddingTop: 12 },
  list: { gap: 10 },
  card: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 20,
    padding: 15,
    gap: 10,
  },
  pressed: { opacity: 0.85 },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  cardInfo: { flex: 1, gap: 2 },
  orderCode: { fontSize: 11, fontFamily: font.bold, color: colors.secondaryText },
  sessionTitle: { fontSize: 14.5, fontFamily: font.extraBold, color: colors.text },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  badgeDot: { width: 6, height: 6, borderRadius: 3 },
  badgeText: { fontSize: 11, fontFamily: font.bold },
  metaBox: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 10,
    gap: 5,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  metaLabel: { ...text.caption, flexShrink: 0 },
  metaValue: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    fontFamily: font.semibold,
    color: colors.text,
    textAlign: 'right',
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  amountText: { fontSize: 16, fontFamily: font.extraBold, color: colors.text },
  detailLink: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  detailLinkText: { fontSize: 12, fontFamily: font.semibold, color: colors.primaryText },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'center',
    padding: 20,
    backgroundColor: colors.overlay,
  },
  modalBackdropHit: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  modalCard: {
    backgroundColor: colors.card,
    borderRadius: radius.card,
    padding: 18,
    gap: 14,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalTitle: { fontSize: 17, fontFamily: font.extraBold, color: colors.text },
  modalStatusBanner: {
    borderRadius: 14,
    padding: 12,
    alignItems: 'center',
    gap: 2,
  },
  modalStatusTitle: { fontSize: 13, fontFamily: font.extraBold, letterSpacing: 0.6 },
  modalStatusDesc: { fontSize: 12, fontFamily: font.medium, color: colors.text },
  receiptRows: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: 12,
    gap: 8,
  },
  modalActions: { gap: 8 },
});
