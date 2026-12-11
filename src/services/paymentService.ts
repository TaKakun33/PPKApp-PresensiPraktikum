// FILE MILIK ZHAFRAN (feat/midtrans-payment) — SRS-45 & SRS-46.
// Layanan client pembayaran Midtrans Sandbox & riwayat transaksi praktikan.
//
// Aturan keamanan & integrasi:
// 1. TIDAK ADA secret key Midtrans di client. Seluruh pembuatan transaksi & verifikasi status
//    berjalan melalui backend Next.js dengan autentikasi Firebase ID Token.
// 2. Tagihan denda dibaca dari koleksi `lateFees` milik Damar (SRS-44) tanpa mengubah struktur miliknya.
// 3. Riwayat percobaan pembayaran dibaca secara persisten dari koleksi `payments` (`pending`/`success`/`failed`).
// 4. Proses pembayaran TIDAK PERNAH menyentuh koleksi `attendances` (status hadir praktikan tetap utuh).

import { getIdToken } from '@react-native-firebase/auth';
import {
  collection,
  onSnapshot,
  query,
  where,
  type DocumentSnapshot,
  type FirestoreError,
  type QuerySnapshot,
} from '@react-native-firebase/firestore';
import * as WebBrowser from 'expo-web-browser';

import { auth, db } from '../lib/firebase';
import {
  DEFAULT_ALPHA_FEE_AMOUNT,
  DEFAULT_GRACE_PERIOD_MINUTES,
  DEFAULT_LATE_FEE_AMOUNT,
  LATE_FEES_COLLECTION,
  LATE_FEE_CURRENCY,
  timestampToMillis,
  type LateFeeAttendanceStatus,
  type LateFeeEventType,
  type LateFeeInvoice,
  type LateFeeStatus,
} from './lateFeeService';
import { createAppError, getErrorCode, withTimeout } from './serviceUtils';
import type { PaymentTransactionStatus } from '../utils/paymentFormat';

export const PAYMENTS_COLLECTION = 'payments';
export const PAYMENT_RETURN_URL = 'ppkapppresensipraktikum://pembayaran-selesai';

const API_TIMEOUT_MS = 15000;
const PAYMENT_API_BASE = (process.env.EXPO_PUBLIC_PAYMENT_API_URL ?? '').trim().replace(/\/+$/, '');

export type LateFeeInvoiceItem = LateFeeInvoice & {
  createdAtMs: number;
  paidAtMs: number | null;
  notifiedCreatedAt: unknown | null;
};

export type PaymentRecord = {
  id: string;
  orderId: string;
  invoiceId: string;
  invoiceNumber: string;
  userId: string;
  nama: string;
  nim: string;
  sessionId: string;
  kelasId: string;
  labKode: string | null;
  praktikum: string;
  ruangan: string;
  tanggalSesi: string;
  waktuMulaiSesi: string;
  lateMinutes: number;
  amount: number;
  currency: typeof LATE_FEE_CURRENCY;
  status: PaymentTransactionStatus;
  midtransStatus: string | null;
  paymentType: string | null;
  snapToken: string | null;
  redirectUrl: string | null;
  transactionTime: string | null;
  expiresAt: unknown | null;
  expiresAtMs: number | null;
  paidAt: unknown | null;
  paidAtMs: number | null;
  createdAt: unknown | null;
  createdAtMs: number;
  updatedAt: unknown | null;
};

export type CreatePaymentResult = {
  orderId: string;
  snapToken: string | null;
  redirectUrl: string;
  reused: boolean;
  browserResultType: string;
};

export type SyncPaymentResult = {
  orderId: string;
  invoiceId: string | null;
  status: PaymentTransactionStatus | null;
  changed: boolean;
};

export function isPaymentBackendConfigured(): boolean {
  return PAYMENT_API_BASE.length > 0;
}

function getBackendUrl(path: string): string {
  if (!PAYMENT_API_BASE) {
    throw createAppError(
      'payment/missing-backend-url',
      'URL backend pembayaran belum diatur. Isi EXPO_PUBLIC_PAYMENT_API_URL di file .env dengan domain Vercel backend Midtrans.',
    );
  }
  return `${PAYMENT_API_BASE}${path}`;
}

async function getBearerHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw createAppError('auth/unauthenticated', 'Sesi login berakhir. Silakan login kembali.');
  }
  const token = await withTimeout(getIdToken(user), 8000);
  return {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

async function postBackend<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const url = getBackendUrl(path);
  const headers = await getBearerHeader();

  let res: Response;
  try {
    res = await withTimeout(
      fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      }),
      API_TIMEOUT_MS,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('timeout')) {
      throw createAppError(
        'payment/timeout',
        'Waktu koneksi ke server pembayaran habis. Periksa koneksi internet lalu coba lagi.',
      );
    }
    throw createAppError(
      'payment/network-error',
      'Tidak dapat menghubungi server pembayaran. Pastikan koneksi internet aktif.',
    );
  }

  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    code?: string;
    message?: string;
  } & T;

  if (!res.ok || json.ok === false) {
    throw createAppError(
      json.code ?? `http/${res.status}`,
      json.message ?? `Permintaan pembayaran gagal (HTTP ${res.status}).`,
    );
  }

  return json;
}

function normalizePaymentStatus(raw: unknown): PaymentTransactionStatus {
  if (raw === 'success' || raw === 'pending' || raw === 'failed') return raw;
  return 'pending';
}

function mapInvoiceItem(snap: DocumentSnapshot): LateFeeInvoiceItem {
  const d = (snap.data() ?? {}) as Partial<LateFeeInvoice> & { notifiedCreatedAt?: unknown };
  const attendedAtMs = Number(d.attendedAtMs ?? timestampToMillis(d.attendedAt) ?? 0);
  const createdAtMs = timestampToMillis(d.createdAt) ?? attendedAtMs;
  const paidAtMs = timestampToMillis(d.paidAt);
  const eventType: LateFeeEventType =
    d.eventType === 'absent_alpha' ? 'absent_alpha' : 'late_attendance';
  const attendanceStatus: LateFeeAttendanceStatus =
    d.attendanceStatus === 'alpha' || eventType === 'absent_alpha' ? 'alpha' : 'hadir';
  const defaultAmount =
    eventType === 'absent_alpha' ? DEFAULT_ALPHA_FEE_AMOUNT : DEFAULT_LATE_FEE_AMOUNT;

  return {
    id: snap.id,
    invoiceNumber: d.invoiceNumber ?? snap.id,
    eventType,
    sessionId: d.sessionId ?? '',
    kelasId: d.kelasId ?? '',
    labKode: d.labKode ?? null,
    praktikum: d.praktikum ?? 'Praktikum',
    ruangan: d.ruangan ?? '',
    tanggalSesi: d.tanggalSesi ?? '',
    waktuMulaiSesi: d.waktuMulaiSesi ?? '',
    userId: d.userId ?? '',
    nama: d.nama ?? '',
    nim: d.nim ?? '',
    sessionStartMs: Number(d.sessionStartMs ?? 0),
    gracePeriodMinutes: Number(d.gracePeriodMinutes ?? DEFAULT_GRACE_PERIOD_MINUTES),
    attendedAt: d.attendedAt ?? null,
    attendedAtMs,
    lateMinutes: Number(d.lateMinutes ?? 0),
    minutesPastGrace: Number(d.minutesPastGrace ?? 0),
    amount: Number(d.amount ?? defaultAmount),
    currency: LATE_FEE_CURRENCY,
    status: (d.status as LateFeeStatus | undefined) ?? 'unpaid',
    attendanceStatus,
    paymentOrderId: d.paymentOrderId ?? null,
    paidAt: d.paidAt ?? null,
    paidAtMs,
    createdAt: d.createdAt ?? null,
    createdAtMs,
    updatedAt: d.updatedAt ?? null,
    notifiedCreatedAt: d.notifiedCreatedAt ?? null,
  };
}

function mapPaymentDoc(snap: DocumentSnapshot): PaymentRecord {
  const d = (snap.data() ?? {}) as Record<string, unknown>;
  const createdAtMs =
    timestampToMillis(d.createdAt) ??
    timestampToMillis(d.transactionTime) ??
    0;

  return {
    id: snap.id,
    orderId: typeof d.orderId === 'string' && d.orderId ? d.orderId : snap.id,
    invoiceId: typeof d.invoiceId === 'string' ? d.invoiceId : '',
    invoiceNumber: typeof d.invoiceNumber === 'string' ? d.invoiceNumber : String(d.invoiceId ?? snap.id),
    userId: typeof d.userId === 'string' ? d.userId : '',
    nama: typeof d.nama === 'string' ? d.nama : '',
    nim: typeof d.nim === 'string' ? d.nim : '',
    sessionId: typeof d.sessionId === 'string' ? d.sessionId : '',
    kelasId: typeof d.kelasId === 'string' ? d.kelasId : '',
    labKode: typeof d.labKode === 'string' ? d.labKode : null,
    praktikum: typeof d.praktikum === 'string' && d.praktikum ? d.praktikum : 'Praktikum',
    ruangan: typeof d.ruangan === 'string' ? d.ruangan : '',
    tanggalSesi: typeof d.tanggalSesi === 'string' ? d.tanggalSesi : '',
    waktuMulaiSesi: typeof d.waktuMulaiSesi === 'string' ? d.waktuMulaiSesi : '',
    lateMinutes: Number(d.lateMinutes ?? 0),
    amount: Number(d.amount ?? DEFAULT_LATE_FEE_AMOUNT),
    currency: LATE_FEE_CURRENCY,
    status: normalizePaymentStatus(d.status),
    midtransStatus: typeof d.midtransStatus === 'string' ? d.midtransStatus : null,
    paymentType: typeof d.paymentType === 'string' ? d.paymentType : null,
    snapToken: typeof d.snapToken === 'string' ? d.snapToken : null,
    redirectUrl: typeof d.redirectUrl === 'string' ? d.redirectUrl : null,
    transactionTime: typeof d.transactionTime === 'string' ? d.transactionTime : null,
    expiresAt: d.expiresAt ?? null,
    expiresAtMs: timestampToMillis(d.expiresAt),
    paidAt: d.paidAt ?? null,
    paidAtMs: timestampToMillis(d.paidAt),
    createdAt: d.createdAt ?? null,
    createdAtMs,
    updatedAt: d.updatedAt ?? null,
  };
}

/**
 * Subscribe real-time daftar tagihan denda (`lateFees`) milik praktikan yang login.
 * Pengurutan dilakukan di memori agar tidak terblokir pembuatan composite index Firestore.
 */
export function subscribeMyInvoices(
  uid: string,
  onData: (items: LateFeeInvoiceItem[]) => void,
  onError?: (err: Error) => void,
  options?: { silentPermissionDenied?: boolean },
): () => void {
  if (!uid) {
    onData([]);
    return () => {};
  }

  const q = query(collection(db, LATE_FEES_COLLECTION), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap: QuerySnapshot) => {
      const items = snap.docs
        .map(mapInvoiceItem)
        .sort((a, b) => (b.createdAtMs || b.attendedAtMs) - (a.createdAtMs || a.attendedAtMs));
      onData(items);
    },
    (err: FirestoreError) => {
      if (getErrorCode(err).includes('permission-denied')) {
        if (options?.silentPermissionDenied) {
          onData([]);
          return;
        }
        onError?.(
          new Error(
            'Akses baca koleksi tagihan (lateFees) belum diaktifkan di Firestore Rules oleh PM.',
          ),
        );
        return;
      }
      onError?.(new Error('Gagal memuat daftar tagihan denda. Periksa koneksi internet kamu.'));
    },
  );
}

/**
 * Subscribe real-time riwayat pembayaran (`payments`) milik praktikan yang login.
 * Tersimpan persisten di Cloud Firestore + cache offline perangkat sehingga tetap ada setelah aplikasi ditutup.
 */
export function subscribeMyPayments(
  uid: string,
  onData: (items: PaymentRecord[]) => void,
  onError?: (err: Error) => void,
  options?: { silentPermissionDenied?: boolean },
): () => void {
  if (!uid) {
    onData([]);
    return () => {};
  }

  const q = query(collection(db, PAYMENTS_COLLECTION), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snap: QuerySnapshot) => {
      const items = snap.docs.map(mapPaymentDoc).sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(items);
    },
    (err: FirestoreError) => {
      if (getErrorCode(err).includes('permission-denied')) {
        if (options?.silentPermissionDenied) {
          onData([]);
          return;
        }
        onError?.(
          new Error(
            'Akses baca koleksi pembayaran (payments) belum diaktifkan di Firestore Rules oleh PM.',
          ),
        );
        return;
      }
      onError?.(new Error('Gagal memuat riwayat pembayaran. Periksa koneksi internet kamu.'));
    },
  );
}

/**
 * Minta backend membuat transaksi Midtrans Snap untuk `invoiceId`, lalu arahkan praktikan ke
 * halaman pembayaran Midtrans Sandbox. Setelah browser ditutup, backend diminta memverifikasi
 * status ke Midtrans Status API (status akhir tetap ditentukan oleh server/webhook, bukan client).
 */
export async function createAndOpenPayment(invoiceId: string): Promise<CreatePaymentResult> {
  const cleanId = invoiceId.trim();
  if (!cleanId) {
    throw createAppError('payment/invalid-invoice', 'ID tagihan tidak valid.');
  }

  const created = await postBackend<{
    orderId: string;
    snapToken: string | null;
    redirectUrl: string;
    reused: boolean;
  }>('/api/payments/create', { invoiceId: cleanId });

  let browserResultType = 'opened';
  try {
    const authSession = await WebBrowser.openAuthSessionAsync(
      created.redirectUrl,
      PAYMENT_RETURN_URL,
    );
    browserResultType = authSession.type;
  } catch {
    const fallback = await WebBrowser.openBrowserAsync(created.redirectUrl);
    browserResultType = fallback.type;
  }

  // Minta server mengecek ke Midtrans Status API setelah halaman Snap ditutup (cadangan bila webhook tertunda).
  await syncPaymentStatus({ orderId: created.orderId }).catch(() => undefined);

  return {
    orderId: created.orderId,
    snapToken: created.snapToken ?? null,
    redirectUrl: created.redirectUrl,
    reused: Boolean(created.reused),
    browserResultType,
  };
}

/**
 * Buka kembali halaman pembayaran Snap untuk transaksi pending, atau buat transaksi baru secara otomatis
 * melalui backend bila transaksi sebelumnya sudah kedaluwarsa / gagal di Midtrans.
 */
export async function reopenPendingPayment(
  payment: Pick<PaymentRecord, 'orderId' | 'redirectUrl' | 'invoiceId'> & {
    expiresAtMs?: number | null;
  },
): Promise<void> {
  // Selalu lewat backend `/api/payments/create` agar server memverifikasi apakah order lama masih aktif
  // di Midtrans (reuse) atau sudah kedaluwarsa (otomatis buat transaksi baru berdurasi 10 menit).
  if (payment.invoiceId?.trim()) {
    await createAndOpenPayment(payment.invoiceId);
    return;
  }

  if (!payment.redirectUrl) {
    throw createAppError('payment/invalid-invoice', 'Tautan pembayaran tidak tersedia.');
  }

  try {
    await WebBrowser.openAuthSessionAsync(payment.redirectUrl, PAYMENT_RETURN_URL);
  } catch {
    await WebBrowser.openBrowserAsync(payment.redirectUrl);
  }

  await syncPaymentStatus({ orderId: payment.orderId }).catch(() => undefined);
}

/** Minta backend memverifikasi ulang status transaksi langsung ke Midtrans Status API. */
export async function syncPaymentStatus(params: {
  orderId?: string;
  invoiceId?: string;
}): Promise<SyncPaymentResult> {
  return postBackend<SyncPaymentResult>('/api/payments/sync', {
    ...(params.orderId ? { orderId: params.orderId } : {}),
    ...(params.invoiceId ? { invoiceId: params.invoiceId } : {}),
  });
}

/** Picu pengiriman notifikasi server "Tagihan Denda Baru" secara idempoten (maksimal 1x per tagihan). */
export async function notifyLateFeeCreated(invoiceId: string): Promise<void> {
  if (!invoiceId || !isPaymentBackendConfigured()) return;
  await postBackend<{ notified: boolean }>('/api/late-fees/notify', { invoiceId });
}
