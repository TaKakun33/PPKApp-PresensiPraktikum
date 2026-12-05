// SRS-40 & SRS-41 — Service distribusi (Programmer 2).
// Semua penulisan lewat backend Next.js di Vercel (folder backend/, sama dengan backend Midtrans) yang memakai
// Firebase Admin SDK. Backend memverifikasi token + role `aslab`, memvalidasi ulang setiap baris, lalu menulis:
//   import praktikan → akun Auth + nimIndex + users + classes.pesertaIds + classes/{id}/peserta
//   distribusi Asprak → classes.asistenIds (akun asisten yang sudah ada, kuota MAKS_ASISTEN_KELAS)
//   pindah anggota   → satu transaksi per anggota; sesi, jadwal, dan presensi tidak disentuh
// Dengan begitu firestore.rules tidak perlu membuka izin tulis users/classes untuk klien, dan pembuatan
// akun tidak kena batas ±100 akun/jam milik Firebase Auth di sisi klien.
// Endpoint (base URL = EXPO_PUBLIC_PAYMENT_API_URL, backend yang sama dengan pembayaran):
//   POST /api/distribusi/import-praktikan { praktikum, rows: [{ nama, nim, email, password, kelas }] }
//   POST /api/distribusi/asprak           { praktikum, rows: [{ email, kelas }] }
//   POST /api/distribusi/pindah           { jenis, dariKelasId, keKelasId, uids }
//   GET  /api/distribusi/anggota?kelasId=..&jenis=praktikan|asprak
//   Respon: { ok, total, success, failed, results: [{ key, status, reason? }] } (tanpa password).
// Data dikirim per potongan (maks. 25 baris) supaya progres terlihat dan tidak melewati batas waktu server.
import { getIdToken } from '@react-native-firebase/auth';
import { collection, getDocs, getDocsFromCache, query, where } from '@react-native-firebase/firestore';
import { Directory, File, Paths } from 'expo-file-system';

import { auth, db } from '../lib/firebase';
import type { ClassDoc } from '../lib/types';
import { buatTemplateAsprak, type BarisAsprak } from '../utils/excelAsprak';
import { buatTemplatePraktikan, type BarisImport } from '../utils/excelPraktikan';
import { slugPraktikum } from './classService';

export type StatusHasil = 'success' | 'failed';

/** key = NIM (praktikan), email (Asprak), atau uid (pindah anggota). */
export type HasilBaris = { key: string; status: StatusHasil; reason?: string };

export type HasilProses = { total: number; success: number; failed: number; results: HasilBaris[] };

/** Dipanggil setiap satu potongan selesai, untuk teks "Memproses 25/198". */
export type OnProgres = (selesai: number, total: number) => void;

export type JenisAnggota = 'praktikan' | 'asprak';

export type Anggota = { uid: string; nama: string; sub: string };

export class ImportError extends Error {}

const PESAN_PERLU_BUILD = 'Fitur ini butuh versi aplikasi terbaru. Pasang dev build EAS terbaru lalu coba lagi.';
const URL_BACKEND = (process.env.EXPO_PUBLIC_PAYMENT_API_URL ?? '').trim().replace(/\/+$/, '');
const UKURAN_POTONGAN = 25;
const BATAS_WAKTU_MS = 90_000;

function ringkas(results: HasilBaris[]): HasilProses {
  const success = results.filter((r) => r.status === 'success').length;
  return { total: results.length, success, failed: results.length - success, results };
}

// Pemanggilan backend

export async function panggil<T>(path: string, init: { method: 'GET' | 'POST' | 'DELETE'; body?: object }): Promise<T> {
  if (!URL_BACKEND) {
    throw new ImportError('URL backend belum diatur. Isi EXPO_PUBLIC_PAYMENT_API_URL di .env dengan domain Vercel.');
  }
  const user = auth.currentUser;
  if (!user) throw new ImportError('Sesi login berakhir. Silakan masuk lagi.');
  const token = await getIdToken(user);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), BATAS_WAKTU_MS);
  let res: Response;
  try {
    res = await fetch(`${URL_BACKEND}${path}`, {
      method: init.method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: ctrl.signal,
    });
  } catch (e) {
    throw new ImportError(
      (e as Error)?.name === 'AbortError'
        ? 'Server terlalu lama merespons. Cek hasil di daftar kelas, lalu ulangi baris yang belum masuk.'
        : 'Tidak dapat menghubungi server. Periksa koneksi internet lalu coba lagi.',
    );
  } finally {
    clearTimeout(timer);
  }

  const json = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string } & T) | null;
  if (!res.ok || !json || json.ok === false) {
    throw new ImportError(json?.message ?? `Server menolak permintaan (kode ${res.status}).`);
  }
  return json;
}

/** Hanya field yang diharapkan; field lain dari server diabaikan. */
function bersihkan(results: unknown): HasilBaris[] {
  if (!Array.isArray(results)) throw new ImportError('Respon server tidak dikenali.');
  return (results as Record<string, unknown>[]).map((r) => ({
    key: String(r.key ?? ''),
    status: r.status === 'success' ? 'success' : 'failed',
    reason: r.reason ? String(r.reason) : undefined,
  }));
}

/**
 * Kirim per potongan. Bila potongan pertama gagal total (mis. bukan Aslab / URL kosong), error tampil di layar.
 * Bila potongan berikutnya gagal, baris potongan itu dan sisanya ditandai gagal dengan alasannya, supaya bisa
 * diulang lewat "Ulangi baris gagal".
 */
async function kirimPerPotongan<T>(
  items: T[],
  kunci: (item: T) => string,
  kirim: (potongan: T[]) => Promise<HasilBaris[]>,
  onProgres?: OnProgres,
): Promise<HasilProses> {
  if (items.length === 0) throw new ImportError('Tidak ada data yang siap dikirim.');
  const results: HasilBaris[] = [];
  for (let i = 0; i < items.length; i += UKURAN_POTONGAN) {
    const potongan = items.slice(i, i + UKURAN_POTONGAN);
    try {
      results.push(...(await kirim(potongan)));
    } catch (e) {
      if (i === 0) throw e;
      const alasan = (e as Error)?.message ?? 'Gagal mengirim';
      results.push(...items.slice(i).map((x) => ({ key: kunci(x), status: 'failed' as const, reason: alasan })));
      onProgres?.(items.length, items.length);
      break;
    }
    onProgres?.(Math.min(i + UKURAN_POTONGAN, items.length), items.length);
  }
  return ringkas(results);
}

const kirimKe = (path: string, body: (potongan: unknown[]) => object) => async (potongan: unknown[]) =>
  bersihkan((await panggil<{ results: unknown }>(path, { method: 'POST', body: body(potongan) })).results);

// Pengelolaan kelas (tambah & hapus kelas lewat backend Admin SDK: Aslab & Asprak)

export async function buatKelasBackend(input: {
  praktikum: string;
  kode: string;
}): Promise<{ kelasId: string; kode: string; praktikum: string; praktikumId: string }> {
  return panggil<{ kelasId: string; kode: string; praktikum: string; praktikumId: string }>(
    '/api/distribusi/kelas',
    { method: 'POST', body: input },
  );
}

export async function hapusKelasBackend(kelasId: string): Promise<{ kelasId: string; removedPeserta: number }> {
  return panggil<{ kelasId: string; removedPeserta: number }>('/api/distribusi/kelas', {
    method: 'DELETE',
    body: { kelasId },
  });
}

// SRS-40: import praktikan & assign praktikan existing

/** SRS-40: buat akun praktikan baru atau masukkan praktikan lama ke kelasnya (aturan 1 kelas/matkul). */
export function importPraktikan(input: {
  praktikum: string;
  baris: BarisImport[];
  onProgres?: OnProgres;
}): Promise<HasilProses> {
  const rows = input.baris.map(({ data: d }) => ({
    nama: d.nama,
    nim: d.nim,
    email: d.email,
    password: d.password,
    kelas: d.kelas,
  }));
  return kirimPerPotongan(
    rows,
    (r) => r.nim,
    kirimKe('/api/distribusi/import-praktikan', (p) => ({ praktikum: input.praktikum, rows: p })),
    input.onProgres,
  );
}

/** Tempatkan praktikan yang sudah punya akun ke kelas berdasarkan NIM + kode kelas. */
export function assignPraktikanExisting(input: {
  praktikum: string;
  rows: { nim: string; kelas: string }[];
  onProgres?: OnProgres;
}): Promise<HasilProses> {
  return kirimPerPotongan(
    input.rows,
    (r) => r.nim,
    kirimKe('/api/distribusi/assign-praktikan', (p) => ({ praktikum: input.praktikum, rows: p })),
    input.onProgres,
  );
}

// SRS-41: distribusi Asprak

/** SRS-41: tambahkan Asprak (akun asisten yang sudah ada) ke kelas. */
export function distribusiAsprak(input: {
  praktikum: string;
  baris: BarisAsprak[];
  onProgres?: OnProgres;
}): Promise<HasilProses> {
  const rows = input.baris.map(({ data: d }) => ({ email: d.email, kelas: d.kelas }));
  return kirimPerPotongan(
    rows,
    (r) => r.email,
    kirimKe('/api/distribusi/asprak', (p) => ({ praktikum: input.praktikum, rows: p })),
    input.onProgres,
  );
}

// SRS-41: pindah anggota

/** SRS-41: pindahkan anggota antar kelas tanpa mengubah jadwal sesi maupun riwayat presensi. */
export function pindahAnggota(input: {
  jenis: JenisAnggota;
  asal: ClassDoc;
  tujuan: ClassDoc;
  uids: string[];
  onProgres?: OnProgres;
}): Promise<HasilProses> {
  return kirimPerPotongan(
    input.uids,
    (uid) => uid,
    kirimKe('/api/distribusi/pindah', (p) => ({
      jenis: input.jenis,
      dariKelasId: input.asal.id,
      keKelasId: input.tujuan.id,
      uids: p,
    })),
    input.onProgres,
  );
}

const kodeGalat = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? '');

/**
 * Praktikan satu kelas dibaca langsung dari classes/{kelasId}/peserta (nama + NIM), sama seperti Asprak.
 * Kalau server menolak (mis. kuota baca habis), pakai cache lokal supaya daftar yang pernah dimuat tetap tampil.
 */
async function ambilPraktikanDariFirestore(kelasId: string): Promise<Anggota[]> {
  const ref = collection(db, 'classes', kelasId, 'peserta');
  let snap: Awaited<ReturnType<typeof getDocs>>;
  try {
    snap = await getDocs(ref);
  } catch (e) {
    // Rules belum mengizinkan Aslab: biarkan pemanggil memakai jalur backend lama.
    if (kodeGalat(e).includes('permission-denied')) throw e;
    // Server gagal (kuota habis / offline): coba cache lokal.
    snap = await getDocsFromCache(ref);
    // Cache kosong berarti daftar belum pernah dimuat di perangkat ini, jangan tampilkan daftar kosong palsu.
    if (snap.empty) {
      if (kodeGalat(e).includes('resource-exhausted')) {
        throw new ImportError('Kuota baca database hari ini habis dan daftar belum tersimpan di perangkat. Coba lagi setelah kuota direset.');
      }
      throw e;
    }
  }
  return snap.docs
    .map((d) => {
      const data = (d.data() ?? {}) as { nama?: unknown; nim?: unknown };
      const nim = data.nim != null && String(data.nim).trim() !== '' ? String(data.nim) : '-';
      return {
        uid: d.id,
        nama: typeof data.nama === 'string' && data.nama !== '' ? data.nama : 'Praktikan',
        sub: `NIM ${nim}`,
      };
    })
    .sort((a, b) => a.nama.localeCompare(b.nama));
}

/** Anggota satu kelas (nama + NIM/email). Praktikan dari Firestore (klien); Asprak lewat backend karena butuh email dari users. */
export async function ambilAnggota(kelasId: string, jenis: JenisAnggota): Promise<Anggota[]> {
  if (jenis === 'praktikan') {
    try {
      return await ambilPraktikanDariFirestore(kelasId);
    } catch (e) {
      // Hanya permission-denied (rules belum di-deploy) yang jatuh ke backend; galat lain diteruskan.
      if (!kodeGalat(e).includes('permission-denied')) throw e;
    }
  }
  const q = `kelasId=${encodeURIComponent(kelasId)}&jenis=${jenis}`;
  const json = await panggil<{ anggota?: unknown }>(`/api/distribusi/anggota?${q}`, { method: 'GET' });
  if (!Array.isArray(json.anggota)) throw new ImportError('Respon server tidak dikenali.');
  return (json.anggota as Record<string, unknown>[]).map((a) => ({
    uid: String(a.uid ?? ''),
    nama: String(a.nama ?? ''),
    sub: String(a.sub ?? ''),
  }));
}

/** Keluarkan satu praktikan atau Asprak dari kelas lewat backend Admin SDK (ikut membersihkan enrollments). */
export async function hapusAnggotaKelas(input: {
  kelasId: string;
  uid: string;
  jenis?: JenisAnggota;
}): Promise<{ kelasId: string; uid: string; jenis: JenisAnggota }> {
  return panggil<{ kelasId: string; uid: string; jenis: JenisAnggota }>('/api/distribusi/anggota', {
    method: 'DELETE',
    body: {
      kelasId: input.kelasId,
      uid: input.uid,
      jenis: input.jenis ?? 'praktikan',
    },
  });
}

// Data baca (read-only)

/** Semua kelas satu mata kuliah, urut kode A–E. Hanya membaca; tidak menulis apa pun. */
export async function ambilKelasPraktikum(praktikum: string): Promise<ClassDoc[]> {
  const snap = await getDocs(query(collection(db, 'classes'), where('praktikumId', '==', slugPraktikum(praktikum))));
  return snap.docs
    .map((d) => {
      const v = (d.data() ?? {}) as Partial<ClassDoc>;
      const asistenIds = Array.isArray(v.asistenIds) ? v.asistenIds : v.asistenId ? [v.asistenId] : [];
      return {
        id: d.id,
        namaKelas: v.namaKelas ?? '',
        praktikum: v.praktikum ?? praktikum,
        asistenId: v.asistenId ?? '',
        asistenIds,
        pesertaIds: Array.isArray(v.pesertaIds) ? v.pesertaIds : [],
        kode: v.kode,
        praktikumId: v.praktikumId,
      };
    })
    .sort((a, b) => (a.kode ?? a.namaKelas).localeCompare(b.kode ?? b.namaKelas));
}

// Template & file

// Modul native dimuat saat dipakai, bukan saat file dibaca: dev build lama yang belum memuat modul
// ini tetap bisa membuka aplikasi (pola yang sama dengan QrScannerPresensi / ExpoCamera).
type ModulSharing = typeof import('expo-sharing');
type ModulPicker = typeof import('expo-document-picker');

function muatSharing(): ModulSharing {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-sharing') as ModulSharing;
  } catch {
    throw new ImportError(PESAN_PERLU_BUILD);
  }
}

export function muatDocumentPicker(): ModulPicker {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-document-picker') as ModulPicker;
  } catch {
    throw new ImportError(PESAN_PERLU_BUILD);
  }
}

const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

type HasilSimpanFolder = 'tersimpan' | 'batal' | 'tidak-tersedia';

/**
 * Minta pengguna memilih folder tujuan (mis. Downloads) lalu tulis template langsung di sana (expo-file-system),
 * sama seperti unduh template Bulk Lab.
 *  - 'tersimpan'      : file sudah ditulis di folder pilihan.
 *  - 'batal'          : pengguna menutup pemilih folder tanpa memilih.
 *  - 'tidak-tersedia' : API pemilih folder tidak ada / gagal di perangkat ini, pemanggil memakai cadangan.
 */
async function simpanKeFolderPilihan(bytes: Uint8Array, namaFile: string): Promise<HasilSimpanFolder> {
  const pemilih = (Directory as unknown as { pickDirectoryAsync?: () => Promise<Directory | null | undefined> })
    .pickDirectoryAsync;
  if (typeof pemilih !== 'function') return 'tidak-tersedia';
  try {
    const folder = (await pemilih.call(Directory)) as
      | (Directory & { createFile: (nama: string, mime: string | null) => File })
      | null
      | undefined;
    if (!folder) return 'batal';
    const tujuan = folder.createFile(namaFile.replace(/\.xlsx$/, ''), MIME_XLSX);
    await tujuan.write(bytes);
    return 'tersimpan';
  } catch (e) {
    if (e instanceof Error && /cancel|dismiss|batal/i.test(e.message)) return 'batal';
    return 'tidak-tersedia';
  }
}

/** 'folder' = tersimpan langsung ke folder pilihan; 'bagikan' = lewat lembar bagikan; 'batal' = dibatalkan. */
export type HasilUnduhTemplate = 'folder' | 'bagikan' | 'batal';

/**
 * Unduh template .xlsx: utamanya pilih folder (mis. Downloads) lalu simpan langsung ke HP.
 * Bila pemilih folder tidak tersedia atau gagal, cadangannya lembar bagikan sistem (expo-sharing).
 */
export async function bagikanTemplate(jenis: 'praktikan' | 'asprak'): Promise<HasilUnduhTemplate> {
  const nama = jenis === 'praktikan' ? 'template_import_praktikan.xlsx' : 'template_distribusi_asprak.xlsx';
  const bytes = jenis === 'praktikan' ? buatTemplatePraktikan() : buatTemplateAsprak();

  const hasilFolder = await simpanKeFolderPilihan(bytes, nama);
  if (hasilFolder === 'tersimpan') return 'folder';
  if (hasilFolder === 'batal') return 'batal';

  // Cadangan: lembar bagikan.
  const Sharing = muatSharing();
  const file = new File(Paths.cache, nama);
  if (file.exists) file.delete();
  file.create();
  await file.write(bytes);
  if (!(await Sharing.isAvailableAsync())) {
    throw new ImportError('Fitur simpan/bagikan file tidak tersedia di perangkat ini.');
  }
  await Sharing.shareAsync(file.uri, {
    mimeType: MIME_XLSX,
    dialogTitle: jenis === 'praktikan' ? 'Simpan template import praktikan' : 'Simpan template distribusi Asprak',
    UTI: 'org.openxmlformats.spreadsheetml.sheet',
  });
  return 'bagikan';
}

/** Pilih file .xlsx lalu kembalikan isinya. Salinan di cache dihapus segera setelah dibaca. */
export async function pilihFileXlsx(): Promise<{ nama: string; bytes: Uint8Array } | null> {
  const DocumentPicker = muatDocumentPicker();
  const pilih = await DocumentPicker.getDocumentAsync({
    type: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/octet-stream'],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (pilih.canceled || !pilih.assets?.[0]) return null;
  const aset = pilih.assets[0];
  const salinan = new File(aset.uri);
  try {
    if (!aset.name.toLowerCase().endsWith('.xlsx')) {
      throw new ImportError('Pilih file Excel berformat .xlsx (unduh template bila perlu).');
    }
    if ((aset.size ?? salinan.size ?? 0) > 2 * 1024 * 1024) throw new ImportError('Ukuran file maksimal 2 MB.');
    return { nama: aset.name, bytes: await salinan.bytes() };
  } finally {
    try {
      if (salinan.exists) salinan.delete();
    } catch {
      // abaikan: cache dibersihkan sistem
    }
  }
}
