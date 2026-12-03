// POST /api/distribusi/assign-praktikan — Menempatkan praktikan yang SUDAH punya akun (NIM + kelas)
// tanpa membuat akun baru, dengan penegakan aturan 1 kelas per mata kuliah (`enrollments/{matkul}_{uid}`).
import { jsonResponse, optionsResponse } from '../../../../lib/cors';
import {
  assignPraktikanExisting,
  bacaBody,
  ringkas,
  verifikasiAslab,
} from '../../../../lib/distribusi';
import { HttpError } from '../../../../lib/firebaseAdmin';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(req: Request) {
  try {
    const actor = await verifikasiAslab(req);
    const results = await assignPraktikanExisting(await bacaBody(req), actor);
    return jsonResponse(ringkas(results));
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse({ ok: false, code: err.code, message: err.message }, err.status);
    }
    console.error('[api/distribusi/assign-praktikan] Error:', err instanceof Error ? err.message : err);
    return jsonResponse({ ok: false, code: 'server/internal', message: 'Terjadi kesalahan server.' }, 500);
  }
}
