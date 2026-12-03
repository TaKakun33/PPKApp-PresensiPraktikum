// Kelola pengguna oleh Aslab: daftar, tangguhkan/aktifkan akun, dan hapus permanen (Firebase Auth + Firestore).
// Hanya akun ber-role `asisten` dan `praktikan` yang boleh dikelola; Aslab tidak bisa menyentuh Aslab lain.
//
// Tangguhkan  : Auth `disabled: true` (tidak bisa login lagi, token direvoke) + `users/{uid}.suspended = true`
//               (aplikasi yang sedang terbuka langsung mengeluarkan pengguna; firestore.rules menolak aksesnya).
// Hapus       : akun Firebase Auth dihapus lebih dulu, lalu data Firestore milik pengguna dibersihkan
//               (profil, nimIndex, keanggotaan kelas, enrollments, token push, kotak masuk notifikasi).
//               Riwayat presensi/izin/denda sengaja DIPERTAHANKAN sebagai arsip akademik sesi.
//               Urutan ini membuat operasi aman diulang: bila langkah Firestore gagal, tekan hapus lagi.
import { FieldValue, type Firestore, type Query } from 'firebase-admin/firestore';

import { getAdminAuth, getAdminDb, HttpError, verifyRequestUser } from './firebaseAdmin';

export const ROLE_DAPAT_DIKELOLA = ['asisten', 'praktikan'] as const;
export type RoleDapatDikelola = (typeof ROLE_DAPAT_DIKELOLA)[number];

export type PenggunaRingkas = {
  uid: string;
  nama: string;
  email: string;
  role: RoleDapatDikelola;
  nim?: string;
  suspended: boolean;
};

const teks = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Token valid + pemanggil ber-role `aslab`. */
export async function verifikasiAslabPengguna(req: Request): Promise<{ uid: string }> {
  const { uid } = await verifyRequestUser(req);
  const profil = await getAdminDb().collection('users').doc(uid).get();
  if (profil.get('role') !== 'aslab') {
    throw new HttpError(403, 'users/forbidden', 'Hanya Aslab yang dapat mengelola pengguna.');
  }
  if (profil.get('suspended') === true) {
    throw new HttpError(403, 'users/suspended', 'Akun kamu ditangguhkan.');
  }
  return { uid };
}

export async function bacaBodyUser(req: Request): Promise<Record<string, unknown>> {
  const body = (await req.json().catch(() => null)) as unknown;
  if (!body || typeof body !== 'object') throw new HttpError(400, 'users/invalid-body', 'Body harus JSON.');
  return body as Record<string, unknown>;
}

export async function daftarPengguna(): Promise<PenggunaRingkas[]> {
  const snap = await getAdminDb()
    .collection('users')
    .where('role', 'in', [...ROLE_DAPAT_DIKELOLA])
    .get();
  return snap.docs
    .map((d) => {
      const x = d.data();
      return {
        uid: d.id,
        nama: teks(x.nama),
        email: teks(x.email),
        role: x.role as RoleDapatDikelola,
        nim: teks(x.nim) || undefined,
        suspended: x.suspended === true,
      };
    })
    .sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
}

/** Ambil target; pastikan ada dan role-nya boleh dikelola. */
async function ambilTarget(db: Firestore, aktorUid: string, uid: string) {
  if (!uid) throw new HttpError(400, 'users/invalid-uid', 'Parameter uid wajib diisi.');
  if (uid === aktorUid) {
    throw new HttpError(400, 'users/self', 'Kamu tidak dapat mengelola akunmu sendiri.');
  }
  const ref = db.collection('users').doc(uid);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpError(404, 'users/not-found', 'Pengguna tidak ditemukan.');
  const role = snap.get('role');
  if (!ROLE_DAPAT_DIKELOLA.includes(role)) {
    throw new HttpError(403, 'users/role-forbidden', 'Hanya akun Asisten dan Praktikan yang dapat dikelola.');
  }
  return { ref, snap, role: role as RoleDapatDikelola };
}

const authTidakAda = (e: unknown) =>
  typeof e === 'object' && e !== null && (e as { code?: string }).code === 'auth/user-not-found';

export async function setTangguhkan(
  body: Record<string, unknown>,
  aktorUid: string,
): Promise<{ uid: string; suspended: boolean }> {
  const uid = teks(body.uid);
  if (typeof body.suspended !== 'boolean') {
    throw new HttpError(400, 'users/invalid-suspended', 'Field suspended harus true atau false.');
  }
  const suspended = body.suspended;
  const db = getAdminDb();
  const { ref } = await ambilTarget(db, aktorUid, uid);
  const auth = getAdminAuth();

  try {
    await auth.updateUser(uid, { disabled: suspended });
    if (suspended) await auth.revokeRefreshTokens(uid);
  } catch (e) {
    if (!authTidakAda(e)) throw e;
    // Akun Auth sudah tidak ada: tetap tandai profilnya.
  }

  await ref.update(
    suspended
      ? { suspended: true, suspendedAt: FieldValue.serverTimestamp(), suspendedBy: aktorUid }
      : {
          suspended: FieldValue.delete(),
          suspendedAt: FieldValue.delete(),
          suspendedBy: FieldValue.delete(),
        },
  );
  return { uid, suspended };
}

/** Hapus semua dokumen dalam satu query secara bertahap (batch maks. 400). */
async function hapusQuery(db: Firestore, query: Query): Promise<number> {
  let total = 0;
  for (;;) {
    const snap = await query.limit(400).get();
    if (snap.empty) return total;
    const batch = db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    total += snap.size;
    if (snap.size < 400) return total;
  }
}

export async function hapusPenggunaPermanen(
  body: Record<string, unknown>,
  aktorUid: string,
): Promise<{ uid: string; role: RoleDapatDikelola; kelasDibersihkan: number }> {
  const uid = teks(body.uid);
  const db = getAdminDb();
  const { ref, snap, role } = await ambilTarget(db, aktorUid, uid);

  // 1) Hapus akun Firebase Auth (abaikan bila memang sudah tidak ada, mis. mengulang operasi yang setengah jalan).
  try {
    await getAdminAuth().deleteUser(uid);
  } catch (e) {
    if (!authTidakAda(e)) throw e;
  }

  // 2) Bersihkan data Firestore.
  const nim = teks(snap.get('nim'));
  let kelasDibersihkan = 0;

  if (role === 'praktikan') {
    const kelas = await db.collection('classes').where('pesertaIds', 'array-contains', uid).get();
    for (const k of kelas.docs) {
      const batch = db.batch();
      batch.update(k.ref, { pesertaIds: FieldValue.arrayRemove(uid) });
      batch.delete(k.ref.collection('peserta').doc(uid));
      await batch.commit();
      kelasDibersihkan += 1;
    }
    await hapusQuery(db, db.collection('enrollments').where('userId', '==', uid));
    if (nim) {
      const idx = db.collection('nimIndex').doc(nim);
      const idxSnap = await idx.get();
      if (idxSnap.exists && idxSnap.get('uid') === uid) await idx.delete();
    }
  } else {
    const kelas = await db.collection('classes').where('asistenIds', 'array-contains', uid).get();
    for (const k of kelas.docs) {
      await k.ref.update({ asistenIds: FieldValue.arrayRemove(uid) });
      kelasDibersihkan += 1;
    }
  }

  await hapusQuery(db, ref.collection('notifications'));
  await db.collection('pushTokens').doc(uid).delete();
  await ref.delete();

  return { uid, role, kelasDibersihkan };
}
