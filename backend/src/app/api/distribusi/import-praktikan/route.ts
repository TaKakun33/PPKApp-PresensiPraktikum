// SRS-40 — POST /api/distribusi/import-praktikan (Programmer 2). Logika: src/lib/distribusi.ts.
import { jsonResponse, optionsResponse } from '../../../../lib/cors';
import { bacaBody, importPraktikan, ringkas, verifikasiAslab } from '../../../../lib/distribusi';
import { HttpError } from '../../../../lib/firebaseAdmin';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function OPTIONS() {
  return optionsResponse();
}

export async function POST(req: Request) {
  try {
    const actor = await verifikasiAslab(req);
    const results = await importPraktikan(await bacaBody(req), actor);
    return jsonResponse(ringkas(results));
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse({ ok: false, code: err.code, message: err.message }, err.status);
    }
    console.error('[api/distribusi/import-praktikan] Error:', err instanceof Error ? err.message : err);
    return jsonResponse({ ok: false, code: 'server/internal', message: 'Terjadi kesalahan server.' }, 500);
  }
}
