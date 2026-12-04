// Kelola pengguna (Aslab). GET: daftar Asprak & praktikan. DELETE { uid }: hapus permanen (Auth + Firestore).
import { jsonResponse, optionsResponse } from '../../../lib/cors';
import { HttpError, kuotaFirestoreHabis, PESAN_KUOTA_HABIS } from '../../../lib/firebaseAdmin';
import { bacaBodyUser, daftarPengguna, hapusPenggunaPermanen, verifikasiAslabPengguna } from '../../../lib/kelolaUser';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function OPTIONS() {
  return optionsResponse();
}

function galat(err: unknown, tag: string) {
  if (err instanceof HttpError) {
    return jsonResponse({ ok: false, code: err.code, message: err.message }, err.status);
  }
  if (kuotaFirestoreHabis(err)) {
    return jsonResponse({ ok: false, code: 'server/quota-exceeded', message: PESAN_KUOTA_HABIS }, 429);
  }
  console.error(`[api/users ${tag}] Error:`, err instanceof Error ? err.message : err);
  return jsonResponse({ ok: false, code: 'server/internal', message: 'Terjadi kesalahan server.' }, 500);
}

export async function GET(req: Request) {
  try {
    await verifikasiAslabPengguna(req);
    const users = await daftarPengguna();
    return jsonResponse({ ok: true, users });
  } catch (err) {
    return galat(err, 'GET');
  }
}

export async function DELETE(req: Request) {
  try {
    const aktor = await verifikasiAslabPengguna(req);
    const hasil = await hapusPenggunaPermanen(await bacaBodyUser(req), aktor.uid);
    return jsonResponse({ ok: true, ...hasil });
  } catch (err) {
    return galat(err, 'DELETE');
  }
}
