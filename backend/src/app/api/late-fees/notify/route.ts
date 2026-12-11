import { FieldValue } from 'firebase-admin/firestore';

import { jsonResponse, optionsResponse } from '../../../../lib/cors';
import { getAdminDb, HttpError, verifyRequestUser } from '../../../../lib/firebaseAdmin';
import { asistenIdsFromClassData } from '../../../../lib/lateFees';
import { formatRupiahServer, sendServerNotification } from '../../../../lib/notifications';

export const runtime = 'nodejs';

export async function OPTIONS() {
  return optionsResponse();
}

/**
 * Kirim notifikasi "Tagihan Denda Baru" secara idempoten untuk dokumen `lateFees/{invoiceId}` (SRS-46).
 * Penanda `notifiedCreatedAt` dicek di dalam transaksi Firestore sehingga satu tagihan hanya pernah
 * memicu tepat satu pemberitahuan ke pemilik tagihan.
 */
export async function POST(req: Request) {
  try {
    const decoded = await verifyRequestUser(req);
    const callerUid = decoded.uid;

    const body = (await req.json().catch(() => ({}))) as { invoiceId?: unknown };
    const invoiceId = typeof body.invoiceId === 'string' ? body.invoiceId.trim() : '';
    if (!invoiceId) {
      throw new HttpError(400, 'late-fee/invalid-id', 'Parameter invoiceId wajib diisi.');
    }

    const db = getAdminDb();
    const invRef = db.collection('lateFees').doc(invoiceId);
    const callerSnap = await db.collection('users').doc(callerUid).get();
    const callerRole = (callerSnap.data() as { role?: string } | undefined)?.role ?? '';

    const result = await db.runTransaction(async (tx) => {
      const invSnap = await tx.get(invRef);
      if (!invSnap.exists) {
        throw new HttpError(404, 'late-fee/not-found', 'Dokumen tagihan denda tidak ditemukan.');
      }

      const inv = invSnap.data() as {
        userId?: string;
        kelasId?: string;
        sessionId?: string;
        eventType?: string;
        praktikum?: string;
        lateMinutes?: number;
        amount?: number;
        status?: string;
        notifiedCreatedAt?: unknown;
      };

      const ownerUid = inv.userId ?? '';
      if (!ownerUid) {
        throw new HttpError(400, 'late-fee/missing-owner', 'Tagihan tidak memiliki userId pemilik.');
      }

      let authorized = callerUid === ownerUid || callerRole === 'aslab';
      if (!authorized && callerRole === 'asisten') {
        let kelasId = typeof inv.kelasId === 'string' ? inv.kelasId.trim() : '';
        if (!kelasId && typeof inv.sessionId === 'string' && inv.sessionId.trim()) {
          const sesiSnap = await tx.get(db.collection('sessions').doc(inv.sessionId.trim()));
          kelasId = typeof sesiSnap.get('kelasId') === 'string' ? String(sesiSnap.get('kelasId')).trim() : '';
        }
        if (kelasId) {
          const kelasSnap = await tx.get(db.collection('classes').doc(kelasId));
          const pengampu = asistenIdsFromClassData(
            kelasSnap.data() as Record<string, unknown> | undefined,
          );
          authorized = pengampu.includes(callerUid);
        }
      }
      if (!authorized) {
        throw new HttpError(403, 'late-fee/forbidden', 'Tidak diizinkan mengirim notifikasi tagihan ini.');
      }

      if (inv.notifiedCreatedAt || inv.status === 'paid' || inv.status === 'waived') {
        return {
          shouldNotify: false as const,
          ownerUid,
          eventType: 'late_attendance',
          praktikum: '',
          lateMinutes: 0,
          amount: 0,
        };
      }

      tx.update(invRef, {
        notifiedCreatedAt: FieldValue.serverTimestamp(),
      });

      return {
        shouldNotify: true as const,
        ownerUid,
        eventType: inv.eventType === 'absent_alpha' ? 'absent_alpha' : 'late_attendance',
        praktikum: inv.praktikum?.trim() || 'Praktikum',
        lateMinutes: Number(inv.lateMinutes ?? 0),
        amount: Math.round(Number(inv.amount ?? 0)),
      };
    });

    if (result.shouldNotify) {
      const nominalTeks = formatRupiahServer(result.amount);
      const isAlpha = result.eventType === 'absent_alpha';
      await sendServerNotification({
        userId: result.ownerUid,
        judul: isAlpha ? 'Tagihan Denda Alpha 🧾' : 'Tagihan Denda Baru 🧾',
        isi: isAlpha
          ? `Kamu tercatat tidak hadir tanpa izin (alpha) pada sesi ${result.praktikum}. Tagihan denda sebesar ${nominalTeks} telah dibuat.`
          : `Kamu tercatat terlambat ${result.lateMinutes} menit pada sesi ${result.praktikum}. Tagihan denda sebesar ${nominalTeks} telah dibuat.`,
        data: { layar: 'tagihan', id: invoiceId },
      });
    }

    return jsonResponse({
      ok: true,
      invoiceId,
      notified: result.shouldNotify,
    });
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse({ ok: false, code: err.code, message: err.message }, err.status);
    }
    console.error('[api/late-fees/notify] Error:', err);
    const message = err instanceof Error ? err.message : 'Gagal memproses notifikasi tagihan baru.';
    return jsonResponse({ ok: false, code: 'server/internal', message }, 500);
  }
}
