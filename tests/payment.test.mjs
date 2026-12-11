import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  akhirHariWibMs,
  buildSnapExpiryPayload,
  checkPaymentSameDayWindow,
  computeMidtransSignature,
  DEFAULT_PAYMENT_EXPIRY_MINUTES,
  generatePaymentOrderId,
  isMidtransNotFoundError,
  isMidtransNotFoundResponse,
  isPaymentExpiredAt,
  mapInvoiceStatusFromPayment,
  mapMidtransStatus,
  parseMidtransWibTime,
  resolveEffectiveSnapDurationMinutes,
  verifyMidtransSignature,
} from '../backend/src/lib/midtrans.ts';
import {
  formatMetodePembayaran,
  formatRupiah,
  formatSisaWaktuPembayaran,
  isPaymentAllowedToday,
  isPendingPaymentExpired,
  labelStatusTransaksi,
  PAYMENT_EXPIRY_MINUTES,
  resolveEffectivePaymentStatus,
  resolveInvoiceDisplayStatus,
  statusHariPembayaran,
} from '../src/utils/paymentFormat.ts';

const DUMMY_KEY = 'SB-Mid-server-TestKeyOnly123456';

test('verifyMidtransSignature: menerima signature SHA512 yang valid', () => {
  const sig = computeMidtransSignature({
    orderId: 'PPK-ORDER-001',
    statusCode: '200',
    grossAmount: '5000.00',
    serverKey: DUMMY_KEY,
  });

  assert.equal(
    verifyMidtransSignature(
      {
        order_id: 'PPK-ORDER-001',
        status_code: '200',
        gross_amount: '5000.00',
        signature_key: sig,
      },
      DUMMY_KEY,
    ),
    true,
  );
});

test('verifyMidtransSignature: menolak signature palsu, nominal dimanipulasi, atau field kosong', () => {
  const validSig = computeMidtransSignature({
    orderId: 'PPK-ORDER-001',
    statusCode: '200',
    grossAmount: '5000.00',
    serverKey: DUMMY_KEY,
  });

  // Nominal dimanipulasi
  assert.equal(
    verifyMidtransSignature(
      {
        order_id: 'PPK-ORDER-001',
        status_code: '200',
        gross_amount: '1000.00',
        signature_key: validSig,
      },
      DUMMY_KEY,
    ),
    false,
  );

  // Kunci berbeda
  assert.equal(
    verifyMidtransSignature(
      {
        order_id: 'PPK-ORDER-001',
        status_code: '200',
        gross_amount: '5000.00',
        signature_key: validSig,
      },
      'SB-Mid-server-WrongKey',
    ),
    false,
  );

  // Signature acak / panjang berbeda
  assert.equal(
    verifyMidtransSignature(
      {
        order_id: 'PPK-ORDER-001',
        status_code: '200',
        gross_amount: '5000.00',
        signature_key: 'deadbeef',
      },
      DUMMY_KEY,
    ),
    false,
  );

  // Field wajib kosong
  assert.equal(verifyMidtransSignature({}, DUMMY_KEY), false);
});

test('mapMidtransStatus: memetakan status Midtrans ke pending / success / failed sesuai brief Pertemuan 9', () => {
  assert.equal(mapMidtransStatus('settlement'), 'success');
  assert.equal(mapMidtransStatus('capture', 'accept'), 'success');
  assert.equal(mapMidtransStatus('capture', 'challenge'), 'pending');
  assert.equal(mapMidtransStatus('capture', 'deny'), 'failed');
  assert.equal(mapMidtransStatus('pending'), 'pending');
  assert.equal(mapMidtransStatus('expire'), 'failed');
  assert.equal(mapMidtransStatus('cancel'), 'failed');
  assert.equal(mapMidtransStatus('deny'), 'failed');
  assert.equal(mapMidtransStatus('failure'), 'failed');
  assert.equal(mapMidtransStatus('refund'), 'failed');
});

test('mapInvoiceStatusFromPayment: selaras dengan kontrak lateFees Damar (paid / pending / unpaid)', () => {
  assert.equal(mapInvoiceStatusFromPayment('success'), 'paid');
  assert.equal(mapInvoiceStatusFromPayment('pending'), 'pending');
  assert.equal(mapInvoiceStatusFromPayment('failed'), 'unpaid');
});

test('generatePaymentOrderId: menghasilkan order_id unik <= 50 karakter', () => {
  const a = generatePaymentOrderId('PPK');
  const b = generatePaymentOrderId('PPK');
  assert.notEqual(a, b);
  assert.equal(a.startsWith('PPK-'), true);
  assert.equal(a.length <= 50, true);
});

test('formatRupiah & formatMetodePembayaran: menghasilkan teks ramah pengguna', () => {
  assert.equal(formatRupiah(5000), 'Rp 5.000');
  assert.equal(formatRupiah(125000), 'Rp 125.000');
  assert.equal(formatRupiah(0), 'Rp 0');
  assert.equal(formatMetodePembayaran('qris'), 'QRIS');
  assert.equal(formatMetodePembayaran('bank_transfer'), 'Virtual Account Bank');
  assert.equal(formatMetodePembayaran('bca_va'), 'BCA Virtual Account');
  assert.equal(formatMetodePembayaran(null), 'Midtrans Snap');
});

test('resolveInvoiceDisplayStatus & labelStatusTransaksi: menampilkan status konsisten di UI Tagihan', () => {
  assert.equal(resolveInvoiceDisplayStatus('paid', 'success'), 'success');
  assert.equal(resolveInvoiceDisplayStatus('waived', null), 'waived');
  assert.equal(resolveInvoiceDisplayStatus('pending', 'pending'), 'pending');
  assert.equal(resolveInvoiceDisplayStatus('unpaid', 'failed'), 'failed');
  assert.equal(resolveInvoiceDisplayStatus('unpaid', null), 'unpaid');

  assert.equal(labelStatusTransaksi('pending'), 'Pending');
  assert.equal(labelStatusTransaksi('success'), 'Success');
  assert.equal(labelStatusTransaksi('failed'), 'Failed');
});

test('konfigurasi batas waktu pembayaran denda adalah 10 menit (expiry & page_expiry)', () => {
  assert.equal(DEFAULT_PAYMENT_EXPIRY_MINUTES, 10);
  assert.equal(PAYMENT_EXPIRY_MINUTES, 10);

  assert.deepEqual(buildSnapExpiryPayload(), {
    expiry: { unit: 'minutes', duration: 10 },
    page_expiry: { unit: 'minutes', duration: 10 },
  });

  // page_expiry mengikuti batas minimum Midtrans (5 menit) walau durasi lebih kecil
  assert.deepEqual(buildSnapExpiryPayload(3), {
    expiry: { unit: 'minutes', duration: 3 },
    page_expiry: { unit: 'minutes', duration: 5 },
  });
});

test('deteksi transaksi kedaluwarsa (server & client) agar bisa langsung bayar ulang', () => {
  const createdMs = Date.parse('2026-12-11T14:00:00+07:00');
  const expiresMs = createdMs + 10 * 60_000;

  // Parse format waktu WIB dari Midtrans Status API
  assert.equal(parseMidtransWibTime('2026-12-11 14:10:00'), expiresMs);
  assert.equal(parseMidtransWibTime(''), null);

  // Server expiry & reuse buffer 30 detik
  assert.equal(isPaymentExpiredAt(expiresMs, expiresMs - 60_000, 30_000), false);
  assert.equal(isPaymentExpiredAt(expiresMs, expiresMs - 20_000, 30_000), true);
  assert.equal(isPaymentExpiredAt(expiresMs, expiresMs, 0), true);
  assert.equal(isPaymentExpiredAt(0, expiresMs, 0), false);

  // Deteksi respons 404 Midtrans (Snap ditutup sebelum pilih metode bayar)
  assert.equal(isMidtransNotFoundError(new Error('Gagal memeriksa status transaksi di Midtrans (HTTP 404).')), true);
  assert.equal(isMidtransNotFoundError(new Error('HTTP 500')), false);
  assert.equal(isMidtransNotFoundResponse({ status_code: '404', order_id: 'X', gross_amount: '0', transaction_status: '' }), true);
  assert.equal(isMidtransNotFoundResponse({ status_code: '200', order_id: 'X', gross_amount: '5000', transaction_status: 'pending' }), false);

  // Client: transaksi pending yang melewati 10 menit otomatis tampil sebagai failed -> bisa Bayar Ulang
  assert.equal(isPendingPaymentExpired('pending', expiresMs, expiresMs - 1_000), false);
  assert.equal(isPendingPaymentExpired('pending', expiresMs, expiresMs), true);
  assert.equal(isPendingPaymentExpired('success', expiresMs, expiresMs + 60_000), false);

  assert.equal(resolveEffectivePaymentStatus('pending', expiresMs, expiresMs - 60_000), 'pending');
  assert.equal(resolveEffectivePaymentStatus('pending', expiresMs, expiresMs + 1_000), 'failed');
  assert.equal(resolveEffectivePaymentStatus('success', expiresMs, expiresMs + 60_000), 'success');

  assert.equal(resolveInvoiceDisplayStatus('pending', 'pending', expiresMs, expiresMs - 120_000), 'pending');
  assert.equal(resolveInvoiceDisplayStatus('pending', 'pending', expiresMs, expiresMs + 1_000), 'failed');
  assert.equal(resolveInvoiceDisplayStatus('pending', 'failed', expiresMs, expiresMs - 120_000), 'failed');
  assert.equal(resolveInvoiceDisplayStatus('paid', 'success', expiresMs, expiresMs + 60_000), 'success');

  assert.equal(formatSisaWaktuPembayaran(expiresMs, expiresMs - 5 * 60_000), '5 menit lagi');
  assert.equal(formatSisaWaktuPembayaran(expiresMs, expiresMs - 20_000), '< 1 menit lagi');
  assert.equal(formatSisaWaktuPembayaran(expiresMs, expiresMs + 1_000), 'Kedaluwarsa');
});

test('aturan hari bayar: boleh di luar jam praktikum selama di hari yang sama (WIB, maks. 23:59)', () => {
  const tanggalSesi = '2026-12-11';
  const malamHariSama = Date.parse('2026-12-11T21:30:00+07:00');
  const jelangTengahMalam = Date.parse('2026-12-11T23:55:00+07:00');
  const besokPagi = Date.parse('2026-12-12T00:00:01+07:00');
  const hariSebelumnya = Date.parse('2026-12-10T22:00:00+07:00');

  // Server: malam di hari praktikum (di luar jam praktikum) -> diizinkan, durasi 10 menit
  const okMalam = checkPaymentSameDayWindow(tanggalSesi, malamHariSama);
  assert.equal(okMalam.allowed, true);
  assert.equal(okMalam.reason, 'ok');
  assert.equal(okMalam.endOfDayMs, akhirHariWibMs(tanggalSesi));
  assert.equal(resolveEffectiveSnapDurationMinutes(tanggalSesi, malamHariSama), 10);

  // Server: 23:55 WIB di hari yang sama -> diizinkan, tetapi durasi Snap dipangkas agar tidak melewati 23:59 WIB
  const okJelang = checkPaymentSameDayWindow(tanggalSesi, jelangTengahMalam);
  assert.equal(okJelang.allowed, true);
  assert.equal(resolveEffectiveSnapDurationMinutes(tanggalSesi, jelangTengahMalam), 5);

  // Server: lewat 00:00 WIB besoknya -> ditolak ('after_day')
  const ditolakBesok = checkPaymentSameDayWindow(tanggalSesi, besokPagi);
  assert.equal(ditolakBesok.allowed, false);
  assert.equal(ditolakBesok.reason, 'after_day');

  // Server: sebelum hari praktikum -> ditolak ('before_day')
  const ditolakSebelum = checkPaymentSameDayWindow(tanggalSesi, hariSebelumnya);
  assert.equal(ditolakSebelum.allowed, false);
  assert.equal(ditolakSebelum.reason, 'before_day');

  // Client helpers konsisten dengan server (WIB)
  assert.equal(statusHariPembayaran(tanggalSesi, malamHariSama), 'same_day');
  assert.equal(isPaymentAllowedToday(tanggalSesi, malamHariSama), true);
  assert.equal(statusHariPembayaran(tanggalSesi, besokPagi), 'after_day');
  assert.equal(isPaymentAllowedToday(tanggalSesi, besokPagi), false);
  assert.equal(statusHariPembayaran(tanggalSesi, hariSebelumnya), 'before_day');
  assert.equal(isPaymentAllowedToday(tanggalSesi, hariSebelumnya), false);
});
