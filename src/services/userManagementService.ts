// Kelola Pengguna (Aslab): daftar Asprak & praktikan, tangguhkan/aktifkan akun, hapus permanen.
// Daftar dibaca dari klien (ada cache); tangguhkan/hapus lewat backend Admin SDK (backend/src/app/api/users) karena menghapus/menonaktifkan akun
// Firebase Auth orang lain tidak bisa dilakukan dari klien.
import { collection, getDocs, getDocsFromCache, query, where } from '@react-native-firebase/firestore';

import { db } from '../lib/firebase';
import { ImportError, panggil } from './labDistributionService';

export type RolePengguna = 'asisten' | 'praktikan';

export type Pengguna = {
  uid: string;
  nama: string;
  email: string;
  role: RolePengguna;
  nim?: string;
  suspended: boolean;
};

const kodeGalat = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? '');

/**
 * Daftar Asprak & praktikan dibaca langsung dari koleksi users (klien). Kalau server gagal (kuota habis / offline),
 * pakai cache lokal supaya daftar yang pernah dimuat tetap tampil.
 */
async function ambilDaftarDariFirestore(): Promise<Pengguna[]> {
  const q = query(collection(db, 'users'), where('role', 'in', ['asisten', 'praktikan']));
  let snap: Awaited<ReturnType<typeof getDocs>>;
  try {
    snap = await getDocs(q);
  } catch (e) {
    // Rules belum mengizinkan Aslab: biarkan pemanggil memakai jalur backend lama.
    if (kodeGalat(e).includes('permission-denied')) throw e;
    snap = await getDocsFromCache(q);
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
      const x = (d.data() ?? {}) as Record<string, unknown>;
      const nim = x.nim != null ? String(x.nim).trim() : '';
      return {
        uid: d.id,
        nama: typeof x.nama === 'string' ? x.nama : '',
        email: typeof x.email === 'string' ? x.email : '',
        role: x.role as RolePengguna,
        nim: nim || undefined,
        suspended: x.suspended === true,
      };
    })
    .sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
}

export async function ambilDaftarPengguna(): Promise<Pengguna[]> {
  try {
    return await ambilDaftarDariFirestore();
  } catch (e) {
    // Hanya permission-denied (rules belum di-deploy) yang jatuh ke backend; galat lain diteruskan.
    if (!kodeGalat(e).includes('permission-denied')) throw e;
  }
  const res = await panggil<{ users: Pengguna[] }>('/api/users', { method: 'GET' });
  return Array.isArray(res.users) ? res.users : [];
}

export async function tangguhkanPengguna(uid: string, suspended: boolean): Promise<void> {
  await panggil<{ uid: string }>('/api/users/suspend', { method: 'POST', body: { uid, suspended } });
}

export async function hapusPengguna(uid: string): Promise<{ kelasDibersihkan: number }> {
  return panggil<{ kelasDibersihkan: number }>('/api/users', { method: 'DELETE', body: { uid } });
}
