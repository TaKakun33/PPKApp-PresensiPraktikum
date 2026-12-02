// Tes logika murni master lab (src/utils/labSchema.ts) — SRS-38/39. Jalankan: `npm run test:lab`.
//
// Cara memuat .ts: labSchema.ts sengaja tanpa import dan hanya memakai sintaks TypeScript yang bisa
// "dihapus" (type/as const), jadi Node membacanya langsung lewat type-stripping bawaan (Node >= 22.6;
// flag --experimental-strip-types di script npm; di Node >= 22.18/24 sudah aktif otomatis). Tanpa loader
// atau build tambahan. Jika nanti labSchema.ts memakai fitur yang butuh transform (enum, parameter
// property, import alias @/), tes ini akan gagal dimuat dan perlu loader (mis. tsx).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  BARIS_CONTOH_TEMPLATE,
  BATAS_LAB,
  FORM_LAB_KOSONG,
  KOLOM_TEMPLATE_LAB,
  adalahBarisContohTemplate,
  formDariLab,
  kunciNama,
  kunciNamaDoc,
  labMendukungPraktikum,
  parseAngka,
  parseDaftarMataKuliah,
  parseLembarLab,
  periksaBarisImport,
  ringkasImport,
  slugMataKuliah,
  tandaiSudahTersimpan,
  validasiLab,
} from '../src/utils/labSchema.ts';

const formValid = (ekstra = {}) => ({
  kode: 'lab1',
  nama: '  Lab   Basis Data ',
  lokasi: 'Gedung Contoh lt. 1',
  kapasitas: '40',
  lat: '-7,0516',
  lng: '110.4381',
  radiusMeter: '50',
  mataKuliah: 'Basis Data; Praktikum PPK',
  graceMenit: '',
  ...ekstra,
});

const kosong = { kodeAda: new Set(), namaAda: new Set() };

// ─── Normalisasi & parsing ────────────────────────────────────────────────────
test('parseAngka menerima titik/koma desimal tunggal dan menolak teks lain', () => {
  assert.equal(parseAngka('-7,05'), -7.05);
  assert.equal(parseAngka(' 100 '), 100);
  assert.equal(parseAngka('1e2'), 100);
  assert.equal(parseAngka(''), null);
  assert.equal(parseAngka('1,234,5'), null);
  assert.equal(parseAngka('abc'), null);
  assert.equal(parseAngka('12abc'), null);
});

test('slugMataKuliah sama dengan aturan classes.praktikumId (slugPraktikum di classService)', () => {
  assert.equal(slugMataKuliah('Praktikum PPK'), 'praktikum-ppk');
  assert.equal(slugMataKuliah('  Basis   Data  '), 'basis-data');
  // Tanpa normalisasi aksen, persis seperti slugPraktikum: kedua sisi harus selalu menghasilkan slug yang sama.
  assert.equal(slugMataKuliah('Café'), 'caf');
  assert.match(slugMataKuliah('A & B / C'), /^[a-z0-9]+(-[a-z0-9]+)*$/);
  const panjang = slugMataKuliah(`${'a'.repeat(59)} b`);
  assert.ok(panjang.length <= BATAS_LAB.slugMataKuliahMaks);
  assert.ok(!panjang.endsWith('-'));
});

test('parseDaftarMataKuliah memisahkan, merapikan, dan membuang duplikat slug', () => {
  const { nama, ids } = parseDaftarMataKuliah('Basis Data; basis  data, PPK\n ');
  assert.deepEqual(nama, ['Basis Data', 'PPK']);
  assert.deepEqual(ids, ['basis-data', 'ppk']);
});

test('kunciNama merapikan spasi dan huruf besar/kecil', () => {
  assert.equal(kunciNama('  Lab   Basis  DATA '), 'lab basis data');
});

test('kunciNamaDoc: ID dokumen aman dan sama untuk nama yang dianggap kembar', () => {
  assert.equal(kunciNamaDoc('Lab  Basdat'), kunciNamaDoc(' lab basdat '));
  assert.notEqual(kunciNamaDoc('Lab A'), kunciNamaDoc('Lab B'));
  for (const nama of ['..', '.', '__x__', 'Lab A/B', 'a/../b']) {
    const kunci = kunciNamaDoc(nama);
    assert.ok(!kunci.includes('/'), `${nama}: tidak boleh ada "/"`);
    assert.ok(kunci.startsWith('n:'), `${nama}: harus berawalan n:`);
    assert.ok(!['.', '..'].includes(kunci) && !/^__.*__$/.test(kunci));
  }
  assert.ok(new TextEncoder().encode(kunciNamaDoc('x'.repeat(BATAS_LAB.namaMaks))).length <= 200);
});

test('labMendukungPraktikum: lab lama / kelas lama tanpa data tidak dibatasi', () => {
  assert.equal(labMendukungPraktikum(['basdat'], 'ppk'), false);
  assert.equal(labMendukungPraktikum(['basdat', 'ppk'], 'ppk'), true);
  assert.equal(labMendukungPraktikum([], 'ppk'), true);
  assert.equal(labMendukungPraktikum(undefined, 'ppk'), true);
  assert.equal(labMendukungPraktikum(['basdat'], undefined), true);
  assert.equal(labMendukungPraktikum(['basdat'], ''), true);
});

// ─── Validasi satu lab ────────────────────────────────────────────────────────
test('validasiLab (tambah) menghasilkan data bersih', () => {
  const { errors, data } = validasiLab(formValid({ graceMenit: '10' }), 'tambah');
  assert.deepEqual(errors, {});
  assert.deepEqual(data, {
    kode: 'LAB1',
    nama: 'Lab Basis Data',
    lokasi: 'Gedung Contoh lt. 1',
    kapasitas: 40,
    lat: -7.0516,
    lng: 110.4381,
    radiusMeter: 50,
    mataKuliah: ['Basis Data', 'Praktikum PPK'],
    mataKuliahIds: ['basis-data', 'praktikum-ppk'],
    graceMenit: 10,
  });
});

test('validasiLab: graceMenit kosong = null (ikut default)', () => {
  assert.equal(validasiLab(formValid(), 'tambah').data.graceMenit, null);
});

test('validasiLab menolak nilai di luar batas', () => {
  const kasus = [
    [{ kode: '' }, 'kode'],
    [{ kode: 'ADA SPASI' }, 'kode'],
    [{ kode: 'KODEPANJANG1' }, 'kode'],
    [{ nama: 'A' }, 'nama'],
    [{ nama: 'x'.repeat(BATAS_LAB.namaMaks + 1) }, 'nama'],
    [{ kapasitas: '0' }, 'kapasitas'],
    [{ kapasitas: '501' }, 'kapasitas'],
    [{ kapasitas: '10,5' }, 'kapasitas'],
    [{ lat: '91' }, 'lat'],
    [{ lng: '-181' }, 'lng'],
    [{ radiusMeter: '9' }, 'radiusMeter'],
    [{ radiusMeter: '201' }, 'radiusMeter'],
    [{ graceMenit: '121' }, 'graceMenit'],
    [{ graceMenit: '-1' }, 'graceMenit'],
  ];
  for (const [ekstra, field] of kasus) {
    const { errors, data } = validasiLab(formValid(ekstra), 'tambah');
    assert.ok(errors[field], `harus error pada ${field} untuk ${JSON.stringify(ekstra)}`);
    assert.equal(data, null);
  }
});

test('validasiLab (tambah) membolehkan mata kuliah kosong (lab = ruangan fisik)', () => {
  const { errors, data } = validasiLab(formValid({ mataKuliah: '' }), 'tambah');
  assert.deepEqual(errors, {});
  assert.deepEqual(data.mataKuliah, []);
  assert.deepEqual(data.mataKuliahIds, []);
});

test('validasiLab (ubah) tidak memeriksa kode dan membolehkan mata kuliah kosong', () => {
  const { errors, data } = validasiLab(formValid({ kode: '', mataKuliah: '' }), 'ubah');
  assert.deepEqual(errors, {});
  assert.deepEqual(data.mataKuliah, []);
});

test('formDariLab -> validasiLab bolak-balik tanpa kehilangan data', () => {
  const awal = validasiLab(formValid({ graceMenit: '5' }), 'tambah').data;
  const form = formDariLab({ ...awal, kapasitas: awal.kapasitas, mataKuliah: awal.mataKuliah });
  assert.deepEqual(validasiLab(form, 'ubah').data.nama, awal.nama);
  assert.equal(form.mataKuliah, 'Basis Data; Praktikum PPK');
});

// ─── Bulk import: parsing lembar ──────────────────────────────────────────────
const header = KOLOM_TEMPLATE_LAB.map((k) => k.header);

test('parseLembarLab membaca template dan memetakan alias kolom', () => {
  const { baris, kosongDilewati } = parseLembarLab([
    ['Kode Lab', 'NAMA', 'Alamat', 'Daya Tampung', 'Lintang', 'Bujur', 'Radius Presensi', 'Mata Kuliah'],
    ['B1', 'Lab B Satu', 'Gedung B', 30, -7.05, 110.44, 40, 'Basis Data; Pemrograman Web'],
    ['', '', '', '', '', '', '', ''],
    ['B2', 'Lab B Dua', '', 20, '-7,06', '110,45', 30, 'Jaringan'],
  ]);
  assert.equal(baris.length, 2);
  assert.equal(kosongDilewati, 1);
  assert.equal(baris[0].input.kode, 'B1');
  assert.equal(baris[0].input.kapasitas, '30');
  assert.equal(baris[1].nomorBaris, 4);
  assert.equal(baris[1].input.lat, '-7,06');
  assert.equal(baris[0].input.mataKuliah, 'Basis Data; Pemrograman Web');
  assert.equal(baris[0].keputusan, 'menunggu');
});

test('parseLembarLab melempar pesan jelas untuk file bermasalah', () => {
  assert.throws(() => parseLembarLab([]), /File kosong/);
  assert.throws(() => parseLembarLab([['kode', 'nama']]), /Kolom wajib tidak ditemukan/);
  assert.throws(
    () => parseLembarLab([header.filter((h) => h !== 'radius'), ['B1', 'Lab', '', 30, 1, 1, '']]),
    /Kolom wajib tidak ditemukan: radius/,
  );
  assert.throws(() => parseLembarLab([header]), /Tidak ada baris data/);
  const banyak = [header, ...Array.from({ length: BATAS_LAB.barisImportMaks + 1 }, (_, i) => [`K${i}`, `Lab ${i}`, '', 10, 1, 1, 20, ''])];
  assert.throws(() => parseLembarLab(banyak), /Maksimal 200 baris/);
});

// ─── Bulk import: penilaian baris ─────────────────────────────────────────────
const barisDari = (rows) => parseLembarLab([header, ...rows]).baris;

test('periksaBarisImport: baris valid, duplikat kode/nama (dalam file dan database)', () => {
  const baris = barisDari([
    ['B1', 'Lab Satu', '', 30, -7.05, 110.44, 40, '', 'Basis Data'],
    ['b1', 'Lab Dua', '', 30, -7.05, 110.44, 40, '', 'Basis Data'],
    ['B3', 'lab  satu', '', 30, -7.05, 110.44, 40, '', 'Basis Data'],
    ['B4', 'Lab Empat', '', 30, -7.05, 110.44, 40, '', 'Basis Data'],
    ['AP', 'Lab Lima', '', 30, -7.05, 110.44, 40, '', 'Basis Data'],
    ['B6', 'Lab Ada', '', 30, -7.05, 110.44, 40, '', 'Basis Data'],
  ]);
  const hasil = periksaBarisImport(baris, {
    kodeAda: new Set(['AP']),
    namaAda: new Set(['lab ada']),
  });
  const v = (i) => hasil.get(baris[i].id);
  assert.match(v(0).errors.kode, /ganda di dalam file/);
  assert.match(v(1).errors.kode, /ganda di dalam file/);
  assert.match(v(0).errors.nama, /ganda di dalam file/);
  assert.match(v(2).errors.nama, /ganda di dalam file/);
  assert.equal(v(3).valid, true);
  assert.match(v(4).errors.kode, /sudah terdaftar/);
  assert.match(v(5).errors.nama, /sudah terdaftar/);
});

test('periksaBarisImport: menolak salah satu baris kembar menyelesaikan duplikatnya', () => {
  const baris = barisDari([
    ['B1', 'Lab Satu', '', 30, -7.05, 110.44, 40, '', 'Basis Data'],
    ['B1', 'Lab Dua', '', 30, -7.05, 110.44, 40, '', 'Basis Data'],
  ]);
  baris[1].keputusan = 'ditolak';
  const hasil = periksaBarisImport(baris, { ...kosong });
  assert.equal(hasil.get(baris[0].id).valid, true);
});

test('periksaBarisImport: mata kuliah dibaca per baris dan boleh banyak', () => {
  const baris = barisDari([
    ['B1', 'Lab Satu', '', 30, -7.05, 110.44, 40, '', 'Basis Data; Pemrograman Web; Jaringan'],
    ['B2', 'Lab Dua', '', 30, -7.05, 110.44, 40, '', 'Jaringan'],
  ]);
  const hasil = periksaBarisImport(baris, kosong);
  assert.equal(hasil.get(baris[0].id).valid, true);
  assert.deepEqual(hasil.get(baris[0].id).data.mataKuliah, ['Basis Data', 'Pemrograman Web', 'Jaringan']);
  assert.deepEqual(hasil.get(baris[0].id).data.mataKuliahIds, ['basis-data', 'pemrograman-web', 'jaringan']);
  assert.deepEqual(hasil.get(baris[1].id).data.mataKuliahIds, ['jaringan']);
});

test('parseLembarLab menerima file tanpa kolom mata_kuliah (opsional)', () => {
  const { baris } = parseLembarLab([header.filter((h) => h !== 'mata_kuliah'), ['B', 'Lab B', '', 40, -7.05, 110.44, 50, '']]);
  assert.equal(baris.length, 1);
  assert.equal(baris[0].input.mataKuliah, '');
  const hasil = periksaBarisImport(baris, kosong);
  assert.equal(hasil.get(baris[0].id).valid, true);
  assert.deepEqual(hasil.get(baris[0].id).data.mataKuliahIds, []);
});

test('periksaBarisImport: baris tanpa mata kuliah valid, terlalu banyak mata kuliah tidak valid', () => {
  const terlalu = Array.from({ length: BATAS_LAB.mataKuliahMaks + 1 }, (_, i) => `MK ${i}`).join('; ');
  const baris = barisDari([
    ['B1', 'Lab Satu', '', 30, -7.05, 110.44, 40, '', ''],
    ['B2', 'Lab Dua', '', 30, -7.05, 110.44, 40, '', terlalu],
    ['B3', 'Lab Tiga', '', 30, -7.05, 110.44, 40, '', 'Basis Data'],
  ]);
  const hasil = periksaBarisImport(baris, kosong);
  assert.equal(hasil.get(baris[0].id).valid, true);
  assert.match(hasil.get(baris[1].id).errors.mataKuliah, /Maksimal 10 mata kuliah/);
  assert.equal(hasil.get(baris[2].id).valid, true);
});

// ─── Baris contoh template ────────────────────────────────────────────────────
test('baris contoh template yang tidak diubah ditandai tidak valid (SRS-39)', () => {
  assert.equal(BARIS_CONTOH_TEMPLATE.length, 2);
  const baris = barisDari(BARIS_CONTOH_TEMPLATE.map((b) => [...b]));
  const hasil = periksaBarisImport(baris, { ...kosong });
  for (const b of baris) {
    const nilai = hasil.get(b.id);
    assert.equal(adalahBarisContohTemplate(b.input), true);
    assert.equal(nilai.valid, false);
    assert.match(nilai.errors.kode, /contoh bawaan template/);
  }
  // Ditolak = tidak dihitung sebagai tidak valid pada ringkasan.
  baris.forEach((b) => (b.keputusan = 'ditolak'));
  assert.equal(ringkasImport(baris, periksaBarisImport(baris, { ...kosong })).tidakValid, 0);
});

test('baris contoh tetap terdeteksi walau angka diketik dengan koma / spasi dan kode huruf kecil', () => {
  const [kode, nama, lokasi, kapasitas] = BARIS_CONTOH_TEMPLATE[0];
  const input = { ...FORM_LAB_KOSONG, kode: String(kode).toLowerCase(), nama: ` ${nama} `, lokasi, kapasitas: ` ${kapasitas} `, lat: '-7,0516', lng: '110,4381', radiusMeter: '50', graceMenit: '10', mataKuliah: 'basis data;  PEMROGRAMAN web' };
  assert.equal(adalahBarisContohTemplate(input), true);
  // Mata kuliah diganti = bukan contoh lagi.
  assert.equal(adalahBarisContohTemplate({ ...input, mataKuliah: 'Jaringan' }), false);
});

test('baris contoh yang sudah diedit (kode atau koordinat berbeda) bukan contoh lagi', () => {
  const baris = barisDari([
    ['L1', 'Lab Contoh Satu', 'Gedung Contoh lt. 1', 40, -7.0516, 110.4381, 60, 10, 'Basis Data; Pemrograman Web'], // radius diubah
    ['LAB9', 'Lab Contoh Dua', 'Gedung Contoh lt. 2', 30, -7.0518, 110.4383, 40, '', 'Basis Data'], // kode diubah
  ]);
  const hasil = periksaBarisImport(baris, { ...kosong });
  for (const b of baris) {
    assert.equal(adalahBarisContohTemplate(b.input), false);
    assert.equal(hasil.get(b.id).valid, true);
  }
});

test('contoh template sendiri lolos validasiLab (jadi hanya ditolak karena berstatus contoh)', () => {
  for (const contoh of BARIS_CONTOH_TEMPLATE) {
    const [kode, nama, lokasi, kapasitas, lat, lng, radius, grace, mk] = contoh;
    const { errors } = validasiLab(
      { kode, nama, lokasi, kapasitas: String(kapasitas), lat: String(lat), lng: String(lng), radiusMeter: String(radius), mataKuliah: String(mk), graceMenit: String(grace) },
      'tambah',
    );
    assert.deepEqual(errors, {});
  }
});

// ─── Melanjutkan unggahan yang terputus ──────────────────────────────────────

const barisLanjutan = (kode, ekstra = {}) => ({
  id: `baris-${kode}`,
  nomorBaris: 2,
  input: formValid({ kode, nama: `Lab ${kode}`, mataKuliah: 'Basis Data', ...ekstra }),
  keputusan: 'menunggu',
});

test('tandaiSudahTersimpan: baris yang sudah tersimpan diberi hasil sukses, sisanya tidak disentuh', () => {
  const daftar = [barisLanjutan('AB1'), barisLanjutan('AB2')];
  const { baris, jumlah } = tandaiSudahTersimpan(daftar, (d) => d.kode === 'AB1');
  assert.equal(jumlah, 1);
  assert.equal(baris[0].hasil?.status, 'sukses');
  assert.equal(baris[0].keputusan, 'diterima');
  assert.equal(baris[1].hasil, undefined);
  assert.equal(baris[1].keputusan, 'menunggu');
});

test('tandaiSudahTersimpan: baris sudah-tersimpan tidak lagi dihitung sebagai kode terdaftar / perlu diperbaiki', () => {
  const daftar = [barisLanjutan('AB1')];
  const konteks = { kodeAda: new Set(['AB1']), namaAda: new Set(['lab ab1']) };
  // Tanpa penandaan: dianggap duplikat database.
  assert.equal(periksaBarisImport(daftar, konteks).get('baris-AB1').valid, false);
  const { baris } = tandaiSudahTersimpan(daftar, () => true);
  const r = ringkasImport(baris, periksaBarisImport(baris, konteks));
  assert.equal(r.sukses, 1);
  assert.equal(r.tidakValid, 0);
});

test('tandaiSudahTersimpan: baris tidak valid, baris contoh template, dan baris yang sudah punya hasil dilewati', () => {
  const tidakValid = barisLanjutan('AB3', { kapasitas: '' });
  const [k1, k2] = BARIS_CONTOH_TEMPLATE;
  const contoh = {
    id: 'contoh',
    nomorBaris: 3,
    input: {
      ...FORM_LAB_KOSONG,
      kode: String(k1[0]), nama: String(k1[1]), lokasi: String(k1[2]), kapasitas: String(k1[3]),
      lat: String(k1[4]), lng: String(k1[5]), radiusMeter: String(k1[6]), graceMenit: String(k1[7]), mataKuliah: String(k1[8]),
    },
    keputusan: 'menunggu',
  };
  const sudahAdaHasil = { ...barisLanjutan('AB4'), hasil: { status: 'gagal', pesan: 'x' } };
  assert.ok(k2);
  const { baris, jumlah } = tandaiSudahTersimpan([tidakValid, contoh, sudahAdaHasil], () => true);
  assert.equal(jumlah, 0);
  assert.equal(baris[2].hasil?.status, 'gagal');
});

test('tandaiSudahTersimpan: kode kembar dalam file hanya dikenali satu kali', () => {
  const daftar = [barisLanjutan('AB1'), { ...barisLanjutan('AB1'), id: 'baris-kembar' }];
  const { baris, jumlah } = tandaiSudahTersimpan(daftar, () => true);
  assert.equal(jumlah, 1);
  assert.equal(baris[1].hasil, undefined);
});
