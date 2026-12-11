import { timingSafeEqual } from 'node:crypto';

import { jsonResponse, optionsResponse } from '../../../../lib/cors';
import { getAdminDb, HttpError, kuotaFirestoreHabis, PESAN_KUOTA_HABIS } from '../../../../lib/firebaseAdmin';
import { closeSessionAndEvaluateLateFeesServer } from '../../../../lib/lateFees';
import { waktuWibServer } from '../../../../lib/p1Validation';

export const runtime = 'nodejs';
export const maxDuration = 60;
// Selalu dijalankan saat dipanggil (jangan di-cache oleh Next.js).
export const dynamic = 'force-dynamic';

/** Batas sesi yang diproses per panggilan agar tetap di bawah maxDuration; sisanya diambil panggilan berikutnya. */
const MAKS_SESI_PER_PANGGILAN = 15;
/** Toleransi setelah jam selesai (ms). 0 = tutup tepat saat jam selesai. Samakan dengan BATAS_LEWAT_SESI_DIBUKA_MS di aplikasi. */
const TOLERANSI_SETELAH_SELESAI_MS = 0;

export async function OPTIONS() {
  return optionsResponse();
}

function secretCocok(header: string, secret: string): boolean {
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const diberikan = Buffer.from(match?.[1]?.trim() ?? '');
  const seharusnya = Buffer.from(secret);
  return diberikan.length === seharusnya.length && timingSafeEqual(diberikan, seharusnya);
}

/**
 * Penutupan otomatis sesi yang jam selesainya sudah lewat. Dipanggil terjadwal (Vercel Cron / layanan cron lain),
 * bukan oleh pengguna, sehingga sesi tetap tertutup (dan denda direkonsiliasi) walau tidak ada yang membuka aplikasi.
 *
 * Autentikasi: header `Authorization: Bearer <CRON_SECRET>` (Vercel Cron mengirimnya otomatis jika
 * variabel lingkungan CRON_SECRET diisi). Tanpa CRON_SECRET di server, endpoint menolak semua panggilan.
 */
async function jalankan(req: Request) {
  try {
    const secret = process.env.CRON_SECRET?.trim();
    if (!secret) {
      throw new HttpError(503, 'cron/not-configured', 'CRON_SECRET belum diatur di server.');
    }
    const header = req.headers.get('authorization') ?? '';
    if (!secretCocok(header, secret)) {
      throw new HttpError(401, 'cron/unauthorized', 'Tidak diizinkan.');
    }

    const db = getAdminDb();
    // Query satu field (tanpa indeks komposit); jumlah sesi berstatus "dibuka" pada satu waktu kecil.
    const snap = await db.collection('sessions').where('status', '==', 'dibuka').get();

    const sekarang = Date.now();
    const kedaluwarsa = snap.docs.filter((doc) => {
      const tanggal = doc.get('tanggal');
      const waktuSelesai = doc.get('waktuSelesai');
      if (typeof tanggal !== 'string' || typeof waktuSelesai !== 'string') return false;
      const selesai = waktuWibServer(tanggal, waktuSelesai);
      return !Number.isNaN(selesai) && sekarang >= selesai + TOLERANSI_SETELAH_SELESAI_MS;
    });

    const diproses = kedaluwarsa.slice(0, MAKS_SESI_PER_PANGGILAN);
    const closed: string[] = [];
    const failed: { sessionId: string; message: string }[] = [];

    // Berurutan (bukan paralel) supaya beban baca Firestore per panggilan terkendali.
    for (const doc of diproses) {
      try {
        const hasil = await closeSessionAndEvaluateLateFeesServer({
          callerUid: 'system:cron',
          sessionId: doc.id,
          asSystem: true,
        });
        if (hasil.closedNow) closed.push(doc.id);
      } catch (err) {
        if (kuotaFirestoreHabis(err)) {
          failed.push({ sessionId: doc.id, message: PESAN_KUOTA_HABIS });
          break;
        }
        const message = err instanceof Error ? err.message : 'Gagal menutup sesi.';
        console.error('[cron/close-sessions] Gagal menutup sesi', doc.id, err);
        failed.push({ sessionId: doc.id, message });
      }
    }

    return jsonResponse({
      ok: true,
      checkedOpen: snap.size,
      expired: kedaluwarsa.length,
      closed,
      failed,
      remaining: Math.max(0, kedaluwarsa.length - diproses.length),
      timestamp: new Date(sekarang).toISOString(),
    });
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse({ ok: false, code: err.code, message: err.message }, err.status);
    }
    console.error('[api/cron/close-sessions] Error:', err);
    const message = err instanceof Error ? err.message : 'Gagal menjalankan penutupan sesi otomatis.';
    return jsonResponse({ ok: false, code: 'server/internal', message }, 500);
  }
}

// Vercel Cron memanggil dengan GET; layanan cron lain biasanya POST. Keduanya diterima.
export async function GET(req: Request) {
  return jalankan(req);
}

export async function POST(req: Request) {
  return jalankan(req);
}
