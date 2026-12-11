import { FieldValue, Timestamp } from 'firebase-admin/firestore';

import { jsonResponse, optionsResponse } from '../../../../lib/cors';
import { getAdminDb, HttpError, verifyRequestUser } from '../../../../lib/firebaseAdmin';
import {
  checkPaymentSameDayWindow,
  createSnapTransaction,
  DEFAULT_PAYMENT_EXPIRY_MINUTES,
  fetchMidtransStatus,
  generatePaymentOrderId,
  isMidtransNotFoundError,
  isMidtransNotFoundResponse,
  isPaymentExpiredAt,
  parseMidtransWibTime,
  resolveEffectiveSnapDurationMinutes,
} from '../../../../lib/midtrans';
import {
  applyVerifiedMidtransStatus,
  markPaymentExpiredServer,
} from '../../../../lib/paymentProcessor';

export const runtime = 'nodejs';

const EXPIRY_MINUTES = DEFAULT_PAYMENT_EXPIRY_MINUTES; // Batas waktu pembayaran Midtrans Snap (10 menit).
const REUSE_BUFFER_MS = 30_000; // Jika sisa waktu transaksi pending <= 30 detik, buat transaksi baru.
const PAYMENT_LOCK_MS = 30_000; // anti race-condition saat membuat transaksi (30 detik).

/** Menangani preflight CORS request dari klien. */
export async function OPTIONS() {
  return optionsResponse();
}

/**
 * Handler `POST /api/payments/create` untuk membuat transaksi pembayaran denda di Midtrans Snap.
 * Memverifikasi kepemilikan tagihan dari Firestore (bukan nominal dari klien), menggunakan ulang
 * transaksi pending yang masih aktif, dan memasang kunci `paymentLockAt` agar tidak terjadi order ganda.
 */
export async function POST(req: Request) {
  try {
    // 1. Verifikasi Firebase ID Token pengguna yang memanggil endpoint.
    const decoded = await verifyRequestUser(req);
    const uid = decoded.uid;

    // 2. Validasi parameter `invoiceId` dari body JSON.
    const body = (await req.json().catch(() => ({}))) as { invoiceId?: unknown };
    const invoiceId = typeof body.invoiceId === 'string' ? body.invoiceId.trim() : '';
    if (!invoiceId) {
      throw new HttpError(400, 'payment/invalid-invoice', 'Parameter invoiceId wajib diisi.');
    }

    const db = getAdminDb();
    const invRef = db.collection('lateFees').doc(invoiceId);

    type InvoiceData = {
      invoiceNumber?: string;
      eventType?: string;
      userId?: string;
      nama?: string;
      nim?: string;
      sessionId?: string;
      kelasId?: string;
      labKode?: string | null;
      praktikum?: string;
      ruangan?: string;
      tanggalSesi?: string;
      waktuMulaiSesi?: string;
      lateMinutes?: number;
      amount?: number;
      currency?: string;
      status?: string;
      paymentOrderId?: string | null;
      paymentLockAt?: Timestamp | null;
    };

    // 2.5. Jika tagihan masih menunjuk ke order pending, verifikasi status aktualnya ke Midtrans terlebih dahulu.
    // Dengan begitu, bila transaksi sebelumnya sudah expired / gagal (walau webhook belum tiba atau Snap 404),
    // status langsung dibersihkan dan praktikan bisa langsung mendapatkan transaksi pembayaran baru.
    const preInvSnap = await invRef.get();
    if (!preInvSnap.exists) {
      throw new HttpError(404, 'payment/invoice-not-found', 'Tagihan denda tidak ditemukan.');
    }
    const preInv = (preInvSnap.data() ?? {}) as InvoiceData;
    if (preInv.userId !== uid) {
      throw new HttpError(403, 'payment/forbidden', 'Anda tidak berhak mengakses tagihan milik pengguna lain.');
    }
    if (preInv.status === 'paid' || preInv.status === 'waived') {
      throw new HttpError(400, 'payment/already-settled', 'Tagihan ini sudah lunas atau telah dibebaskan.');
    }

    if (preInv.status === 'pending' && preInv.paymentOrderId) {
      const prevOrderId = preInv.paymentOrderId;
      const prevPaySnap = await db.collection('payments').doc(prevOrderId).get();
      if (prevPaySnap.exists) {
        const prevPay = prevPaySnap.data() as {
          status?: string;
          expiresAt?: Timestamp | null;
        };
        const prevExpiresMs = prevPay.expiresAt?.toMillis?.() ?? 0;

        if (prevPay.status === 'success') {
          throw new HttpError(400, 'payment/already-settled', 'Tagihan ini sudah lunas atau telah dibebaskan.');
        }

        if (prevPay.status === 'failed') {
          await markPaymentExpiredServer(prevOrderId, { sendNotification: false });
        } else if (prevPay.status === 'pending') {
          try {
            const verifiedStatus = await fetchMidtransStatus(prevOrderId);
            if (isMidtransNotFoundResponse(verifiedStatus)) {
              // Praktikan belum sempat memilih kanal bayar; bila sudah melewati 10 menit / mendekati habis, expired.
              if (isPaymentExpiredAt(prevExpiresMs, Date.now(), REUSE_BUFFER_MS)) {
                await markPaymentExpiredServer(prevOrderId, { sendNotification: false });
              }
            } else {
              const outcome = await applyVerifiedMidtransStatus(prevOrderId, verifiedStatus);
              if (outcome.status === 'success') {
                throw new HttpError(
                  400,
                  'payment/already-settled',
                  'Tagihan ini sudah lunas atau telah dibebaskan.',
                );
              }
              if (outcome.status === 'pending') {
                const effectiveExpiresMs =
                  parseMidtransWibTime(verifiedStatus.expiry_time) ?? prevExpiresMs;
                if (isPaymentExpiredAt(effectiveExpiresMs, Date.now(), REUSE_BUFFER_MS)) {
                  await markPaymentExpiredServer(prevOrderId, { sendNotification: false });
                }
              }
            }
          } catch (statusErr) {
            if (statusErr instanceof HttpError) throw statusErr;
            if (
              isMidtransNotFoundError(statusErr) ||
              isPaymentExpiredAt(prevExpiresMs, Date.now(), REUSE_BUFFER_MS)
            ) {
              if (isPaymentExpiredAt(prevExpiresMs, Date.now(), REUSE_BUFFER_MS)) {
                await markPaymentExpiredServer(prevOrderId, { sendNotification: false });
              }
            } else {
              console.warn('[api/payments/create] Gagal cek status order lama, lanjut fallback expiresAt:', statusErr);
            }
          }
        }
      }
    }

    // 2.6. Validasi aturan hari bayar: boleh di luar jam praktikum, namun HARUS di hari yang sama (WIB, maks. 23:59 WIB).
    // Dicek setelah sinkronisasi order pending lama agar pembayaran yang sudah lunas sebelum tengah malam tetap tercatat lunas.
    let resolvedTanggalSesi = typeof preInv.tanggalSesi === 'string' ? preInv.tanggalSesi.trim() : '';
    if (!resolvedTanggalSesi && typeof preInv.sessionId === 'string' && preInv.sessionId.trim()) {
      const sesiSnap = await db.collection('sessions').doc(preInv.sessionId.trim()).get();
      if (sesiSnap.exists && typeof sesiSnap.get('tanggal') === 'string') {
        resolvedTanggalSesi = String(sesiSnap.get('tanggal')).trim();
      }
    }

    const dayWindow = checkPaymentSameDayWindow(resolvedTanggalSesi, Date.now());
    if (!dayWindow.allowed) {
      if (dayWindow.reason === 'after_day') {
        throw new HttpError(
          400,
          'payment/day-expired',
          'Batas pembayaran denda sudah berakhir. Pembayaran hanya dapat dilakukan di hari yang sama dengan jadwal praktikum (maksimal pukul 23:59 WIB).',
        );
      }
      throw new HttpError(
        400,
        'payment/not-same-day',
        'Pembayaran denda hanya dapat dilakukan pada hari yang sama dengan jadwal praktikum.',
      );
    }

    // Transaksi atomik: cegah race condition 2 permintaan paralel membuat 2 order Midtrans untuk 1 tagihan.
    const gate = await db.runTransaction(async (tx) => {
      // 3. Pastikan tagihan ada, milik pemanggil sendiri, belum lunas/dibebaskan, dan nominalnya valid.
      const invSnap = await tx.get(invRef);
      if (!invSnap.exists) {
        throw new HttpError(404, 'payment/invoice-not-found', 'Tagihan denda tidak ditemukan.');
      }

      const inv = (invSnap.data() ?? {}) as InvoiceData;

      if (inv.userId !== uid) {
        throw new HttpError(403, 'payment/forbidden', 'Anda tidak berhak mengakses tagihan milik pengguna lain.');
      }

      if (inv.status === 'paid' || inv.status === 'waived') {
        throw new HttpError(400, 'payment/already-settled', 'Tagihan ini sudah lunas atau telah dibebaskan.');
      }

      const amount = Math.round(Number(inv.amount ?? 0));
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new HttpError(400, 'payment/invalid-amount', 'Nominal tagihan pada database tidak valid.');
      }

      // Idempotency: gunakan ulang transaksi pending aktif yang belum kedaluwarsa agar tidak membuat order ganda.
      let staleOrderId: string | null = null;
      if (inv.status === 'pending' && inv.paymentOrderId) {
        const activeSnap = await tx.get(db.collection('payments').doc(inv.paymentOrderId));
        if (activeSnap.exists) {
          const active = activeSnap.data() as {
            status?: string;
            snapToken?: string;
            redirectUrl?: string;
            expiresAt?: Timestamp;
          };
          const expiresMs = active.expiresAt?.toMillis?.() ?? 0;
          if (
            active.status === 'pending' &&
            active.redirectUrl &&
            expiresMs > 0 &&
            !isPaymentExpiredAt(expiresMs, Date.now(), REUSE_BUFFER_MS)
          ) {
            return {
              kind: 'reuse' as const,
              orderId: inv.paymentOrderId,
              snapToken: active.snapToken ?? null,
              redirectUrl: active.redirectUrl,
            };
          }
          if (active.status === 'pending') {
            staleOrderId = inv.paymentOrderId;
          }
        }
      }

      // 4. Cek kunci sementara: jika request lain sedang membuat transaksi, balas 409 Conflict.
      const lockMs = inv.paymentLockAt?.toMillis?.() ?? 0;
      if (lockMs > 0 && Date.now() - lockMs < PAYMENT_LOCK_MS) {
        throw new HttpError(
          409,
          'payment/in-progress',
          'Transaksi pembayaran untuk tagihan ini sedang diproses. Tunggu beberapa detik lalu coba lagi.',
        );
      }

      // Pasang kunci sebelum memanggil Midtrans API di luar transaksi.
      tx.update(invRef, {
        paymentLockAt: Timestamp.now(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      return { kind: 'create' as const, inv, amount, staleOrderId };
    });

    // Jika transaksi pending lama masih aktif, langsung kembalikan URL Snap yang sama (reused: true).
    if (gate.kind === 'reuse') {
      return jsonResponse({
        ok: true,
        orderId: gate.orderId,
        snapToken: gate.snapToken,
        redirectUrl: gate.redirectUrl,
        reused: true,
      });
    }

    // 5. Panggil Midtrans Snap API untuk mendapatkan `token` & `redirectUrl` pembayaran.
    const { inv, amount } = gate;
    const userSnap = await db.collection('users').doc(uid).get();
    const userData = (userSnap.data() ?? {}) as { nama?: string; email?: string; nim?: string };

    const orderId = generatePaymentOrderId('PPK');
    const praktikumLabel = inv.praktikum?.trim() || 'Praktikum';
    const itemPrefix = inv.eventType === 'absent_alpha' ? 'Denda Alpha' : 'Denda Telat';
    const createNowMs = Date.now();
    const effectiveDurationMinutes = resolveEffectiveSnapDurationMinutes(
      resolvedTanggalSesi,
      createNowMs,
      EXPIRY_MINUTES,
    );
    let snap: { token: string; redirectUrl: string };
    try {
      snap = await createSnapTransaction({
        orderId,
        invoiceId,
        amount,
        itemName: `${itemPrefix} ${praktikumLabel}`,
        customerName: inv.nama || userData.nama || 'Praktikan',
        customerEmail: userData.email || decoded.email || '',
        durationMinutes: effectiveDurationMinutes,
      });
    } catch (snapErr) {
      // Jika panggilan ke Midtrans gagal, lepaskan kunci agar praktikan bisa langsung mencoba lagi.
      await invRef.update({ paymentLockAt: FieldValue.delete() }).catch(() => {});
      throw snapErr;
    }

    // 6. Simpan catatan transaksi di `payments/{orderId}` dan ubah `lateFees/{invoiceId}` menjadi `pending`.
    const now = FieldValue.serverTimestamp();
    const rawExpiresMs = Date.now() + effectiveDurationMinutes * 60_000;
    const cappedExpiresMs =
      dayWindow.endOfDayMs !== null ? Math.min(rawExpiresMs, dayWindow.endOfDayMs) : rawExpiresMs;
    const expiresAt = Timestamp.fromMillis(cappedExpiresMs);

    const batch = db.batch();
    batch.set(db.collection('payments').doc(orderId), {
      orderId,
      invoiceId,
      invoiceNumber: inv.invoiceNumber ?? invoiceId,
      userId: uid,
      nama: inv.nama ?? userData.nama ?? '',
      nim: inv.nim ?? userData.nim ?? '',
      sessionId: inv.sessionId ?? '',
      kelasId: inv.kelasId ?? '',
      labKode: inv.labKode ?? null,
      praktikum: praktikumLabel,
      ruangan: inv.ruangan ?? '',
      tanggalSesi: inv.tanggalSesi ?? '',
      waktuMulaiSesi: inv.waktuMulaiSesi ?? '',
      lateMinutes: Number(inv.lateMinutes ?? 0),
      amount,
      currency: 'IDR',
      status: 'pending',
      midtransStatus: 'pending',
      paymentType: null,
      snapToken: snap.token,
      redirectUrl: snap.redirectUrl,
      transactionTime: null,
      expiresAt,
      paidAt: null,
      pendingNotified: false,
      createdAt: now,
      updatedAt: now,
    });

    if (gate.staleOrderId && gate.staleOrderId !== orderId) {
      batch.update(db.collection('payments').doc(gate.staleOrderId), {
        status: 'failed',
        midtransStatus: 'expire',
        updatedAt: now,
      });
    }

    batch.update(invRef, {
      status: 'pending',
      paymentOrderId: orderId,
      paymentLockAt: FieldValue.delete(),
      updatedAt: now,
    });

    await batch.commit();

    return jsonResponse({
      ok: true,
      orderId,
      snapToken: snap.token,
      redirectUrl: snap.redirectUrl,
      reused: false,
    });
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse({ ok: false, code: err.code, message: err.message }, err.status);
    }
    console.error('[api/payments/create] Error:', err);
    const message = err instanceof Error ? err.message : 'Gagal membuat transaksi pembayaran.';
    return jsonResponse({ ok: false, code: 'server/internal', message }, 500);
  }
}
