// Langkah 2 & 3 alur backend: siapa pemanggilnya, dan apakah ia berwenang atas kelas yang dituju.
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** Langkah 2: verifikasi ID token dan pastikan role pemanggil = aslab. */
export async function verifikasiAslab(header: string | undefined): Promise<string> {
  const token = header?.match(/^Bearer (.+)$/)?.[1];
  if (!token) throw new HttpError(401, 'Token tidak ada.');

  let uid: string;
  try {
    uid = (await getAuth().verifyIdToken(token, true)).uid;
  } catch {
    throw new HttpError(401, 'Token tidak valid atau kedaluwarsa.');
  }

  const profil = await getFirestore().doc(`users/${uid}`).get();
  if (profil.get('role') !== 'aslab') throw new HttpError(403, 'Hanya Aslab yang boleh melakukan import.');
  return uid;
}

/**
 * Langkah 3: apakah Aslab `uid` berwenang mengelola kelas-kelas ini?
 * Mengembalikan Set kelasId yang BOLEH dikelola.
 *
 * TODO(SRS-37/38, sepakati dengan PM & Akmal): model data cakupan Aslab belum ada di Firestore.
 * Usulan yang dibahas: `users/{uid}.labIds` ATAU `labs/{labId}.aslabIds`, lalu hubungkan kelas ke lab.
 * Sampai disepakati, fungsi ini FAIL-CLOSED (menolak semua) di produksi supaya tidak ada Aslab
 * yang bisa mengelola kelas di luar wewenangnya. Di emulator semua kelas diizinkan agar alur bisa dites.
 */
export async function kelasYangBerwenang(uid: string, kelasIds: string[]): Promise<Set<string>> {
  void uid;
  if (process.env.FUNCTIONS_EMULATOR === 'true') return new Set(kelasIds);
  return new Set();
}
