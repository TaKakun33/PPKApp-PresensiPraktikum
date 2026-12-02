import { FieldValue, Timestamp } from 'firebase-admin/firestore';

import { jsonResponse, optionsResponse } from '../../../../lib/cors';
import { getAdminDb, HttpError, verifyRequestUser } from '../../../../lib/firebaseAdmin';
import { createSnapTransaction, generatePaymentOrderId } from '../../../../lib/midtrans';

export const runtime = 'nodejs';

const EXPIRY_MINUTES = 60;

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(req: Request) {
  try {
    const decoded = await verifyRequestUser(req);
    const uid = decoded.uid;

    const body = (await req.json().catch(() => ({}))) as { invoiceId?: unknown };
    const invoiceId = typeof body.invoiceId === 'string' ? body.invoiceId.trim() : '';
    if (!invoiceId) {
      throw new HttpError(400, 'payment/invalid-invoice', 'Parameter invoiceId wajib diisi.');
    }

    const db = getAdminDb();
    const invRef = db.collection('lateFees').doc(invoiceId);
    const invSnap = await invRef.get();
    if (!invSnap.exists) {
      throw new HttpError(404, 'payment/invoice-not-found', 'Tagihan denda tidak ditemukan.');
    }

    const inv = invSnap.data() as {
      invoiceNumber?: string;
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
    };

    if (inv.userId !== uid) {
      throw new HttpError(403, 'payment/forbidden', 'Anda tidak berhak mengakses tagihan milik pengguna lain.');
    }

    if (inv.status === 'paid' || inv.status === 'waived') {
      throw new HttpError(400, 'payment/already-settled', 'Tagihan ini sudah lunas atau telah dibebaskan.');
    }

    // Nominal WAJIB diambil dari database server, tidak pernah dari payload client (SRS-45).
    const amount = Math.round(Number(inv.amount ?? 0));
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new HttpError(400, 'payment/invalid-amount', 'Nominal tagihan pada database tidak valid.');
    }

    // Idempotency: gunakan ulang transaksi pending aktif yang belum kedaluwarsa agar tidak membuat order ganda.
    if (inv.status === 'pending' && inv.paymentOrderId) {
      const activeSnap = await db.collection('payments').doc(inv.paymentOrderId).get();
      if (activeSnap.exists) {
        const active = activeSnap.data() as {
          status?: string;
          snapToken?: string;
          redirectUrl?: string;
          expiresAt?: Timestamp;
        };
        const expiresMs = active.expiresAt?.toMillis?.() ?? 0;
        if (active.status === 'pending' && active.redirectUrl && expiresMs > Date.now() + 60_000) {
          return jsonResponse({
            ok: true,
            orderId: inv.paymentOrderId,
            snapToken: active.snapToken ?? null,
            redirectUrl: active.redirectUrl,
            reused: true,
          });
        }
      }
    }

    const userSnap = await db.collection('users').doc(uid).get();
    const userData = (userSnap.data() ?? {}) as { nama?: string; email?: string; nim?: string };

    const orderId = generatePaymentOrderId('PPK');
    const praktikumLabel = inv.praktikum?.trim() || 'Praktikum';
    const snap = await createSnapTransaction({
      orderId,
      invoiceId,
      amount,
      itemName: `Denda Telat ${praktikumLabel}`,
      customerName: inv.nama || userData.nama || 'Praktikan',
      customerEmail: userData.email || decoded.email || '',
      durationMinutes: EXPIRY_MINUTES,
    });

    const now = FieldValue.serverTimestamp();
    const expiresAt = Timestamp.fromMillis(Date.now() + EXPIRY_MINUTES * 60_000);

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

    batch.update(invRef, {
      status: 'pending',
      paymentOrderId: orderId,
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
