import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { Attendance, LeaveRequest, Session } from '../lib/types';
import ErrorState from '../components/ErrorState';
import LoadingState from '../components/LoadingState';
import PrimaryButton from '../components/PrimaryButton';
import ScreenHeader from '../components/ScreenHeader';
import StatusBadge from '../components/StatusBadge';
import { colors, font, layout, radius, status as statusTokens, text } from '../constants/theme';
import { useAuth } from '../context/AuthContext';
import {
  subscribeAttendanceHistory,
  subscribeLeaveHistory,
} from '../services/historyService';
import { labelKategori } from '../services/aiService';
import {
  reopenPendingPayment,
  subscribeMyPayments,
  syncPaymentStatus,
  type PaymentRecord,
} from '../services/paymentService';
import { labelTanggal, subscribeSessions } from '../services/sessionService';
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

type RiwayatTab = 'presensi' | 'perizinan' | 'pembayaran';
type PaymentStatusFilter = 'semua' | PaymentTransactionStatus;

const PAYMENT_FILTER_OPTIONS: { key: PaymentStatusFilter; label: string }[] = [
  { key: 'semua', label: 'Semua' },
  { key: 'success', label: 'Success' },
  { key: 'pending', label: 'Pending' },
  { key: 'failed', label: 'Failed' },
];

const PAYMENT_STATUS_STYLE: Record<PaymentTransactionStatus, { bg: string; text: string }> = {
  success: statusTokens.success,
  pending: statusTokens.warning,
  failed: statusTokens.danger,
};

const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

function formatWaktuTransaksi(item: PaymentRecord): string {
  if (item.transactionTime) {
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

function timestampToDate(value: unknown): Date | null {
  if (value == null) return null;
  try {
    if (typeof (value as any)?.toDate === 'function') return (value as any).toDate();
    if (typeof (value as any)?.seconds === 'number') {
      return new Date((value as any).seconds * 1000);
    }
    if (typeof value === 'string' || typeof value === 'number') {
      const parsed = new Date(value);
      return Number.isNaN(parsed.getTime()) ? null : parsed;
    }
  } catch {
    // fallback di bawah
  }
  return null;
}

function formatTimestamp(value: unknown): string {
  const date = timestampToDate(value);
  if (!date) return value == null ? 'Menunggu sinkronisasi...' : '-';
  const jam = String(date.getHours()).padStart(2, '0');
  const menit = String(date.getMinutes()).padStart(2, '0');
  return `${date.getDate()} ${BULAN[date.getMonth()]} ${date.getFullYear()} • ${jam}.${menit}`;
}

export default function HistoryScreen() {
  const { profile } = useAuth();
  const uid = profile?.id ?? '';

  const [activeTab, setActiveTab] = useState<RiwayatTab>('presensi');
  const [paymentFilter, setPaymentFilter] = useState<PaymentStatusFilter>('semua');
  const [selectedPayment, setSelectedPayment] = useState<PaymentRecord | null>(null);
  const [busyOrder, setBusyOrder] = useState<string | null>(null);
  const [attendances, setAttendances] = useState<Attendance[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [attLoaded, setAttLoaded] = useState(false);
  const [leaveLoaded, setLeaveLoaded] = useState(false);
  const [paymentLoaded, setPaymentLoaded] = useState(false);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!uid || !profile) return;

    const unsubAtt = subscribeAttendanceHistory(
      uid,
      (data) => {
        setAttendances(data);
        setAttLoaded(true);
      },
      (err) => {
        setError(err.message);
        setAttLoaded(true);
      },
    );

    const unsubLeave = subscribeLeaveHistory(
      uid,
      (data) => {
        setLeaves(data);
        setLeaveLoaded(true);
      },
      (err) => {
        setError(err.message);
        setLeaveLoaded(true);
      },
    );

    const unsubSessions = subscribeSessions(
      profile,
      (data) => {
        setSessions(data);
        setSessionLoaded(true);
      },
      (err) => {
        setError(err.message);
        setSessionLoaded(true);
      },
    );

    const unsubPayments = subscribeMyPayments(
      uid,
      (data) => {
        setPayments(data);
        setPaymentLoaded(true);
      },
      () => {
        setPayments([]);
        setPaymentLoaded(true);
      },
      { silentPermissionDenied: true },
    );

    return () => {
      unsubAtt();
      unsubLeave();
      unsubPayments();
      unsubSessions();
    };
  }, [uid, profile, reloadKey]);

  const sessionById = useMemo(
    () => new Map(sessions.map((session) => [session.id, session])),
    [sessions],
  );

  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasPendingPayment = useMemo(
    () => payments.some((p) => p.status === 'pending'),
    [payments],
  );

  useEffect(() => {
    if (!hasPendingPayment) return;
    const timer = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [hasPendingPayment]);

  const paymentSummary = useMemo(() => {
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

  const filteredPayments = useMemo(
    () =>
      paymentFilter === 'semua'
        ? payments
        : payments.filter(
            (p) => resolveEffectivePaymentStatus(p.status, p.expiresAtMs, nowMs) === paymentFilter,
          ),
    [payments, paymentFilter, nowMs],
  );

  const activeSelectedPayment = useMemo(
    () =>
      selectedPayment
        ? payments.find((p) => p.id === selectedPayment.id) ?? selectedPayment
        : null,
    [payments, selectedPayment],
  );
  const activeSelectedPaymentStatus = activeSelectedPayment
    ? resolveEffectivePaymentStatus(
        activeSelectedPayment.status,
        activeSelectedPayment.expiresAtMs,
        nowMs,
      )
    : null;

  const handleSyncPayment = async (item: PaymentRecord) => {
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

  const handleReopenPayment = async (item: PaymentRecord) => {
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

  const isLoading = Boolean(uid) && (!attLoaded || !leaveLoaded || !paymentLoaded || !sessionLoaded);

  if (isLoading) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Riwayat" />
        <View style={styles.state}>
          <LoadingState message="Memuat riwayat..." />
        </View>
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Riwayat" />
        <View style={styles.state}>
          <ErrorState
            message={error}
            onRetry={() => {
              setAttLoaded(false);
              setLeaveLoaded(false);
              setPaymentLoaded(false);
              setSessionLoaded(false);
              setError(null);
              setReloadKey((key) => key + 1);
            }}
          />
        </View>
      </View>
    );
  }

  const jumlahCatatan =
    activeTab === 'presensi'
      ? attendances.length
      : activeTab === 'perizinan'
        ? leaves.length
        : filteredPayments.length;

  return (
    <View style={styles.screen}>
      <ScreenHeader title="Riwayat" />
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.segmented}>
          {(['presensi', 'perizinan', 'pembayaran'] as const).map((tab) => {
            const active = activeTab === tab;
            return (
              <Pressable
                key={tab}
                style={[styles.segment, active && styles.segmentActive]}
                onPress={() => setActiveTab(tab)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                  {tab === 'presensi' ? 'Presensi' : tab === 'perizinan' ? 'Perizinan' : 'Pembayaran'}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {activeTab === 'pembayaran' ? (
          <>
            <View style={styles.banner}>
              <View style={styles.bannerCircle} />
              <View style={styles.bannerTop}>
                <View style={styles.bannerIcon}>
                  <Ionicons name="receipt-outline" size={23} color={colors.onSecondary} />
                </View>
                <View style={styles.bannerBody}>
                  <Text style={styles.bannerValue}>
                    {formatRupiah(paymentSummary.totalPaidNominal)}
                  </Text>
                  <Text style={styles.bannerLabel}>
                    total pembayaran denda berhasil diverifikasi
                  </Text>
                </View>
              </View>
              <Pressable
                style={({ pressed }) => [styles.bannerAction, pressed && styles.pressed]}
                onPress={() => router.push('/pembayaran' as never)}
                accessibilityRole="button"
                accessibilityLabel="Buka daftar tagihan denda"
              >
                <Ionicons name="wallet-outline" size={15} color={colors.onHighlight} />
                <Text style={styles.bannerActionText}>Tagihan Denda</Text>
                <Ionicons name="arrow-forward" size={14} color={colors.onHighlight} />
              </Pressable>
            </View>

            <View style={styles.paymentFilterRow}>
              {PAYMENT_FILTER_OPTIONS.map((opt) => {
                const active = paymentFilter === opt.key;
                const count =
                  opt.key === 'semua'
                    ? payments.length
                    : opt.key === 'success'
                      ? paymentSummary.success
                      : opt.key === 'pending'
                        ? paymentSummary.pending
                        : paymentSummary.failed;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => setPaymentFilter(opt.key)}
                    style={[styles.paymentFilterChip, active && styles.paymentFilterChipActive]}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                  >
                    <Text
                      style={[styles.paymentFilterText, active && styles.paymentFilterTextActive]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
                    >
                      {opt.label}
                      {count > 0 ? ` (${count})` : ''}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        ) : null}

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>
            {activeTab === 'presensi'
              ? 'Presensi terbaru'
              : activeTab === 'perizinan'
                ? 'Perizinan terbaru'
                : 'Riwayat pembayaran denda'}
          </Text>
          <Text style={styles.sectionCount}>{jumlahCatatan} catatan</Text>
        </View>

        {jumlahCatatan === 0 ? (
          <View style={styles.emptyBox}>
            <View style={styles.emptyIcon}>
              <Ionicons
                name={
                  activeTab === 'presensi'
                    ? 'checkbox-outline'
                    : activeTab === 'perizinan'
                      ? 'document-text-outline'
                      : 'receipt-outline'
                }
                size={24}
                color={colors.text}
              />
            </View>
            <Text style={styles.emptyTitle}>
              {activeTab === 'presensi'
                ? 'Belum ada presensi'
                : activeTab === 'perizinan'
                  ? 'Belum ada pengajuan izin'
                  : payments.length === 0
                    ? 'Belum ada transaksi pembayaran'
                    : `Belum ada transaksi ${labelStatusTransaksi(paymentFilter as PaymentTransactionStatus).toLowerCase()}`}
            </Text>
            <Text style={styles.emptyText}>
              {activeTab === 'presensi'
                ? 'Catatan kehadiranmu akan muncul di sini.'
                : activeTab === 'perizinan'
                  ? 'Pengajuan izin yang kamu kirim akan muncul di sini.'
                  : payments.length === 0
                    ? 'Riwayat pembayaran denda melalui Midtrans akan tersimpan permanen di sini.'
                    : 'Pilih filter status lain untuk melihat transaksi lainnya.'}
            </Text>
          </View>
        ) : activeTab === 'presensi' ? (
          <View style={styles.list}>
            {attendances.map((attendance) => {
              const session = sessionById.get(attendance.sessionId);
              return (
                <View key={attendance.id} style={styles.itemCard}>
                  <View style={styles.itemIcon}>
                    <Ionicons name="checkmark" size={17} color={colors.text} />
                  </View>
                  <View style={styles.itemBody}>
                    <Text style={styles.itemTitle} numberOfLines={1}>
                      {session?.praktikum || attendance.nama || 'Presensi Praktikum'}
                    </Text>
                    <Text style={styles.itemMeta} numberOfLines={1}>
                      {formatTimestamp(attendance.waktuHadir ?? (attendance as any).checkedInAt)}
                      {attendance.manual ? ' · Dicatat asisten' : ''}
                    </Text>
                  </View>
                  <StatusBadge status="hadir" />
                </View>
              );
            })}
          </View>
        ) : activeTab === 'perizinan' ? (
          <View style={styles.list}>
            {leaves.map((leave) => {
              const kategori = leave.kategoriAI || (leave as any).category;
              const waktu = (leave as any).createdAt ?? (leave as any).waktuPengajuan;

              return (
                <View key={leave.id} style={styles.leaveCard}>
                  <View style={styles.leaveTop}>
                    <View style={styles.itemIcon}>
                      <Ionicons name="document-text" size={16} color={colors.text} />
                    </View>
                    <View style={styles.itemBody}>
                      <Text style={styles.itemTitle} numberOfLines={1}>
                        {leave.praktikum || `Sesi: ${leave.sessionId}`}
                      </Text>
                      <Text style={styles.itemMeta} numberOfLines={1}>
                        {formatTimestamp(waktu)}
                      </Text>
                    </View>
                    <StatusBadge status={leave.status} />
                  </View>

                  <Text style={styles.leaveReason}>
                    {leave.alasan || (leave as any).reason || '-'}
                  </Text>

                  {kategori ? (
                    <View style={styles.aiBadge}>
                      <Ionicons name="sparkles-outline" size={12} color={colors.text} />
                      <Text style={styles.aiBadgeText}>Kategori AI: {labelKategori(kategori)}</Text>
                    </View>
                  ) : null}

                  {leave.catatanAsisten ? (
                    <View style={styles.noteBox}>
                      <Text style={styles.noteLabel}>Catatan asisten</Text>
                      <Text style={styles.noteText}>{leave.catatanAsisten}</Text>
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        ) : (
          <View style={styles.list}>
            {filteredPayments.map((payment) => {
              const effectiveStatus = resolveEffectivePaymentStatus(
                payment.status,
                payment.expiresAtMs,
                nowMs,
              );
              const badge = PAYMENT_STATUS_STYLE[effectiveStatus];

              return (
                <Pressable
                  key={payment.id}
                  onPress={() => setSelectedPayment(payment)}
                  style={({ pressed }) => [styles.paymentCard, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityLabel={`Rincian transaksi ${payment.praktikum} ${labelStatusTransaksi(effectiveStatus)}`}
                >
                  <View style={styles.paymentCardTop}>
                    <View style={styles.paymentCardInfo}>
                      <Text style={styles.paymentOrderCode} numberOfLines={1}>
                        {payment.orderId}
                      </Text>
                      <Text style={styles.paymentSessionTitle} numberOfLines={1}>
                        {payment.praktikum}
                        {payment.ruangan ? ` • ${payment.ruangan}` : ''}
                      </Text>
                    </View>
                    <View style={[styles.paymentPill, { backgroundColor: badge.bg }]}>
                      <View style={[styles.paymentPillDot, { backgroundColor: badge.text }]} />
                      <Text style={[styles.paymentPillText, { color: badge.text }]}>
                        {labelStatusTransaksi(effectiveStatus)}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.paymentDetailBox}>
                    {payment.invoiceNumber ? (
                      <View style={styles.paymentDetailRow}>
                        <Text style={styles.paymentDetailLabel}>No. Tagihan</Text>
                        <Text style={styles.paymentDetailValue}>{payment.invoiceNumber}</Text>
                      </View>
                    ) : null}
                    <View style={styles.paymentDetailRow}>
                      <Text style={styles.paymentDetailLabel}>Tanggal Tagihan / Sesi</Text>
                      <Text style={styles.paymentDetailValue}>
                        {formatTanggalTagihan(payment)}
                        {payment.waktuMulaiSesi ? ` (${payment.waktuMulaiSesi} WIB)` : ''}
                      </Text>
                    </View>
                    <View style={styles.paymentDetailRow}>
                      <Text style={styles.paymentDetailLabel}>Waktu Transaksi</Text>
                      <Text style={styles.paymentDetailValue}>{formatWaktuTransaksi(payment)}</Text>
                    </View>
                    <View style={styles.paymentDetailRow}>
                      <Text style={styles.paymentDetailLabel}>Metode Pembayaran</Text>
                      <Text style={styles.paymentDetailValue}>
                        {formatMetodePembayaran(payment.paymentType)}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.paymentCardFooter}>
                    <Text style={styles.paymentAmount}>{formatRupiah(payment.amount)}</Text>
                    <View style={styles.paymentDetailLink}>
                      <Text style={styles.paymentDetailLinkText}>Lihat rincian</Text>
                      <Ionicons name="chevron-forward" size={14} color={colors.primaryText} />
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>

      <Modal
        visible={activeSelectedPayment !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedPayment(null)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            style={styles.modalBackdropHit}
            onPress={() => setSelectedPayment(null)}
            accessibilityLabel="Tutup detail pembayaran"
          />
          {activeSelectedPayment && activeSelectedPaymentStatus ? (
            <View style={styles.modalCard}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Rincian Transaksi</Text>
                <Pressable onPress={() => setSelectedPayment(null)} hitSlop={8}>
                  <Ionicons name="close" size={22} color={colors.text} />
                </Pressable>
              </View>

              <View
                style={[
                  styles.modalStatusBanner,
                  { backgroundColor: PAYMENT_STATUS_STYLE[activeSelectedPaymentStatus].bg },
                ]}
              >
                <Text
                  style={[
                    styles.modalStatusTitle,
                    { color: PAYMENT_STATUS_STYLE[activeSelectedPaymentStatus].text },
                  ]}
                >
                  {labelStatusTransaksi(activeSelectedPaymentStatus).toUpperCase()}
                </Text>
                <Text style={styles.modalStatusDesc}>
                  {keteranganStatusTransaksi(activeSelectedPaymentStatus)}
                </Text>
              </View>

              <View style={styles.receiptRows}>
                <View style={styles.paymentDetailRow}>
                  <Text style={styles.paymentDetailLabel}>Order ID</Text>
                  <Text selectable style={styles.paymentDetailValue}>
                    {activeSelectedPayment.orderId}
                  </Text>
                </View>
                <View style={styles.paymentDetailRow}>
                  <Text style={styles.paymentDetailLabel}>No. Tagihan</Text>
                  <Text selectable style={styles.paymentDetailValue}>
                    {activeSelectedPayment.invoiceNumber}
                  </Text>
                </View>
                <View style={styles.paymentDetailRow}>
                  <Text style={styles.paymentDetailLabel}>Sesi Praktikum</Text>
                  <Text style={styles.paymentDetailValue}>
                    {activeSelectedPayment.praktikum}
                    {activeSelectedPayment.ruangan ? ` • ${activeSelectedPayment.ruangan}` : ''}
                  </Text>
                </View>
                <View style={styles.paymentDetailRow}>
                  <Text style={styles.paymentDetailLabel}>Tanggal Tagihan</Text>
                  <Text style={styles.paymentDetailValue}>
                    {formatTanggalTagihan(activeSelectedPayment)}
                  </Text>
                </View>
                <View style={styles.paymentDetailRow}>
                  <Text style={styles.paymentDetailLabel}>Waktu Transaksi</Text>
                  <Text style={styles.paymentDetailValue}>
                    {formatWaktuTransaksi(activeSelectedPayment)}
                  </Text>
                </View>
                {activeSelectedPaymentStatus === 'pending' && activeSelectedPayment.expiresAtMs ? (
                  <View style={styles.paymentDetailRow}>
                    <Text style={styles.paymentDetailLabel}>Batas Pembayaran</Text>
                    <Text style={[styles.paymentDetailValue, { color: colors.warning }]}>
                      {formatTanggalJam(new Date(activeSelectedPayment.expiresAtMs).toISOString())}
                      {formatSisaWaktuPembayaran(activeSelectedPayment.expiresAtMs, nowMs)
                        ? ` (${formatSisaWaktuPembayaran(activeSelectedPayment.expiresAtMs, nowMs)})`
                        : ''}
                    </Text>
                  </View>
                ) : null}
                <View style={styles.paymentDetailRow}>
                  <Text style={styles.paymentDetailLabel}>Metode</Text>
                  <Text style={styles.paymentDetailValue}>
                    {formatMetodePembayaran(activeSelectedPayment.paymentType)}
                  </Text>
                </View>
                <View style={styles.paymentDetailRow}>
                  <Text style={styles.paymentDetailLabel}>Nominal</Text>
                  <Text style={[styles.paymentDetailValue, styles.receiptAmount]}>
                    {formatRupiah(activeSelectedPayment.amount)}
                  </Text>
                </View>
              </View>

              {activeSelectedPaymentStatus === 'pending' ? (
                <View style={styles.modalActions}>
                  {isPaymentAllowedToday(activeSelectedPayment.tanggalSesi, nowMs) ? (
                    <PrimaryButton
                      label="Lanjutkan Pembayaran"
                      size="sm"
                      loading={busyOrder === activeSelectedPayment.orderId}
                      disabled={busyOrder !== null}
                      onPress={() => void handleReopenPayment(activeSelectedPayment)}
                    />
                  ) : null}
                  <PrimaryButton
                    label="Verifikasi Status ke Server"
                    variant="secondary"
                    size="sm"
                    loading={busyOrder === activeSelectedPayment.orderId}
                    disabled={busyOrder !== null}
                    onPress={() => void handleSyncPayment(activeSelectedPayment)}
                  />
                </View>
              ) : activeSelectedPaymentStatus === 'failed' ? (
                <PrimaryButton
                  label={
                    isPaymentAllowedToday(activeSelectedPayment.tanggalSesi, nowMs)
                      ? 'Buka Tagihan untuk Bayar Ulang'
                      : 'Lihat Detail Tagihan'
                  }
                  size="sm"
                  onPress={() => {
                    const invId = activeSelectedPayment.invoiceId;
                    setSelectedPayment(null);
                    router.push({ pathname: '/pembayaran', params: { invoiceId: invId } } as never);
                  }}
                />
              ) : null}
            </View>
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  state: { flex: 1 },
  content: {
    paddingHorizontal: layout.screenPadding,
    paddingTop: 2,
    paddingBottom: layout.tabBarSpace,
    gap: 16,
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
    paddingVertical: 10,
    borderRadius: 14,
  },
  segmentActive: { backgroundColor: colors.primary },
  segmentText: { fontSize: 13, fontFamily: font.semibold, color: colors.textSecondary },
  segmentTextActive: { color: colors.onPrimary, fontFamily: font.bold },
  banner: {
    overflow: 'hidden',
    backgroundColor: colors.secondary,
    borderRadius: radius.card,
    padding: 18,
    gap: 14,
  },
  bannerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  bannerCircle: {
    position: 'absolute',
    right: -30,
    bottom: -60,
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  bannerIcon: {
    width: 46,
    height: 46,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerBody: { flex: 1, gap: 1 },
  bannerValue: {
    fontSize: 27,
    lineHeight: 32,
    fontFamily: font.extraBold,
    color: colors.onSecondary,
    letterSpacing: -0.6,
  },
  bannerLabel: {
    fontSize: 11,
    fontFamily: font.medium,
    color: 'rgba(255,255,255,0.82)',
  },
  bannerAction: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.highlightOnBrand,
    borderRadius: radius.pill,
    paddingVertical: 9,
    paddingHorizontal: 14,
  },
  bannerActionText: {
    fontSize: 12,
    fontFamily: font.bold,
    color: colors.onHighlight,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  sectionTitle: { ...text.sectionTitle },
  sectionCount: { ...text.caption },
  list: { gap: 10 },
  itemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 18,
    padding: 14,
  },
  itemIcon: {
    width: 38,
    height: 38,
    borderRadius: 13,
    backgroundColor: colors.tint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemBody: { flex: 1, gap: 2 },
  itemTitle: { fontSize: 13, fontFamily: font.bold, color: colors.text },
  itemMeta: { ...text.caption },
  leaveCard: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 18,
    padding: 14,
    gap: 9,
  },
  leaveTop: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  leaveReason: { ...text.body, color: colors.textSecondary },
  aiBadge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.tint,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  aiBadgeText: { fontSize: 10, fontFamily: font.semibold, color: colors.secondaryText },
  noteBox: {
    padding: 11,
    borderRadius: 14,
    backgroundColor: colors.surface,
    gap: 2,
  },
  noteLabel: { fontSize: 10, fontFamily: font.bold, color: colors.textSecondary },
  noteText: { ...text.body, color: colors.text },
  emptyBox: {
    minHeight: 144,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    padding: 16,
    borderRadius: radius.card,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.dashed,
    backgroundColor: colors.card,
  },
  emptyIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.tint,
  },
  emptyTitle: { fontSize: 14, fontFamily: font.bold, color: colors.text },
  emptyText: { fontSize: 12, lineHeight: 17, fontFamily: font.medium, textAlign: 'center', color: colors.textSecondary },
  pressed: { opacity: 0.85 },
  paymentFilterRow: {
    flexDirection: 'row',
    gap: 6,
  },
  paymentFilterChip: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  paymentFilterChipActive: {
    backgroundColor: colors.tint,
    borderColor: colors.primary,
  },
  paymentFilterText: {
    fontSize: 11,
    fontFamily: font.semibold,
    color: colors.textSecondary,
  },
  paymentFilterTextActive: {
    fontFamily: font.bold,
    color: colors.primaryText,
  },
  paymentCard: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 20,
    padding: 15,
    gap: 10,
  },
  paymentCardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  paymentCardInfo: { flex: 1, gap: 2 },
  paymentOrderCode: { fontSize: 11, fontFamily: font.bold, color: colors.secondaryText },
  paymentSessionTitle: { fontSize: 14.5, fontFamily: font.extraBold, color: colors.text },
  paymentPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  paymentPillDot: { width: 6, height: 6, borderRadius: 3 },
  paymentPillText: { fontSize: 11, fontFamily: font.bold },
  paymentDetailBox: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 10,
    gap: 5,
  },
  paymentDetailRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  paymentDetailLabel: { ...text.caption, flexShrink: 0 },
  paymentDetailValue: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    fontFamily: font.semibold,
    color: colors.text,
    textAlign: 'right',
  },
  paymentCardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  paymentAmount: { fontSize: 16, fontFamily: font.extraBold, color: colors.text },
  paymentDetailLink: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  paymentDetailLinkText: { fontSize: 12, fontFamily: font.semibold, color: colors.primaryText },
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
  receiptAmount: { fontSize: 15, fontFamily: font.extraBold },
  modalActions: { gap: 8 },
});
