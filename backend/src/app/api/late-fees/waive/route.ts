import { FieldValue } from 'firebase-admin/firestore';

import { jsonResponse, optionsResponse } from '../../../../lib/cors';
import { resolveCakupanMatkulAslab } from '../../../../lib/distribusi';
import { getAdminDb, HttpError, verifyRequestUser } from '../../../../lib/firebaseAdmin';
import { formatRupiahServer, sendServerNotification } from '../../../../lib/notifications';
import { aslabBerwenangAtasMatkul, resolvePraktikumIdKelas } from '../../../../lib/p1Validation';

export const runtime = 'nodejs';

export async function OPTIONS() {
  return optionsResponse();
}

/**
 * Aslab membebaskan (waive) tagihan denda keterlambatan: lateFees/{invoiceId}.status -> 'waived'.
 * - Hanya Aslab yang berwenang atas mata kuliah kelas tagihan tersebut (cakupan sama dengan /api/sessions/close).
 * - Hanya tagihan 'unpaid'. Tagihan 'pending' (transaksi Midtrans berjalan) dan 'paid' ditolak agar tidak
 *   bertabrakan dengan pembayaran; tagihan yang sudah 'waived' dijawab idempoten.
 * - Catatan kehadiran (attendances) TIDAK disentuh: praktikan tetap tercatat hadir, hanya dendanya dibebaskan.
 */
export async function POST(req: Request) {
  try {
    const decoded = await verifyRequestUser(req);
    const body = (await req.json().catch(() => ({}))) as { invoiceId?: unknown; alasan?: unknown };

    const invoiceId = typeof body.invoiceId === 'string' ? body.invoiceId.trim() : '';
    if (!invoiceId) {
      throw new HttpError(400, 'late-fee/invalid-id', 'Parameter invoiceId wajib diisi.');
    }
    const alasan = typeof body.alasan === 'string' ? body.alasan.trim().slice(0, 200) : '';

    const db = getAdminDb();
    const callerSnap = await db.collection('users').doc(decoded.uid).get();
    if (callerSnap.get('role') !== 'aslab' || callerSnap.get('suspended') === true) {
      throw new HttpError(403, 'late-fee/forbidden', 'Hanya Aslab yang dapat membebaskan denda.');
    }
    const scope = await resolveCakupanMatkulAslab(db, decoded.uid, callerSnap.data());

    const invRef = db.collection('lateFees').doc(invoiceId);
    const hasil = await db.runTransaction(async (tx) => {
      const invSnap = await tx.get(invRef);
      if (!invSnap.exists) {
        throw new HttpError(404, 'late-fee/not-found', 'Tagihan denda tidak ditemukan.');
      }
      const inv = invSnap.data() as {
        userId?: string;
        kelasId?: string;
        eventType?: string;
        praktikum?: string;
        amount?: number;
        status?: string;
      };

      const kelasId = typeof inv.kelasId === 'string' ? inv.kelasId.trim() : '';
      const kelasSnap = kelasId ? await tx.get(db.collection('classes').doc(kelasId)) : null;
      const praktikumId = resolvePraktikumIdKelas(
        kelasId,
        kelasSnap?.data() as Record<string, unknown> | undefined,
      );
      if (!praktikumId || !aslabBerwenangAtasMatkul(scope, praktikumId)) {
        throw new HttpError(403, 'late-fee/forbidden', 'Aslab tidak memiliki wewenang atas mata kuliah tagihan ini.');
      }

      if (inv.status === 'waived') {
        return { changed: false as const };
      }
      if (inv.status === 'paid') {
        throw new HttpError(400, 'late-fee/already-paid', 'Tagihan sudah lunas, tidak dapat dibebaskan.');
      }
      if (inv.status === 'pending') {
        throw new HttpError(
          409,
          'late-fee/payment-pending',
          'Tagihan sedang dalam proses pembayaran. Tunggu hasilnya (lunas / gagal / kedaluwarsa) sebelum membebaskan.',
        );
      }

      tx.update(invRef, {
        status: 'waived',
        waivedBy: decoded.uid,
        waivedAt: FieldValue.serverTimestamp(),
        waivedReason: alasan || null,
        updatedAt: FieldValue.serverTimestamp(),
      });

      return {
        changed: true as const,
        ownerUid: inv.userId ?? '',
        eventType: inv.eventType === 'absent_alpha' ? 'absent_alpha' : 'late_attendance',
        praktikum: inv.praktikum?.trim() || 'Praktikum',
        amount: Math.round(Number(inv.amount ?? 0)),
      };
    });

    if (hasil.changed && hasil.ownerUid) {
      const jenisDenda = hasil.eventType === 'absent_alpha' ? 'Denda alpha' : 'Denda keterlambatan';
      try {
        await sendServerNotification({
          userId: hasil.ownerUid,
          judul: 'Denda Dibebaskan ✅',
          isi: `${jenisDenda} ${hasil.praktikum} sebesar ${formatRupiahServer(hasil.amount)} dibebaskan oleh Aslab.${
            alasan ? ` Alasan: ${alasan}` : ''
          }`,
          data: { layar: 'tagihan', id: invoiceId },
        });
      } catch (err) {
        console.error('[api/late-fees/waive] Gagal mengirim notifikasi:', err);
      }
    }

    return jsonResponse({ ok: true, invoiceId, waived: true, changed: hasil.changed });
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse({ ok: false, code: err.code, message: err.message }, err.status);
    }
    console.error('[api/late-fees/waive] Error:', err);
    return jsonResponse({ ok: false, code: 'server/internal', message: 'Gagal membebaskan denda.' }, 500);
  }
}
