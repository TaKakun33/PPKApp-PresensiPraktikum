// Pengelolaan kelas (POST tambah kelas, DELETE hapus kelas) via Firebase Admin SDK.
// Hanya Aslab (sesuai cakupan mata kuliah); Asprak ditolak 403 karena hanya boleh melihat kelas & peserta.
import { jsonResponse, optionsResponse } from '../../../../lib/cors';
import {
  bacaBody,
  buatKelas,
  hapusKelas,
  verifikasiPengelolaKelas,
} from '../../../../lib/distribusi';
import { HttpError } from '../../../../lib/firebaseAdmin';

export const runtime = 'nodejs';

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(req: Request) {
  try {
    const actor = await verifikasiPengelolaKelas(req);
    const created = await buatKelas(await bacaBody(req), actor);
    return jsonResponse({ ok: true, ...created }, 201);
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse({ ok: false, code: err.code, message: err.message }, err.status);
    }
    console.error('[api/distribusi/kelas POST] Error:', err instanceof Error ? err.message : err);
    return jsonResponse({ ok: false, code: 'server/internal', message: 'Terjadi kesalahan server.' }, 500);
  }
}

export async function DELETE(req: Request) {
  try {
    const actor = await verifikasiPengelolaKelas(req);
    const removed = await hapusKelas(await bacaBody(req), actor);
    return jsonResponse({ ok: true, ...removed });
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse({ ok: false, code: err.code, message: err.message }, err.status);
    }
    console.error('[api/distribusi/kelas DELETE] Error:', err instanceof Error ? err.message : err);
    return jsonResponse({ ok: false, code: 'server/internal', message: 'Terjadi kesalahan server.' }, 500);
  }
}
