import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  asistenIdsFromClassData,
  calculateLatenessServer,
  DEFAULT_GRACE_PERIOD_MINUTES,
  DEFAULT_LATE_FEE_AMOUNT,
  resolvePraktikumIdKelas,
  resolveTrustedLateFeeConfig,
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
  });
  assert.equal(customAmount.gracePeriodMinutes, 5);
  assert.equal(customAmount.amount, 10000);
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

test('asistenIdsFromClassData: mendukung fallback field legacy asistenId', () => {
  assert.deepEqual(asistenIdsFromClassData({ asistenIds: ['u1', 'u2'], asistenId: 'u1' }), ['u1', 'u2']);
  assert.deepEqual(asistenIdsFromClassData({ asistenId: 'u-legacy' }), ['u-legacy']);
  assert.deepEqual(asistenIdsFromClassData({ asistenIds: [], asistenId: 'u-legacy' }), ['u-legacy']);
  assert.deepEqual(asistenIdsFromClassData({}), []);
});
