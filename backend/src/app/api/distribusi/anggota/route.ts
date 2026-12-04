// SRS-41 — GET /api/distribusi/anggota?kelasId=..&jenis=praktikan|asprak (Programmer 2).
// Daftar anggota kelas untuk layar Pindah Anggota; Aslab tidak bisa membaca users lewat rules.
import { jsonResponse, optionsResponse } from '../../../../lib/cors';
import {
  anggotaKelas,
  bacaBody,
  hapusAnggotaKelas,
  verifikasiAslab,
} from '../../../../lib/distribusi';
import { HttpError, kuotaFirestoreHabis, PESAN_KUOTA_HABIS } from '../../../../lib/firebaseAdmin';

export const runtime = 'nodejs';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET(req: Request) {
  try {
    const actor = await verifikasiAslab(req);
    const url = new URL(req.url);
    const kelasId = (url.searchParams.get('kelasId') ?? '').trim();
    const jenis = url.searchParams.get('jenis') === 'asprak' ? 'asprak' : 'praktikan';
    if (!kelasId) throw new HttpError(400, 'distribusi/invalid-kelas', 'Parameter kelasId wajib diisi.');
    return jsonResponse({ ok: true, anggota: await anggotaKelas(kelasId, jenis, actor) });
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse({ ok: false, code: err.code, message: err.message }, err.status);
    }
    if (kuotaFirestoreHabis(err)) {
      return jsonResponse({ ok: false, code: 'server/quota-exceeded', message: PESAN_KUOTA_HABIS }, 429);
    }
    console.error('[api/distribusi/anggota] Error:', err instanceof Error ? err.message : err);
    return jsonResponse({ ok: false, code: 'server/internal', message: 'Terjadi kesalahan server.' }, 500);
  }
}

export async function DELETE(req: Request) {
  try {
    const actor = await verifikasiAslab(req);
    const removed = await hapusAnggotaKelas(await bacaBody(req), actor);
    return jsonResponse({ ok: true, ...removed });
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse({ ok: false, code: err.code, message: err.message }, err.status);
    }
    if (kuotaFirestoreHabis(err)) {
      return jsonResponse({ ok: false, code: 'server/quota-exceeded', message: PESAN_KUOTA_HABIS }, 429);
    }
    console.error('[api/distribusi/anggota DELETE] Error:', err instanceof Error ? err.message : err);
    return jsonResponse({ ok: false, code: 'server/internal', message: 'Terjadi kesalahan server.' }, 500);
  }
}
