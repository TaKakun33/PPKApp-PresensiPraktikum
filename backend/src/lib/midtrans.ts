import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Batas waktu pembayaran Midtrans Snap (dalam menit). */
export const DEFAULT_PAYMENT_EXPIRY_MINUTES = 10;

/** Status standar transaksi pembayaran di koleksi `payments`. */
export type PaymentTransactionStatus = 'pending' | 'success' | 'failed';
/** Status tagihan denda di koleksi `lateFees`. */
export type LateFeeInvoiceStatus = 'unpaid' | 'pending' | 'paid' | 'waived';

/** Bentuk payload JSON yang dikirim Midtrans ke endpoint webhook. */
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

/** Bentuk respons JSON dari Midtrans Status API (`GET /v2/{orderId}/status`). */
export type MidtransStatusResponse = {
  status_code: string;
  order_id: string;
  gross_amount: string;
  transaction_status: string;
  fraud_status?: string;
  payment_type?: string;
  transaction_time?: string;
  settlement_time?: string;
  expiry_time?: string;
};

/**
 * Mengecek apakah backend berjalan pada mode Midtrans Production.
 * Jika env `MIDTRANS_IS_PRODUCTION` tidak bernilai `'true'`, otomatis memakai mode Sandbox.
 */
export function isMidtransProduction(): boolean {
  return process.env.MIDTRANS_IS_PRODUCTION === 'true';
}

/**
 * Mengambil `MIDTRANS_SERVER_KEY` dari environment variable server.
 * Melempar error jika key belum diatur agar transaksi tidak diproses tanpa autentikasi.
 */
export function getMidtransServerKey(): string {
  const key = process.env.MIDTRANS_SERVER_KEY?.trim() ?? '';
  if (!key) {
    throw new Error('MIDTRANS_SERVER_KEY belum diatur pada environment variable server.');
  }
  return key;
}

/**
 * Mengembalikan URL Midtrans Snap API untuk membuat transaksi baru (Sandbox atau Production).
 */
export function getSnapApiUrl(production = isMidtransProduction()): string {
  return production
    ? 'https://app.midtrans.com/snap/v1/transactions'
    : 'https://app.sandbox.midtrans.com/snap/v1/transactions';
}

/**
 * Mengembalikan URL Midtrans Status API (`GET /v2/{orderId}/status`) untuk mengecek status order tertentu.
 */
export function getStatusApiUrl(orderId: string, production = isMidtransProduction()): string {
  const base = production ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com';
  return `${base}/v2/${encodeURIComponent(orderId)}/status`;
}

/**
 * Membentuk header `Authorization: Basic ...` untuk request ke API Midtrans
 * dengan format Base64 dari `"<ServerKey>:"` (tanpa password).
 */
export function buildMidtransAuthHeader(serverKey: string): string {
  return `Basic ${Buffer.from(`${serverKey}:`).toString('base64')}`;
}

/**
 * Menghitung hash SHA-512 sesuai rumus resmi Midtrans HTTP Notification:
 * `signature_key = SHA512(order_id + status_code + gross_amount + ServerKey)`.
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

/**
 * Memverifikasi keaslian payload webhook dari Midtrans dengan membandingkan
 * `signature_key` kiriman terhadap hash SHA-512 yang dihitung server memakai `timingSafeEqual`.
 * Mengembalikan `false` jika ada field wajib yang kosong atau signature tidak cocok.
 */
export function verifyMidtransSignature(
  payload: MidtransNotificationPayload,
  serverKey: string,
): boolean {
  const orderId = payload.order_id?.trim();
  const statusCode = payload.status_code?.trim();
  const grossAmount = payload.gross_amount?.trim();
  const receivedSig = payload.signature_key?.trim().toLowerCase();

  // Tolak langsung jika ada field wajib yang kosong.
  if (!orderId || !statusCode || !grossAmount || !receivedSig || !serverKey) {
    return false;
  }

  // Hitung ulang signature yang seharusnya dengan ServerKey milik server.
  const expectedSig = computeMidtransSignature({
    orderId,
    statusCode,
    grossAmount,
    serverKey,
  }).toLowerCase();

  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  const receivedBuf = Buffer.from(receivedSig, 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;

  // Bandingkan secara constant-time untuk mencegah kebocoran informasi lewat waktu eksekusi.
  return timingSafeEqual(expectedBuf, receivedBuf);
}

/**
 * Memetakan status transaksi mentah dari Midtrans (`transaction_status` & `fraud_status`)
 * menjadi 3 status standar aplikasi: `'pending'`, `'success'`, atau `'failed'`.
 */
export function mapMidtransStatus(
  transactionStatus?: string,
  fraudStatus?: string,
): PaymentTransactionStatus {
  const trx = (transactionStatus ?? '').trim().toLowerCase();
  const fraud = (fraudStatus ?? '').trim().toLowerCase();

  // Pembayaran kartu kredit menggunakan 'capture' + pemeriksaan fraud_status.
  if (trx === 'capture') {
    if (fraud === 'accept' || fraud === '') return 'success';
    if (fraud === 'challenge') return 'pending';
    return 'failed';
  }

  // Pembayaran non-kartu (VA, QRIS, e-wallet) selesai saat status 'settlement'.
  if (trx === 'settlement') return 'success';
  if (trx === 'pending' || trx === 'authorize') return 'pending';

  // deny, cancel, expire, failure, refund, partial_refund, chargeback
  return 'failed';
}

/**
 * Menerjemahkan status transaksi pembayaran menjadi status dokumen tagihan `lateFees`:
 * - `'success'` -> `'paid'` (terbaca Lunas di Dashboard Aslab & Rekap Asprak)
 * - `'pending'` -> `'pending'`
 * - `'failed'`  -> `'unpaid'` (praktikan dapat membuat transaksi pembayaran ulang)
 */
export function mapInvoiceStatusFromPayment(
  paymentStatus: PaymentTransactionStatus,
): Exclude<LateFeeInvoiceStatus, 'waived'> {
  if (paymentStatus === 'success') return 'paid';
  if (paymentStatus === 'pending') return 'pending';
  return 'unpaid';
}

/**
 * Menghasilkan `order_id` unik dengan format `PPK-<timestampBase36>-<randomHex>`
 * dan panjang maksimal 50 karakter sesuai batas Midtrans Snap.
 */
export function generatePaymentOrderId(prefix = 'PPK'): string {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = randomBytes(5).toString('hex').toUpperCase();
  return `${prefix}-${ts}-${rand}`.slice(0, 50);
}

/** Tanggal hari ini (YYYY-MM-DD) menurut zona waktu WIB (UTC+7). */
export function hariIniWibPayment(nowMs = Date.now()): string {
  return new Date(nowMs + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

/** Epoch ms untuk akhir hari praktikum (`YYYY-MM-DD 23:59:59.999 WIB`), atau `null` bila format tidak valid. */
export function akhirHariWibMs(tanggalSesi?: string | null): number | null {
  const clean = (tanggalSesi ?? '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!match) return null;
  const [, y, m, d] = match.map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  return Date.UTC(y, m - 1, d, 23 - 7, 59, 59, 999);
}

export type PaymentSameDayWindow = {
  allowed: boolean;
  reason: 'ok' | 'before_day' | 'after_day';
  todayWib: string;
  sessionDate: string | null;
  endOfDayMs: number | null;
  remainingDayMinutes: number | null;
};

/**
 * Validasi aturan pembayaran denda:
 * - Boleh dibayar di luar jam praktikum,
 * - Namun HARUS dilakukan pada hari yang sama dengan tanggal praktikum (`tanggalSesi`, zona waktu WIB, maks. 23:59 WIB).
 */
export function checkPaymentSameDayWindow(
  tanggalSesi?: string | null,
  nowMs = Date.now(),
): PaymentSameDayWindow {
  const todayWib = hariIniWibPayment(nowMs);
  const clean = (tanggalSesi ?? '').trim();
  const endOfDayMs = akhirHariWibMs(clean);
  if (!endOfDayMs) {
    return {
      allowed: true,
      reason: 'ok',
      todayWib,
      sessionDate: null,
      endOfDayMs: null,
      remainingDayMinutes: null,
    };
  }

  if (todayWib < clean) {
    return {
      allowed: false,
      reason: 'before_day',
      todayWib,
      sessionDate: clean,
      endOfDayMs,
      remainingDayMinutes: null,
    };
  }

  if (todayWib > clean) {
    return {
      allowed: false,
      reason: 'after_day',
      todayWib,
      sessionDate: clean,
      endOfDayMs,
      remainingDayMinutes: 0,
    };
  }

  const remainingMs = Math.max(0, endOfDayMs - nowMs);
  return {
    allowed: true,
    reason: 'ok',
    todayWib,
    sessionDate: clean,
    endOfDayMs,
    remainingDayMinutes: Math.max(1, Math.ceil(remainingMs / 60_000)),
  };
}

/**
 * Hitung durasi transaksi Snap efektif (maksimal 10 menit, dan tidak melewati akhir hari praktikum 23:59 WIB).
 */
export function resolveEffectiveSnapDurationMinutes(
  tanggalSesi?: string | null,
  nowMs = Date.now(),
  defaultMinutes = DEFAULT_PAYMENT_EXPIRY_MINUTES,
): number {
  const window = checkPaymentSameDayWindow(tanggalSesi, nowMs);
  if (window.remainingDayMinutes === null) return defaultMinutes;
  return Math.max(1, Math.min(defaultMinutes, window.remainingDayMinutes));
}

/**
 * Mem-parse format waktu Midtrans (`"YYYY-MM-DD HH:mm:ss"` WIB atau ISO string) menjadi epoch ms.
 * Mengembalikan `null` jika kosong atau tidak valid.
 */
export function parseMidtransWibTime(value?: string | null): number | null {
  const clean = (value ?? '').trim();
  if (!clean) return null;
  const normalized = clean.includes('T') ? clean : `${clean.replace(' ', 'T')}+07:00`;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Mengecek apakah batas waktu transaksi (`expiresAtMs`) sudah terlewati (dengan optional buffer).
 */
export function isPaymentExpiredAt(
  expiresAtMs: number | null | undefined,
  nowMs = Date.now(),
  bufferMs = 0,
): boolean {
  if (typeof expiresAtMs !== 'number' || !Number.isFinite(expiresAtMs) || expiresAtMs <= 0) {
    return false;
  }
  return nowMs + bufferMs >= expiresAtMs;
}

/**
 * Membentuk konfigurasi `expiry` (masa berlaku kanal pembayaran) & `page_expiry`
 * (masa berlaku halaman/token Snap, minimal 5 menit sesuai aturan Midtrans).
 */
export function buildSnapExpiryPayload(durationMinutes = DEFAULT_PAYMENT_EXPIRY_MINUTES): {
  expiry: { unit: 'minutes'; duration: number };
  page_expiry: { unit: 'minutes'; duration: number };
} {
  const safeDuration =
    typeof durationMinutes === 'number' && Number.isFinite(durationMinutes) && durationMinutes >= 1
      ? Math.round(durationMinutes)
      : DEFAULT_PAYMENT_EXPIRY_MINUTES;
  return {
    expiry: {
      unit: 'minutes',
      duration: safeDuration,
    },
    page_expiry: {
      unit: 'minutes',
      duration: Math.max(5, safeDuration),
    },
  };
}

/** Mengecek apakah error dari `fetchMidtransStatus` menandakan transaksi belum/tidak ada (404). */
export function isMidtransNotFoundError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /\b404\b/.test(msg);
}

/** Mengecek apakah payload Midtrans Status API menyatakan transaksi belum terdaftar (status_code 404). */
export function isMidtransNotFoundResponse(status?: MidtransStatusResponse | null): boolean {
  return !status || status.status_code === '404' || !status.transaction_status;
}

/**
 * Membuat transaksi pembayaran baru ke Midtrans Snap API (`POST /snap/v1/transactions`).
 * Mengirim detail order, item denda, data praktikan, batas waktu (`durationMinutes`, default 10 menit),
 * serta deep link callback selesai, lalu mengembalikan `{ token, redirectUrl }`.
 */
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
  const duration = params.durationMinutes ?? DEFAULT_PAYMENT_EXPIRY_MINUTES;
  // Deep link tujuan setelah praktikan selesai bertransaksi di halaman Midtrans Snap.
  const finishUrl =
    process.env.APP_FINISH_REDIRECT_URL?.trim() || 'ppkapppresensipraktikum://pembayaran-selesai';

  // Kirim detail transaksi, item denda, data praktikan, dan masa kedaluwarsa ke Snap API.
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
      ...buildSnapExpiryPayload(duration),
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

/**
 * Ambil status transaksi terbaru langsung dari Midtrans Status API (`GET /v2/{orderId}/status`).
 * Dipakai oleh endpoint `/api/payments/webhook` dan `/api/payments/sync` sebagai sumber kebenaran status.
 */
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
