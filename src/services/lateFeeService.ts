/**
 * Layanan Grace Period & Pembentukan Denda Keterlambatan (SRS-44).
 *
 * Aturan bisnis wajib:
 * 1. Perbandingan berbasis server timestamp presensi (`attendances.waktuHadir`) terhadap
 *    waktu sesi dibuka (openedAt; fallback jadwal WIB) + konfigurasi grace period.
 * 2. Nominal denda bersifat tetap per kejadian (`DEFAULT_LATE_FEE_AMOUNT = 5000`).
 * 3. Idempotency: satu kejadian keterlambatan hanya menghasilkan TEPAT SATU invoice
 *    dengan ID deterministik `{sessionId}_{userId}` pada koleksi `lateFees`.
 * 4. Izin (excused absence): jika `leaveRequests/{sessionId}_{userId}` berstatus `diterima`,
 *    praktikan bebas denda (tidak dibuat invoice).
 * 5. Integritas status hadir: dokumen denda berada di koleksi terpisah (`lateFees`) dan
 *    pembayaran denda di kemudian hari TIDAK PERNAH mengubah dokumen `attendances`.
 */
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

import { auth, db } from '../lib/firebase';
import type { Session } from '../lib/types';
import { getLab, waktuWib } from './jadwalService';
import { getErrorCode, withTimeout } from './serviceUtils';

export const LATE_FEES_COLLECTION = 'lateFees';
export const LATE_FEE_SETTINGS_DOC = 'lateFee';
export const DEFAULT_GRACE_PERIOD_MINUTES = 15;
export const DEFAULT_LATE_FEE_AMOUNT = 5000;
export const DEFAULT_ALPHA_FEE_AMOUNT = 15000;
export const LATE_FEE_CURRENCY = 'IDR' as const;

const LATE_FEE_TIMEOUT_MS = 12000;
const PAYMENT_API_BASE = (process.env.EXPO_PUBLIC_PAYMENT_API_URL ?? '').trim().replace(/\/+$/, '');

export type LateFeeStatus = 'unpaid' | 'pending' | 'paid' | 'waived';
export type LateFeeEventType = 'late_attendance' | 'absent_alpha';
export type LateFeeAttendanceStatus = 'hadir' | 'alpha';

export type LateFeeConfig = {
  gracePeriodMinutes: number;
  amount: number;
};

/**
 * Kontrak struktur dokumen invoice denda di `lateFees/{sessionId}_{userId}`
 * agar siap dikonsumsi oleh modul pembayaran (Zafran).
 */
export type LateFeeInvoice = {
  id: string;
  invoiceNumber: string;
  eventType: LateFeeEventType;
  sessionId: string;
  kelasId: string;
  labKode: string | null;
  praktikum: string;
  ruangan: string;
  tanggalSesi: string;
  waktuMulaiSesi: string;
  userId: string;
  nama: string;
  nim: string;
  sessionStartMs: number;
  gracePeriodMinutes: number;
  attendedAt: unknown;
  attendedAtMs: number;
  lateMinutes: number;
  minutesPastGrace: number;
  amount: number;
  currency: typeof LATE_FEE_CURRENCY;
  status: LateFeeStatus;
  /** Penanda eksplisit bahwa pembayaran denda tidak mengubah status kehadiran pada `attendances`. */
  attendanceStatus: LateFeeAttendanceStatus;
  paymentOrderId: string | null;
  paidAt: unknown | null;
  createdAt: unknown;
  updatedAt: unknown;
};

export type LateCalculation = {
  valid: boolean;
  isLate: boolean;
  sessionStartMs: number;
  graceDeadlineMs: number;
  attendedAtMs: number;
  lateMinutes: number;
  minutesPastGrace: number;
};

export type LateFeeEvaluationResult =
  | { status: 'created'; invoice: LateFeeInvoice }
  | { status: 'already_exists'; invoice: LateFeeInvoice }
  | { status: 'on_time'; invoice: null; calculation: LateCalculation }
  | { status: 'exempt_excused'; invoice: null }
  | { status: 'attendance_missing'; invoice: null }
  | { status: 'skipped_error'; invoice: null; message: string };

/** ID dokumen/invoice deterministik untuk menjamin idempotency per kejadian keterlambatan. */
export function lateFeeDocId(sessionId: string, userId: string): string {
  return `${sessionId}_${userId}`;
}

/** Nomor invoice deterministik yang mudah dibaca oleh modul pembayaran dan UI. */
export function formatLateFeeInvoiceNumber(
  sessionId: string,
  userId: string,
  eventType: LateFeeEventType = 'late_attendance',
): string {
  const s = sessionId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase() || 'SESI';
  const u = userId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase() || 'USER';
  const prefix = eventType === 'absent_alpha' ? 'INV-AF' : 'INV-LF';
  return `${prefix}-${s}-${u}`;
}

export function timestampToMillis(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof value === 'object') {
    const obj = value as { toMillis?: () => number; toDate?: () => Date; seconds?: number; nanoseconds?: number };
    if (typeof obj.toMillis === 'function') {
      const ms = obj.toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof obj.toDate === 'function') {
      const ms = obj.toDate().getTime();
      return Number.isNaN(ms) ? null : ms;
    }
    if (typeof obj.seconds === 'number') {
      const nanos = typeof obj.nanoseconds === 'number' ? obj.nanoseconds : 0;
      return obj.seconds * 1000 + Math.floor(nanos / 1_000_000);
    }
  }
  return null;
}

/**
 * Hitung keterlambatan murni dengan membandingkan waktu presensi server terhadap
 * waktu sesi DIBUKA (`openedAt`) dan grace period. Sama dengan perhitungan backend:
 * titik mulai = max(jadwal WIB, openedAt); jika `openedAt` belum ada, pakai jadwal.
 */
export function calculateLateness(params: {
  tanggal: string;
  waktuMulai: string;
  attendedAt: unknown;
  gracePeriodMinutes?: number;
  /** Waktu sesi dibuka (serverTimestamp). Timer denda dimulai dari sini. */
  openedAt?: unknown;
}): LateCalculation {
  const graceMinutes =
    typeof params.gracePeriodMinutes === 'number' &&
    Number.isFinite(params.gracePeriodMinutes) &&
    params.gracePeriodMinutes >= 0
      ? params.gracePeriodMinutes
      : DEFAULT_GRACE_PERIOD_MINUTES;

  const jadwalMs = waktuWib(params.tanggal, params.waktuMulai);
  const openedAtMs = timestampToMillis(params.openedAt);
  let sessionStartMs = jadwalMs;
  if (openedAtMs !== null) {
    sessionStartMs = Number.isNaN(jadwalMs) ? openedAtMs : Math.max(jadwalMs, openedAtMs);
  }
  const attendedAtMs = timestampToMillis(params.attendedAt);

  if (Number.isNaN(sessionStartMs) || attendedAtMs === null) {
    return {
      valid: false,
      isLate: false,
      sessionStartMs: Number.isNaN(sessionStartMs) ? 0 : sessionStartMs,
      graceDeadlineMs: 0,
      attendedAtMs: attendedAtMs ?? 0,
      lateMinutes: 0,
      minutesPastGrace: 0,
    };
  }

  const graceDeadlineMs = sessionStartMs + graceMinutes * 60_000;
  const isLate = attendedAtMs > graceDeadlineMs;
  const lateMinutes = Math.max(0, Math.floor((attendedAtMs - sessionStartMs) / 60_000));
  const minutesPastGrace = isLate
    ? Math.max(1, Math.ceil((attendedAtMs - graceDeadlineMs) / 60_000))
    : 0;

  return {
    valid: true,
    isLate,
    sessionStartMs,
    graceDeadlineMs,
    attendedAtMs,
    lateMinutes,
    minutesPastGrace,
  };
}

function normalizeConfig(
  raw?: Partial<LateFeeConfig> | null,
  override?: Partial<LateFeeConfig>,
): LateFeeConfig {
  const graceRaw = override?.gracePeriodMinutes ?? raw?.gracePeriodMinutes;
  const amountRaw = override?.amount ?? raw?.amount;

  const gracePeriodMinutes =
    typeof graceRaw === 'number' && Number.isFinite(graceRaw) && graceRaw >= 0
      ? graceRaw
      : DEFAULT_GRACE_PERIOD_MINUTES;
  const amount =
    typeof amountRaw === 'number' && Number.isFinite(amountRaw) && amountRaw >= 0
      ? amountRaw
      : DEFAULT_LATE_FEE_AMOUNT;

  return { gracePeriodMinutes, amount };
}

/**
 * Ambil konfigurasi grace period dan nominal denda tetap untuk tampilan/kalkulasi bantu.
 * Prioritas: `labs/{labKode}.graceMenit` (dikelola Aslab) -> override sesi -> default 15 menit.
 * Penetapan nominal akhir saat pembuatan tagihan tetap 100% dilakukan oleh backend Admin SDK.
 */
export async function getLateFeeConfig(
  session?: Partial<Session & { gracePeriodMinutes?: number; lateFeeAmount?: number }>,
  override?: Partial<LateFeeConfig>,
): Promise<LateFeeConfig> {
  let labGrace: number | undefined;
  if (session?.labKode) {
    try {
      const lab = await withTimeout(getLab(session.labKode), 4000);
      if (typeof lab?.graceMenit === 'number' && Number.isFinite(lab.graceMenit) && lab.graceMenit >= 0) {
        labGrace = lab.graceMenit;
      }
    } catch {
      // Fallback ke override sesi / default
    }
  }

  const resolvedOverride: Partial<LateFeeConfig> = {
    ...(typeof session?.gracePeriodMinutes === 'number'
      ? { gracePeriodMinutes: session.gracePeriodMinutes }
      : {}),
    ...(typeof labGrace === 'number' ? { gracePeriodMinutes: labGrace } : {}),
    ...(typeof session?.lateFeeAmount === 'number' ? { amount: session.lateFeeAmount } : {}),
    ...override,
  };

  return normalizeConfig(undefined, resolvedOverride);
}

function mapInvoice(snap: DocumentSnapshot): LateFeeInvoice {
  const data = (snap.data() ?? {}) as Partial<LateFeeInvoice>;
  const eventType: LateFeeEventType =
    data.eventType === 'absent_alpha' ? 'absent_alpha' : 'late_attendance';
  const attendanceStatus: LateFeeAttendanceStatus =
    data.attendanceStatus === 'alpha' || eventType === 'absent_alpha' ? 'alpha' : 'hadir';
  const defaultAmount =
    eventType === 'absent_alpha' ? DEFAULT_ALPHA_FEE_AMOUNT : DEFAULT_LATE_FEE_AMOUNT;
  return {
    id: snap.id,
    invoiceNumber: data.invoiceNumber ?? snap.id,
    eventType,
    sessionId: data.sessionId ?? '',
    kelasId: data.kelasId ?? '',
    labKode: data.labKode ?? null,
    praktikum: data.praktikum ?? '',
    ruangan: data.ruangan ?? '',
    tanggalSesi: data.tanggalSesi ?? '',
    waktuMulaiSesi: data.waktuMulaiSesi ?? '',
    userId: data.userId ?? '',
    nama: data.nama ?? '',
    nim: data.nim ?? '',
    sessionStartMs: Number(data.sessionStartMs ?? 0),
    gracePeriodMinutes: Number(data.gracePeriodMinutes ?? DEFAULT_GRACE_PERIOD_MINUTES),
    attendedAt: data.attendedAt ?? null,
    attendedAtMs: Number(data.attendedAtMs ?? 0),
    lateMinutes: Number(data.lateMinutes ?? 0),
    minutesPastGrace: Number(data.minutesPastGrace ?? 0),
    amount: Number(data.amount ?? defaultAmount),
    currency: LATE_FEE_CURRENCY,
    status: data.status ?? 'unpaid',
    attendanceStatus,
    paymentOrderId: data.paymentOrderId ?? null,
    paidAt: data.paidAt ?? null,
    createdAt: data.createdAt ?? null,
    updatedAt: data.updatedAt ?? null,
  };
}

/**
 * Evaluasi keterlambatan berbasis server timestamp pada `attendances/{sessionId}_{userId}`
 * melalui backend tepercaya (`POST /api/late-fees/evaluate`, Admin SDK).
 *
 * Klien tidak pernah menulis dokumen `lateFees` secara langsung (diblokir `firestore.rules`)
 * sehingga nominal, grace period, kepemilikan, dan bukti presensi terlambat 100% dikunci di server.
 */
export async function evaluateAndCreateLateFee(params: {
  sessionId: string;
  userId: string;
  configOverride?: Partial<LateFeeConfig>;
}): Promise<LateFeeEvaluationResult> {
  const { sessionId, userId } = params;
  if (!sessionId || !userId) {
    return { status: 'skipped_error', invoice: null, message: 'Parameter sessionId dan userId wajib diisi.' };
  }

  if (!PAYMENT_API_BASE) {
    return {
      status: 'skipped_error',
      invoice: null,
      message: 'URL backend pembayaran (EXPO_PUBLIC_PAYMENT_API_URL) belum diatur.',
    };
  }

  try {
    const user = auth.currentUser;
    if (!user) {
      return { status: 'skipped_error', invoice: null, message: 'Sesi login tidak aktif.' };
    }
    const token = await withTimeout(getIdToken(user), 8000);
    const response = await withTimeout(
      fetch(`${PAYMENT_API_BASE}/api/late-fees/evaluate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ sessionId, userId }),
      }),
      LATE_FEE_TIMEOUT_MS,
    );

    const body = (await response.json().catch(() => null)) as
      | ({ ok?: boolean; message?: string } & Partial<LateFeeEvaluationResult>)
      | null;

    if (!response.ok || !body?.ok || !body.status) {
      return {
        status: 'skipped_error',
        invoice: null,
        message: body?.message || 'Gagal mengevaluasi denda keterlambatan di server.',
      };
    }

    if (body.status === 'created' || body.status === 'already_exists') {
      if (body.invoice) {
        return { status: body.status, invoice: body.invoice };
      }
    }
    if (body.status === 'on_time' && 'calculation' in body && body.calculation) {
      return { status: 'on_time', invoice: null, calculation: body.calculation };
    }
    if (body.status === 'exempt_excused' || body.status === 'attendance_missing') {
      return { status: body.status, invoice: null };
    }

    return {
      status: 'skipped_error',
      invoice: null,
      message: 'Respons evaluasi denda dari server tidak dikenali.',
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Gagal mengevaluasi denda keterlambatan.';
    return { status: 'skipped_error', invoice: null, message };
  }
}

/** Real-time listener daftar invoice denda untuk satu sesi (dipakai layar Rekap/Presensi). */
export function subscribeLateFeesForSession(
  sessionId: string,
  onData: (invoices: LateFeeInvoice[]) => void,
  onError?: (e: Error) => void,
): () => void {
  if (!sessionId) {
    onData([]);
    return () => {};
  }

  return onSnapshot(
    query(collection(db, LATE_FEES_COLLECTION), where('sessionId', '==', sessionId)),
    (snap: QuerySnapshot) => {
      onData(snap.docs.map(mapInvoice));
    },
    (err: FirestoreError) => {
      // Jika rules koleksi lateFees belum diaktifkan, jangan merusak layar rekap.
      if (getErrorCode(err).includes('permission-denied')) {
        onData([]);
        return;
      }
      onError?.(err);
    },
  );
}

/**
 * Real-time invoice denda yang sesinya berlangsung pada/setelah `dariTanggal` ("TTTT-BB-HH").
 * Dipakai Dashboard Aslab: query satu field (`tanggalSesi`) sehingga tidak butuh composite index, dan
 * riwayat denda semester-semester lama TIDAK ikut terbaca setiap dashboard dibuka.
 */
export function subscribeLateFeesSejak(
  dariTanggal: string,
  onData: (invoices: LateFeeInvoice[]) => void,
  onError?: (e: Error) => void,
): () => void {
  return onSnapshot(
    query(collection(db, LATE_FEES_COLLECTION), where('tanggalSesi', '>=', dariTanggal)),
    (snap: QuerySnapshot) => {
      onData(snap.docs.map(mapInvoice));
    },
    (err: FirestoreError) => {
      onError?.(err);
    },
  );
}

/** Real-time listener SELURUH invoice denda. Mahal: jangan dipakai di layar biasa (gunakan subscribeLateFeesSejak). */
export function subscribeAllLateFees(
  onData: (invoices: LateFeeInvoice[]) => void,
  onError?: (e: Error) => void,
): () => void {
  return onSnapshot(
    collection(db, LATE_FEES_COLLECTION),
    (snap: QuerySnapshot) => {
      onData(snap.docs.map(mapInvoice));
    },
    (err: FirestoreError) => {
      onError?.(err);
    },
  );
}

/**
 * Aslab membebaskan tagihan denda yang masih `unpaid` lewat backend (`POST /api/late-fees/waive`).
 * Status kehadiran praktikan tidak berubah. Melempar Error berisi pesan dari server bila ditolak.
 */
export async function bebaskanDenda(invoiceId: string, alasan?: string): Promise<void> {
  if (!invoiceId) throw new Error('ID tagihan wajib diisi.');
  if (!PAYMENT_API_BASE) {
    throw new Error('URL backend pembayaran (EXPO_PUBLIC_PAYMENT_API_URL) belum diatur.');
  }
  const user = auth.currentUser;
  if (!user) throw new Error('Sesi login tidak aktif.');
  const token = await withTimeout(getIdToken(user), 8000);
  const response = await withTimeout(
    fetch(`${PAYMENT_API_BASE}/api/late-fees/waive`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ invoiceId, alasan: alasan?.trim() || undefined }),
    }),
    LATE_FEE_TIMEOUT_MS,
  );
  const body = (await response.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
  if (!response.ok || !body?.ok) {
    throw new Error(body?.message || 'Gagal membebaskan denda di server.');
  }
}
