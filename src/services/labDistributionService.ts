// SRS-40 & SRS-41 — Service distribusi (Programmer 2: UI, parsing, validasi awal, integrasi endpoint,
// dan logika backend). Dikerjakan paralel dengan SRS-37 (PM); perubahan role system dan
// firestore.rules WAJIB dikoordinasikan dengan PM lebih dulu.
// Aplikasi TIDAK menulis akun maupun keanggotaan kelas sendiri. Semua perubahan dikirim ke backend
// tepercaya (Cloud Functions + Firebase Admin SDK) yang memvalidasi ulang semua data dari aplikasi.
//
// ALUR BACKEND (disepakati dengan PM), berlaku untuk ketiga endpoint:
//   1. Aslab mengunggah Excel; aplikasi mem-parsing & memvalidasi awal, lalu mengirim baris yang diterima.
//   2. Backend memverifikasi ID token dan memastikan role pemanggil = aslab.
//   3. Backend memeriksa wewenang Aslab atas kelas yang dituju. Keputusan tim: Aslab = super admin,
//      berwenang atas SEMUA kelas (lihat functions/src/wewenang.ts).
//   4. Backend membuat akun Firebase Authentication (khusus /bulkImportPraktikan).
//   5. Backend membuat/memperbarui profil & keanggotaan di Firestore.
//
// KONTRAK DRAF. Semua: POST {EXPO_PUBLIC_BACKEND_URL}/<endpoint>,
// header Authorization: Bearer <Firebase ID token>, body JSON, jobId sama untuk kirim ulang (idempotency).
// Error umum: 401 token tidak valid, 403 bukan aslab / di luar cakupan → aplikasi menampilkan pesan.
//
// 1. /bulkImportPraktikan (SRS-40, dokumen Sprint 4 bagian 7.2)
//    Body:  { jobId, praktikum, rows: [{ nama, nim, email, password, kelas }] }
//    Respon: { total, success, failed, results: [{ key: nim, status, reason? }] }  — TANPA password.
//    Backend per baris: buat akun Auth, lalu dalam satu batch tulis 3 lokasi (sama seperti addPeserta):
//      a. users/{uid}                        { nama, nim, email, role: 'praktikan', kelasIds: [kelasId] }
//      b. classes/{kelasId}.pesertaIds       arrayUnion(uid)
//      c. classes/{kelasId}/peserta/{uid}    { nama, nim, ditambahkanPada }
//    kelasId = `${slugPraktikum(praktikum)}_${kelas}`. Tolak baris bila: kelas belum ada, Aslab tidak
//    berwenang, NIM/email sudah terdaftar, atau bentrok kelas lain di praktikum yang sama.
//    Password tidak pernah dikembalikan maupun dicatat di log.
//
// 2. /distribusiAsprak (SRS-41, akun Asprak SUDAH ADA)
//    Body:  { jobId, praktikum, rows: [{ email, kelas }] }
//    Respon: { total, success, failed, results: [{ key: email, status, reason? }] }
//    Backend: cari akun dari email (harus role asisten), tambahkan ke classes.asistenIds,
//    tolak bila sudah terdaftar di kelas itu atau melebihi MAKS_ASISTEN_KELAS.
//
// 3. /pindahAnggota (SRS-41)
//    Body:  { jobId, jenis: 'praktikan'|'asprak', dariKelasId, keKelasId, uids: string[] }
//    Respon: { total, success, failed, results: [{ key: uid, status, reason? }] }
//    Backend: dalam satu transaksi keluarkan dari kelas asal & masukkan ke kelas tujuan, menjaga
//    pesertaIds/asistenIds, subkoleksi peserta, dan users.kelasIds tetap konsisten. TIDAK mengubah
//    sessions, attendances, maupun riwayat; anggota yang sudah ada di tujuan dilewati.
//
// Selama EXPO_PUBLIC_BACKEND_URL kosong, service berjalan dalam MODE SIMULASI: tidak ada data yang
// ditulis. Layar menampilkan label simulasi dengan jelas.
import { getIdToken } from '@react-native-firebase/auth';
import { collection, getDocs, query, where } from '@react-native-firebase/firestore';
import { File, Paths } from 'expo-file-system';

import { auth, db } from '../lib/firebase';
import type { ClassDoc } from '../lib/types';
import { buatTemplateAsprak } from '../utils/excelAsprak';
import { buatTemplatePraktikan, type BarisImport } from '../utils/excelPraktikan';
import type { BarisAsprak } from '../utils/excelAsprak';
import { slugPraktikum } from './classService';

const URL_BACKEND = (process.env.EXPO_PUBLIC_BACKEND_URL?.trim() ?? '').replace(/\/+$/, '');
const BATAS_WAKTU_MS = 120_000;

export const MODE_SIMULASI = URL_BACKEND === '';

export type StatusHasil = 'success' | 'failed' | 'simulasi';

/** key = NIM (praktikan), email (Asprak), atau uid (pindah anggota). */
export type HasilBaris = { key: string; status: StatusHasil; reason?: string };

export type HasilProses = {
  total: number;
  success: number;
  failed: number;
  results: HasilBaris[];
  simulasi: boolean;
};

export class ImportError extends Error {}

const PESAN_PERLU_BUILD = 'Fitur ini butuh versi aplikasi terbaru. Pasang dev build EAS terbaru lalu coba lagi.';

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

/** ID job baru per konfirmasi. Dipakai ulang saat kirim ulang supaya backend tidak memproses dua kali. */
export function buatJobId(awalan: string): string {
  const acak = Math.random().toString(36).slice(2, 10);
  return `${awalan}_${Date.now().toString(36)}_${acak}`;
}

// ── Pemanggilan backend ───────────────────────────────────────────────────────

async function panggilBackend(endpoint: string, body: object, keys: string[]): Promise<HasilProses> {
  if (keys.length === 0) throw new ImportError('Tidak ada data yang siap dikirim.');

  if (MODE_SIMULASI) {
    await new Promise((r) => setTimeout(r, 600));
    return {
      total: keys.length,
      success: 0,
      failed: 0,
      simulasi: true,
      results: keys.map((key) => ({
        key,
        status: 'simulasi',
        reason: 'Mode simulasi: backend belum terhubung, tidak ada data yang diubah.',
      })),
    };
  }

  const user = auth.currentUser;
  if (!user) throw new ImportError('Sesi login berakhir. Silakan masuk lagi.');
  const token = await getIdToken(user);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), BATAS_WAKTU_MS);
  let res: Response;
  try {
    res = await fetch(`${URL_BACKEND}/${endpoint}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (e) {
    throw new ImportError(
      (e as Error)?.name === 'AbortError'
        ? 'Server terlalu lama merespons. Kirim ulang: data yang sudah diproses tidak akan digandakan.'
        : 'Tidak dapat menghubungi server. Periksa koneksi internet lalu kirim ulang.',
    );
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 401 || res.status === 403) throw new ImportError('Akun ini tidak berwenang melakukan aksi ini.');
  if (!res.ok) throw new ImportError(`Server menolak permintaan (kode ${res.status}). Coba lagi nanti.`);

  const data = (await res.json().catch(() => null)) as { results?: unknown } | null;
  if (!data || !Array.isArray(data.results)) throw new ImportError('Respon server tidak dikenali.');
  // Hanya ambil field yang diharapkan; abaikan field lain dari server.
  const results: HasilBaris[] = (data.results as Record<string, unknown>[]).map((r) => ({
    key: String(r.key ?? ''),
    status: r.status === 'success' ? 'success' : 'failed',
    reason: r.reason ? String(r.reason) : undefined,
  }));
  return {
    total: results.length,
    success: results.filter((r) => r.status === 'success').length,
    failed: results.filter((r) => r.status === 'failed').length,
    results,
    simulasi: false,
  };
}

/** SRS-40: kirim baris praktikan yang DITERIMA & VALID. Password hanya ada di body request HTTPS ini. */
export function kirimImportPraktikan(input: { jobId: string; praktikum: string; baris: BarisImport[] }) {
  const rows = input.baris.map(({ data: d }) => ({
    nama: d.nama,
    nim: d.nim,
    email: d.email,
    password: d.password,
    kelas: d.kelas,
  }));
  return panggilBackend(
    'bulkImportPraktikan',
    { jobId: input.jobId, praktikum: input.praktikum, rows },
    rows.map((r) => r.nim),
  );
}

/** SRS-41: tambahkan Asprak (akun yang sudah ada) ke kelas. */
export function kirimDistribusiAsprak(input: { jobId: string; praktikum: string; baris: BarisAsprak[] }) {
  const rows = input.baris.map(({ data: d }) => ({ email: d.email, kelas: d.kelas }));
  return panggilBackend(
    'distribusiAsprak',
    { jobId: input.jobId, praktikum: input.praktikum, rows },
    rows.map((r) => r.email),
  );
}

export type JenisAnggota = 'praktikan' | 'asprak';

/** SRS-41: pindahkan anggota antar kelas tanpa mengubah jadwal sesi maupun riwayat presensi. */
export function kirimPindahAnggota(input: {
  jobId: string;
  jenis: JenisAnggota;
  dariKelasId: string;
  keKelasId: string;
  uids: string[];
}) {
  return panggilBackend('pindahAnggota', input, input.uids);
}

// ── Data baca (read-only) ─────────────────────────────────────────────────────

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

// ── Template ──────────────────────────────────────────────────────────────────

/** Simpan template .xlsx ke cache lalu buka lembar bagikan (Simpan ke Drive/Files, kirim, dll). */
export async function bagikanTemplate(jenis: 'praktikan' | 'asprak'): Promise<void> {
  const Sharing = muatSharing();
  const nama = jenis === 'praktikan' ? 'template_import_praktikan.xlsx' : 'template_distribusi_asprak.xlsx';
  const file = new File(Paths.cache, nama);
  if (file.exists) file.delete();
  file.create();
  await file.write(jenis === 'praktikan' ? buatTemplatePraktikan() : buatTemplateAsprak());
  if (!(await Sharing.isAvailableAsync())) {
    throw new ImportError('Fitur bagikan file tidak tersedia di perangkat ini.');
  }
  await Sharing.shareAsync(file.uri, {
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    dialogTitle: jenis === 'praktikan' ? 'Simpan template import praktikan' : 'Simpan template distribusi Asprak',
    UTI: 'org.openxmlformats.spreadsheetml.sheet',
  });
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
