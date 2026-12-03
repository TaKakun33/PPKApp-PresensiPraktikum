// POST /api/users/suspend { uid, suspended: boolean } — tangguhkan / aktifkan kembali akun (Aslab).
import { jsonResponse, optionsResponse } from '../../../../lib/cors';
import { HttpError } from '../../../../lib/firebaseAdmin';
import { bacaBodyUser, setTangguhkan, verifikasiAslabPengguna } from '../../../../lib/kelolaUser';

export const runtime = 'nodejs';

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(req: Request) {
  try {
    const aktor = await verifikasiAslabPengguna(req);
    const hasil = await setTangguhkan(await bacaBodyUser(req), aktor.uid);
    return jsonResponse({ ok: true, ...hasil });
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse({ ok: false, code: err.code, message: err.message }, err.status);
    }
    console.error('[api/users/suspend] Error:', err instanceof Error ? err.message : err);
    return jsonResponse({ ok: false, code: 'server/internal', message: 'Terjadi kesalahan server.' }, 500);
  }
}
