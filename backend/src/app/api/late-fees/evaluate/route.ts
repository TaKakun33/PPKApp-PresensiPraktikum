import { jsonResponse, optionsResponse } from '../../../../lib/cors';
import { HttpError, verifyRequestUser } from '../../../../lib/firebaseAdmin';
import { evaluateAndCreateLateFeeServer } from '../../../../lib/lateFees';

export const runtime = 'nodejs';

export async function OPTIONS() {
  return optionsResponse();
}

/**
 * Evaluasi keterlambatan presensi & bentuk invoice denda secara tepercaya di server (Admin SDK).
 * Menggantikan pembuatan dokumen `lateFees` langsung dari klien agar nominal dan kepemilikan tidak bisa dipalsukan.
 */
export async function POST(req: Request) {
  try {
    const decoded = await verifyRequestUser(req);
    const body = (await req.json().catch(() => ({}))) as {
      sessionId?: unknown;
      userId?: unknown;
    };

    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    const userId = typeof body.userId === 'string' ? body.userId.trim() : decoded.uid;

    if (!sessionId || !userId) {
      throw new HttpError(400, 'late-fee/invalid-params', 'Parameter sessionId dan userId wajib diisi.');
    }

    const result = await evaluateAndCreateLateFeeServer({
      callerUid: decoded.uid,
      sessionId,
      userId,
    });

    return jsonResponse({ ok: true, ...result });
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse({ ok: false, code: err.code, message: err.message }, err.status);
    }
    console.error('[api/late-fees/evaluate] Error:', err);
    const message = err instanceof Error ? err.message : 'Gagal mengevaluasi denda keterlambatan.';
    return jsonResponse({ ok: false, code: 'server/internal', message }, 500);
  }
}
