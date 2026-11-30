// SRS-40 — Service bulk account import praktikan (bagian UI/integrasi, Programmer 2).
// Aplikasi TIDAK membuat akun sendiri. Baris yang sudah ditinjau Aslab dikirim ke backend tepercaya
// (usulan: Cloud Function + Firebase Admin SDK, milik PM). Backend memverifikasi ID token & role,
// memvalidasi ulang, membuat akun Auth + profil users/{uid}, lalu menempatkan praktikan ke kelasnya.
//
// Kontrak (draf, mengikuti dokumen Sprint 4 bagian 7.2 — final disepakati bersama PM):
//   POST {EXPO_PUBLIC_BULK_IMPORT_URL}
//   Header: Authorization: Bearer <Firebase ID token>, Content-Type: application/json
//   Body:   { importJobId, praktikum, rows: [{ nama, nim, email, password, kelas }] }
//   Respon: { total, success, failed, results: [{ nim, email, status: 'success'|'failed', reason? }] }
// Respon TIDAK boleh berisi password. importJobId sama untuk kirim ulang (idempotency).
//
// Selama URL belum diisi, service berjalan dalam MODE SIMULASI: tidak ada akun yang dibuat,
// hanya untuk mencoba alur UI. Layar menampilkan label simulasi dengan jelas.
import { getIdToken } from '@react-native-firebase/auth';
import { File, Paths } from 'expo-file-system';

import { auth } from '../lib/firebase';
import { buatTemplatePraktikan, type BarisImport } from '../utils/excelPraktikan';

const URL_BULK_IMPORT = process.env.EXPO_PUBLIC_BULK_IMPORT_URL?.trim() ?? '';
const BATAS_WAKTU_MS = 120_000;

export const MODE_SIMULASI = URL_BULK_IMPORT === '';

export type StatusHasil = 'success' | 'failed' | 'simulasi';

export type HasilBaris = { nim: string; email: string; status: StatusHasil; reason?: string };

export type HasilImport = {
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

/** ID job baru per konfirmasi. Dipakai ulang saat kirim ulang supaya backend tidak membuat akun ganda. */
export function buatImportJobId(): string {
  const acak = Math.random().toString(36).slice(2, 10);
  return `imp_${Date.now().toString(36)}_${acak}`;
}

/** Kirim baris yang DITERIMA & VALID ke backend. Password hanya ada di body request HTTPS ini. */
export async function kirimImportPraktikan(input: {
  importJobId: string;
  praktikum: string;
  baris: BarisImport[];
}): Promise<HasilImport> {
  const rows = input.baris.map((b) => ({
    nama: b.data.nama,
    nim: b.data.nim,
    email: b.data.email,
    password: b.data.password,
    kelas: b.data.kelas,
  }));
  if (rows.length === 0) throw new ImportError('Tidak ada baris yang siap dikirim.');

  if (MODE_SIMULASI) {
    await new Promise((r) => setTimeout(r, 600));
    return {
      total: rows.length,
      success: 0,
      failed: 0,
      simulasi: true,
      results: rows.map((r) => ({
        nim: r.nim,
        email: r.email,
        status: 'simulasi',
        reason: 'Mode simulasi: backend belum terhubung, akun tidak dibuat.',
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
    res = await fetch(URL_BULK_IMPORT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ importJobId: input.importJobId, praktikum: input.praktikum, rows }),
      signal: ctrl.signal,
    });
  } catch (e) {
    throw new ImportError(
      (e as Error)?.name === 'AbortError'
        ? 'Server terlalu lama merespons. Kirim ulang: akun yang sudah dibuat tidak akan digandakan.'
        : 'Tidak dapat menghubungi server. Periksa koneksi internet lalu kirim ulang.',
    );
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 401 || res.status === 403) {
    throw new ImportError('Akun ini tidak berwenang mengimpor praktikan.');
  }
  if (!res.ok) throw new ImportError(`Server menolak permintaan (kode ${res.status}). Coba lagi nanti.`);

  const body = (await res.json().catch(() => null)) as Partial<HasilImport> | null;
  if (!body || !Array.isArray(body.results)) throw new ImportError('Respon server tidak dikenali.');
  return {
    total: body.total ?? body.results.length,
    success: body.success ?? body.results.filter((r) => r.status === 'success').length,
    failed: body.failed ?? body.results.filter((r) => r.status === 'failed').length,
    // Hanya ambil field yang diharapkan; abaikan field lain dari server.
    results: body.results.map((r) => ({
      nim: String(r.nim ?? ''),
      email: String(r.email ?? ''),
      status: r.status === 'success' ? 'success' : 'failed',
      reason: r.reason ? String(r.reason) : undefined,
    })),
    simulasi: false,
  };
}

/** Simpan template .xlsx ke cache lalu buka lembar bagikan (Simpan ke Drive/Files, kirim, dll). */
export async function bagikanTemplate(): Promise<void> {
  const file = new File(Paths.cache, 'template_import_praktikan.xlsx');
  if (file.exists) file.delete();
  file.create();
  await file.write(buatTemplatePraktikan());
  const Sharing = muatSharing();
  if (!(await Sharing.isAvailableAsync())) {
    throw new ImportError('Fitur bagikan file tidak tersedia di perangkat ini.');
  }
  await Sharing.shareAsync(file.uri, {
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    dialogTitle: 'Simpan template import praktikan',
    UTI: 'org.openxmlformats.spreadsheetml.sheet',
  });
}
