// FILE MILIK ZHAFRAN (feat/midtrans-payment) — SRS-45 & SRS-46.
// Helper murni format nominal, metode pembayaran Midtrans, dan pemetaan status tagihan/transaksi.
// Tidak mengimpor modul React Native / Firebase agar dapat diuji langsung di Node.

/** Batas waktu penyelesaian setiap transaksi pembayaran denda (menit). */
export const PAYMENT_EXPIRY_MINUTES = 10;

export type PaymentTransactionStatus = 'pending' | 'success' | 'failed';
export type InvoiceRawStatus = 'unpaid' | 'pending' | 'paid' | 'waived';
export type DisplayInvoiceStatus = 'unpaid' | 'pending' | 'success' | 'failed' | 'waived';
export type PaymentDayStatus = 'same_day' | 'before_day' | 'after_day' | 'unknown';

/** Tanggal hari ini (YYYY-MM-DD) menurut zona waktu WIB (UTC+7), konsisten dengan server. */
export function hariIniWib(nowMs = Date.now()): string {
  return new Date(nowMs + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * Mengecek apakah hari ini (WIB) masih sama dengan tanggal sesi praktikum (`tanggalSesi`).
 * Pembayaran boleh dilakukan di luar jam praktikum selama masih di hari yang sama (maks. 23:59 WIB).
 */
export function statusHariPembayaran(
  tanggalSesi?: string | null,
  nowMs = Date.now(),
): PaymentDayStatus {
  const clean = (tanggalSesi ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return 'unknown';
  const today = hariIniWib(nowMs);
  if (today < clean) return 'before_day';
  if (today > clean) return 'after_day';
  return 'same_day';
}

/** True jika tagihan masih berada di hari yang sama dengan praktikum (boleh dibayar hari ini). */
export function isPaymentAllowedToday(
  tanggalSesi?: string | null,
  nowMs = Date.now(),
): boolean {
  const status = statusHariPembayaran(tanggalSesi, nowMs);
  return status === 'same_day' || status === 'unknown';
}

export function formatRupiah(nominal: number): string {
  const bulat = Math.max(0, Math.round(Number(nominal) || 0));
  return `Rp ${bulat.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

const METODE_MAP: Record<string, string> = {
  qris: 'QRIS',
  gopay: 'GoPay',
  shopeepay: 'ShopeePay',
  bank_transfer: 'Virtual Account Bank',
  echannel: 'Mandiri Bill Payment',
  permata: 'Permata Virtual Account',
  bca_va: 'BCA Virtual Account',
  bni_va: 'BNI Virtual Account',
  bri_va: 'BRI Virtual Account',
  cimb_va: 'CIMB Virtual Account',
  credit_card: 'Kartu Kredit / Debit',
  cstore: 'Gerai Retail (Indomaret / Alfamart)',
  akulaku: 'Akulaku PayLater',
  kredivo: 'Kredivo',
};

export function formatMetodePembayaran(paymentType?: string | null): string {
  const clean = (paymentType ?? '').trim().toLowerCase();
  if (!clean) return 'Midtrans Snap';
  if (METODE_MAP[clean]) return METODE_MAP[clean];
  return clean
    .split('_')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function labelStatusTransaksi(status: PaymentTransactionStatus): string {
  switch (status) {
    case 'success':
      return 'Success';
    case 'pending':
      return 'Pending';
    case 'failed':
      return 'Failed';
  }
}

export function keteranganStatusTransaksi(status: PaymentTransactionStatus): string {
  switch (status) {
    case 'success':
      return 'Pembayaran berhasil diverifikasi';
    case 'pending':
      return 'Menunggu penyelesaian pembayaran';
    case 'failed':
      return 'Gagal / kedaluwarsa — dapat dibayar ulang';
  }
}

/** Mengecek apakah transaksi `pending` sudah melewati `expiresAtMs`. */
export function isPendingPaymentExpired(
  paymentStatus?: PaymentTransactionStatus | null,
  expiresAtMs?: number | null,
  nowMs = Date.now(),
): boolean {
  if (paymentStatus !== 'pending') return false;
  if (typeof expiresAtMs !== 'number' || !Number.isFinite(expiresAtMs) || expiresAtMs <= 0) {
    return false;
  }
  return nowMs >= expiresAtMs;
}

/**
 * Mengembalikan status efektif transaksi untuk ditampilkan di UI.
 * Transaksi `pending` yang telah melewati batas waktu (`expiresAtMs`) langsung dianggap `'failed'`
 * agar praktikan dapat segera melakukan pembayaran ulang tanpa terjebak di halaman Snap kedaluwarsa.
 */
export function resolveEffectivePaymentStatus(
  paymentStatus: PaymentTransactionStatus,
  expiresAtMs?: number | null,
  nowMs = Date.now(),
): PaymentTransactionStatus {
  if (isPendingPaymentExpired(paymentStatus, expiresAtMs, nowMs)) {
    return 'failed';
  }
  return paymentStatus;
}

/** Format sisa waktu batas pembayaran secara ringkas (mis. `8 menit lagi`, `< 1 menit lagi`, `Kedaluwarsa`). */
export function formatSisaWaktuPembayaran(
  expiresAtMs?: number | null,
  nowMs = Date.now(),
): string | null {
  if (typeof expiresAtMs !== 'number' || !Number.isFinite(expiresAtMs) || expiresAtMs <= 0) {
    return null;
  }
  const diffMs = expiresAtMs - nowMs;
  if (diffMs <= 0) return 'Kedaluwarsa';
  if (diffMs < 60_000) return '< 1 menit lagi';
  const menit = Math.ceil(diffMs / 60_000);
  return `${menit} menit lagi`;
}

/**
 * Gabungkan status dokumen `lateFees` (milik Damar) dengan percobaan transaksi terakhir di `payments`
 * agar UI Tagihan tetap menampilkan status `pending` / `success` / `failed` sesuai Pertemuan 9.
 * Jika transaksi `pending` sudah melewati `expiresAtMs`, status langsung tampil sebagai `failed`
 * sehingga tombol "Bayar Ulang" langsung tersedia.
 */
export function resolveInvoiceDisplayStatus(
  invoiceStatus: InvoiceRawStatus,
  latestPaymentStatus?: PaymentTransactionStatus | null,
  latestPaymentExpiresAtMs?: number | null,
  nowMs = Date.now(),
): DisplayInvoiceStatus {
  if (invoiceStatus === 'paid') return 'success';
  if (invoiceStatus === 'waived') return 'waived';
  if (invoiceStatus === 'pending') {
    if (
      latestPaymentStatus === 'failed' ||
      isPendingPaymentExpired(latestPaymentStatus, latestPaymentExpiresAtMs, nowMs)
    ) {
      return 'failed';
    }
    return 'pending';
  }
  if (latestPaymentStatus === 'failed') return 'failed';
  return 'unpaid';
}
