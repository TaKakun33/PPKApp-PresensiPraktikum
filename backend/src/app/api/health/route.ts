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
    timestamp: new Date().toISOString(),
  });
}
