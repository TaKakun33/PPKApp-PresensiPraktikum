import { FieldValue } from 'firebase-admin/firestore';

import { jsonResponse, optionsResponse } from '../../../../lib/cors';
import { getAdminDb, HttpError, verifyRequestUser } from '../../../../lib/firebaseAdmin';

export const runtime = 'nodejs';

const MAKS_PENERIMA = 150;
const LAYAR_VALID = new Set(['detail-sesi', 'izin', 'jadwal', 'tagihan', 'riwayat-pembayaran']);

export async function OPTIONS() {
  return optionsResponse();
}

/**
 * Kirim notifikasi kotak masuk + Expo Push Notification oleh Asprak melalui backend (Admin SDK).
 * - Menggantikan pembacaan `pushTokens` dan penulisan `users/{uid}/notifications` lintas pengguna dari klien.
 * - Otorisasi ketat: hanya mengirim ke `userIds` yang benar-benar menjadi `pesertaIds` pada kelas yang diampu pemanggil.
 */
export async function POST(req: Request) {
  try {
    const decoded = await verifyRequestUser(req);
    const callerUid = decoded.uid;

    const body = (await req.json().catch(() => null)) as {
      userIds?: unknown;
      judul?: unknown;
      isi?: unknown;
      data?: unknown;
    } | null;

    if (!body || typeof body !== 'object') {
      throw new HttpError(400, 'notif/invalid-body', 'Body permintaan harus berupa JSON.');
    }

    const judul = typeof body.judul === 'string' ? body.judul.trim().slice(0, 140) : '';
    const isi = typeof body.isi === 'string' ? body.isi.trim().slice(0, 500) : '';
    const requestedIds = Array.isArray(body.userIds)
      ? [...new Set(body.userIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim()))]
      : [];

    if (!judul || !isi) {
      throw new HttpError(400, 'notif/invalid-payload', 'Judul dan isi notifikasi wajib diisi.');
    }
    if (requestedIds.length === 0 || requestedIds.length > MAKS_PENERIMA) {
      throw new HttpError(400, 'notif/invalid-recipients', `Jumlah penerima harus 1–${MAKS_PENERIMA}.`);
    }

    const rawData =
      body.data && typeof body.data === 'object' && !Array.isArray(body.data)
        ? (body.data as Record<string, unknown>)
        : {};
    const sanitizedData: Record<string, unknown> = {};
    if (typeof rawData.layar === 'string' && LAYAR_VALID.has(rawData.layar)) {
      sanitizedData.layar = rawData.layar;
    }
    if (typeof rawData.id === 'string' && rawData.id.trim()) {
      sanitizedData.id = rawData.id.trim().slice(0, 120);
    }
    const penting = Boolean(rawData.penting);
    if (penting) {
      sanitizedData.penting = true;
    }

    const db = getAdminDb();
    const callerSnap = await db.collection('users').doc(callerUid).get();
    if (callerSnap.get('role') !== 'asisten') {
      throw new HttpError(403, 'notif/forbidden', 'Hanya asisten pengampu yang dapat mengirim notifikasi kelas.');
    }

    // Kumpulkan semua peserta dari kelas yang benar-benar diampu oleh asisten ini (termasuk fallback legacy asistenId).
    const [byArraySnap, byLegacySnap] = await Promise.all([
      db.collection('classes').where('asistenIds', 'array-contains', callerUid).get(),
      db.collection('classes').where('asistenId', '==', callerUid).get(),
    ]);

    const allowedRecipients = new Set<string>();
    for (const snap of [byArraySnap, byLegacySnap]) {
      for (const kelasDoc of snap.docs) {
        const pesertaIds = kelasDoc.get('pesertaIds');
        if (Array.isArray(pesertaIds)) {
          for (const pid of pesertaIds) {
            if (typeof pid === 'string' && pid.trim()) {
              allowedRecipients.add(pid.trim());
            }
          }
        }
      }
    }

    const authorizedIds = requestedIds.filter((uid) => allowedRecipients.has(uid));
    if (authorizedIds.length === 0) {
      throw new HttpError(
        403,
        'notif/no-authorized-recipients',
        'Tidak ada penerima yang merupakan peserta kelas yang kamu ampu.',
      );
    }

    // 1. Tulis ke kotak masuk Firestore untuk tiap penerima sah.
    const batch = db.batch();
    const now = FieldValue.serverTimestamp();
    for (const uid of authorizedIds) {
      const notifRef = db.collection('users').doc(uid).collection('notifications').doc();
      batch.set(notifRef, {
        judul,
        isi,
        data: sanitizedData,
        dibaca: false,
        penting,
        dibuatPada: now,
      });
    }
    await batch.commit();

    // 2. Baca pushTokens secara server-side (tidak pernah diekspos ke klien) & kirim lewat Expo Push API.
    const tokenSnaps = await db.getAll(...authorizedIds.map((uid) => db.collection('pushTokens').doc(uid)));
    const tokens = tokenSnaps
      .map((s) => (s.exists ? (s.data() as { token?: string } | undefined)?.token?.trim() : ''))
      .filter((t): t is string => Boolean(t));

    if (tokens.length > 0) {
      const messages = tokens.map((token) => ({
        to: token,
        title: judul,
        body: isi,
        data: sanitizedData,
        sound: 'default' as const,
      }));
      try {
        const res = await fetch('https://exp.host/--/api/v2/push/send', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'Accept-Encoding': 'gzip, deflate',
          },
          body: JSON.stringify(messages),
        });
        if (!res.ok) {
          console.error('[api/notifications/send] Expo Push error:', res.status, await res.text().catch(() => ''));
        }
      } catch (pushErr) {
        console.error('[api/notifications/send] Gagal mengirim ke Expo Push API:', pushErr);
      }
    }

    return jsonResponse({
      ok: true,
      sent: authorizedIds.length,
      pushed: tokens.length,
    });
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse({ ok: false, code: err.code, message: err.message }, err.status);
    }
    console.error('[api/notifications/send] Error:', err);
    const message = err instanceof Error ? err.message : 'Gagal mengirim notifikasi.';
    return jsonResponse({ ok: false, code: 'server/internal', message }, 500);
  }
}
