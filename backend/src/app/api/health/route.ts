import { jsonResponse, optionsResponse } from '../../../lib/cors';
import { isMidtransProduction } from '../../../lib/midtrans';

export const runtime = 'nodejs';

export async function OPTIONS() {
  return optionsResponse();
}

export async function GET() {
  return jsonResponse({
    ok: true,
    service: 'ppkapp-midtrans-backend',
    environment: isMidtransProduction() ? 'production' : 'sandbox',
    hasMidtransKey: Boolean(process.env.MIDTRANS_SERVER_KEY?.trim()),
    hasFirebaseCredentials: Boolean(
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() ||
        (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY),
    ),
    routes: [
      'GET /api/health',
      'POST /api/distribusi/kelas',
      'DELETE /api/distribusi/kelas',
      'POST /api/distribusi/import-praktikan',
      'POST /api/distribusi/assign-praktikan',
      'POST /api/distribusi/asprak',
      'POST /api/distribusi/pindah',
      'GET /api/distribusi/anggota',
      'DELETE /api/distribusi/anggota',
      'POST /api/sessions/close',
      'GET|POST /api/cron/close-sessions',
      'POST /api/late-fees/evaluate',
      'POST /api/late-fees/notify',
      'POST /api/late-fees/waive',
      'POST /api/payments/create',
      'POST /api/payments/webhook',
      'POST /api/payments/sync',
      'POST /api/notifications/send',
    ],
    timestamp: new Date().toISOString(),
  });
}
