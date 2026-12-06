import { jsonResponse, optionsResponse } from '../../../../lib/cors';
import { getAdminDb, HttpError } from '../../../../lib/firebaseAdmin';
import {
  fetchMidtransStatus,
  getMidtransServerKey,
  verifyMidtransSignature,
  type MidtransNotificationPayload,
} from '../../../../lib/midtrans';
import { applyVerifiedMidtransStatus } from '../../../../lib/paymentProcessor';

export const runtime = 'nodejs';

/** Menangani preflight CORS request. */
export async function OPTIONS() {
  return optionsResponse();
}

/** Health check `GET /api/payments/webhook` untuk memastikan URL webhook aktif dan dapat dijangkau Midtrans. */
export async function GET() {
  return jsonResponse({
    ok: true,
    endpoint: 'midtrans-webhook',
    message: 'Gunakan metode POST dari Midtrans Payment Notification URL.',
  });
}

/**
 * Handler `POST /api/payments/webhook` yang menerima HTTP Notification otomatis dari Midtrans.
 * Memverifikasi signature SHA-512, mengecek ulang status ke Midtrans Status API,
 * lalu memperbarui koleksi `payments` & `lateFees` serta mengirim notifikasi ke pemilik tagihan.
 */
export async function POST(req: Request) {
  try {
    const payload = (await req.json().catch(() => ({}))) as MidtransNotificationPayload;
    const serverKey = getMidtransServerKey();

    // 1. Wajib verifikasi signature SHA512 dari Midtrans (SRS-45).
    if (!verifyMidtransSignature(payload, serverKey)) {
      return jsonResponse(
        { ok: false, code: 'webhook/invalid-signature', message: 'Signature Midtrans tidak valid.' },
        403,
      );
    }

    const orderId = payload.order_id?.trim() ?? '';
    if (!orderId) {
      return jsonResponse(
        { ok: false, code: 'webhook/missing-order-id', message: 'order_id tidak ditemukan.' },
        400,
      );
    }

    // 2. Jika order_id tidak ada di koleksi payments (mis. "Send test notification" dari Dashboard Midtrans),
    //    balas 200 OK dengan aman agar Midtrans tidak menganggap endpoint bermasalah.
    const paySnap = await getAdminDb().collection('payments').doc(orderId).get();
    if (!paySnap.exists) {
      return jsonResponse({ ok: true, ignored: true, reason: 'order_not_found', orderId });
    }

    // 3. Konfirmasi ulang ke Midtrans Status API (jangan hanya percaya body mentah webhook).
    const verifiedStatus = await fetchMidtransStatus(orderId);

    // 4. Update payments & lateFees secara idempoten + kirim notifikasi pemilik tagihan.
    const outcome = await applyVerifiedMidtransStatus(orderId, verifiedStatus);

    return jsonResponse({ ok: true, ...outcome });
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse({ ok: false, code: err.code, message: err.message }, err.status);
    }
    console.error('[api/payments/webhook] Error:', err);
    const message = err instanceof Error ? err.message : 'Gagal memproses notifikasi Midtrans.';
    return jsonResponse({ ok: false, code: 'server/internal', message }, 500);
  }
}
