import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export type PaymentTransactionStatus = 'pending' | 'success' | 'failed';
export type LateFeeInvoiceStatus = 'unpaid' | 'pending' | 'paid' | 'waived';

export type MidtransNotificationPayload = {
  order_id?: string;
  status_code?: string;
  gross_amount?: string;
  signature_key?: string;
  transaction_status?: string;
  fraud_status?: string;
  payment_type?: string;
  transaction_time?: string;
};

export type MidtransStatusResponse = {
  status_code: string;
  order_id: string;
  gross_amount: string;
  transaction_status: string;
  fraud_status?: string;
  payment_type?: string;
  transaction_time?: string;
  settlement_time?: string;
};

export function isMidtransProduction(): boolean {
  return process.env.MIDTRANS_IS_PRODUCTION === 'true';
}

export function getMidtransServerKey(): string {
  const key = process.env.MIDTRANS_SERVER_KEY?.trim() ?? '';
  if (!key) {
    throw new Error('MIDTRANS_SERVER_KEY belum diatur pada environment variable server.');
  }
  return key;
}

export function getSnapApiUrl(production = isMidtransProduction()): string {
  return production
    ? 'https://app.midtrans.com/snap/v1/transactions'
    : 'https://app.sandbox.midtrans.com/snap/v1/transactions';
}

export function getStatusApiUrl(orderId: string, production = isMidtransProduction()): string {
  const base = production ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com';
  return `${base}/v2/${encodeURIComponent(orderId)}/status`;
}

export function buildMidtransAuthHeader(serverKey: string): string {
  return `Basic ${Buffer.from(`${serverKey}:`).toString('base64')}`;
}

/**
 * Rumus resmi Midtrans HTTP Notification:
 * signature_key = SHA512(order_id + status_code + gross_amount + ServerKey)
 */
export function computeMidtransSignature(params: {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  serverKey: string;
}): string {
  return createHash('sha512')
    .update(`${params.orderId}${params.statusCode}${params.grossAmount}${params.serverKey}`)
    .digest('hex');
}

export function verifyMidtransSignature(
  payload: MidtransNotificationPayload,
  serverKey: string,
): boolean {
  const orderId = payload.order_id?.trim();
  const statusCode = payload.status_code?.trim();
  const grossAmount = payload.gross_amount?.trim();
  const receivedSig = payload.signature_key?.trim().toLowerCase();

  if (!orderId || !statusCode || !grossAmount || !receivedSig || !serverKey) {
    return false;
  }

  const expectedSig = computeMidtransSignature({
    orderId,
    statusCode,
    grossAmount,
    serverKey,
  }).toLowerCase();

  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  const receivedBuf = Buffer.from(receivedSig, 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;

  return timingSafeEqual(expectedBuf, receivedBuf);
}

/**
 * Pemetaan status transaksi Midtrans -> status standar aplikasi ('pending' | 'success' | 'failed')
 * sesuai ketentuan Pertemuan 9 (Bagian 5).
 */
export function mapMidtransStatus(
  transactionStatus?: string,
  fraudStatus?: string,
): PaymentTransactionStatus {
  const trx = (transactionStatus ?? '').trim().toLowerCase();
  const fraud = (fraudStatus ?? '').trim().toLowerCase();

  if (trx === 'capture') {
    if (fraud === 'accept' || fraud === '') return 'success';
    if (fraud === 'challenge') return 'pending';
    return 'failed';
  }

  if (trx === 'settlement') return 'success';
  if (trx === 'pending' || trx === 'authorize') return 'pending';

  // deny, cancel, expire, failure, refund, partial_refund, chargeback
  return 'failed';
}

/**
 * Pemetaan status pembayaran ke status dokumen `lateFees` milik Damar (SRS-44):
 * - 'success' -> 'paid' (langsung terbaca Lunas di Dashboard Aslab & Rekap Asprak)
 * - 'pending' -> 'pending'
 * - 'failed'  -> 'unpaid' (agar praktikan dapat membuat transaksi pembayaran ulang)
 */
export function mapInvoiceStatusFromPayment(
  paymentStatus: PaymentTransactionStatus,
): Exclude<LateFeeInvoiceStatus, 'waived'> {
  if (paymentStatus === 'success') return 'paid';
  if (paymentStatus === 'pending') return 'pending';
  return 'unpaid';
}

/** Buat order_id unik <= 50 karakter sesuai batas Midtrans Snap. */
export function generatePaymentOrderId(prefix = 'PPK'): string {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = randomBytes(5).toString('hex').toUpperCase();
  return `${prefix}-${ts}-${rand}`.slice(0, 50);
}

export async function createSnapTransaction(params: {
  orderId: string;
  invoiceId: string;
  amount: number;
  itemName: string;
  customerName: string;
  customerEmail: string;
  durationMinutes?: number;
}): Promise<{ token: string; redirectUrl: string }> {
  const serverKey = getMidtransServerKey();
  const duration = params.durationMinutes ?? 60;
  const finishUrl =
    process.env.APP_FINISH_REDIRECT_URL?.trim() || 'ppkapppresensipraktikum://pembayaran-selesai';

  const res = await fetch(getSnapApiUrl(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: buildMidtransAuthHeader(serverKey),
    },
    body: JSON.stringify({
      transaction_details: {
        order_id: params.orderId,
        gross_amount: Math.round(params.amount),
      },
      item_details: [
        {
          id: params.invoiceId.slice(0, 50),
          price: Math.round(params.amount),
          quantity: 1,
          name: params.itemName.slice(0, 50) || 'Denda Keterlambatan Praktikum',
        },
      ],
      customer_details: {
        first_name: params.customerName.slice(0, 50) || 'Praktikan',
        ...(params.customerEmail ? { email: params.customerEmail } : {}),
      },
      expiry: {
        unit: 'minutes',
        duration,
      },
      callbacks: {
        finish: finishUrl,
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    console.error('[Midtrans] Snap create error:', res.status, errText);
    throw new Error('Gagal membuat transaksi pada Midtrans Sandbox.');
  }

  const data = (await res.json()) as { token?: string; redirect_url?: string };
  if (!data.token || !data.redirect_url) {
    throw new Error('Respons Midtrans Snap tidak lengkap.');
  }

  return { token: data.token, redirectUrl: data.redirect_url };
}

export async function fetchMidtransStatus(orderId: string): Promise<MidtransStatusResponse> {
  const serverKey = getMidtransServerKey();
  const res = await fetch(getStatusApiUrl(orderId), {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: buildMidtransAuthHeader(serverKey),
    },
    cache: 'no-store',
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    console.error('[Midtrans] Status check error:', res.status, errText);
    throw new Error(`Gagal memeriksa status transaksi di Midtrans (HTTP ${res.status}).`);
  }

  return (await res.json()) as MidtransStatusResponse;
}
