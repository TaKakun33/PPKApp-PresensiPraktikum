// SRS-41 — GET /api/distribusi/anggota?kelasId=..&jenis=praktikan|asprak (Programmer 2).
// Daftar anggota kelas untuk layar Pindah Anggota; Aslab tidak bisa membaca users lewat rules.
import { jsonResponse, optionsResponse } from '../../../../lib/cors';
import { anggotaKelas, verifikasiAslab } from '../../../../lib/distribusi';
import { HttpError } from '../../../../lib/firebaseAdmin';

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
    console.error('[api/distribusi/anggota] Error:', err instanceof Error ? err.message : err);
    return jsonResponse({ ok: false, code: 'server/internal', message: 'Terjadi kesalahan server.' }, 500);
  }
}
