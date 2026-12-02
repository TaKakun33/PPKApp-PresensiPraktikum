/**
 * Layanan Grace Period & Pembentukan Denda Keterlambatan (SRS-44).
 *
 * Aturan bisnis wajib:
 * 1. Perbandingan berbasis server timestamp presensi (`attendances.waktuHadir`) terhadap
 *    waktu mulai sesi (WIB) + konfigurasi grace period.
 * 2. Nominal denda bersifat tetap per kejadian (`DEFAULT_LATE_FEE_AMOUNT = 5000`).
 * 3. Idempotency: satu kejadian keterlambatan hanya menghasilkan TEPAT SATU invoice
 *    dengan ID deterministik `{sessionId}_{userId}` pada koleksi `lateFees`.
 * 4. Izin (excused absence): jika `leaveRequests/{sessionId}_{userId}` berstatus `diterima`,
 *    praktikan bebas denda (tidak dibuat invoice).
 * 5. Integritas status hadir: dokumen denda berada di koleksi terpisah (`lateFees`) dan
 *    pembayaran denda di kemudian hari TIDAK PERNAH mengubah dokumen `attendances`.
 */
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  where,
  type DocumentSnapshot,
  type FirestoreError,
  type QuerySnapshot,
} from '@react-native-firebase/firestore';

import { STATUS_IZIN } from '../lib/constants';
import { db } from '../lib/firebase';
import type { Attendance, LeaveRequest, Session } from '../lib/types';
import { waktuWib } from './jadwalService';
import { getErrorCode, withTimeout } from './serviceUtils';

export const LATE_FEES_COLLECTION = 'lateFees';
export const LATE_FEE_SETTINGS_DOC = 'lateFee';
export const DEFAULT_GRACE_PERIOD_MINUTES = 15;
export const DEFAULT_LATE_FEE_AMOUNT = 5000;
export const LATE_FEE_CURRENCY = 'IDR' as const;

const LATE_FEE_TIMEOUT_MS = 10000;

export type LateFeeStatus = 'unpaid' | 'pending' | 'paid' | 'waived';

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
  eventType: 'late_attendance';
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
  attendanceStatus: 'hadir';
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
export function formatLateFeeInvoiceNumber(sessionId: string, userId: string): string {
  const s = sessionId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase() || 'SESI';
  const u = userId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase() || 'USER';
  return `INV-LF-${s}-${u}`;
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
 * waktu mulai sesi (WIB) dan grace period.
 */
export function calculateLateness(params: {
  tanggal: string;
  waktuMulai: string;
  attendedAt: unknown;
  gracePeriodMinutes?: number;
}): LateCalculation {
  const graceMinutes =
    typeof params.gracePeriodMinutes === 'number' &&
    Number.isFinite(params.gracePeriodMinutes) &&
    params.gracePeriodMinutes >= 0
      ? params.gracePeriodMinutes
      : DEFAULT_GRACE_PERIOD_MINUTES;

  const sessionStartMs = waktuWib(params.tanggal, params.waktuMulai);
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
 * Ambil konfigurasi grace period dan nominal denda tetap.
 * Membaca dari `settings/lateFee` bila tersedia; jatuh ke nilai default bila belum ada atau ditolak rules.
 */
export async function getLateFeeConfig(
  session?: Partial<Session & { gracePeriodMinutes?: number; lateFeeAmount?: number }>,
  override?: Partial<LateFeeConfig>,
): Promise<LateFeeConfig> {
  const sessionOverride: Partial<LateFeeConfig> = {
    ...(typeof session?.gracePeriodMinutes === 'number'
      ? { gracePeriodMinutes: session.gracePeriodMinutes }
      : {}),
    ...(typeof session?.lateFeeAmount === 'number' ? { amount: session.lateFeeAmount } : {}),
    ...override,
  };

  try {
    const snap = await withTimeout(
      getDoc(doc(db, 'settings', LATE_FEE_SETTINGS_DOC)),
      4000,
    );
    const data = snap.exists() ? (snap.data() as Partial<LateFeeConfig> | undefined) : undefined;
    return normalizeConfig(data, sessionOverride);
  } catch {
    return normalizeConfig(undefined, sessionOverride);
  }
}

function mapInvoice(snap: DocumentSnapshot): LateFeeInvoice {
  const data = (snap.data() ?? {}) as Partial<LateFeeInvoice>;
  return {
    id: snap.id,
    invoiceNumber: data.invoiceNumber ?? snap.id,
    eventType: 'late_attendance',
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
    amount: Number(data.amount ?? DEFAULT_LATE_FEE_AMOUNT),
    currency: LATE_FEE_CURRENCY,
    status: data.status ?? 'unpaid',
    attendanceStatus: 'hadir',
    paymentOrderId: data.paymentOrderId ?? null,
    paidAt: data.paidAt ?? null,
    createdAt: data.createdAt ?? null,
    updatedAt: data.updatedAt ?? null,
  };
}

/**
 * Evaluasi keterlambatan berbasis server timestamp pada `attendances/{sessionId}_{userId}`
 * dan bentuk invoice denda secara idempoten (tepat satu dokumen `lateFees/{sessionId}_{userId}`).
 *
 * Aman dipanggil ulang (retry): jika dokumen invoice sudah ada, mengembalikan dokumen tersebut
 * tanpa membuat duplikat. Jika praktikan memiliki izin berstatus `diterima`, bebas denda.
 */
export async function evaluateAndCreateLateFee(params: {
  sessionId: string;
  userId: string;
  configOverride?: Partial<LateFeeConfig>;
}): Promise<LateFeeEvaluationResult> {
  const { sessionId, userId, configOverride } = params;
  if (!sessionId || !userId) {
    return { status: 'skipped_error', invoice: null, message: 'Parameter sessionId dan userId wajib diisi.' };
  }

  const docId = lateFeeDocId(sessionId, userId);
  const sessionRef = doc(db, 'sessions', sessionId);
  const attendanceRef = doc(db, 'attendances', docId);
  const leaveRef = doc(db, 'leaveRequests', docId);
  const invoiceRef = doc(db, LATE_FEES_COLLECTION, docId);

  try {
    const preSessionSnap = await withTimeout(getDoc(sessionRef), LATE_FEE_TIMEOUT_MS);
    const preSession = preSessionSnap.exists()
      ? ({ id: preSessionSnap.id, ...(preSessionSnap.data() ?? {}) } as Session)
      : undefined;
    const config = await getLateFeeConfig(preSession, configOverride);

    return await withTimeout(
      runTransaction(db, async (tx: any): Promise<LateFeeEvaluationResult> => {
        const txSessionSnap = await tx.get(sessionRef);
        const txAttSnap = await tx.get(attendanceRef);
        const txLeaveSnap = await tx.get(leaveRef);
        const txInvoiceSnap = await tx.get(invoiceRef);

        if (!txAttSnap.exists()) {
          return { status: 'attendance_missing', invoice: null };
        }

        // Aturan izin (excused absence): izin diterima = bebas denda.
        if (txLeaveSnap.exists()) {
          const leaveData = txLeaveSnap.data() as Partial<LeaveRequest> | undefined;
          if (leaveData?.status === STATUS_IZIN.DITERIMA) {
            return { status: 'exempt_excused', invoice: null };
          }
        }

        // Idempotency: bila invoice sudah pernah dibuat, kembalikan langsung tanpa menimpa.
        if (txInvoiceSnap.exists()) {
          return { status: 'already_exists', invoice: mapInvoice(txInvoiceSnap) };
        }

        if (!txSessionSnap.exists()) {
          return { status: 'skipped_error', invoice: null, message: 'Sesi tidak ditemukan.' };
        }

        const sesi = { id: txSessionSnap.id, ...(txSessionSnap.data() ?? {}) } as Session;
        const att = txAttSnap.data() as Partial<Attendance> & { checkedInAt?: unknown };
        const serverAttendedAt = att.waktuHadir ?? att.checkedInAt ?? null;

        const calculation = calculateLateness({
          tanggal: sesi.tanggal,
          waktuMulai: sesi.waktuMulai,
          attendedAt: serverAttendedAt,
          gracePeriodMinutes: config.gracePeriodMinutes,
        });

        if (!calculation.valid || !calculation.isLate) {
          return { status: 'on_time', invoice: null, calculation };
        }

        const nowServer = serverTimestamp();
        const attendedAtStored =
          serverAttendedAt instanceof Timestamp
            ? serverAttendedAt
            : Timestamp.fromMillis(calculation.attendedAtMs);

        const payload = {
          invoiceNumber: formatLateFeeInvoiceNumber(sessionId, userId),
          eventType: 'late_attendance' as const,
          sessionId,
          kelasId: sesi.kelasId ?? att.kelasId ?? '',
          labKode: sesi.labKode ?? null,
          praktikum: sesi.praktikum ?? '',
          ruangan: sesi.ruangan ?? '',
          tanggalSesi: sesi.tanggal ?? '',
          waktuMulaiSesi: sesi.waktuMulai ?? '',
          userId,
          nama: att.nama ?? '',
          nim: att.nim ?? '',
          sessionStartMs: calculation.sessionStartMs,
          gracePeriodMinutes: config.gracePeriodMinutes,
          attendedAt: attendedAtStored,
          attendedAtMs: calculation.attendedAtMs,
          lateMinutes: calculation.lateMinutes,
          minutesPastGrace: calculation.minutesPastGrace,
          amount: config.amount,
          currency: LATE_FEE_CURRENCY,
          status: 'unpaid' as LateFeeStatus,
          attendanceStatus: 'hadir' as const,
          paymentOrderId: null,
          paidAt: null,
          createdAt: nowServer,
          updatedAt: nowServer,
        };

        tx.set(invoiceRef, payload);

        return {
          status: 'created',
          invoice: {
            id: docId,
            ...payload,
          },
        };
      }),
      LATE_FEE_TIMEOUT_MS,
    );
  } catch (error) {
    const code = getErrorCode(error);
    const message =
      code === 'firestore/permission-denied'
        ? 'Akses penulisan denda belum diaktifkan di aturan Firestore.'
        : error instanceof Error
          ? error.message
          : 'Gagal mengevaluasi denda keterlambatan.';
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

/** Real-time listener seluruh invoice denda (atau terfilter per lab/kelas di layanan dashboard). */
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
