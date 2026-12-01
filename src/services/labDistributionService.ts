// SRS-40 & SRS-41 — Service distribusi (Programmer 2).
// TANPA server: semua ditulis langsung ke Firebase Auth + Firestore (paket Spark, gratis), sama
// seperti fitur lain di aplikasi. Keamanan ditegakkan oleh firestore.rules (milik PM).
//
// 1. Import praktikan (SRS-40), per baris dan berurutan:
//    a. Akun dibuat lewat instance Firebase KEDUA (APP_IMPORT), jadi sesi Aslab/asisten yang sedang
//       login tidak ikut berganti.
//    b. Akun baru itu menulis profilnya sendiri dalam satu batch, persis seperti registrasi biasa
//       (authService.registerUser):  nimIndex/{nim} { uid }  +  users/{uid} { nama, email,
//       role: 'praktikan', nim, kelasIds: [], createdAt }. Gagal → akun Auth dihapus lagi.
//    c. Akun yang sedang login memasukkannya ke kelas lewat classService.addPeserta:
//       classes/{kelasId}.pesertaIds, users/{uid}.kelasIds, classes/{kelasId}/peserta/{uid}.
//    Firebase membatasi pembuatan akun dari aplikasi (±100 akun/jam per jaringan). Saat batas
//    tercapai, baris sisanya ditandai gagal dan bisa diulang nanti lewat "Ulangi baris gagal".
//
// 2. Distribusi Asprak (SRS-41): cari akun asisten dari email, tambahkan ke classes.asistenIds.
// 3. Pindah anggota (SRS-41): praktikan lewat removePeserta + addPeserta (rollback ke kelas asal bila
//    gagal); Asprak lewat satu batch asistenIds asal & tujuan. Sesi & presensi tidak disentuh.
//
// WEWENANG (story Sprint 4): distribusi HANYA untuk Aslab, "sesuai mata kuliah yang menjadi tanggung
// jawabnya". Asprak tidak boleh mengelola distribusi. Selama role `aslab` (SRS-37, PM) belum ada, asisten
// pengampu diizinkan HANYA di mode development (__DEV__) untuk pengujian; build rilis menolaknya.
// Cakupan Aslab per mata kuliah menunggu model data dari PM; sementara Aslab boleh semua kelas.
//
// IZIN RULES yang dibutuhkan dari PM untuk role `aslab`:
//    - classes/{id} update pesertaIds & asistenIds untuk kelas mana pun
//    - classes/{id}/peserta/{uid} create/delete untuk kelas mana pun
//    - users/{uid} update kelasIds praktikan; users list untuk mencari asisten berdasarkan email
// Tanpa izin itu, baris terkait gagal dengan pesan "ditolak rules" (tidak ada data setengah jadi).
import { getApp, getApps, initializeApp, type ReactNativeFirebase } from '@react-native-firebase/app';
import {
  createUserWithEmailAndPassword,
  deleteUser,
  getAuth,
  signOut,
} from '@react-native-firebase/auth';
import {
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from '@react-native-firebase/firestore';
import { File, Paths } from 'expo-file-system';

import { MAKS_ASISTEN_KELAS } from '../lib/constants';
import { auth, db } from '../lib/firebase';
import type { ClassDoc, Profile } from '../lib/types';
import { buatTemplateAsprak, type BarisAsprak } from '../utils/excelAsprak';
import { buatTemplatePraktikan, type BarisImport, type DataBaris } from '../utils/excelPraktikan';
import { addPeserta, removePeserta, slugPraktikum, tungguTulis } from './classService';

export type StatusHasil = 'success' | 'failed';

/** key = NIM (praktikan), email (Asprak), atau uid (pindah anggota). */
export type HasilBaris = { key: string; status: StatusHasil; reason?: string };

export type HasilProses = { total: number; success: number; failed: number; results: HasilBaris[] };

/** Dipanggil setiap satu baris selesai, untuk teks "Memproses 12/198". */
export type OnProgres = (selesai: number, total: number) => void;

export class ImportError extends Error {}

const PESAN_PERLU_BUILD = 'Fitur ini butuh versi aplikasi terbaru. Pasang dev build EAS terbaru lalu coba lagi.';
const PESAN_DITOLAK_RULES = 'Ditolak rules Firestore. Akun ini belum punya izin (butuh izin role aslab dari PM).';
const PESAN_BATAS_AKUN =
  'Batas pembuatan akun Firebase tercapai (±100 akun/jam). Ulangi baris ini sekitar 1 jam lagi.';

const kodeError = (e: unknown) => String((e as { code?: unknown })?.code ?? '');
const ditolakRules = (e: unknown) => kodeError(e).includes('permission-denied');

function ringkas(results: HasilBaris[]): HasilProses {
  const success = results.filter((r) => r.status === 'success').length;
  return { total: results.length, success, failed: results.length - success, results };
}

/** Akun yang sedang login. Role dipakai untuk memeriksa wewenang sebelum menulis apa pun. */
async function akunSaya(): Promise<{ uid: string; role: string }> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new ImportError('Sesi login berakhir. Silakan masuk lagi.');
  const snap = await getDoc(doc(db, 'users', uid));
  return { uid, role: String(snap.data()?.role ?? '') };
}

const PESAN_BUKAN_ASLAB = 'Hanya Aslab yang dapat mengelola distribusi praktikum.';

/** Mode development saja: asisten dipakai sebagai pengganti Aslab sampai SRS-37 selesai. */
const ASISTEN_UJI = __DEV__;

/** Akun yang sedang login, dan pastikan ia boleh membuka fitur distribusi sama sekali. */
async function aslabSaya(): Promise<{ uid: string; role: string }> {
  const saya = await akunSaya();
  if (saya.role === 'aslab' || (ASISTEN_UJI && saya.role === 'asisten')) return saya;
  throw new ImportError(PESAN_BUKAN_ASLAB);
}

/**
 * Boleh mengelola kelas ini? Aslab: ya (TODO cakupan per mata kuliah setelah model data PM ada).
 * Asisten (hanya __DEV__): kelas yang ia ampu, karena rules saat ini hanya mengizinkan pengampu.
 */
function bolehKelola(saya: { uid: string; role: string }, cls: ClassDoc): boolean {
  if (saya.role === 'aslab') return true;
  return ASISTEN_UJI && saya.role === 'asisten' && cls.asistenIds.includes(saya.uid);
}

// ── Instance Firebase kedua untuk membuat akun ────────────────────────────────

const APP_IMPORT = 'ppk-import-akun';

async function appImport(): Promise<ReactNativeFirebase.FirebaseApp> {
  const ada = getApps().find((a) => a.name === APP_IMPORT);
  if (ada) return ada;
  return initializeApp(getApp().options, APP_IMPORT);
}

// ── SRS-40: import praktikan ──────────────────────────────────────────────────

/** NIM sudah dipakai praktikan lain? (query yang diizinkan rules untuk asisten: role + limit kecil). */
async function nimTerpakai(nim: string): Promise<boolean> {
  const snap = await getDocs(
    query(collection(db, 'users'), where('role', '==', 'praktikan'), where('nim', '==', nim), limit(1)),
  );
  return !snap.empty;
}

/** SRS-40: buat akun praktikan dari baris yang DITERIMA & VALID, lalu tempatkan ke kelasnya. */
export async function importPraktikan(input: {
  praktikum: string;
  baris: BarisImport[];
  onProgres?: OnProgres;
}): Promise<HasilProses> {
  if (input.baris.length === 0) throw new ImportError('Tidak ada data yang siap dikirim.');
  const saya = await aslabSaya();
  const kelasPerKode = new Map(
    (await ambilKelasPraktikum(input.praktikum)).filter((k) => k.kode).map((k) => [k.kode as string, k]),
  );

  let app: ReactNativeFirebase.FirebaseApp;
  try {
    app = await appImport();
  } catch {
    throw new ImportError(PESAN_PERLU_BUILD);
  }
  const authImport = getAuth(app);
  const dbImport = getFirestore(app);

  let batasTercapai = false;

  const satuPraktikan = async (d: DataBaris): Promise<HasilBaris> => {
        const gagal = (reason: string): HasilBaris => ({ key: d.nim, status: 'failed', reason });
        if (batasTercapai) return gagal(PESAN_BATAS_AKUN);

        const cls = kelasPerKode.get(d.kelas);
        if (!cls) return gagal(`Kelas ${d.kelas} belum dibuat untuk mata kuliah ini`);
        if (!bolehKelola(saya, cls)) return gagal(`Mode uji asisten: kamu bukan pengampu Kelas ${d.kelas}`);

        // Cek NIM dulu supaya kuota pembuatan akun tidak terbuang untuk baris yang pasti gagal.
        try {
          if (await nimTerpakai(d.nim)) return gagal('NIM sudah terdaftar');
        } catch (e) {
          if (ditolakRules(e)) return gagal(PESAN_DITOLAK_RULES);
          return gagal('Gagal memeriksa NIM. Periksa koneksi lalu ulangi');
        }

        // a. Akun Authentication (di instance kedua).
        let uid: string;
        try {
          uid = (await createUserWithEmailAndPassword(authImport, d.email, d.password)).user.uid;
        } catch (e) {
          const kode = kodeError(e);
          if (kode.includes('email-already-in-use')) return gagal('Email sudah terdaftar');
          if (kode.includes('too-many-requests')) {
            batasTercapai = true;
            return gagal(PESAN_BATAS_AKUN);
          }
          if (kode.includes('invalid-email')) return gagal('Email ditolak oleh Firebase');
          if (kode.includes('weak-password')) return gagal('Password terlalu lemah menurut Firebase');
          if (kode.includes('network')) return gagal('Koneksi terputus. Ulangi baris ini');
          return gagal('Gagal membuat akun. Ulangi baris ini');
        }

        // b. Profil + klaim NIM oleh akun baru itu sendiri (jalur registrasi yang sudah diizinkan rules).
        try {
          const batch = writeBatch(dbImport);
          batch.set(doc(dbImport, 'nimIndex', d.nim), { uid });
          batch.set(doc(dbImport, 'users', uid), {
            nama: d.nama,
            email: d.email,
            role: 'praktikan',
            nim: d.nim,
            kelasIds: [],
            createdAt: serverTimestamp(),
          });
          await tungguTulis(batch.commit());
        } catch (e) {
          const pengguna = authImport.currentUser;
          if (pengguna) await deleteUser(pengguna).catch(() => undefined);
          // nimIndex yang sudah ada tidak bisa ditimpa → rules menolak: NIM dipakai akun lain.
          return gagal(ditolakRules(e) ? 'NIM sudah terdaftar' : 'Gagal menyimpan profil, akun dibatalkan');
        } finally {
          await signOut(authImport).catch(() => undefined);
        }

        // c. Masuk kelas oleh akun yang sedang login.
        const profil: Profile = { id: uid, nama: d.nama, email: d.email, role: 'praktikan', nim: d.nim, kelasIds: [] };
        try {
          await addPeserta(cls, profil);
        } catch (e) {
          return gagal(
            `Akun sudah dibuat, tetapi belum masuk Kelas ${d.kelas} (${(e as Error)?.message ?? 'gagal'}). ` +
              'Tambahkan lewat Kelola Kelas dengan NIM ini',
          );
        }
        return { key: d.nim, status: 'success' };
  };

  const results: HasilBaris[] = [];
  try {
    // Berurutan (bukan paralel): instance kedua hanya bisa login sebagai satu akun baru pada satu waktu.
    for (const [i, b] of input.baris.entries()) {
      results.push(await satuPraktikan(b.data));
      input.onProgres?.(i + 1, input.baris.length);
    }
  } finally {
    await signOut(authImport).catch(() => undefined);
  }
  return ringkas(results);
}

// ── SRS-41: distribusi Asprak ─────────────────────────────────────────────────

async function cariAsprak(email: string): Promise<string | null> {
  const snap = await getDocs(
    query(collection(db, 'users'), where('role', '==', 'asisten'), where('email', '==', email), limit(1)),
  );
  return snap.empty ? null : snap.docs[0].id;
}

/** SRS-41: tambahkan Asprak (akun yang sudah ada) ke kelas. */
export async function distribusiAsprak(input: {
  praktikum: string;
  baris: BarisAsprak[];
  onProgres?: OnProgres;
}): Promise<HasilProses> {
  if (input.baris.length === 0) throw new ImportError('Tidak ada data yang siap dikirim.');
  const saya = await aslabSaya();
  const kelasPerKode = new Map(
    (await ambilKelasPraktikum(input.praktikum)).filter((k) => k.kode).map((k) => [k.kode as string, k]),
  );

  const results: HasilBaris[] = [];
  for (const [i, { data: d }] of input.baris.entries()) {
    const gagal = (reason: string): HasilBaris => ({ key: d.email, status: 'failed', reason });
    results.push(
      await (async (): Promise<HasilBaris> => {
        const cls = kelasPerKode.get(d.kelas);
        if (!cls) return gagal(`Kelas ${d.kelas} belum dibuat`);
        if (!bolehKelola(saya, cls)) return gagal(`Mode uji asisten: kamu bukan pengampu Kelas ${d.kelas}`);
        try {
          const uid = await cariAsprak(d.email);
          if (!uid) return gagal('Akun Asprak dengan email ini tidak ditemukan');
          if (cls.asistenIds.includes(uid)) return gagal(`Sudah menjadi Asprak Kelas ${d.kelas}`);
          if (cls.asistenIds.length >= MAKS_ASISTEN_KELAS) {
            return gagal(`Kelas ${d.kelas} sudah punya ${MAKS_ASISTEN_KELAS} Asprak`);
          }
          const batch = writeBatch(db);
          batch.update(doc(db, 'classes', cls.id), { asistenIds: arrayUnion(uid) });
          await tungguTulis(batch.commit());
          cls.asistenIds = [...cls.asistenIds, uid]; // kuota baris berikutnya ikut terhitung
          return { key: d.email, status: 'success' };
        } catch (e) {
          return gagal(ditolakRules(e) ? PESAN_DITOLAK_RULES : 'Gagal menyimpan. Ulangi baris ini');
        }
      })(),
    );
    input.onProgres?.(i + 1, input.baris.length);
  }
  return ringkas(results);
}

// ── SRS-41: pindah anggota ────────────────────────────────────────────────────

export type JenisAnggota = 'praktikan' | 'asprak';

async function profilPraktikan(uid: string): Promise<Profile | null> {
  const snap = await getDoc(doc(db, 'users', uid));
  const v = snap.data();
  return v ? ({ id: uid, ...v } as Profile) : null;
}

/** SRS-41: pindahkan anggota antar kelas tanpa mengubah jadwal sesi maupun riwayat presensi. */
export async function pindahAnggota(input: {
  jenis: JenisAnggota;
  asal: ClassDoc;
  tujuan: ClassDoc;
  uids: string[];
  onProgres?: OnProgres;
}): Promise<HasilProses> {
  const { jenis, asal, tujuan } = input;
  if (input.uids.length === 0) throw new ImportError('Pilih minimal satu anggota.');
  const saya = await aslabSaya();
  if (!bolehKelola(saya, asal) || !bolehKelola(saya, tujuan)) {
    throw new ImportError('Mode uji asisten: kamu harus mengampu kelas asal dan tujuan.');
  }

  let asistenTujuan = [...tujuan.asistenIds];
  const results: HasilBaris[] = [];
  for (const [i, uid] of input.uids.entries()) {
    const gagal = (reason: string): HasilBaris => ({ key: uid, status: 'failed', reason });
    results.push(
      await (async (): Promise<HasilBaris> => {
        if (jenis === 'asprak') {
          if (asistenTujuan.includes(uid)) return gagal('Sudah ada di kelas tujuan');
          if (asistenTujuan.length >= MAKS_ASISTEN_KELAS) return gagal('Kuota Asprak kelas tujuan penuh');
          try {
            const batch = writeBatch(db);
            batch.update(doc(db, 'classes', asal.id), { asistenIds: arrayRemove(uid) });
            batch.update(doc(db, 'classes', tujuan.id), { asistenIds: arrayUnion(uid) });
            await tungguTulis(batch.commit());
          } catch (e) {
            return gagal(ditolakRules(e) ? PESAN_DITOLAK_RULES : 'Gagal menyimpan. Ulangi');
          }
          asistenTujuan = [...asistenTujuan, uid];
          return { key: uid, status: 'success' };
        }

        if (tujuan.pesertaIds.includes(uid)) return gagal('Sudah ada di kelas tujuan');
        const profil = await profilPraktikan(uid).catch(() => null);
        if (!profil) return gagal('Profil praktikan tidak dapat dibaca');
        try {
          await removePeserta(asal, uid);
        } catch (e) {
          return gagal(ditolakRules(e) ? PESAN_DITOLAK_RULES : 'Gagal mengeluarkan dari kelas asal');
        }
        const kelasLain = (profil.kelasIds ?? []).filter((k) => k !== asal.id);
        try {
          await addPeserta({ ...tujuan, pesertaIds: [] }, { ...profil, kelasIds: kelasLain });
        } catch (e) {
          // Rollback: kembalikan ke kelas asal supaya praktikan tidak kehilangan kelas.
          const kembali = await addPeserta({ ...asal, pesertaIds: [] }, { ...profil, kelasIds: kelasLain })
            .then(() => true)
            .catch(() => false);
          const alasan = (e as Error)?.message ?? 'gagal';
          return gagal(
            kembali
              ? `Tidak dipindah: ${alasan}`
              : `Keluar dari kelas asal tetapi gagal masuk tujuan (${alasan}). Tambahkan manual lewat Kelola Kelas`,
          );
        }
        return { key: uid, status: 'success' };
      })(),
    );
    input.onProgres?.(i + 1, input.uids.length);
  }
  return ringkas(results);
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

// ── Template & file ───────────────────────────────────────────────────────────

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
