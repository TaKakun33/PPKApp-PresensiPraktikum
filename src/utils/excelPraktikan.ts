// SRS-40 — Bulk account import praktikan (bagian UI, Programmer 2).
// Membaca/membuat file Excel (.xlsx) dan memvalidasi setiap baris SEBELUM dikirim ke backend.
// Murni TypeScript (tanpa Firebase), jadi bisa diuji di Node tanpa HP.
//
// .xlsx adalah arsip zip berisi XML. fflate membongkar/membuat zip-nya; XML sheet dibaca sendiri.
// Paket `xlsx` di npm sengaja tidak dipakai karena tidak dirawat dan punya celah keamanan yang diketahui.
//
// KEAMANAN: password hanya hidup di memori selama proses import. Jangan pernah console.log baris,
// jangan simpan ke Firestore/AsyncStorage, dan jangan tampilkan password di pesan error.
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

// Kolom template (urutan sesuai keputusan tim + kolom kelas untuk penempatan).
export const KOLOM_TEMPLATE = ['nama', 'nim', 'email', 'password', 'kelas'] as const;
export type KolomTemplate = (typeof KOLOM_TEMPLATE)[number];

export const MAKS_UKURAN_FILE = 2 * 1024 * 1024; // 2 MB
export const MAKS_BARIS = 500;
export const PASSWORD_MIN = 6; // batas minimum Firebase Authentication
export const KODE_KELAS_VALID = [
  'A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2', 'E1', 'E2', 'F1', 'F2',
  'A', 'B', 'C', 'D', 'E',
] as const;
export const POLA_KODE_KELAS = /^[A-Z][0-9]?$/;

export function kodeKelasValid(kode: string): boolean {
  return POLA_KODE_KELAS.test(kode.trim().toUpperCase());
}

export type DataBaris = { nama: string; nim: string; email: string; password: string; kelas: string };

export type KeputusanBaris = 'terima' | 'tolak';

export type BarisImport = {
  id: string; // stabil selama review, dipakai sebagai key list
  nomorBaris: number; // nomor urut data (data pertama di bawah header = 1; 0 = input manual)
  data: DataBaris;
  keputusan: KeputusanBaris;
  masalah: string[]; // kosong = valid
};

// Baca .xlsx

export class ExcelError extends Error {}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n: string) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

// Teks di <si>/<is> bisa terpecah menjadi beberapa <t> (rich text); gabungkan semuanya.
function teksDariNode(xml: string): string {
  let hasil = '';
  for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) hasil += m[1];
  return decodeXml(hasil);
}

function indeksKolom(ref: string): number {
  const huruf = ref.replace(/[0-9]/g, '');
  let n = 0;
  for (const ch of huruf) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

// NIM 14 digit sering tersimpan sebagai angka; ubah kembali ke teks utuh tanpa notasi ilmiah.
function angkaKeTeks(v: string): string {
  if (!/[eE]/.test(v)) return v.endsWith('.0') ? v.slice(0, -2) : v;
  const n = Number(v);
  return Number.isFinite(n) ? BigInt(Math.round(n)).toString() : v;
}

/** Membaca sheet pertama .xlsx menjadi array baris (array sel berupa teks). */
export function bacaSheetPertama(bytes: Uint8Array): string[][] {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) =>
        f.name === 'xl/workbook.xml' ||
        f.name === 'xl/_rels/workbook.xml.rels' ||
        f.name === 'xl/sharedStrings.xml' ||
        f.name.startsWith('xl/worksheets/sheet'),
    });
  } catch {
    throw new ExcelError('File bukan Excel .xlsx yang valid.');
  }

  // Cari path sheet pertama lewat workbook.xml + relasinya; fallback ke sheet1.xml.
  let pathSheet = 'xl/worksheets/sheet1.xml';
  const wb = files['xl/workbook.xml'];
  const rels = files['xl/_rels/workbook.xml.rels'];
  if (wb && rels) {
    const rid = strFromU8(wb).match(/<sheet\b[^>]*\br:id="([^"]+)"/)?.[1];
    const relsXml = strFromU8(rels);
    const target = rid
      ? relsXml.match(new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]+)"`))?.[1] ??
        relsXml.match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${rid}"`))?.[1]
      : undefined;
    if (target) pathSheet = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  }
  const sheet = files[pathSheet];
  if (!sheet) throw new ExcelError('Sheet pertama tidak ditemukan di file Excel.');

  const shared: string[] = [];
  const ss = files['xl/sharedStrings.xml'];
  if (ss) for (const m of strFromU8(ss).matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(teksDariNode(m[1]));

  const baris: string[][] = [];
  for (const row of strFromU8(sheet).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const sel: string[] = [];
    for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1];
      const isi = c[2] ?? '';
      const ref = attrs.match(/\br="([A-Z]+)\d+"/)?.[1];
      const tipe = attrs.match(/\bt="(\w+)"/)?.[1];
      let nilai = '';
      if (tipe === 'inlineStr') nilai = teksDariNode(isi);
      else {
        const v = isi.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? '';
        if (tipe === 's') nilai = shared[Number(v)] ?? '';
        else if (tipe === 'str' || tipe === 'b') nilai = decodeXml(v);
        else nilai = angkaKeTeks(v);
      }
      const idx = ref ? indeksKolom(ref) : sel.length;
      sel[idx] = nilai;
    }
    baris.push(Array.from(sel, (v) => v ?? ''));
  }
  return baris;
}

export type BarisMentah = { nomorBaris: number; sel: (kolom: string) => string };

/**
 * Baca tabel dengan header di baris tak-kosong pertama. Semua kolomWajib harus ada (urutan bebas,
 * huruf besar/kecil diabaikan); kolom lain diabaikan supaya kolom tambahan di masa depan tidak merusak.
 * Dipakai oleh template praktikan dan template Asprak.
 */
export function bacaTabel(sheet: string[][], kolomWajib: readonly string[]): BarisMentah[] {
  const idxHeader = sheet.findIndex((r) => r.some((v) => v.trim() !== ''));
  if (idxHeader < 0) throw new ExcelError('File Excel kosong.');
  const header = sheet[idxHeader].map((h) => h.trim().toLowerCase());
  const hilang = kolomWajib.filter((k) => !header.includes(k));
  if (hilang.length) {
    throw new ExcelError(`Kolom wajib tidak ditemukan: ${hilang.join(', ')}. Gunakan template dari aplikasi.`);
  }
  const hasil: BarisMentah[] = [];
  sheet.slice(idxHeader + 1).forEach((r) => {
    if (!r.some((v) => v.trim() !== '')) return; // lewati baris kosong
    // Nomor urut data mulai dari 1 (bukan nomor baris Excel yang dimulai dari 2 karena ada header).
    hasil.push({ nomorBaris: hasil.length + 1, sel: (k) => r[header.indexOf(k)] ?? '' });
  });
  if (hasil.length === 0) throw new ExcelError('Tidak ada baris data di bawah header.');
  if (hasil.length > MAKS_BARIS) {
    throw new ExcelError(`Maksimal ${MAKS_BARIS} baris per file. File ini berisi ${hasil.length} baris.`);
  }
  return hasil;
}

/** Ubah isi sheet menjadi baris import praktikan. */
export function barisDariSheet(sheet: string[][]): BarisImport[] {
  return bacaTabel(sheet, KOLOM_TEMPLATE).map(({ nomorBaris, sel }) => ({
    id: `r${nomorBaris}`,
    nomorBaris,
    data: {
      nama: sel('nama').trim().replace(/\s+/g, ' '),
      nim: sel('nim').trim(),
      email: sel('email').trim().toLowerCase(),
      password: sel('password'), // password tidak di-trim: spasi bisa disengaja
      kelas: sel('kelas').trim().toUpperCase(),
    },
    keputusan: 'terima',
    masalah: [],
  }));
}

// Validasi

export const POLA_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const POLA_NIM = /^[0-9]{5,20}$/;

/** Masalah satu baris tanpa melihat baris lain. */
export function masalahBaris(d: DataBaris): string[] {
  const m: string[] = [];
  if (!d.nama) m.push('Nama kosong');
  // Batas yang sama dengan firestore.rules (users.nama 3–100 karakter).
  else if (d.nama.length < 3 || d.nama.length > 100) m.push('Nama harus 3–100 karakter');
  if (!d.nim) m.push('NIM kosong');
  else if (!POLA_NIM.test(d.nim)) m.push('NIM harus 5–20 digit angka');
  if (!d.email) m.push('Email kosong');
  else if (!POLA_EMAIL.test(d.email)) m.push('Format email tidak valid');
  if (d.password && d.password.length < PASSWORD_MIN) m.push(`Password minimal ${PASSWORD_MIN} karakter`);
  if (!d.kelas) m.push('Kelas kosong');
  else if (!kodeKelasValid(d.kelas)) m.push('Kode kelas tidak valid (contoh: A1–F2 atau A–E)');
  return m;
}

/**
 * Validasi ulang semua baris: masalah per baris + duplikat NIM/email di dalam file.
 * Duplikat hanya dihitung di antara baris yang DITERIMA, jadi menolak salah satunya menghapus tanda duplikat.
 * NIM/email yang sudah terdaftar di database diperiksa ulang oleh backend (hasilnya tampil per baris).
 */
export function validasiSemua(baris: BarisImport[]): BarisImport[] {
  const hitungNim = new Map<string, number>();
  const hitungEmail = new Map<string, number>();
  for (const b of baris) {
    if (b.keputusan !== 'terima') continue;
    if (b.data.nim) hitungNim.set(b.data.nim, (hitungNim.get(b.data.nim) ?? 0) + 1);
    if (b.data.email) hitungEmail.set(b.data.email, (hitungEmail.get(b.data.email) ?? 0) + 1);
  }
  return baris.map((b) => {
    const m = masalahBaris(b.data);
    if (b.keputusan === 'terima') {
      if (b.data.nim && (hitungNim.get(b.data.nim) ?? 0) > 1) m.push('NIM duplikat di file');
      if (b.data.email && (hitungEmail.get(b.data.email) ?? 0) > 1) m.push('Email duplikat di file');
    }
    return { ...b, masalah: m };
  });
}

export type RingkasanReview = { total: number; valid: number; invalid: number; ditolak: number };

export function ringkasReview(baris: BarisImport[]): RingkasanReview {
  let valid = 0;
  let invalid = 0;
  let ditolak = 0;
  for (const b of baris) {
    if (b.keputusan === 'tolak') ditolak++;
    else if (b.masalah.length) invalid++;
    else valid++;
  }
  return { total: baris.length, valid, invalid, ditolak };
}

// Template .xlsx

function escXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function hurufKolom(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/**
 * Membuat .xlsx sederhana (satu sheet, semua sel teks inline) — dipakai untuk template unduhan.
 * Semua sel disimpan sebagai TEKS supaya NIM panjang tidak diubah Excel menjadi notasi ilmiah.
 */
export function buatXlsx(rows: string[][], namaSheet = 'Praktikan'): Uint8Array {
  const sheetRows = rows
    .map(
      (r, ri) =>
        `<row r="${ri + 1}">` +
        r
          .map(
            (v, ci) =>
              `<c r="${hurufKolom(ci)}${ri + 1}" t="inlineStr"><is><t xml:space="preserve">${escXml(v)}</t></is></c>`,
          )
          .join('') +
        '</row>',
    )
    .join('');
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  return zipSync(
    {
      '[Content_Types].xml': strToU8(
        xml +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
          '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
          '</Types>',
      ),
      '_rels/.rels': strToU8(
        xml +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
          '</Relationships>',
      ),
      'xl/workbook.xml': strToU8(
        xml +
          '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
          `<sheets><sheet name="${escXml(namaSheet)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
      'xl/_rels/workbook.xml.rels': strToU8(
        xml +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
          '</Relationships>',
      ),
      'xl/worksheets/sheet1.xml': strToU8(
        xml +
          '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
          `<sheetData>${sheetRows}</sheetData></worksheet>`,
      ),
    },
    { level: 6 },
  );
}

/** Template unduhan: header + 2 baris contoh FIKTIF (sesuai contoh di dokumen SRS). */
export function buatTemplatePraktikan(): Uint8Array {
  return buatXlsx([
    [...KOLOM_TEMPLATE],
    ['Andi Pratama', '2110001', 'andi@example.com', 'InitialPass123!', 'A'],
    ['Budi Santoso', '2110002', 'budi@example.com', 'InitialPass456!', 'B'],
  ]);
}
