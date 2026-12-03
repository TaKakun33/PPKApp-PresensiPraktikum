// Kelola Pengguna (Aslab): daftar Asprak & praktikan, tangguhkan/aktifkan akun, hapus permanen.
// Semua lewat backend Admin SDK (backend/src/app/api/users) karena menghapus/menonaktifkan akun
// Firebase Auth orang lain tidak bisa dilakukan dari klien.
import { panggil } from './labDistributionService';

export type RolePengguna = 'asisten' | 'praktikan';

export type Pengguna = {
  uid: string;
  nama: string;
  email: string;
  role: RolePengguna;
  nim?: string;
  suspended: boolean;
};

export async function ambilDaftarPengguna(): Promise<Pengguna[]> {
  const res = await panggil<{ users: Pengguna[] }>('/api/users', { method: 'GET' });
  return Array.isArray(res.users) ? res.users : [];
}

export async function tangguhkanPengguna(uid: string, suspended: boolean): Promise<void> {
  await panggil<{ uid: string }>('/api/users/suspend', { method: 'POST', body: { uid, suspended } });
}

export async function hapusPengguna(uid: string): Promise<{ kelasDibersihkan: number }> {
  return panggil<{ kelasDibersihkan: number }>('/api/users', { method: 'DELETE', body: { uid } });
}
