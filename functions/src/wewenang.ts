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
 * Langkah 3: kelas mana saja yang boleh dikelola Aslab `uid`.
 *
 * Keputusan tim: Aslab berperan seperti super admin dan berwenang atas SEMUA kelas. Pemanggil
 * fungsi ini sudah lolos verifikasiAslab (role = aslab), jadi semua kelas dikembalikan.
 * Kalau nanti cakupan Aslab dibatasi per lab/kelas, cukup ubah fungsi ini; pemanggilnya tetap.
 */
export async function kelasYangBerwenang(uid: string, kelasIds: string[]): Promise<Set<string>> {
  void uid;
  return new Set(kelasIds);
}
