import type { Timestamp } from 'firebase-admin/firestore';

import { jsonResponse, optionsResponse } from '../../../../lib/cors';
import { getAdminDb, HttpError, verifyRequestUser } from '../../../../lib/firebaseAdmin';
import {
  fetchMidtransStatus,
  isMidtransNotFoundError,
  isMidtransNotFoundResponse,
  isPaymentExpiredAt,
} from '../../../../lib/midtrans';
import {
  applyVerifiedMidtransStatus,
  markPaymentExpiredServer,
} from '../../../../lib/paymentProcessor';

export const runtime = 'nodejs';

/** Menangani preflight CORS request dari klien. */
export async function OPTIONS() {
  return optionsResponse();
}

/**
 * Handler `POST /api/payments/sync` untuk verifikasi & sinkronisasi status transaksi langsung ke Midtrans Status API.
 * Dipakai sebagai cadangan bila webhook tertunda atau setelah praktikan menutup halaman Snap;
 * status akhir tetap 100% ditentukan oleh hasil cek server ke Midtrans (bukan klaim dari klien).
 */
export async function POST(req: Request) {
  try {
    // 1. Verifikasi Firebase ID Token pemanggil (hanya pemilik transaksi yang boleh sinkronisasi).
    const decoded = await verifyRequestUser(req);
    const uid = decoded.uid;

    const body = (await req.json().catch(() => ({}))) as {
      orderId?: unknown;
      invoiceId?: unknown;
    };

    const db = getAdminDb();
    let orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
    const invoiceId = typeof body.invoiceId === 'string' ? body.invoiceId.trim() : '';

    // 2. Jika klien hanya mengirim `invoiceId`, cari `paymentOrderId` terakhir dari dokumen `lateFees`.
    if (!orderId && invoiceId) {
      const invSnap = await db.collection('lateFees').doc(invoiceId).get();
      if (!invSnap.exists) {
        throw new HttpError(404, 'payment/invoice-not-found', 'Tagihan denda tidak ditemukan.');
      }
      const inv = invSnap.data() as { userId?: string; paymentOrderId?: string | null };
      if (inv.userId !== uid) {
        throw new HttpError(403, 'payment/forbidden', 'Bukan tagihan milik Anda.');
      }
      orderId = inv.paymentOrderId?.trim() ?? '';
    }

    if (!orderId) {
      throw new HttpError(400, 'payment/missing-order-id', 'orderId transaksi tidak ditemukan.');
    }

    // 3. Pastikan dokumen transaksi `payments/{orderId}` ada dan benar-benar milik pemanggil.
    const paySnap = await db.collection('payments').doc(orderId).get();
    if (!paySnap.exists) {
      throw new HttpError(404, 'payment/not-found', 'Data transaksi pembayaran tidak ditemukan.');
    }

    const payData = paySnap.data() as {
      userId?: string;
      status?: string;
      invoiceId?: string;
      expiresAt?: Timestamp | null;
    };
    if (payData.userId !== uid) {
      throw new HttpError(403, 'payment/forbidden', 'Anda tidak berhak memverifikasi transaksi pengguna lain.');
    }

    const expiresAtMs = payData.expiresAt?.toMillis?.() ?? 0;

    // 4. Tanyakan status terbaru langsung ke Midtrans Status API.
    let verifiedStatus;
    try {
      verifiedStatus = await fetchMidtransStatus(orderId);
    } catch (err) {
      // Jika pengguna menutup halaman Snap sebelum memilih metode bayar, Midtrans mengembalikan 404.
      // Bila batas waktu (10 menit) sudah lewat, tandai kedaluwarsa agar praktikan dapat membayar ulang.
      if (isMidtransNotFoundError(err)) {
        if (payData.status === 'pending' && isPaymentExpiredAt(expiresAtMs)) {
          const outcome = await markPaymentExpiredServer(orderId);
          return jsonResponse({ ok: true, ...outcome });
        }
        return jsonResponse({
          ok: true,
          found: true,
          orderId,
          invoiceId: payData.invoiceId ?? null,
          status: payData.status ?? 'pending',
          changed: false,
        });
      }
      throw err;
    }

    // Jika status_code Midtrans '404' di dalam JSON body (transaksi Snap belum dipilih metodenya):
    if (isMidtransNotFoundResponse(verifiedStatus)) {
      if (payData.status === 'pending' && isPaymentExpiredAt(expiresAtMs)) {
        const outcome = await markPaymentExpiredServer(orderId);
        return jsonResponse({ ok: true, ...outcome });
      }
      return jsonResponse({
        ok: true,
        found: true,
        orderId,
        invoiceId: payData.invoiceId ?? null,
        status: payData.status ?? 'pending',
        changed: false,
      });
    }

    // 5. Terapkan status terverifikasi ke Firestore (`payments` & `lateFees`) secara atomik + kirim notif.
    const outcome = await applyVerifiedMidtransStatus(orderId, verifiedStatus);
    return jsonResponse({ ok: true, ...outcome });
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse({ ok: false, code: err.code, message: err.message }, err.status);
    }
    console.error('[api/payments/sync] Error:', err);
    const message = err instanceof Error ? err.message : 'Gagal menyinkronkan status pembayaran.';
    return jsonResponse({ ok: false, code: 'server/internal', message }, 500);
  }
}
