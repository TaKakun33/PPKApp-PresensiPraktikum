import { FieldValue, Timestamp } from 'firebase-admin/firestore';

import { resolveCakupanMatkulAslab } from './distribusi';
import { getAdminDb, HttpError } from './firebaseAdmin';
import { formatRupiahServer, sendServerNotification } from './notifications';
import { buatTtlCache } from './ttlCache';
import {
  asistenIdsFromClassData,
  aslabBerwenangAtasMatkul,
  calculateLatenessServer,
  DEFAULT_GRACE_PERIOD_MINUTES,
  DEFAULT_LATE_FEE_AMOUNT,
  formatLateFeeInvoiceNumber,
  LATE_FEE_CURRENCY,
  resolvePraktikumIdKelas,
  resolveTrustedLateFeeConfig,
  waktuWibServer,
  type LateCalculationServer,
} from './p1Validation';

export {
  asistenIdsFromClassData,
  calculateLatenessServer,
  DEFAULT_GRACE_PERIOD_MINUTES,
  DEFAULT_LATE_FEE_AMOUNT,
  formatLateFeeInvoiceNumber,
  LATE_FEE_CURRENCY,
  resolveTrustedLateFeeConfig,
  waktuWibServer,
  type LateCalculationServer,
};

export type SerializedLateFeeInvoice = {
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
  attendedAt: number | null;
  attendedAtMs: number;
  lateMinutes: number;
  minutesPastGrace: number;
  amount: number;
  currency: typeof LATE_FEE_CURRENCY;
  status: 'unpaid' | 'pending' | 'paid' | 'waived';
  attendanceStatus: 'hadir';
  paymentOrderId: string | null;
  paidAt: number | null;
  createdAt: number | null;
  updatedAt: number | null;
};

export type ServerLateFeeResult =
  | { status: 'created'; invoice: SerializedLateFeeInvoice }
  | { status: 'already_exists'; invoice: SerializedLateFeeInvoice }
  | { status: 'on_time'; invoice: null; calculation: LateCalculationServer }
  | { status: 'exempt_excused'; invoice: null }
  | { status: 'attendance_missing'; invoice: null };

export function timestampToMillisServer(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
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

function serializeInvoice(id: string, raw: Record<string, unknown> | undefined): SerializedLateFeeInvoice {
  const data = raw ?? {};
  const statusRaw = data.status;
  const status: SerializedLateFeeInvoice['status'] =
    statusRaw === 'pending' || statusRaw === 'paid' || statusRaw === 'waived' ? statusRaw : 'unpaid';
  return {
    id,
    invoiceNumber: typeof data.invoiceNumber === 'string' ? data.invoiceNumber : id,
    eventType: 'late_attendance',
    sessionId: typeof data.sessionId === 'string' ? data.sessionId : '',
    kelasId: typeof data.kelasId === 'string' ? data.kelasId : '',
    labKode: typeof data.labKode === 'string' ? data.labKode : null,
    praktikum: typeof data.praktikum === 'string' ? data.praktikum : '',
    ruangan: typeof data.ruangan === 'string' ? data.ruangan : '',
    tanggalSesi: typeof data.tanggalSesi === 'string' ? data.tanggalSesi : '',
    waktuMulaiSesi: typeof data.waktuMulaiSesi === 'string' ? data.waktuMulaiSesi : '',
    userId: typeof data.userId === 'string' ? data.userId : '',
    nama: typeof data.nama === 'string' ? data.nama : '',
    nim: typeof data.nim === 'string' ? data.nim : '',
    sessionStartMs: Number(data.sessionStartMs ?? 0),
    gracePeriodMinutes: Number(data.gracePeriodMinutes ?? DEFAULT_GRACE_PERIOD_MINUTES),
    attendedAt: timestampToMillisServer(data.attendedAt),
    attendedAtMs: Number(data.attendedAtMs ?? 0),
    lateMinutes: Number(data.lateMinutes ?? 0),
    minutesPastGrace: Number(data.minutesPastGrace ?? 0),
    amount: Number(data.amount ?? DEFAULT_LATE_FEE_AMOUNT),
    currency: LATE_FEE_CURRENCY,
    status,
    attendanceStatus: 'hadir',
    paymentOrderId: typeof data.paymentOrderId === 'string' ? data.paymentOrderId : null,
    paidAt: timestampToMillisServer(data.paidAt),
    createdAt: timestampToMillisServer(data.createdAt),
    updatedAt: timestampToMillisServer(data.updatedAt),
  };
}

// Data yang hampir tidak berubah dicache di memori instance (lihat ttlCache.ts). Tanpa ini setiap presensi
// membaca ulang profil pemanggil, pengaturan denda, dan dokumen lab (3 read yang hasilnya hampir selalu sama).
type DbAdmin = ReturnType<typeof getAdminDb>;
const cacheRolePemanggil = buatTtlCache<string>(2 * 60 * 1000, 500);
const cachePengaturanDenda = buatTtlCache<Record<string, unknown> | undefined>(5 * 60 * 1000, 1);
const cacheGraceLab = buatTtlCache<unknown>(5 * 60 * 1000, 100);

async function bacaRolePemanggil(db: DbAdmin, uid: string): Promise<string> {
  const role = await cacheRolePemanggil.ambil(uid, async () => {
    const snap = await db.collection('users').doc(uid).get();
    const r = snap.get('role');
    return typeof r === 'string' ? r : '';
  });
  if (!role) cacheRolePemanggil.hapus(uid); // profil belum ada: jangan simpan hasil kosong
  return role;
}

async function bacaPengaturanDenda(db: DbAdmin): Promise<Record<string, unknown> | undefined> {
  return cachePengaturanDenda.ambil('lateFee', async () => {
    const snap = await db.collection('settings').doc('lateFee').get();
    return snap.exists ? (snap.data() as Record<string, unknown>) : undefined;
  });
}

async function bacaGraceLab(db: DbAdmin, labKode: string): Promise<unknown> {
  if (!labKode) return undefined;
  return cacheGraceLab.ambil(labKode, async () => {
    const snap = await db.collection('labs').doc(labKode).get();
    return snap.exists ? snap.get('graceMenit') : undefined;
  });
}

/**
 * Evaluasi keterlambatan presensi & buat dokumen `lateFees/{sessionId}_{userId}` secara tepercaya di server.
 * Nominal dan grace period selalu dibaca dari data tepercaya di Firestore (master `labs.graceMenit` / `settings/lateFee`).
 */
export async function evaluateAndCreateLateFeeServer(params: {
  callerUid: string;
  sessionId: string;
  userId: string;
}): Promise<ServerLateFeeResult> {
  const { callerUid, sessionId, userId } = params;
  const db = getAdminDb();

  const sessionRef = db.collection('sessions').doc(sessionId);
  const [callerRole, preSessionSnap, settingsData] = await Promise.all([
    bacaRolePemanggil(db, callerUid),
    sessionRef.get(),
    bacaPengaturanDenda(db),
  ]);

  if (!preSessionSnap.exists) {
    throw new HttpError(404, 'late-fee/session-not-found', 'Sesi praktikum tidak ditemukan.');
  }

  const preSession = (preSessionSnap.data() ?? {}) as Record<string, unknown>;
  const kelasId = typeof preSession.kelasId === 'string' ? preSession.kelasId : '';

  if (callerUid !== userId) {
    if (callerRole === 'asisten') {
      if (!kelasId) {
        throw new HttpError(403, 'late-fee/forbidden', 'Sesi tidak memiliki kelas yang valid.');
      }
      const kelasSnap = await db.collection('classes').doc(kelasId).get();
      const pengampu = asistenIdsFromClassData(kelasSnap.data() as Record<string, unknown> | undefined);
      if (!pengampu.includes(callerUid)) {
        throw new HttpError(403, 'late-fee/forbidden', 'Hanya asisten pengampu kelas sesi ini yang diizinkan.');
      }
    } else if (callerRole !== 'aslab') {
      throw new HttpError(403, 'late-fee/forbidden', 'Anda tidak berhak mengevaluasi denda untuk pengguna lain.');
    }
  } else if (callerRole !== 'praktikan') {
    throw new HttpError(403, 'late-fee/forbidden', 'Hanya praktikan pemilik presensi yang dapat mengevaluasi denda sendiri.');
  }

  const labKode = typeof preSession.labKode === 'string' ? preSession.labKode.trim() : '';
  const labGraceMenit = await bacaGraceLab(db, labKode);

  const config = resolveTrustedLateFeeConfig({
    labGraceMenit,
    sessionGracePeriodMinutes: preSession.gracePeriodMinutes,
    settingsGracePeriodMinutes: settingsData?.gracePeriodMinutes,
    settingsAmount: settingsData?.amount,
  });

  const docId = `${sessionId}_${userId}`;
  const attRef = db.collection('attendances').doc(docId);
  const leaveRef = db.collection('leaveRequests').doc(docId);
  const invRef = db.collection('lateFees').doc(docId);

  const txResult = await db.runTransaction(async (tx): Promise<ServerLateFeeResult> => {
    // Dokumen sesi tidak dibaca ulang di sini: yang dipakai hanya tanggal/jam mulai/openedAt/lab/kelas (tidak berubah
    // selama sesi dibuka), dan sudah terbaca di atas. Hanya data yang bisa berubah yang dibaca di transaksi.
    const [txAttSnap, txLeaveSnap, txInvSnap] = await Promise.all([
      tx.get(attRef),
      tx.get(leaveRef),
      tx.get(invRef),
    ]);

    if (!txAttSnap.exists) {
      return { status: 'attendance_missing', invoice: null };
    }

    if (txLeaveSnap.exists && txLeaveSnap.get('status') === 'diterima') {
      return { status: 'exempt_excused', invoice: null };
    }

    if (txInvSnap.exists) {
      return {
        status: 'already_exists',
        invoice: serializeInvoice(txInvSnap.id, txInvSnap.data() as Record<string, unknown>),
      };
    }

    const sesi = preSession;
    const att = (txAttSnap.data() ?? {}) as Record<string, unknown>;
    const serverAttendedAt = att.waktuHadir ?? att.checkedInAt ?? null;
    const attendedAtMs = timestampToMillisServer(serverAttendedAt);

    const calculation = calculateLatenessServer({
      tanggal: typeof sesi.tanggal === 'string' ? sesi.tanggal : '',
      waktuMulai: typeof sesi.waktuMulai === 'string' ? sesi.waktuMulai : '',
      attendedAtMs,
      gracePeriodMinutes: config.gracePeriodMinutes,
      // Timer denda dimulai saat sesi dibuka (openedAt), bukan jadwal.
      openedAtMs: timestampToMillisServer(sesi.openedAt),
    });

    if (!calculation.valid || !calculation.isLate) {
      return { status: 'on_time', invoice: null, calculation };
    }

    const nowServer = FieldValue.serverTimestamp();
    const attendedAtStored =
      serverAttendedAt instanceof Timestamp
        ? serverAttendedAt
        : Timestamp.fromMillis(calculation.attendedAtMs);

    const docPayload = {
      invoiceNumber: formatLateFeeInvoiceNumber(sessionId, userId),
      eventType: 'late_attendance' as const,
      sessionId,
      kelasId: typeof sesi.kelasId === 'string' ? sesi.kelasId : typeof att.kelasId === 'string' ? att.kelasId : '',
      labKode: typeof sesi.labKode === 'string' ? sesi.labKode : null,
      praktikum: typeof sesi.praktikum === 'string' ? sesi.praktikum : '',
      ruangan: typeof sesi.ruangan === 'string' ? sesi.ruangan : '',
      tanggalSesi: typeof sesi.tanggal === 'string' ? sesi.tanggal : '',
      waktuMulaiSesi: typeof sesi.waktuMulai === 'string' ? sesi.waktuMulai : '',
      userId,
      nama: typeof att.nama === 'string' ? att.nama : '',
      nim: typeof att.nim === 'string' ? att.nim : '',
      sessionStartMs: calculation.sessionStartMs,
      gracePeriodMinutes: config.gracePeriodMinutes,
      attendedAt: attendedAtStored,
      attendedAtMs: calculation.attendedAtMs,
      lateMinutes: calculation.lateMinutes,
      minutesPastGrace: calculation.minutesPastGrace,
      amount: config.amount,
      currency: LATE_FEE_CURRENCY,
      status: 'unpaid' as const,
      attendanceStatus: 'hadir' as const,
      paymentOrderId: null,
      paidAt: null,
      notifiedCreatedAt: nowServer,
      createdAt: nowServer,
      updatedAt: nowServer,
    };

    tx.set(invRef, docPayload);

    const nowMs = Date.now();
    return {
      status: 'created',
      invoice: {
        ...docPayload,
        id: docId,
        attendedAt: calculation.attendedAtMs,
        createdAt: nowMs,
        updatedAt: nowMs,
      },
    };
  });

  if (txResult.status === 'created') {
    const inv = txResult.invoice;
    const nominalTeks = formatRupiahServer(inv.amount);
    try {
      await sendServerNotification({
        userId: inv.userId,
        judul: 'Tagihan Denda Baru 🧾',
        isi: `Kamu tercatat terlambat ${inv.lateMinutes} menit pada sesi ${inv.praktikum || 'Praktikum'}. Tagihan denda sebesar ${nominalTeks} telah dibuat.`,
        data: { layar: 'tagihan', id: inv.id },
      });
    } catch (err) {
      console.error('[lateFees] Gagal mengirim notifikasi tagihan baru:', err);
    }
  }

  return txResult;
}

export type CloseSessionLateFeeSummary = {
  sessionId: string;
  closedNow: boolean;
  lateFees: {
    evaluated: number;
    created: number;
    alreadyExists: number;
    onTime: number;
    exempt: number;
  };
};

/**
 * Tutup sesi praktikum di server (Admin SDK) sekaligus rekonsiliasi SEMUA presensi terlambat pada sesi tersebut.
 * Menjamin tagihan denda tetap terbentuk meski perangkat praktikan sempat mati/offline/dimodifikasi saat presensi.
 */
export async function closeSessionAndEvaluateLateFeesServer(params: {
  callerUid: string;
  sessionId: string;
}): Promise<CloseSessionLateFeeSummary> {
  const { callerUid, sessionId } = params;
  const db = getAdminDb();

  const sessionRef = db.collection('sessions').doc(sessionId);
  const [callerSnap, sessionSnap, settingsSnap] = await Promise.all([
    db.collection('users').doc(callerUid).get(),
    sessionRef.get(),
    db.collection('settings').doc('lateFee').get(),
  ]);

  if (!sessionSnap.exists) {
    throw new HttpError(404, 'session/not-found', 'Sesi praktikum tidak ditemukan.');
  }

  const sesi = (sessionSnap.data() ?? {}) as Record<string, unknown>;
  const kelasId = typeof sesi.kelasId === 'string' ? sesi.kelasId.trim() : '';
  const callerRole = typeof callerSnap.get('role') === 'string' ? String(callerSnap.get('role')) : '';

  if (!kelasId) {
    throw new HttpError(400, 'session/missing-class', 'Sesi tidak terhubung dengan kelas yang valid.');
  }

  const kelasSnap = await db.collection('classes').doc(kelasId).get();
  const kelasData = kelasSnap.data() as Record<string, unknown> | undefined;

  if (callerRole === 'asisten') {
    const pengampu = asistenIdsFromClassData(kelasData);
    if (!pengampu.includes(callerUid)) {
      throw new HttpError(403, 'session/forbidden', 'Hanya asisten pengampu kelas ini yang dapat menutup sesi.');
    }
  } else if (callerRole === 'aslab') {
    const scope = await resolveCakupanMatkulAslab(db, callerUid, callerSnap.data());
    const praktikumId = resolvePraktikumIdKelas(kelasId, kelasData);
    if (!praktikumId || !aslabBerwenangAtasMatkul(scope, praktikumId)) {
      throw new HttpError(403, 'session/forbidden', 'Aslab tidak memiliki wewenang atas mata kuliah sesi ini.');
    }
  } else {
    throw new HttpError(403, 'session/forbidden', 'Hanya asisten pengampu atau Aslab yang dapat menutup sesi.');
  }

  const currentStatus = typeof sesi.status === 'string' ? sesi.status : '';
  if (currentStatus === 'belum_dibuka') {
    throw new HttpError(400, 'session/not-open', 'Hanya sesi yang sedang dibuka yang bisa ditutup.');
  }

  let closedNow = false;
  if (currentStatus === 'dibuka') {
    await db.runTransaction(async (tx) => {
      const fresh = await tx.get(sessionRef);
      if (fresh.exists && fresh.get('status') === 'dibuka') {
        tx.update(sessionRef, {
          status: 'ditutup',
          closedAt: FieldValue.serverTimestamp(),
          closedBy: callerUid,
        });
        closedNow = true;
      }
    });
  }

  // Ambil konfigurasi tepercaya (labs.graceMenit -> session -> settings -> default)
  const labKode = typeof sesi.labKode === 'string' ? sesi.labKode.trim() : '';
  const labSnap = labKode ? await db.collection('labs').doc(labKode).get() : null;
  const settingsData = settingsSnap.exists ? (settingsSnap.data() as Record<string, unknown>) : undefined;
  const config = resolveTrustedLateFeeConfig({
    labGraceMenit: labSnap?.exists ? labSnap.get('graceMenit') : undefined,
    sessionGracePeriodMinutes: sesi.gracePeriodMinutes,
    settingsGracePeriodMinutes: settingsData?.gracePeriodMinutes,
    settingsAmount: settingsData?.amount,
  });

  // Rekonsiliasi semua presensi pada sesi ini secara idempoten.
  const attSnaps = await db.collection('attendances').where('sessionId', '==', sessionId).get();
  const summary = { evaluated: attSnaps.size, created: 0, alreadyExists: 0, onTime: 0, exempt: 0 };

  for (const attDoc of attSnaps.docs) {
    const att = (attDoc.data() ?? {}) as Record<string, unknown>;
    const userId = typeof att.userId === 'string' ? att.userId.trim() : '';
    if (!userId) continue;

    const docId = `${sessionId}_${userId}`;
    const leaveRef = db.collection('leaveRequests').doc(docId);
    const invRef = db.collection('lateFees').doc(docId);

    // Presensi yang tepat waktu tidak mungkin menghasilkan denda: cukup dihitung dari dokumen presensi yang
    // sudah terbaca, tanpa transaksi (menghemat 2 read izin + tagihan per presensi tepat waktu).
    const hitungAwal = calculateLatenessServer({
      tanggal: typeof sesi.tanggal === 'string' ? sesi.tanggal : '',
      waktuMulai: typeof sesi.waktuMulai === 'string' ? sesi.waktuMulai : '',
      attendedAtMs: timestampToMillisServer(att.waktuHadir ?? att.checkedInAt ?? null),
      gracePeriodMinutes: config.gracePeriodMinutes,
      // Timer denda dimulai saat sesi dibuka (openedAt), bukan jadwal.
      openedAtMs: timestampToMillisServer(sesi.openedAt),
    });
    if (!hitungAwal.valid || !hitungAwal.isLate) {
      summary.onTime += 1;
      continue;
    }

    const outcome = await db.runTransaction(async (tx) => {
      const [leaveSnap, invSnap] = await Promise.all([tx.get(leaveRef), tx.get(invRef)]);

      if (leaveSnap.exists && leaveSnap.get('status') === 'diterima') {
        return { kind: 'exempt' as const };
      }
      if (invSnap.exists) {
        return { kind: 'already_exists' as const };
      }

      const serverAttendedAt = att.waktuHadir ?? att.checkedInAt ?? null;
      const attendedAtMs = timestampToMillisServer(serverAttendedAt);
      const calculation = calculateLatenessServer({
        tanggal: typeof sesi.tanggal === 'string' ? sesi.tanggal : '',
        waktuMulai: typeof sesi.waktuMulai === 'string' ? sesi.waktuMulai : '',
        attendedAtMs,
        gracePeriodMinutes: config.gracePeriodMinutes,
        openedAtMs: timestampToMillisServer(sesi.openedAt),
      });

      if (!calculation.valid || !calculation.isLate) {
        return { kind: 'on_time' as const };
      }

      const nowServer = FieldValue.serverTimestamp();
      const attendedAtStored =
        serverAttendedAt instanceof Timestamp
          ? serverAttendedAt
          : Timestamp.fromMillis(calculation.attendedAtMs);

      const praktikum = typeof sesi.praktikum === 'string' ? sesi.praktikum : '';
      tx.set(invRef, {
        invoiceNumber: formatLateFeeInvoiceNumber(sessionId, userId),
        eventType: 'late_attendance' as const,
        sessionId,
        kelasId,
        labKode: labKode || null,
        praktikum,
        ruangan: typeof sesi.ruangan === 'string' ? sesi.ruangan : '',
        tanggalSesi: typeof sesi.tanggal === 'string' ? sesi.tanggal : '',
        waktuMulaiSesi: typeof sesi.waktuMulai === 'string' ? sesi.waktuMulai : '',
        userId,
        nama: typeof att.nama === 'string' ? att.nama : '',
        nim: typeof att.nim === 'string' ? att.nim : '',
        sessionStartMs: calculation.sessionStartMs,
        gracePeriodMinutes: config.gracePeriodMinutes,
        attendedAt: attendedAtStored,
        attendedAtMs: calculation.attendedAtMs,
        lateMinutes: calculation.lateMinutes,
        minutesPastGrace: calculation.minutesPastGrace,
        amount: config.amount,
        currency: LATE_FEE_CURRENCY,
        status: 'unpaid' as const,
        attendanceStatus: 'hadir' as const,
        paymentOrderId: null,
        paidAt: null,
        notifiedCreatedAt: nowServer,
        createdAt: nowServer,
        updatedAt: nowServer,
      });

      return {
        kind: 'created' as const,
        docId,
        userId,
        praktikum,
        lateMinutes: calculation.lateMinutes,
        amount: config.amount,
      };
    });

    if (outcome.kind === 'exempt') summary.exempt += 1;
    else if (outcome.kind === 'already_exists') summary.alreadyExists += 1;
    else if (outcome.kind === 'on_time') summary.onTime += 1;
    else if (outcome.kind === 'created') {
      summary.created += 1;
      const nominalTeks = formatRupiahServer(outcome.amount);
      try {
        await sendServerNotification({
          userId: outcome.userId,
          judul: 'Tagihan Denda Baru 🧾',
          isi: `Kamu tercatat terlambat ${outcome.lateMinutes} menit pada sesi ${outcome.praktikum || 'Praktikum'}. Tagihan denda sebesar ${nominalTeks} telah dibuat.`,
          data: { layar: 'tagihan', id: outcome.docId },
        });
      } catch (err) {
        console.error('[sessions/close] Gagal kirim notifikasi denda:', err);
      }
    }
  }

  return { sessionId, closedNow, lateFees: summary };
}
