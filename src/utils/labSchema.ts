// FILE AKMAL (feat/aslab-lab-management) — SRS-38, SRS-39.
// Logika MURNI (tanpa Firebase / React / import apa pun) untuk master lab: skema data, validasi satu lab,
// pemetaan kolom Excel, dan penilaian baris bulk-import. Sengaja tanpa import supaya bisa diuji langsung
// dengan `npm run test:lab` (tests/labSchema.test.mjs).
//
// Skema dokumen labs/{kode} (kompatibel dengan dokumen lama { kode, nama, kapasitas, lat, lng, radiusMeter }):
//   kode, nama, lokasi (teks), kapasitas, lat, lng, radiusMeter,
//   mataKuliah (nama) + mataKuliahIds (slug, sama dengan classes.praktikumId; panjang sama),
//   graceMenit (toleransi keterlambatan, menit; null = ikut default global — nilai final dikunci PM, SRS-44),
//   namaKey (kunci doc indeks nama labNames/{namaKey}; keunikan nama ditegakkan server lewat doc indeks itu),
//   status ('aktif' | 'arsip'; dokumen lama tanpa status dianggap aktif),
//   dibuatOleh/dibuatPada, diperbaruiOleh/diperbaruiPada, diarsipkanOleh/diarsipkanPada (audit).

export const STATUS_LAB = { AKTIF: 'aktif', ARSIP: 'arsip' } as const;
export type StatusLab = (typeof STATUS_LAB)[keyof typeof STATUS_LAB];

export const BATAS_LAB = {
  kodeMaks: 10,
  namaMin: 2,
  namaMaks: 60,
  lokasiMaks: 120,
  kapasitasMin: 1,
  kapasitasMaks: 500,
  radiusMin: 10,
  radiusMaks: 200,
  graceMaks: 120,
  mataKuliahMaks: 10,
  namaMataKuliahMaks: 60,
  slugMataKuliahMaks: 60,
  /** Batas bulk-import: baris data per file dan ukuran file (byte). */
  barisImportMaks: 200,
  ukuranFileMaks: 1024 * 1024,
} as const;

export const KODE_LAB_REGEX = /^[A-Z0-9]{1,10}$/;

/** Field isian formulir (semua string, supaya bisa diedit bebas lalu divalidasi). */
export type LabFormInput = {
  kode: string;
  nama: string;
  lokasi: string;
  kapasitas: string;
  lat: string;
  lng: string;
  radiusMeter: string;
  mataKuliah: string;
  graceMenit: string;
};

export type FieldLab = keyof LabFormInput;

export const LABEL_FIELD_LAB: Record<FieldLab, string> = {
  kode: 'Kode lab',
  nama: 'Nama lab',
  lokasi: 'Lokasi',
  kapasitas: 'Kapasitas',
  lat: 'Latitude',
  lng: 'Longitude',
  radiusMeter: 'Radius presensi',
  mataKuliah: 'Mata kuliah',
  graceMenit: 'Toleransi keterlambatan',
};

export const FORM_LAB_KOSONG: LabFormInput = {
  kode: '',
  nama: '',
  lokasi: '',
  kapasitas: '',
  lat: '',
  lng: '',
  radiusMeter: '',
  mataKuliah: '',
  graceMenit: '',
};

/** Data lab hasil validasi, siap ditulis (di luar field audit). */
export type LabData = {
  kode: string;
  nama: string;
  lokasi: string;
  kapasitas: number;
  lat: number;
  lng: number;
  radiusMeter: number;
  mataKuliah: string[];
  mataKuliahIds: string[];
  graceMenit: number | null;
};

export type ErrorLab = Partial<Record<FieldLab, string>>;

export type HasilValidasi = { errors: ErrorLab; data: LabData | null };

// ─── Normalisasi ──────────────────────────────────────────────────────────────

export function normalisasiKode(kode: string): string {
  return kode.trim().toUpperCase();
}

/** Kunci pembanding nama lab: huruf kecil, spasi ganda dirapikan. */
export function kunciNama(nama: string): string {
  return nama.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * ID dokumen indeks nama labNames/{namaKey}. Diawali "n:" supaya tidak pernah menjadi ID terlarang Firestore
 * ("." / ".." / "__x__"), dan "/" diganti karena tidak boleh ada di ID dokumen. Dua nama yang sama menurut
 * kunciNama selalu menghasilkan ID yang sama, jadi pembuatan doc kedua ditolak server (lihat labManagementService).
 */
export function kunciNamaDoc(nama: string): string {
  return `n:${kunciNama(nama).replace(/\//g, '\u2215')}`;
}

/**
 * Slug mata kuliah. HARUS menghasilkan nilai yang sama dengan `slugPraktikum` di classService.ts
 * (= classes.praktikumId), karena firestore.rules (labMendukungKelas) membandingkan mataKuliahIds lab
 * dengan praktikumId kelas sesi. Format: ^[a-z0-9]+(-[a-z0-9]+)*$ (tanpa normalisasi aksen: sama persis
 * dengan sisi kelas, jadi "Café" menjadi "caf" di kedua tempat).
 */
export function slugMataKuliah(nama: string): string {
  return nama
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, BATAS_LAB.slugMataKuliahMaks)
    .replace(/^-+|-+$/g, '');
}

/**
 * Lab mendukung praktikum kelas? Dipakai klien untuk pesan ramah dan filter dropdown; aturan sebenarnya
 * ada di firestore.rules (labMendukungKelas). Lab lama tanpa mataKuliahIds, atau kelas lama tanpa
 * praktikumId, dianggap tidak dibatasi (kompatibel dengan dokumen lama).
 */
export function labMendukungPraktikum(
  mataKuliahIds: readonly string[] | undefined | null,
  praktikumId: string | undefined | null,
): boolean {
  if (!mataKuliahIds || mataKuliahIds.length === 0) return true;
  if (!praktikumId) return true;
  return mataKuliahIds.includes(praktikumId);
}

/** Pisahkan "A; B, C" menjadi daftar nama + slug unik (urutan dipertahankan). */
export function parseDaftarMataKuliah(masukan: string): { nama: string[]; ids: string[] } {
  const nama: string[] = [];
  const ids: string[] = [];
  for (const potongan of masukan.split(/[;,\n]/)) {
    const bersih = potongan.trim().replace(/\s+/g, ' ');
    if (!bersih) continue;
    const id = slugMataKuliah(bersih);
    if (!id || ids.includes(id)) continue;
    nama.push(bersih);
    ids.push(id);
  }
  return { nama, ids };
}

/** "-7,05" / " 100 " / "1e2" → angka; selain itu null. Koma desimal tunggal diterima. */
export function parseAngka(masukan: string): number | null {
  let s = masukan.trim();
  if (!s) return null;
  if (/^-?\d+,\d+$/.test(s)) s = s.replace(',', '.');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// ─── Validasi satu lab ────────────────────────────────────────────────────────

/**
 * Validasi isian lab.
 * - mode `tambah`: kode wajib dan harus huruf besar/angka (1–10). Mata kuliah OPSIONAL: lab adalah ruangan
 *   fisik yang bisa dipakai mata kuliah mana pun; kosong = tidak dibatasi.
 * - mode `ubah`  : kode tidak diperiksa ulang (tidak bisa diubah); mata kuliah boleh kosong.
 * Keunikan kode/nama terhadap data lain TIDAK dicek di sini (lihat periksaBarisImport / service).
 */
export function validasiLab(masukan: LabFormInput, mode: 'tambah' | 'ubah'): HasilValidasi {
  const errors: ErrorLab = {};

  const kode = normalisasiKode(masukan.kode);
  if (mode === 'tambah') {
    if (!kode) errors.kode = 'Kode lab wajib diisi.';
    else if (!KODE_LAB_REGEX.test(kode)) {
      errors.kode = `Kode hanya huruf/angka tanpa spasi, maksimal ${BATAS_LAB.kodeMaks} karakter.`;
    }
  }

  const nama = masukan.nama.trim().replace(/\s+/g, ' ');
  if (!nama) errors.nama = 'Nama lab wajib diisi.';
  else if (nama.length < BATAS_LAB.namaMin || nama.length > BATAS_LAB.namaMaks) {
    errors.nama = `Nama lab ${BATAS_LAB.namaMin}–${BATAS_LAB.namaMaks} karakter.`;
  }

  const lokasi = masukan.lokasi.trim();
  if (lokasi.length > BATAS_LAB.lokasiMaks) {
    errors.lokasi = `Lokasi maksimal ${BATAS_LAB.lokasiMaks} karakter.`;
  }

  const kapasitas = parseAngka(masukan.kapasitas);
  if (masukan.kapasitas.trim() === '') errors.kapasitas = 'Kapasitas wajib diisi.';
  else if (
    kapasitas === null
    || !Number.isInteger(kapasitas)
    || kapasitas < BATAS_LAB.kapasitasMin
    || kapasitas > BATAS_LAB.kapasitasMaks
  ) {
    errors.kapasitas = `Kapasitas harus bilangan bulat ${BATAS_LAB.kapasitasMin}–${BATAS_LAB.kapasitasMaks}.`;
  }

  const lat = parseAngka(masukan.lat);
  if (masukan.lat.trim() === '') errors.lat = 'Latitude wajib diisi.';
  else if (lat === null || lat < -90 || lat > 90) errors.lat = 'Latitude harus angka antara -90 dan 90.';

  const lng = parseAngka(masukan.lng);
  if (masukan.lng.trim() === '') errors.lng = 'Longitude wajib diisi.';
  else if (lng === null || lng < -180 || lng > 180) errors.lng = 'Longitude harus angka antara -180 dan 180.';

  const radius = parseAngka(masukan.radiusMeter);
  if (masukan.radiusMeter.trim() === '') errors.radiusMeter = 'Radius wajib diisi.';
  else if (radius === null || radius < BATAS_LAB.radiusMin || radius > BATAS_LAB.radiusMaks) {
    errors.radiusMeter = `Radius harus angka ${BATAS_LAB.radiusMin}–${BATAS_LAB.radiusMaks} meter.`;
  }

  const mk = parseDaftarMataKuliah(masukan.mataKuliah);
  if (mk.nama.length > BATAS_LAB.mataKuliahMaks) {
    errors.mataKuliah = `Maksimal ${BATAS_LAB.mataKuliahMaks} mata kuliah per lab.`;
  } else if (mk.nama.some((n) => n.length > BATAS_LAB.namaMataKuliahMaks)) {
    errors.mataKuliah = `Nama mata kuliah maksimal ${BATAS_LAB.namaMataKuliahMaks} karakter.`;
  }

  let grace: number | null = null;
  if (masukan.graceMenit.trim() !== '') {
    const g = parseAngka(masukan.graceMenit);
    if (g === null || !Number.isInteger(g) || g < 0 || g > BATAS_LAB.graceMaks) {
      errors.graceMenit = `Toleransi harus bilangan bulat 0–${BATAS_LAB.graceMaks} menit (kosongkan untuk default).`;
    } else {
      grace = g;
    }
  }

  if (Object.keys(errors).length > 0 || lat === null || lng === null || radius === null || kapasitas === null) {
    return { errors, data: null };
  }

  return {
    errors,
    data: {
      kode,
      nama,
      lokasi,
      kapasitas,
      lat,
      lng,
      radiusMeter: radius,
      mataKuliah: mk.nama,
      mataKuliahIds: mk.ids,
      graceMenit: grace,
    },
  };
}

/** Ubah data tersimpan menjadi isian formulir (untuk layar ubah). */
export function formDariLab(lab: {
  kode: string;
  nama: string;
  lokasi: string;
  kapasitas: number | null;
  lat: number | null;
  lng: number | null;
  radiusMeter: number | null;
  mataKuliah: string[];
  graceMenit: number | null;
}): LabFormInput {
  const teks = (n: number | null) => (n === null ? '' : String(n));
  return {
    kode: lab.kode,
    nama: lab.nama,
    lokasi: lab.lokasi,
    kapasitas: teks(lab.kapasitas),
    lat: teks(lab.lat),
    lng: teks(lab.lng),
    radiusMeter: teks(lab.radiusMeter),
    mataKuliah: lab.mataKuliah.join('; '),
    graceMenit: teks(lab.graceMenit),
  };
}

// ─── Bulk import: pemetaan kolom ──────────────────────────────────────────────

/**
 * Kolom template (urutan = urutan di file template). `wajib` = harus ada kolomnya di file.
 * Kolom `mata_kuliah` OPSIONAL (lab = ruangan fisik yang dipakai banyak mata kuliah). Bila diisi, nilainya
 * dipisah titik koma (mis. "Basis Data; Pemrograman Web") dan dipakai sebagai batasan mata kuliah lab itu;
 * dikosongkan = ruangan bebas dipakai mata kuliah mana pun. Satu file boleh mencampur baris berisi dan kosong.
 */
export const KOLOM_TEMPLATE_LAB: { field: FieldLab; header: string; wajib: boolean; alias: string[] }[] = [
  { field: 'kode', header: 'kode', wajib: true, alias: ['kode', 'kodelab'] },
  { field: 'nama', header: 'nama', wajib: true, alias: ['nama', 'namalab'] },
  { field: 'lokasi', header: 'lokasi', wajib: false, alias: ['lokasi', 'alamat', 'ruangan', 'gedung'] },
  { field: 'kapasitas', header: 'kapasitas', wajib: true, alias: ['kapasitas', 'daya tampung', 'dayatampung'] },
  { field: 'lat', header: 'latitude', wajib: true, alias: ['latitude', 'lat', 'lintang'] },
  { field: 'lng', header: 'longitude', wajib: true, alias: ['longitude', 'lng', 'long', 'lon', 'bujur'] },
  {
    field: 'radiusMeter',
    header: 'radius',
    wajib: true,
    alias: ['radius', 'radiusmeter', 'radiusm', 'radiuspresensi'],
  },
  {
    field: 'graceMenit',
    header: 'grace_menit',
    wajib: false,
    alias: ['gracemenit', 'grace', 'toleransi', 'toleransimenit', 'toleransiterlambat'],
  },
  {
    field: 'mataKuliah',
    header: 'mata_kuliah',
    wajib: false,
    alias: ['matakuliah', 'mk', 'matkul', 'praktikum', 'mapel'],
  },
];

/**
 * Dua baris contoh fiktif pada template unduhan, urutannya sama dengan KOLOM_TEMPLATE_LAB
 * (kode, nama, lokasi, kapasitas, latitude, longitude, radius, grace_menit, mata_kuliah). SATU-SATUNYA sumber:
 * dipakai labTemplateService untuk menulis template dan adalahBarisContohTemplate untuk mendeteksinya
 * saat unggah, jadi keduanya tidak bisa menyimpang.
 */
export const BARIS_CONTOH_TEMPLATE: ReadonlyArray<ReadonlyArray<string | number>> = [
  ['L1', 'Lab Contoh Satu', 'Gedung Contoh lt. 1', 40, -7.0516, 110.4381, 50, 10, 'Basis Data; Pemrograman Web'],
  ['L2', 'Lab Contoh Dua', 'Gedung Contoh lt. 2', 30, -7.0518, 110.4383, 40, '', ''],
];

const FIELD_ANGKA: ReadonlySet<FieldLab> = new Set<FieldLab>([
  'kapasitas',
  'lat',
  'lng',
  'radiusMeter',
  'graceMenit',
]);

function samaDenganContoh(field: FieldLab, nilai: string, contoh: string | number): boolean {
  if (FIELD_ANGKA.has(field)) {
    if (contoh === '') return nilai.trim() === '';
    return parseAngka(nilai) === Number(contoh);
  }
  if (field === 'kode') return normalisasiKode(nilai) === normalisasiKode(String(contoh));
  if (field === 'nama') return kunciNama(nilai) === kunciNama(String(contoh));
  if (field === 'mataKuliah') {
    return parseDaftarMataKuliah(nilai).ids.join('|') === parseDaftarMataKuliah(String(contoh)).ids.join('|');
  }
  return nilai.trim() === String(contoh).trim();
}

/**
 * True bila isian PERSIS sama dengan salah satu baris contoh template (semua kolom). Baris yang sudah diedit
 * (kode/nama/koordinat berbeda) bukan contoh lagi. Dipakai periksaBarisImport supaya contoh yang lupa dihapus
 * tidak ikut tersimpan.
 */
export function adalahBarisContohTemplate(input: LabFormInput): boolean {
  return BARIS_CONTOH_TEMPLATE.some((contoh) =>
    KOLOM_TEMPLATE_LAB.every((kolom, i) => samaDenganContoh(kolom.field, input[kolom.field], contoh[i] ?? '')),
  );
}

function kunciHeader(sel: unknown): string {
  return String(sel ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function selKeTeks(sel: unknown): string {
  if (sel === null || sel === undefined) return '';
  if (typeof sel === 'number') return Number.isFinite(sel) ? String(sel) : '';
  return String(sel).trim();
}

export type KeputusanBaris = 'menunggu' | 'diterima' | 'ditolak';
export type HasilSimpanBaris = { status: 'sukses' | 'gagal'; pesan?: string };

export type BarisImportLab = {
  id: string;
  /** Nomor baris di file asli (baris 1 = header), untuk pesan kesalahan. */
  nomorBaris: number;
  input: LabFormInput;
  keputusan: KeputusanBaris;
  hasil?: HasilSimpanBaris;
};

export type HasilParseLembar = { baris: BarisImportLab[]; kosongDilewati: number };

/**
 * Ubah isi lembar (array of array, baris pertama tidak kosong = header) menjadi baris review.
 * Melempar Error ber-pesan siap tampil bila header tidak lengkap, data kosong, atau melebihi batas baris.
 */
export function parseLembarLab(lembar: unknown[][]): HasilParseLembar {
  const indeksHeader = lembar.findIndex((r) => r.some((s) => selKeTeks(s) !== ''));
  if (indeksHeader < 0) throw new Error('File kosong. Gunakan template yang disediakan.');

  const header = lembar[indeksHeader].map(kunciHeader);
  const peta: Partial<Record<FieldLab, number>> = {};
  for (const kolom of KOLOM_TEMPLATE_LAB) {
    const idx = header.findIndex((h) => h !== '' && kolom.alias.map(kunciHeader).includes(h));
    if (idx >= 0) peta[kolom.field] = idx;
  }

  const hilang = KOLOM_TEMPLATE_LAB.filter((k) => k.wajib && peta[k.field] === undefined).map((k) => k.header);
  if (hilang.length > 0) {
    throw new Error(`Kolom wajib tidak ditemukan: ${hilang.join(', ')}. Gunakan template yang disediakan.`);
  }

  const baris: BarisImportLab[] = [];
  let kosongDilewati = 0;

  for (let i = indeksHeader + 1; i < lembar.length; i += 1) {
    const sel = lembar[i];
    const input = { ...FORM_LAB_KOSONG };
    for (const kolom of KOLOM_TEMPLATE_LAB) {
      const idx = peta[kolom.field];
      input[kolom.field] = idx === undefined ? '' : selKeTeks(sel[idx]);
    }
    if (Object.values(input).every((v) => v === '')) {
      kosongDilewati += 1;
      continue;
    }
    baris.push({
      id: `baris-${i + 1}`,
      nomorBaris: i + 1,
      input,
      keputusan: 'menunggu',
    });
    if (baris.length > BATAS_LAB.barisImportMaks) {
      throw new Error(`Maksimal ${BATAS_LAB.barisImportMaks} baris data per file. Pecah file menjadi beberapa bagian.`);
    }
  }

  if (baris.length === 0) throw new Error('Tidak ada baris data. Isi data di bawah baris judul kolom.');
  return { baris, kosongDilewati };
}

// ─── Bulk import: penilaian baris ─────────────────────────────────────────────

export type KonteksValidasi = {
  /** Kode lab yang sudah ada di database (semua status). */
  kodeAda: ReadonlySet<string>;
  /** Kunci nama (kunciNama) lab yang sudah ada di database. */
  namaAda: ReadonlySet<string>;
};

export type PenilaianBaris = {
  errors: ErrorLab;
  data: LabData | null;
  /** Alasan ringkas bila baris tidak valid (gabungan semua error), null jika valid. */
  alasan: string | null;
  valid: boolean;
};

/**
 * Nilai semua baris sekaligus (deteksi duplikat antarbaris butuh melihat seluruh daftar).
 * - Baris `ditolak` dan baris yang sudah tersimpan sukses tidak ikut dihitung sebagai pembanding.
 * - Duplikat dalam file ditandai pada SEMUA baris yang kembar; Aslab menolak salah satunya untuk menyelesaikan.
 * - Baris yang persis sama dengan contoh template (L1/L2) ditandai tidak valid sampai diedit atau ditolak.
 */
export function periksaBarisImport(
  daftar: BarisImportLab[],
  konteks: KonteksValidasi,
): Map<string, PenilaianBaris> {
  const aktif = daftar.filter((b) => b.keputusan !== 'ditolak' && b.hasil?.status !== 'sukses');

  const hitungKode = new Map<string, number>();
  const hitungNama = new Map<string, number>();
  for (const b of aktif) {
    const kode = normalisasiKode(b.input.kode);
    const nama = kunciNama(b.input.nama);
    if (kode) hitungKode.set(kode, (hitungKode.get(kode) ?? 0) + 1);
    if (nama) hitungNama.set(nama, (hitungNama.get(nama) ?? 0) + 1);
  }

  const hasil = new Map<string, PenilaianBaris>();
  for (const b of daftar) {
    const { errors, data } = validasiLab(b.input, 'tambah');
    const kode = normalisasiKode(b.input.kode);
    const nama = kunciNama(b.input.nama);

    if (!errors.kode && adalahBarisContohTemplate(b.input)) {
      // Contoh bawaan template yang lupa dihapus: jangan sampai tersimpan sebagai lab sungguhan.
      errors.kode = 'Ini baris contoh bawaan template. Tolak/hapus baris ini atau ganti dengan data lab yang sebenarnya.';
    } else if (!errors.kode && kode) {
      if (konteks.kodeAda.has(kode)) errors.kode = `Kode ${kode} sudah terdaftar.`;
      else if ((hitungKode.get(kode) ?? 0) > 1) errors.kode = `Kode ${kode} ganda di dalam file.`;
    }
    if (!errors.nama && nama) {
      if (konteks.namaAda.has(nama)) errors.nama = 'Nama lab sudah terdaftar.';
      else if ((hitungNama.get(nama) ?? 0) > 1) errors.nama = 'Nama lab ganda di dalam file.';
    }

    const pesan = Object.values(errors);
    const valid = pesan.length === 0 && data !== null;
    hasil.set(b.id, {
      errors,
      data: valid ? data : null,
      alasan: valid ? null : pesan.join(' '),
      valid,
    });
  }
  return hasil;
}

export type RingkasanImport = {
  total: number;
  diterima: number;
  ditolak: number;
  menunggu: number;
  tidakValid: number;
  sukses: number;
  gagal: number;
};

export function ringkasImport(
  daftar: BarisImportLab[],
  penilaian: Map<string, PenilaianBaris>,
): RingkasanImport {
  const r: RingkasanImport = {
    total: daftar.length,
    diterima: 0,
    ditolak: 0,
    menunggu: 0,
    tidakValid: 0,
    sukses: 0,
    gagal: 0,
  };
  for (const b of daftar) {
    if (b.hasil?.status === 'sukses') r.sukses += 1;
    else if (b.hasil?.status === 'gagal') r.gagal += 1;
    if (b.keputusan === 'diterima') r.diterima += 1;
    else if (b.keputusan === 'ditolak') r.ditolak += 1;
    else r.menunggu += 1;
    if (b.keputusan !== 'ditolak' && b.hasil?.status !== 'sukses' && !penilaian.get(b.id)?.valid) {
      r.tidakValid += 1;
    }
  }
  return r;
}

// ─── Bulk import: melanjutkan unggahan yang terputus ───────────────────────────

/**
 * Tandai baris yang SUDAH tersimpan oleh unggahan sebelumnya (mis. aplikasi tertutup atau koneksi putus di
 * tengah simpan bulk). Hasil per baris tidak disimpan di perangkat/server, jadi cara melanjutkan adalah
 * mengunggah file yang sama lagi: baris yang isinya persis sama dengan lab yang sudah tersimpan oleh akun ini
 * (`sudahTersimpan`, diisi layar dari data lab di database) diberi hasil `sukses` dan tidak disimpan ulang,
 * sehingga tidak muncul sebagai "kode sudah terdaftar". Baris yang berbeda sedikit pun tetap dinilai biasa.
 * Kode kembar di dalam file hanya dikenali sekali (kemunculan pertama); yang kedua tetap diperiksa normal.
 */
export function tandaiSudahTersimpan(
  daftar: BarisImportLab[],
  sudahTersimpan: (data: LabData) => boolean,
): { baris: BarisImportLab[]; jumlah: number } {
  const dilihat = new Set<string>();
  let jumlah = 0;
  const baris = daftar.map((b) => {
    if (b.hasil) return b;
    const { data } = validasiLab(b.input, 'tambah');
    if (!data || adalahBarisContohTemplate(b.input) || dilihat.has(data.kode)) return b;
    if (!sudahTersimpan(data)) return b;
    dilihat.add(data.kode);
    jumlah += 1;
    return {
      ...b,
      keputusan: 'diterima' as const,
      hasil: { status: 'sukses' as const, pesan: 'Sudah tersimpan dari unggahan sebelumnya.' },
    };
  });
  return { baris, jumlah };
}
