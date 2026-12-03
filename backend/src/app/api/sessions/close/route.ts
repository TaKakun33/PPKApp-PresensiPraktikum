import { jsonResponse, optionsResponse } from '../../../../lib/cors';
import { HttpError, verifyRequestUser } from '../../../../lib/firebaseAdmin';
import { closeSessionAndEvaluateLateFeesServer } from '../../../../lib/lateFees';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function OPTIONS() {
  return optionsResponse();
}

/**
 * Tutup sesi praktikum di server sekaligus evaluasi ulang seluruh presensi terlambat (backfill denda).
 * Menjamin denda keterlambatan tetap terbentuk meski aplikasi praktikan sempat offline/mati/dimodifikasi.
 */
export async function POST(req: Request) {
  try {
    const decoded = await verifyRequestUser(req);
    const body = (await req.json().catch(() => ({}))) as { sessionId?: unknown };
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    if (!sessionId) {
      throw new HttpError(400, 'session/invalid-id', 'Parameter sessionId wajib diisi.');
    }

    const result = await closeSessionAndEvaluateLateFeesServer({
      callerUid: decoded.uid,
      sessionId,
    });

    return jsonResponse({ ok: true, ...result });
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse({ ok: false, code: err.code, message: err.message }, err.status);
    }
    console.error('[api/sessions/close] Error:', err);
    const message = err instanceof Error ? err.message : 'Gagal menutup sesi dan mengevaluasi denda.';
    return jsonResponse({ ok: false, code: 'server/internal', message }, 500);
  }
}
