import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  computeMidtransSignature,
  generatePaymentOrderId,
  mapInvoiceStatusFromPayment,
  mapMidtransStatus,
  verifyMidtransSignature,
} from '../backend/src/lib/midtrans.ts';
import {
  formatMetodePembayaran,
  formatRupiah,
  labelStatusTransaksi,
  resolveInvoiceDisplayStatus,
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
