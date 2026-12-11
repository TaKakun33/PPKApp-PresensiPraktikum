import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  asistenIdsFromClassData,
  aslabBerwenangAtasMatkul,
  calculateLatenessServer,
  cariSlotBentrok,
  DEFAULT_ALPHA_FEE_AMOUNT,
  DEFAULT_GRACE_PERIOD_MINUTES,
  DEFAULT_LATE_FEE_AMOUNT,
  enrollmentDocId,
  extractLabCodesFromProfile,
  formatLateFeeInvoiceNumber,
  kodeKelasValid,
  normalisasiCakupanMatkulAslab,
  resolvePraktikumIdKelas,
  resolveTrustedLateFeeConfig,
  shouldCreateAlphaFeeServer,
  waktuWibServer,
} from '../backend/src/lib/p1Validation.ts';

test('P1-02 resolvePraktikumIdKelas: menolak dokumen legacy tanpa praktikumId dan ID tidak deterministik', () => {
  assert.equal(resolvePraktikumIdKelas('legacy-id-acak', {}), null);
  assert.equal(resolvePraktikumIdKelas('legacy-id-acak', { praktikum: 'Basis Data' }), null);
  assert.equal(resolvePraktikumIdKelas('basis-data_A', { praktikum: 'Sistem Operasi' }), null);
});

test('P1-02 resolvePraktikumIdKelas: membaca praktikumId valid dan fallback aman untuk dokumen legacy', () => {
  assert.equal(
    resolvePraktikumIdKelas('basis-data_A', { praktikumId: 'basis-data', praktikum: 'Basis Data' }),
    'basis-data',
  );
  assert.equal(resolvePraktikumIdKelas('basis-data_B', { praktikum: 'Basis Data' }), 'basis-data');
  assert.equal(resolvePraktikumIdKelas('ppk_C', {}), 'ppk');
  assert.notEqual(
    resolvePraktikumIdKelas('basis-data_A', {}),
    resolvePraktikumIdKelas('struktur-data_A', {}),
  );
});

test('P1-01 resolveTrustedLateFeeConfig: memprioritaskan labs.graceMenit dan menolak nominal tidak valid (0/1)', () => {
  const fromLab = resolveTrustedLateFeeConfig({
    labGraceMenit: 10,
    sessionGracePeriodMinutes: 20,
    settingsGracePeriodMinutes: 25,
    settingsAmount: 1,
  });
  assert.equal(fromLab.gracePeriodMinutes, 10);
  assert.equal(fromLab.amount, DEFAULT_LATE_FEE_AMOUNT);

  const fallback = resolveTrustedLateFeeConfig({
    labGraceMenit: null,
    settingsAmount: 0,
  });
  assert.equal(fallback.gracePeriodMinutes, DEFAULT_GRACE_PERIOD_MINUTES);
  assert.equal(fallback.amount, DEFAULT_LATE_FEE_AMOUNT);

  const customAmount = resolveTrustedLateFeeConfig({
    labGraceMenit: 5,
    settingsAmount: 10000,
    settingsAlphaAmount: 20000,
  });
  assert.equal(customAmount.gracePeriodMinutes, 5);
  assert.equal(customAmount.amount, 10000);
  assert.equal(customAmount.alphaAmount, 20000);
  assert.equal(fallback.alphaAmount, DEFAULT_ALPHA_FEE_AMOUNT);
  assert.equal(DEFAULT_ALPHA_FEE_AMOUNT, 15000);
});

test('denda alpha: nominal default Rp 15.000, bebas jika izin diterima, ditunda jika izin menunggu', () => {
  assert.equal(
    shouldCreateAlphaFeeServer({ sessionClosed: false, hasAttendance: false, leaveStatus: null }),
    'skip',
  );
  assert.equal(
    shouldCreateAlphaFeeServer({ sessionClosed: true, hasAttendance: true, leaveStatus: null }),
    'skip',
  );
  assert.equal(
    shouldCreateAlphaFeeServer({ sessionClosed: true, hasAttendance: false, leaveStatus: 'diterima' }),
    'exempt_excused',
  );
  assert.equal(
    shouldCreateAlphaFeeServer({ sessionClosed: true, hasAttendance: false, leaveStatus: 'menunggu' }),
    'pending_leave',
  );
  assert.equal(
    shouldCreateAlphaFeeServer({ sessionClosed: true, hasAttendance: false, leaveStatus: 'ditolak' }),
    'create',
  );
  assert.equal(
    shouldCreateAlphaFeeServer({ sessionClosed: true, hasAttendance: false, leaveStatus: null }),
    'create',
  );

  assert.equal(formatLateFeeInvoiceNumber('sesi123', 'user456', 'late_attendance').startsWith('INV-LF-'), true);
  assert.equal(formatLateFeeInvoiceNumber('sesi123', 'user456', 'absent_alpha').startsWith('INV-AF-'), true);
});

test('P1-01 calculateLatenessServer: tepat pada batas grace tidak terlambat, lewat 1 ms terlambat', () => {
  const start = waktuWibServer('2026-12-03', '08:00');
  const tepatBatas = calculateLatenessServer({
    tanggal: '2026-12-03',
    waktuMulai: '08:00',
    attendedAtMs: start + 10 * 60_000,
    gracePeriodMinutes: 10,
  });
  assert.equal(tepatBatas.valid, true);
  assert.equal(tepatBatas.isLate, false);

  const lewatBatas = calculateLatenessServer({
    tanggal: '2026-12-03',
    waktuMulai: '08:00',
    attendedAtMs: start + 10 * 60_000 + 1,
    gracePeriodMinutes: 10,
  });
  assert.equal(lewatBatas.valid, true);
  assert.equal(lewatBatas.isLate, true);
  assert.equal(lewatBatas.minutesPastGrace, 1);
});

test('SRS-44 calculateLatenessServer: timer denda dimulai saat sesi dibuka (openedAt), bukan jadwal', () => {
  const jadwal = waktuWibServer('2026-12-03', '08:00');
  const dibuka = jadwal + 20 * 60_000; // asisten baru membuka sesi 08:20

  // Presensi 08:25 (5 menit setelah dibuka, grace 10) -> tidak terlambat walau sudah lewat 25 menit dari jadwal.
  const tepatWaktu = calculateLatenessServer({
    tanggal: '2026-12-03',
    waktuMulai: '08:00',
    attendedAtMs: dibuka + 5 * 60_000,
    gracePeriodMinutes: 10,
    openedAtMs: dibuka,
  });
  assert.equal(tepatWaktu.valid, true);
  assert.equal(tepatWaktu.isLate, false);
  assert.equal(tepatWaktu.sessionStartMs, dibuka);

  // Presensi 08:31 (11 menit setelah dibuka) -> terlambat 11 menit, lewat grace 1 menit.
  const telat = calculateLatenessServer({
    tanggal: '2026-12-03',
    waktuMulai: '08:00',
    attendedAtMs: dibuka + 11 * 60_000,
    gracePeriodMinutes: 10,
    openedAtMs: dibuka,
  });
  assert.equal(telat.isLate, true);
  assert.equal(telat.lateMinutes, 11);
  assert.equal(telat.minutesPastGrace, 1);

  // Tanpa openedAt (data lama) -> kembali ke jam jadwal.
  const tanpaOpenedAt = calculateLatenessServer({
    tanggal: '2026-12-03',
    waktuMulai: '08:00',
    attendedAtMs: dibuka + 5 * 60_000,
    gracePeriodMinutes: 10,
  });
  assert.equal(tanpaOpenedAt.isLate, true);
  assert.equal(tanpaOpenedAt.sessionStartMs, jadwal);
});

test('asistenIdsFromClassData: mendukung fallback field legacy asistenId', () => {
  assert.deepEqual(asistenIdsFromClassData({ asistenIds: ['u1', 'u2'], asistenId: 'u1' }), ['u1', 'u2']);
  assert.deepEqual(asistenIdsFromClassData({ asistenId: 'u-legacy' }), ['u-legacy']);
  assert.deepEqual(asistenIdsFromClassData({ asistenIds: [], asistenId: 'u-legacy' }), ['u-legacy']);
  assert.deepEqual(asistenIdsFromClassData({}), []);
});

test('Kode kelas fleksibel: mendukung roster A1–F2 dan format lama A–E, menolak format tidak valid', () => {
  for (const valid of ['A', 'E', 'F', 'A1', 'A2', 'B1', 'F2', 'f2', ' c1 ']) {
    assert.equal(kodeKelasValid(valid), true, `Seharusnya valid: ${valid}`);
  }
  for (const invalid of ['', '1A', 'A12', 'AA', 'A-1', '12']) {
    assert.equal(kodeKelasValid(invalid), false, `Seharusnya ditolak: ${invalid}`);
  }
  assert.equal(resolvePraktikumIdKelas('basis-data_F2', {}), 'basis-data');
  assert.equal(resolvePraktikumIdKelas('dasar-pemrograman_A1', { praktikum: 'Dasar Pemrograman' }), 'dasar-pemrograman');
});

test('Cakupan Aslab per mata kuliah: menolak jika kosong atau di luar matkul tanggung jawab', () => {
  const scope = normalisasiCakupanMatkulAslab(['Basis Data', 'struktur-data', '']);
  assert.deepEqual(scope, ['basis-data', 'struktur-data']);
  assert.equal(aslabBerwenangAtasMatkul(scope, 'basis-data'), true);
  assert.equal(aslabBerwenangAtasMatkul(scope, 'sistem-operasi'), false);
  assert.equal(aslabBerwenangAtasMatkul([], 'basis-data'), false);
  assert.equal(aslabBerwenangAtasMatkul(['*'], 'sistem-operasi'), true);
});

test('Aturan 1 kelas per matkul: enrollmentDocId deterministik per praktikum dan user', () => {
  assert.equal(enrollmentDocId('basis-data', 'uid-123'), 'basis-data_uid-123');
  assert.notEqual(
    enrollmentDocId('basis-data', 'uid-123'),
    enrollmentDocId('struktur-data', 'uid-123'),
  );
});

test('Cek bentrok jadwal Asprak/Praktikan: mendeteksi slot sama mendatang dan mengabaikan sesi lampau', () => {
  const target = [
    { kelasId: 'basis-data_A1', tanggal: '2026-12-01', slot: 1 }, // lampau
    { kelasId: 'basis-data_A1', tanggal: '2026-12-05', slot: 2 }, // mendatang
  ];
  const lainBentrok = [
    { kelasId: 'struktur-data_B1', tanggal: '2026-12-05', slot: 2 },
  ];
  const lainAman = [
    { kelasId: 'struktur-data_B1', tanggal: '2026-12-01', slot: 1 }, // lampau sama -> diabaikan
    { kelasId: 'struktur-data_B1', tanggal: '2026-12-05', slot: 3 }, // beda slot
  ];
  assert.deepEqual(
    cariSlotBentrok(target, lainBentrok, '2026-12-03'),
    { kelasId: 'struktur-data_B1', tanggal: '2026-12-05', slot: 2 },
  );
  assert.equal(cariSlotBentrok(target, lainAman, '2026-12-03'), null);
});

test('extractLabCodesFromProfile: membaca labCodes dan menormalisasi ke huruf besar unik', () => {
  assert.deepEqual(
    extractLabCodesFromProfile({
      labCodes: ['AP', 'b', 'C', 'ap'],
      labKode: 'lab1',
    }),
    ['AP', 'B', 'C', 'LAB1'],
  );
  assert.deepEqual(extractLabCodesFromProfile({}), []);
});
