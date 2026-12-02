// FILE MILIK ZHAFRAN (feat/midtrans-payment) — SRS-45 & SRS-46.
// Helper murni format nominal, metode pembayaran Midtrans, dan pemetaan status tagihan/transaksi.
// Tidak mengimpor modul React Native / Firebase agar dapat diuji langsung di Node.

export type PaymentTransactionStatus = 'pending' | 'success' | 'failed';
export type InvoiceRawStatus = 'unpaid' | 'pending' | 'paid' | 'waived';
export type DisplayInvoiceStatus = 'unpaid' | 'pending' | 'success' | 'failed' | 'waived';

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

/**
 * Gabungkan status dokumen `lateFees` (milik Damar) dengan percobaan transaksi terakhir di `payments`
 * agar UI Tagihan tetap menampilkan status `pending` / `success` / `failed` sesuai Pertemuan 9.
 */
export function resolveInvoiceDisplayStatus(
  invoiceStatus: InvoiceRawStatus,
  latestPaymentStatus?: PaymentTransactionStatus | null,
): DisplayInvoiceStatus {
  if (invoiceStatus === 'paid') return 'success';
  if (invoiceStatus === 'waived') return 'waived';
  if (invoiceStatus === 'pending') return 'pending';
  if (latestPaymentStatus === 'failed') return 'failed';
  return 'unpaid';
}
