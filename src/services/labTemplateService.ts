// FILE AKMAL (feat/aslab-lab-management) — SRS-39.
// Template unduhan + pembacaan file bulk lab (.xlsx / .xls / .csv) di perangkat.
// Modul native (expo-document-picker, expo-sharing) dimuat dinamis supaya aplikasi tidak crash di
// development build lama yang belum memuatnya; pengguna mendapat pesan yang jelas.
import { requireOptionalNativeModule } from 'expo-modules-core';
import { Directory, File, Paths } from 'expo-file-system';
import * as XLSX from 'xlsx';

import {
  BARIS_CONTOH_TEMPLATE,
  BATAS_LAB,
  KOLOM_TEMPLATE_LAB,
  parseLembarLab,
  type HasilParseLembar,
} from '../utils/labSchema';
import { createAppError } from './serviceUtils';

const NAMA_LEMBAR_DATA = 'Template Lab';
const NAMA_LEMBAR_PETUNJUK = 'Petunjuk';
const NAMA_FILE_TEMPLATE = 'template-lab.xlsx';
const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const EKSTENSI_DIDUKUNG = ['.xlsx', '.xls', '.csv'];

const MODUL_HILANG =
  'Fitur ini butuh modul native yang belum ada di build aplikasi ini. Minta tim membuat development build terbaru (npx expo run:android).';

/**
 * Cek modul native SEBELUM di-import. `import('expo-sharing')` pada build lama yang belum memuat modulnya
 * melempar "Cannot find native module 'ExpoSharing'" dari dalam loader Metro, dan di mode dev itu langsung
 * jadi layar merah meski ada try/catch. Dengan cek ini modul yang tidak ada tidak pernah di-import.
 */
function modulNativeAda(nama: 'ExpoSharing' | 'ExpoDocumentPicker'): boolean {
  try {
    return requireOptionalNativeModule(nama) != null;
  } catch {
    return false;
  }
}

function modulHilang(e: unknown): boolean {
  return e instanceof Error && /Cannot find native module|ExpoDocumentPicker|ExpoSharing/.test(e.message);
}

// ─── Template ─────────────────────────────────────────────────────────────────

/** Isi workbook template: lembar data (judul kolom + 2 contoh fiktif) dan lembar petunjuk. */
export function buatWorkbookTemplateLab(): XLSX.WorkBook {
  const header = KOLOM_TEMPLATE_LAB.map((k) => k.header);
  const data = XLSX.utils.aoa_to_sheet([header, ...BARIS_CONTOH_TEMPLATE.map((baris) => [...baris])]);
  data['!cols'] = [
    { wch: 8 }, { wch: 22 }, { wch: 24 }, { wch: 11 }, { wch: 12 }, { wch: 12 }, { wch: 8 }, { wch: 12 }, { wch: 30 },
  ];

  const petunjuk = XLSX.utils.aoa_to_sheet([
    ['Petunjuk pengisian template lab'],
    [''],
    ['kolom', 'wajib', 'aturan'],
    ['kode', 'ya', 'Huruf besar/angka tanpa spasi, maksimal 10 karakter, unik (mis. B, C, AP, LAB1).'],
    ['nama', 'ya', `${BATAS_LAB.namaMin}–${BATAS_LAB.namaMaks} karakter, unik.`],
    ['lokasi', 'tidak', `Keterangan lokasi/gedung, maksimal ${BATAS_LAB.lokasiMaks} karakter.`],
    ['kapasitas', 'ya', `Bilangan bulat ${BATAS_LAB.kapasitasMin}–${BATAS_LAB.kapasitasMaks}.`],
    ['latitude', 'ya', 'Angka -90 sampai 90 (titik atau koma desimal).'],
    ['longitude', 'ya', 'Angka -180 sampai 180.'],
    ['radius', 'ya', `Radius presensi dalam meter, ${BATAS_LAB.radiusMin}–${BATAS_LAB.radiusMaks}.`],
    ['grace_menit', 'tidak', `Toleransi keterlambatan (menit, 0–${BATAS_LAB.graceMaks}). Kosongkan untuk default.`],
    [
      'mata_kuliah',
      'tidak',
      `Opsional. Lab adalah ruangan fisik yang boleh dipakai mata kuliah mana pun, jadi kosongkan bila tidak ada pembatasan. Bila diisi, pisahkan dengan titik koma (;), mis. Basis Data; Pemrograman Web; sesi di lab ini hanya untuk mata kuliah yang tercantum. Maksimal ${BATAS_LAB.mataKuliahMaks} per lab, tiap nama maksimal ${BATAS_LAB.namaMataKuliahMaks} karakter.`,
    ],
    [''],
    [`Maksimal ${BATAS_LAB.barisImportMaks} baris data per file. Hapus dua baris contoh sebelum mengunggah (baris contoh yang tidak diubah akan ditolak aplikasi).`],
    ['Kolom mata_kuliah boleh dikosongkan pada sebagian atau semua baris (contoh baris kedua dikosongkan).'],
    ['Setiap baris akan ditinjau (edit / terima / tolak) di aplikasi sebelum disimpan.'],
  ]);
  petunjuk['!cols'] = [{ wch: 14 }, { wch: 8 }, { wch: 90 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, data, NAMA_LEMBAR_DATA);
  XLSX.utils.book_append_sheet(wb, petunjuk, NAMA_LEMBAR_PETUNJUK);
  return wb;
}

type HasilSimpanFolder = 'tersimpan' | 'batal' | 'tidak-tersedia';

/**
 * Minta pengguna memilih folder tujuan (mis. Downloads) lalu tulis template di sana (expo-file-system).
 *  - 'tersimpan'      : file sudah ditulis di folder pilihan.
 *  - 'batal'          : pengguna menutup pemilih folder tanpa memilih.
 *  - 'tidak-tersedia' : API pemilih folder tidak ada / gagal di perangkat ini, pemanggil memakai cadangan.
 */
async function simpanKeFolderPilihan(bytes: Uint8Array): Promise<HasilSimpanFolder> {
  const pemilih = (Directory as unknown as { pickDirectoryAsync?: () => Promise<Directory | null | undefined> })
    .pickDirectoryAsync;
  if (typeof pemilih !== 'function') return 'tidak-tersedia';
  try {
    const folder = (await pemilih.call(Directory)) as
      | (Directory & { createFile: (nama: string, mime: string | null) => File })
      | null
      | undefined;
    if (!folder) return 'batal';
    const tujuan = folder.createFile(NAMA_FILE_TEMPLATE.replace(/\.xlsx$/, ''), MIME_XLSX);
    await tujuan.write(bytes);
    return 'tersimpan';
  } catch (e) {
    if (e instanceof Error && /cancel|dismiss|batal/i.test(e.message)) return 'batal';
    return 'tidak-tersedia';
  }
}

/** 'folder' = disimpan langsung ke folder pilihan; 'bagikan' = lewat lembar bagikan; 'batal' = dibatalkan. */
export type HasilUnduhTemplate = 'folder' | 'bagikan' | 'batal';

/**
 * Unduh template: utamanya pilih folder lalu simpan langsung. Bila pemilih folder tidak tersedia atau gagal,
 * cadangannya lembar bagikan sistem (expo-sharing).
 */
export async function bagikanTemplateLab(): Promise<HasilUnduhTemplate> {
  const bytes = new Uint8Array(
    XLSX.write(buatWorkbookTemplateLab(), { bookType: 'xlsx', type: 'array' }) as ArrayBuffer,
  );

  const hasilFolder = await simpanKeFolderPilihan(bytes);
  if (hasilFolder === 'tersimpan') return 'folder';
  if (hasilFolder === 'batal') return 'batal';

  // Cadangan: lembar bagikan. Modul native dicek dulu supaya build lama tidak memunculkan layar merah.
  if (!modulNativeAda('ExpoSharing')) throw createAppError('app/unsupported', MODUL_HILANG);

  const berkas = new File(Paths.cache, NAMA_FILE_TEMPLATE);
  if (!berkas.exists) berkas.create();
  await berkas.write(bytes);

  try {
    const Sharing = await import('expo-sharing');
    if (!(await Sharing.isAvailableAsync())) {
      throw createAppError('app/unsupported', 'Berbagi file tidak tersedia di perangkat ini.');
    }
    await Sharing.shareAsync(berkas.uri, {
      mimeType: MIME_XLSX,
      dialogTitle: 'Simpan template lab',
      UTI: 'org.openxmlformats.spreadsheetml.sheet',
    });
    return 'bagikan';
  } catch (e) {
    if (modulHilang(e)) throw createAppError('app/unsupported', MODUL_HILANG);
    throw e;
  }
}

// ─── Unggah ───────────────────────────────────────────────────────────────────

export type FileLabTerbaca = HasilParseLembar & { namaFile: string };

/**
 * Pilih file lewat pemilih dokumen lalu urai menjadi baris review.
 * Mengembalikan null jika pengguna membatalkan. Melempar Error ber-pesan siap tampil untuk file bermasalah.
 */
export async function pilihDanBacaFileLab(): Promise<FileLabTerbaca | null> {
  let aset: { uri: string; name: string; size?: number | null } | undefined;
  if (!modulNativeAda('ExpoDocumentPicker')) throw createAppError('app/unsupported', MODUL_HILANG);
  try {
    const DocumentPicker = await import('expo-document-picker');
    const hasil = await DocumentPicker.getDocumentAsync({
      type: '*/*',
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (hasil.canceled) return null;
    aset = hasil.assets[0];
  } catch (e) {
    if (modulHilang(e)) throw createAppError('app/unsupported', MODUL_HILANG);
    throw e;
  }
  if (!aset) return null;

  const nama = aset.name ?? 'file';
  if (!EKSTENSI_DIDUKUNG.some((ext) => nama.toLowerCase().endsWith(ext))) {
    throw createAppError('app/invalid-input', 'Format file tidak didukung. Gunakan .xlsx, .xls, atau .csv.');
  }
  if (typeof aset.size === 'number' && aset.size > BATAS_LAB.ukuranFileMaks) {
    throw createAppError('app/invalid-input', 'Ukuran file melebihi 1 MB. Kurangi jumlah baris.');
  }

  const bytes = await new File(aset.uri).bytes();
  if (bytes.byteLength > BATAS_LAB.ukuranFileMaks) {
    throw createAppError('app/invalid-input', 'Ukuran file melebihi 1 MB. Kurangi jumlah baris.');
  }

  let lembar: unknown[][];
  try {
    const wb = XLSX.read(bytes, { type: 'array' });
    const namaLembar = wb.SheetNames.includes(NAMA_LEMBAR_DATA) ? NAMA_LEMBAR_DATA : wb.SheetNames[0];
    if (!namaLembar) throw new Error('kosong');
    lembar = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[namaLembar], {
      header: 1,
      blankrows: true,
      defval: '',
    });
  } catch {
    throw createAppError('app/invalid-input', 'File tidak dapat dibaca. Pastikan file Excel/CSV tidak rusak.');
  }

  try {
    return { ...parseLembarLab(lembar), namaFile: nama };
  } catch (e) {
    throw createAppError('app/invalid-input', e instanceof Error ? e.message : 'Isi file tidak valid.');
  }
}
