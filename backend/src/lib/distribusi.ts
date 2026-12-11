// SRS-40 & SRS-41 — Distribusi praktikan, Asprak, dan pengelolaan kelas via Firebase Admin SDK.
// Menegakkan:
//   1. Cakupan Aslab per mata kuliah (`users/{uid}.praktikumIds`, fallback `labs.aslabIds -> mataKuliahIds`).
//   2. Format kode kelas fleksibel (`A`–`Z`, `A1`–`Z9`, mencakup `A–E` dan roster `A1–F2`).
//   3. Aturan 1 praktikan = 1 kelas per mata kuliah lewat dokumen deterministik `enrollments/{praktikumId}_{uid}`.
//   4. Praktikan yang sudah terdaftar (daftar sendiri / ikut matkul lain) dapat dimasukkan ke kelas baru.
//   5. Cek bentrok jadwal Asprak & praktikan terhadap `labBookings` mendatang sebelum penempatan/pemindahan.
//   6. Tambah & hapus kelas HANYA oleh Aslab (sesuai cakupan matkul); Asprak hanya melihat kelas & peserta.
import { FieldValue, type DocumentData, type Firestore } from 'firebase-admin/firestore';

import { getAdminAuth, getAdminDb, HttpError, verifyRequestUser } from './firebaseAdmin';
import {
  asistenIdsFromClassData as asistenIdsOfClass,
  aslabBerwenangAtasMatkul,
  cariSlotBentrok,
  enrollmentDocId,
  extractLabCodesFromProfile,
  hariIniWibServer,
  kodeKelasValid,
  normalisasiCakupanMatkulAslab,
  normalisasiKodeKelas,
  resolvePraktikumIdKelas,
  slugPraktikum,
  type BookingSlotRingkas,
} from './p1Validation';

export { asistenIdsOfClass, resolvePraktikumIdKelas, slugPraktikum };
export const normalisasiAsistenIdsOf = asistenIdsOfClass;

export const MAKS_BARIS_PER_PERMINTAAN = 50;
export const MAKS_ASISTEN_KELAS = 2;
const POLA_NIM = /^[0-9]{5,20}$/;
const POLA_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const KONKURENSI = 5;

export type HasilBaris = { key: string; status: 'success' | 'failed'; reason?: string };

export type AslabActor = {
  uid: string;
  role: 'aslab';
  praktikumIds: string[];
};

export type AsistenActor = {
  uid: string;
  role: 'asisten';
};

export type KelasActor = AslabActor | AsistenActor;

/**
 * Ambil daftar slug mata kuliah tanggung jawab Aslab:
 * 1. Prioritas utama: `users/{uid}.praktikumIds` (eksplisit per matkul atau `['*']`).
 * 2. Fallback: lab yang ditugaskan lewat `users/{uid}.labCodes` (dan aliasnya) atau `labs.aslabIds`.
 *    - Jika lab-lab tersebut menetapkan `mataKuliahIds`, gunakan gabungan slug tersebut.
 *    - Jika ada lab terdaftar dengan `mataKuliahIds` kosong (ruangan bebas semua matkul), izinkan `['*']`.
 */
export async function resolveCakupanMatkulAslab(
  db: Firestore,
  uid: string,
  profilData: DocumentData | undefined,
): Promise<string[]> {
  const langsung = normalisasiCakupanMatkulAslab(profilData?.praktikumIds);
  if (langsung.length > 0) return langsung;

  const labCodes = extractLabCodesFromProfile(profilData as Record<string, unknown> | undefined);
  const labSnapsByCode =
    labCodes.length > 0
      ? await db.getAll(...labCodes.map((kode) => db.collection('labs').doc(kode)))
      : [];
  const labsByAslabSnap = await db.collection('labs').where('aslabIds', 'array-contains', uid).get();

  const labDocs = new Map<string, DocumentData>();
  for (const snap of labSnapsByCode) {
    if (snap.exists) labDocs.set(snap.id, snap.data() ?? {});
  }
  for (const doc of labsByAslabSnap.docs) {
    labDocs.set(doc.id, doc.data() ?? {});
  }

  if (labDocs.size === 0) return [];

  const dariLabs = new Set<string>();
  let adaRuanganBebasMatkul = false;

  for (const data of labDocs.values()) {
    const mkIds = normalisasiCakupanMatkulAslab(data.mataKuliahIds);
    const mkNama = mkIds.length > 0 ? mkIds : normalisasiCakupanMatkulAslab(data.mataKuliah);
    if (mkNama.length === 0) {
      adaRuanganBebasMatkul = true;
    } else {
      for (const slug of mkNama) dariLabs.add(slug);
    }
  }

  if (dariLabs.size > 0) return [...dariLabs];
  return adaRuanganBebasMatkul ? ['*'] : [];
}

/** Wewenang: token valid + role pemanggil = aslab + muat cakupan mata kuliah tanggung jawabnya. */
export async function verifikasiAslab(req: Request): Promise<AslabActor> {
  const { uid } = await verifyRequestUser(req);
  const db = getAdminDb();
  const profil = await db.collection('users').doc(uid).get();
  if (profil.get('role') !== 'aslab') {
    throw new HttpError(403, 'distribusi/forbidden', 'Hanya Aslab yang dapat mengelola distribusi praktikum.');
  }
  const praktikumIds = await resolveCakupanMatkulAslab(db, uid, profil.data());
  return { uid, role: 'aslab', praktikumIds };
}

/**
 * Wewenang untuk tambah/hapus kelas: HANYA Aslab (sesuai cakupan matkul).
 * Asprak (asisten) hanya boleh melihat kelas & peserta, sehingga permintaannya ditolak 403.
 */
export async function verifikasiPengelolaKelas(req: Request): Promise<KelasActor> {
  const { uid } = await verifyRequestUser(req);
  const db = getAdminDb();
  const profil = await db.collection('users').doc(uid).get();
  const role = profil.get('role');
  if (role === 'aslab') {
    const praktikumIds = await resolveCakupanMatkulAslab(db, uid, profil.data());
    return { uid, role: 'aslab', praktikumIds };
  }
  if (role === 'asisten') {
    // Asprak tidak boleh menambah maupun menghapus kelas (hanya lihat kelas & peserta).
    throw new HttpError(403, 'kelas/forbidden', 'Asprak hanya dapat melihat kelas dan peserta. Tambah/hapus kelas dilakukan oleh Aslab.');
  }
  throw new HttpError(403, 'kelas/forbidden', 'Hanya Aslab yang dapat mengelola kelas.');
}

/** Pastikan Aslab memiliki wewenang atas mata kuliah `praktikumSlug`. */
export function pastikanCakupanAslab(actor: AslabActor, praktikumSlug: string): void {
  if (actor.praktikumIds.length === 0) {
    throw new HttpError(
      403,
      'distribusi/scope-not-assigned',
      'Mata kuliah tanggung jawab Aslab belum ditetapkan pada profilmu (users.praktikumIds). Hubungi Koordinator Lab.',
    );
  }
  if (!aslabBerwenangAtasMatkul(actor.praktikumIds, praktikumSlug)) {
    throw new HttpError(
      403,
      'distribusi/out-of-scope',
      `Kamu tidak memiliki wewenang Aslab untuk mata kuliah "${praktikumSlug}".`,
    );
  }
}

const teks = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

export function ringkas(results: HasilBaris[]) {
  const success = results.filter((r) => r.status === 'success').length;
  return { ok: true, total: results.length, success, failed: results.length - success, results };
}

export async function bacaBody(req: Request): Promise<Record<string, unknown>> {
  const body = (await req.json().catch(() => null)) as unknown;
  if (!body || typeof body !== 'object') throw new HttpError(400, 'distribusi/invalid-body', 'Body harus JSON.');
  return body as Record<string, unknown>;
}

function bacaRows(body: Record<string, unknown>): Record<string, unknown>[] {
  if (!Array.isArray(body.rows) || body.rows.length === 0) {
    throw new HttpError(400, 'distribusi/empty', 'Tidak ada baris yang dikirim.');
  }
  if (body.rows.length > MAKS_BARIS_PER_PERMINTAAN) {
    throw new HttpError(400, 'distribusi/too-many', `Maksimal ${MAKS_BARIS_PER_PERMINTAAN} baris per permintaan.`);
  }
  return body.rows.map((r) => (r && typeof r === 'object' ? (r as Record<string, unknown>) : {}));
}

function bacaPraktikum(body: Record<string, unknown>): { nama: string; slug: string } {
  const nama = teks(body.praktikum).replace(/\s+/g, ' ');
  const slug = slugPraktikum(nama);
  if (!nama || !slug || nama.length > 100) {
    throw new HttpError(400, 'distribusi/invalid-praktikum', 'Nama mata kuliah wajib diisi (1–100 karakter).');
  }
  return { nama, slug };
}

/** Seperti Promise.all(items.map(fn)), paling banyak `n` berjalan bersamaan; urutan hasil = urutan input. */
async function petaTerbatas<T, R>(items: T[], n: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const hasil = new Array<R>(items.length);
  let i = 0;
  const pekerja = async () => {
    while (i < items.length) {
      const idx = i++;
      hasil[idx] = await fn(items[idx]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, pekerja));
  return hasil;
}

/** Baca booking mendatang (tanggal >= hari ini WIB) untuk sekumpulan kelasId. */
async function bookingMendatangKelas(db: Firestore, kelasIds: string[]): Promise<BookingSlotRingkas[]> {
  const unik = [...new Set(kelasIds.filter(Boolean))];
  if (unik.length === 0) return [];
  const hariIni = hariIniWibServer();
  const hasil: BookingSlotRingkas[] = [];

  for (let i = 0; i < unik.length; i += 30) {
    const snap = await db
      .collection('labBookings')
      .where('kelasId', 'in', unik.slice(i, i + 30))
      .get();
    for (const d of snap.docs) {
      const tanggal = teks(d.get('tanggal'));
      const slot = Number(d.get('slot') ?? 0);
      const kelasId = teks(d.get('kelasId'));
      if (kelasId && tanggal >= hariIni && slot > 0) {
        hasil.push({ kelasId, tanggal, slot });
      }
    }
  }
  return hasil;
}

/**
 * Cek bentrok jadwal Asprak terhadap kelas-kelas lain yang saat ini diampunya.
 * Mengembalikan pesan error bila bentrok, atau null jika aman.
 */
async function cekBentrokJadwalAsprakServer(
  db: Firestore,
  asprakUid: string,
  targetKelasId: string,
  kecualiKelasId?: string,
): Promise<string | null> {
  const targetBookings = await bookingMendatangKelas(db, [targetKelasId]);
  if (targetBookings.length === 0) return null;

  const [byArraySnap, byLegacySnap] = await Promise.all([
    db.collection('classes').where('asistenIds', 'array-contains', asprakUid).get(),
    db.collection('classes').where('asistenId', '==', asprakUid).get(),
  ]);

  const kelasLainMap = new Map<string, DocumentData>();
  for (const snap of [byArraySnap, byLegacySnap]) {
    for (const d of snap.docs) {
      if (d.id !== targetKelasId && d.id !== kecualiKelasId) {
        kelasLainMap.set(d.id, d.data());
      }
    }
  }
  if (kelasLainMap.size === 0) return null;

  const otherBookings = await bookingMendatangKelas(db, [...kelasLainMap.keys()]);
  const bentrok = cariSlotBentrok(targetBookings, otherBookings);
  if (!bentrok) return null;

  const infoLain = kelasLainMap.get(bentrok.kelasId);
  const labelLain = infoLain
    ? `Kelas ${teks(infoLain.namaKelas) || bentrok.kelasId}${infoLain.praktikum ? ` (${teks(infoLain.praktikum)})` : ''}`
    : bentrok.kelasId;
  return `Jadwal bentrok: Asprak ini sudah mengampu ${labelLain} pada ${bentrok.tanggal} (Slot ${bentrok.slot})`;
}

/**
 * Cek bentrok jadwal Praktikan terhadap kelas-kelas lain yang sedang diikutinya.
 * Mengembalikan pesan error bila bentrok, atau null jika aman.
 */
async function cekBentrokJadwalPraktikanServer(
  db: Firestore,
  kelasDiikuti: string[],
  targetKelasId: string,
  kecualiKelasId?: string,
): Promise<string | null> {
  const kelasLainIds = kelasDiikuti.filter((id) => id && id !== targetKelasId && id !== kecualiKelasId);
  if (kelasLainIds.length === 0) return null;

  const targetBookings = await bookingMendatangKelas(db, [targetKelasId]);
  if (targetBookings.length === 0) return null;

  const otherBookings = await bookingMendatangKelas(db, kelasLainIds);
  const bentrok = cariSlotBentrok(targetBookings, otherBookings);
  if (!bentrok) return null;

  const kelasLainSnap = await db.collection('classes').doc(bentrok.kelasId).get();
  const labelLain = kelasLainSnap.exists
    ? `Kelas ${teks(kelasLainSnap.get('namaKelas')) || bentrok.kelasId} (${teks(kelasLainSnap.get('praktikum'))})`
    : bentrok.kelasId;
  return `Jadwal bentrok: praktikan mengikuti ${labelLain} pada ${bentrok.tanggal} (Slot ${bentrok.slot})`;
}

/** Pastikan dokumen kelas `{slug}_{kode}` tersedia; buat otomatis jika belum ada saat distribusi Aslab. */
async function pastikanKelasTersedia(
  db: Firestore,
  praktikumNama: string,
  slug: string,
  kodes: string[],
): Promise<void> {
  const unik = [...new Set(kodes.filter((k) => kodeKelasValid(k)))];
  if (unik.length === 0) return;

  const refs = unik.map((kode) => ({ kode, ref: db.collection('classes').doc(`${slug}_${kode}`) }));
  const snaps = await db.getAll(...refs.map((r) => r.ref));
  const batch = db.batch();
  let perluCommit = false;

  snaps.forEach((snap, idx) => {
    if (!snap.exists) {
      const { kode, ref } = refs[idx];
      batch.set(ref, {
        namaKelas: kode,
        kode,
        praktikum: praktikumNama,
        praktikumId: slug,
        asistenId: '',
        asistenIds: [],
        pesertaIds: [],
      });
      perluCommit = true;
    }
  });

  if (perluCommit) {
    await batch.commit();
  }
}

/** Cek apakah daftar `kelasIds` legacy milik praktikan sudah memiliki kelas lain di mata kuliah yang sama. */
function cariKelasLainMatkulSama(kelasIds: string[], slug: string, targetKelasId: string): string | null {
  for (const cid of kelasIds) {
    if (!cid || cid === targetKelasId) continue;
    const resolved = resolvePraktikumIdKelas(cid, undefined);
    if (resolved === slug) return cid;
  }
  return null;
}

// Pengelolaan kelas (Tambah & Hapus Kelas hanya oleh Aslab)

export async function buatKelas(
  body: Record<string, unknown>,
  actor: KelasActor,
): Promise<{ kelasId: string; kode: string; praktikum: string; praktikumId: string }> {
  const { nama: praktikum, slug: praktikumId } = bacaPraktikum(body);
  const kode = normalisasiKodeKelas(body.kode);
  if (!kodeKelasValid(kode)) {
    throw new HttpError(400, 'kelas/invalid-kode', 'Kode kelas tidak valid. Gunakan format huruf/angka seperti A1–F2 atau A–E.');
  }

  if (actor.role === 'aslab') {
    pastikanCakupanAslab(actor, praktikumId);
  }

  const kelasId = `${praktikumId}_${kode}`;
  const db = getAdminDb();
  const kelasRef = db.collection('classes').doc(kelasId);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(kelasRef);
    if (snap.exists) {
      throw new HttpError(409, 'kelas/already-exists', `Kelas ${kode} untuk ${praktikum} sudah ada.`);
    }

    tx.set(kelasRef, {
      namaKelas: kode,
      kode,
      praktikum,
      praktikumId,
      asistenId: actor.role === 'asisten' ? actor.uid : '',
      asistenIds: actor.role === 'asisten' ? [actor.uid] : [],
      pesertaIds: [],
    });
  });

  return { kelasId, kode, praktikum, praktikumId };
}

export async function hapusKelas(
  body: Record<string, unknown>,
  actor: KelasActor,
): Promise<{ kelasId: string; removedPeserta: number }> {
  const kelasId = teks(body.kelasId);
  if (!kelasId) {
    throw new HttpError(400, 'kelas/invalid-id', 'Parameter kelasId wajib diisi.');
  }

  const db = getAdminDb();
  const kelasRef = db.collection('classes').doc(kelasId);
  const kelasSnap = await kelasRef.get();
  if (!kelasSnap.exists) {
    throw new HttpError(404, 'kelas/not-found', 'Kelas tidak ditemukan.');
  }

  const kelasData = kelasSnap.data();
  const praktikumId = resolvePraktikumIdKelas(kelasId, kelasData);

  if (actor.role === 'aslab') {
    if (!praktikumId) {
      throw new HttpError(400, 'kelas/invalid-praktikum', 'Identitas mata kuliah kelas tidak valid.');
    }
    pastikanCakupanAslab(actor, praktikumId);
  } else {
    const pengampu = asistenIdsOfClass(kelasData);
    if (!pengampu.includes(actor.uid)) {
      throw new HttpError(403, 'kelas/forbidden', 'Hanya Asprak pengampu kelas ini yang dapat menghapusnya.');
    }
  }

  // Tolak hapus jika masih ada sesi sedang dibuka pada kelas ini.
  const sesiDibuka = await db
    .collection('sessions')
    .where('kelasId', '==', kelasId)
    .where('status', '==', 'dibuka')
    .limit(1)
    .get();
  if (!sesiDibuka.empty) {
    throw new HttpError(409, 'kelas/active-session', 'Tutup sesi praktikum yang sedang dibuka sebelum menghapus kelas.');
  }

  const pesertaIds: string[] = Array.isArray(kelasData?.pesertaIds) ? kelasData.pesertaIds : [];
  const pesertaSnap = await kelasRef.collection('peserta').get();

  const batch = db.batch();
  for (const docPeserta of pesertaSnap.docs) {
    batch.delete(docPeserta.ref);
  }
  for (const uid of pesertaIds) {
    if (!uid) continue;
    batch.update(db.collection('users').doc(uid), { kelasIds: FieldValue.arrayRemove(kelasId) });
    if (praktikumId) {
      batch.delete(db.collection('enrollments').doc(enrollmentDocId(praktikumId, uid)));
    }
  }
  batch.delete(kelasRef);
  await batch.commit();

  return { kelasId, removedPeserta: pesertaIds.length };
}

// SRS-40: import akun praktikan (mendukung akun baru DAN praktikan yang sudah terdaftar + 1 kelas/matkul)

type BarisPraktikan = { nama: string; nim: string; email: string; password: string; kelas: string };

function masalahPraktikanDasar(d: BarisPraktikan): string[] {
  const m: string[] = [];
  if (d.nama.length < 3 || d.nama.length > 100) m.push('Nama harus 3–100 karakter');
  if (!POLA_NIM.test(d.nim)) m.push('NIM harus 5–20 digit angka');
  if (!POLA_EMAIL.test(d.email)) m.push('Format email tidak valid');
  if (d.password.length > 0 && d.password.length < 6) m.push('Password minimal 6 karakter');
  if (!kodeKelasValid(d.kelas)) m.push('Kode kelas tidak valid (contoh: A1–F2 atau A–E)');
  return m;
}

/** Daftarkan praktikan yang sudah memiliki akun ke kelas target secara transaksional dengan invariant 1 kelas/matkul. */
async function daftarkanPraktikanExisting(params: {
  db: Firestore;
  uid: string;
  praktikumNama: string;
  slug: string;
  kode: string;
}): Promise<string | null> {
  const { db, uid, praktikumNama, slug, kode } = params;
  const kelasId = `${slug}_${kode}`;
  const userRef = db.collection('users').doc(uid);
  const kelasRef = db.collection('classes').doc(kelasId);
  const enrollmentRef = db.collection('enrollments').doc(enrollmentDocId(slug, uid));

  const preUser = await userRef.get();
  if (!preUser.exists || preUser.get('role') !== 'praktikan') {
    return 'NIM terdaftar tetapi bukan akun praktikan';
  }
  const preKelasIds: string[] = Array.isArray(preUser.get('kelasIds')) ? preUser.get('kelasIds') : [];
  const bentrok = await cekBentrokJadwalPraktikanServer(db, preKelasIds, kelasId);
  if (bentrok) return bentrok;

  return db.runTransaction(async (tx) => {
    const [userSnap, kelasSnap, enrollSnap] = await Promise.all([
      tx.get(userRef),
      tx.get(kelasRef),
      tx.get(enrollmentRef),
    ]);

    if (!userSnap.exists || userSnap.get('role') !== 'praktikan') {
      return 'Profil praktikan tidak ditemukan';
    }
    if (!kelasSnap.exists) {
      return `Kelas ${kode} tidak ditemukan`;
    }

    const existingKelasIds: string[] = Array.isArray(userSnap.get('kelasIds')) ? userSnap.get('kelasIds') : [];
    const enrolledKelasId = enrollSnap.exists ? teks(enrollSnap.get('kelasId')) : '';

    if (enrolledKelasId && enrolledKelasId !== kelasId) {
      const enrolledKode = teks(enrollSnap.get('kode')) || enrolledKelasId;
      return `Sudah terdaftar di Kelas ${enrolledKode} pada mata kuliah ini (aturan 1 kelas per matkul)`;
    }

    const legacySameMatkul = cariKelasLainMatkulSama(existingKelasIds, slug, kelasId);
    if (legacySameMatkul) {
      return `Sudah terdaftar di kelas lain (${legacySameMatkul}) pada mata kuliah ini (aturan 1 kelas per matkul)`;
    }

    const pesertaIds: string[] = Array.isArray(kelasSnap.get('pesertaIds')) ? kelasSnap.get('pesertaIds') : [];
    if (pesertaIds.includes(uid) && existingKelasIds.includes(kelasId) && enrollSnap.exists) {
      return `Sudah terdaftar di Kelas ${kode}`;
    }

    const nama = teks(userSnap.get('nama'));
    const nim = teks(userSnap.get('nim'));

    tx.update(kelasRef, { pesertaIds: FieldValue.arrayUnion(uid) });
    tx.update(userRef, { kelasIds: FieldValue.arrayUnion(kelasId) });
    tx.set(kelasRef.collection('peserta').doc(uid), {
      nama,
      nim,
      ditambahkanPada: FieldValue.serverTimestamp(),
    });
    tx.set(enrollmentRef, {
      praktikumId: slug,
      praktikum: praktikumNama,
      kelasId,
      kode,
      userId: uid,
      nim,
      nama,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return null;
  });
}

export async function importPraktikan(
  body: Record<string, unknown>,
  actor: AslabActor,
): Promise<HasilBaris[]> {
  const { nama: praktikumNama, slug } = bacaPraktikum(body);
  pastikanCakupanAslab(actor, slug);

  const rows: BarisPraktikan[] = bacaRows(body).map((x) => ({
    nama: teks(x.nama).replace(/\s+/g, ' '),
    nim: teks(x.nim),
    email: teks(x.email).toLowerCase(),
    password: typeof x.password === 'string' ? x.password : teks(x.password), // tidak di-trim
    kelas: normalisasiKodeKelas(x.kelas),
  }));

  const hitung = (vals: string[]) => vals.reduce((m, v) => m.set(v, (m.get(v) ?? 0) + 1), new Map<string, number>());
  const nimCount = hitung(rows.map((r) => r.nim));
  const emailCount = hitung(rows.map((r) => r.email));
  const db = getAdminDb();
  const auth = getAdminAuth();

  // Pastikan seluruh kelas valid yang direferensikan Excel sudah tersedia di koleksi classes.
  await pastikanKelasTersedia(
    db,
    praktikumNama,
    slug,
    rows.map((r) => r.kelas),
  );

  return petaTerbatas(rows, KONKURENSI, async (d): Promise<HasilBaris> => {
    const gagal = (reason: string): HasilBaris => ({ key: d.nim, status: 'failed', reason });
    const masalah = masalahPraktikanDasar(d);
    if (masalah.length) return gagal(masalah.join('; '));
    if ((nimCount.get(d.nim) ?? 0) > 1) return gagal('NIM muncul lebih dari sekali dalam data');
    if ((emailCount.get(d.email) ?? 0) > 1) return gagal('Email muncul lebih dari sekali dalam data');

    const kelasId = `${slug}_${d.kelas}`;

    // 1. Jika NIM sudah terdaftar (daftar sendiri atau sudah ikut matkul lain), langsung masukkan ke kelas ini.
    const nimSnap = await db.collection('nimIndex').doc(d.nim).get();
    if (nimSnap.exists) {
      const existingUid = teks(nimSnap.get('uid'));
      if (!existingUid) return gagal('Data nimIndex tidak valid');
      try {
        const alasan = await daftarkanPraktikanExisting({
          db,
          uid: existingUid,
          praktikumNama,
          slug,
          kode: d.kelas,
        });
        return alasan ? gagal(alasan) : { key: d.nim, status: 'success' };
      } catch (e) {
        console.warn('[distribusi/import] enroll existing gagal:', (e as { code?: unknown })?.code);
        return gagal('Gagal menempatkan praktikan yang sudah terdaftar. Ulangi baris ini');
      }
    }

    // 2. Praktikan baru: wajib memiliki password minimal 6 karakter.
    if (d.password.length < 6) {
      return gagal('Password minimal 6 karakter untuk akun praktikan baru');
    }

    let uid: string;
    try {
      uid = (await auth.createUser({ email: d.email, password: d.password, displayName: d.nama })).uid;
    } catch (e) {
      const kode = (e as { code?: string })?.code ?? '';
      if (kode === 'auth/email-already-exists') return gagal('Email sudah terdaftar dengan NIM berbeda');
      if (kode === 'auth/invalid-email') return gagal('Email ditolak oleh Firebase');
      if (kode === 'auth/invalid-password') return gagal('Password ditolak oleh Firebase');
      console.warn('[distribusi/import] createUser gagal:', kode);
      return gagal('Gagal membuat akun. Ulangi baris ini');
    }

    try {
      const batch = db.batch();
      batch.create(db.collection('nimIndex').doc(d.nim), { uid });
      batch.set(db.collection('users').doc(uid), {
        nama: d.nama,
        email: d.email,
        role: 'praktikan',
        nim: d.nim,
        kelasIds: [kelasId],
        createdAt: FieldValue.serverTimestamp(),
      });
      batch.update(db.collection('classes').doc(kelasId), { pesertaIds: FieldValue.arrayUnion(uid) });
      batch.set(db.collection('classes').doc(kelasId).collection('peserta').doc(uid), {
        nama: d.nama,
        nim: d.nim,
        ditambahkanPada: FieldValue.serverTimestamp(),
      });
      batch.create(db.collection('enrollments').doc(enrollmentDocId(slug, uid)), {
        praktikumId: slug,
        praktikum: praktikumNama,
        kelasId,
        kode: d.kelas,
        userId: uid,
        nim: d.nim,
        nama: d.nama,
        updatedAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();
    } catch (e) {
      await auth.deleteUser(uid).catch(() => console.error('[distribusi/import] rollback akun gagal:', uid));
      if ((e as { code?: number })?.code === 6) return gagal('NIM atau enrollment sudah terdaftar');
      console.warn('[distribusi/import] simpan gagal:', (e as { code?: unknown })?.code);
      return gagal('Gagal menyimpan data, akun dibatalkan. Ulangi baris ini');
    }
    return { key: d.nim, status: 'success' };
  });
}

/** Endpoint khusus menempatkan praktikan yang sudah punya akun (hanya NIM + kelas, tanpa password). */
export async function assignPraktikanExisting(
  body: Record<string, unknown>,
  actor: AslabActor,
): Promise<HasilBaris[]> {
  const { nama: praktikumNama, slug } = bacaPraktikum(body);
  pastikanCakupanAslab(actor, slug);

  const rows = bacaRows(body).map((x) => ({
    nim: teks(x.nim),
    kelas: normalisasiKodeKelas(x.kelas),
  }));

  const db = getAdminDb();
  await pastikanKelasTersedia(
    db,
    praktikumNama,
    slug,
    rows.map((r) => r.kelas),
  );

  const results: HasilBaris[] = [];
  for (const d of rows) {
    const gagal = (reason: string): HasilBaris => ({ key: d.nim || '-', status: 'failed', reason });
    if (!POLA_NIM.test(d.nim)) {
      results.push(gagal('NIM harus 5–20 digit angka'));
      continue;
    }
    if (!kodeKelasValid(d.kelas)) {
      results.push(gagal('Kode kelas tidak valid (contoh: A1–F2 atau A–E)'));
      continue;
    }

    const nimSnap = await db.collection('nimIndex').doc(d.nim).get();
    if (!nimSnap.exists) {
      results.push(gagal('Akun praktikan dengan NIM ini belum terdaftar'));
      continue;
    }
    const uid = teks(nimSnap.get('uid'));
    try {
      const alasan = await daftarkanPraktikanExisting({
        db,
        uid,
        praktikumNama,
        slug,
        kode: d.kelas,
      });
      results.push(alasan ? gagal(alasan) : { key: d.nim, status: 'success' });
    } catch (e) {
      console.warn('[distribusi/assign-praktikan] gagal:', (e as { code?: unknown })?.code);
      results.push(gagal('Gagal menempatkan praktikan. Ulangi baris ini'));
    }
  }
  return results;
}

// SRS-41: distribusi Asprak (cek bentrok jadwal Asprak + auto-create kelas + cakupan Aslab)

export async function distribusiAsprak(
  body: Record<string, unknown>,
  actor: AslabActor,
): Promise<HasilBaris[]> {
  const { nama: praktikumNama, slug } = bacaPraktikum(body);
  pastikanCakupanAslab(actor, slug);

  const rows = bacaRows(body).map((x) => ({
    email: teks(x.email).toLowerCase(),
    kelas: normalisasiKodeKelas(x.kelas),
  }));
  const db = getAdminDb();

  await pastikanKelasTersedia(
    db,
    praktikumNama,
    slug,
    rows.map((r) => r.kelas),
  );

  const results: HasilBaris[] = [];

  for (const d of rows) {
    const gagal = (reason: string): HasilBaris => ({ key: d.email, status: 'failed', reason });
    if (!POLA_EMAIL.test(d.email)) {
      results.push(gagal('Format email tidak valid'));
      continue;
    }
    if (!kodeKelasValid(d.kelas)) {
      results.push(gagal('Kode kelas tidak valid (contoh: A1–F2 atau A–E)'));
      continue;
    }

    const akun = await db.collection('users').where('email', '==', d.email).limit(1).get();
    const asprak = akun.docs[0];
    if (!asprak || asprak.get('role') !== 'asisten') {
      results.push(gagal('Akun Asprak (role asisten) dengan email ini tidak ditemukan'));
      continue;
    }

    const kelasId = `${slug}_${d.kelas}`;
    const bentrok = await cekBentrokJadwalAsprakServer(db, asprak.id, kelasId);
    if (bentrok) {
      results.push(gagal(bentrok));
      continue;
    }

    const ref = db.collection('classes').doc(kelasId);
    try {
      const alasan = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return `Kelas ${d.kelas} belum dibuat`;
        const ids = asistenIdsOfClass(snap.data());
        if (ids.includes(asprak.id)) return `Sudah menjadi Asprak Kelas ${d.kelas}`;
        if (ids.length >= MAKS_ASISTEN_KELAS) return `Kelas ${d.kelas} sudah punya ${MAKS_ASISTEN_KELAS} Asprak`;
        tx.update(ref, {
          asistenIds: [...ids, asprak.id],
          ...(snap.get('asistenId') ? {} : { asistenId: asprak.id }),
        });
        return null;
      });
      results.push(alasan ? gagal(alasan) : { key: d.email, status: 'success' });
    } catch (e) {
      console.warn('[distribusi/asprak] gagal:', (e as { code?: unknown })?.code);
      results.push(gagal('Gagal menyimpan. Ulangi baris ini'));
    }
  }
  return results;
}

// SRS-41: pindah anggota antar kelas (cek cakupan Aslab, bentrok Asprak & praktikan, sinkron enrollments)

export async function pindahAnggota(
  body: Record<string, unknown>,
  actor: AslabActor,
): Promise<HasilBaris[]> {
  const jenis = body.jenis === 'asprak' ? 'asprak' : body.jenis === 'praktikan' ? 'praktikan' : null;
  const dariId = teks(body.dariKelasId);
  const keId = teks(body.keKelasId);
  const uids = Array.isArray(body.uids) ? body.uids.map(teks).filter(Boolean) : [];
  if (!jenis) throw new HttpError(400, 'distribusi/invalid-jenis', 'Jenis anggota tidak valid.');
  if (!dariId || !keId || dariId === keId) {
    throw new HttpError(400, 'distribusi/invalid-kelas', 'Kelas asal dan tujuan harus berbeda.');
  }
  if (uids.length === 0 || uids.length > MAKS_BARIS_PER_PERMINTAAN) {
    throw new HttpError(400, 'distribusi/invalid-uids', `Pilih 1–${MAKS_BARIS_PER_PERMINTAAN} anggota.`);
  }

  const db = getAdminDb();
  const asalRef = db.collection('classes').doc(dariId);
  const tujuanRef = db.collection('classes').doc(keId);

  const [preAsal, preTujuan] = await Promise.all([asalRef.get(), tujuanRef.get()]);
  if (!preAsal.exists || !preTujuan.exists) {
    throw new HttpError(404, 'distribusi/kelas-not-found', 'Kelas asal atau tujuan tidak ditemukan.');
  }
  const preAsalPraktikum = resolvePraktikumIdKelas(dariId, preAsal.data());
  const preTujuanPraktikum = resolvePraktikumIdKelas(keId, preTujuan.data());
  if (!preAsalPraktikum || !preTujuanPraktikum) {
    throw new HttpError(
      400,
      'distribusi/invalid-praktikum',
      'Identitas mata kuliah kelas asal/tujuan tidak valid; migrasikan dokumen kelas terlebih dahulu.',
    );
  }
  if (preAsalPraktikum !== preTujuanPraktikum) {
    throw new HttpError(400, 'distribusi/cross-matkul', 'Kelas asal dan tujuan beda mata kuliah.');
  }
  pastikanCakupanAslab(actor, preAsalPraktikum);

  const results: HasilBaris[] = [];

  for (const uid of uids) {
    try {
      if (jenis === 'asprak') {
        const bentrokAsprak = await cekBentrokJadwalAsprakServer(db, uid, keId, dariId);
        if (bentrokAsprak) {
          results.push({ key: uid, status: 'failed', reason: bentrokAsprak });
          continue;
        }
      } else {
        const preUser = await db.collection('users').doc(uid).get();
        const preKelasIds: string[] = Array.isArray(preUser.get('kelasIds')) ? preUser.get('kelasIds') : [];
        const bentrokPraktikan = await cekBentrokJadwalPraktikanServer(db, preKelasIds, keId, dariId);
        if (bentrokPraktikan) {
          results.push({ key: uid, status: 'failed', reason: bentrokPraktikan });
          continue;
        }
      }

      const alasan = await db.runTransaction(async (tx) => {
        const [asal, tujuan] = await Promise.all([tx.get(asalRef), tx.get(tujuanRef)]);
        if (!asal.exists || !tujuan.exists) return 'Kelas asal atau tujuan tidak ditemukan';
        const asalPraktikumId = resolvePraktikumIdKelas(dariId, asal.data());
        const tujuanPraktikumId = resolvePraktikumIdKelas(keId, tujuan.data());
        if (!asalPraktikumId || !tujuanPraktikumId) {
          return 'Identitas mata kuliah kelas asal/tujuan tidak valid; migrasikan dokumen kelas terlebih dahulu';
        }
        if (asalPraktikumId !== tujuanPraktikumId) return 'Kelas asal dan tujuan beda mata kuliah';

        if (jenis === 'asprak') {
          const asalIds = asistenIdsOfClass(asal.data());
          const tujuanIds = asistenIdsOfClass(tujuan.data());
          if (!asalIds.includes(uid)) return 'Bukan Asprak di kelas asal';
          if (asalIds.length <= 1) return 'Kelas asal harus memiliki minimal 1 Asprak';
          if (tujuanIds.includes(uid)) return 'Sudah ada di kelas tujuan';
          if (tujuanIds.length >= MAKS_ASISTEN_KELAS) return 'Kuota Asprak kelas tujuan penuh';
          const sisaAsalIds = asalIds.filter((id) => id !== uid);
          const baruTujuanIds = [...tujuanIds, uid];
          const asalUpdate: Record<string, unknown> = { asistenIds: sisaAsalIds };
          if (asal.get('asistenId') === uid) {
            asalUpdate.asistenId = sisaAsalIds[0] ?? '';
          }
          const tujuanUpdate: Record<string, unknown> = { asistenIds: baruTujuanIds };
          if (!tujuan.get('asistenId')) {
            tujuanUpdate.asistenId = baruTujuanIds[0] ?? uid;
          }
          tx.update(asalRef, asalUpdate);
          tx.update(tujuanRef, tujuanUpdate);
          return null;
        }

        const userRef = db.collection('users').doc(uid);
        const user = await tx.get(userRef);
        if (!user.exists || user.get('role') !== 'praktikan') return 'Profil praktikan tidak ditemukan';
        if (!(asal.get('pesertaIds') ?? []).includes(uid)) return 'Bukan peserta kelas asal';
        if ((tujuan.get('pesertaIds') ?? []).includes(uid)) return 'Sudah ada di kelas tujuan';
        const kelasIds: string[] = user.get('kelasIds') ?? [];
        const nama = teks(user.get('nama'));
        const nim = teks(user.get('nim'));
        const tujuanKode = normalisasiKodeKelas(tujuan.get('kode') ?? tujuan.get('namaKelas'));

        tx.update(asalRef, { pesertaIds: FieldValue.arrayRemove(uid) });
        tx.update(tujuanRef, { pesertaIds: FieldValue.arrayUnion(uid) });
        tx.update(userRef, { kelasIds: [...kelasIds.filter((k) => k !== dariId), keId] });
        tx.delete(asalRef.collection('peserta').doc(uid));
        tx.set(tujuanRef.collection('peserta').doc(uid), {
          nama,
          nim,
          ditambahkanPada: FieldValue.serverTimestamp(),
        });
        tx.set(db.collection('enrollments').doc(enrollmentDocId(tujuanPraktikumId, uid)), {
          praktikumId: tujuanPraktikumId,
          praktikum: teks(tujuan.get('praktikum')),
          kelasId: keId,
          kode: tujuanKode,
          userId: uid,
          nim,
          nama,
          updatedAt: FieldValue.serverTimestamp(),
        });
        return null;
      });
      results.push(alasan ? { key: uid, status: 'failed', reason: alasan } : { key: uid, status: 'success' });
    } catch (e) {
      console.warn('[distribusi/pindah] gagal:', (e as { code?: unknown })?.code);
      results.push({ key: uid, status: 'failed', reason: 'Gagal menyimpan. Ulangi' });
    }
  }
  return results;
}

// Baca anggota kelas (untuk layar Pindah Anggota)

export type Anggota = { uid: string; nama: string; sub: string };

/** Aslab tidak bisa membaca users/peserta lewat rules, jadi daftar anggota diambil lewat backend. */
export async function anggotaKelas(
  kelasId: string,
  jenis: 'praktikan' | 'asprak',
  actor: AslabActor,
): Promise<Anggota[]> {
  const db = getAdminDb();
  const kelas = await db.collection('classes').doc(kelasId).get();
  if (!kelas.exists) throw new HttpError(404, 'distribusi/kelas-not-found', 'Kelas tidak ditemukan.');

  const praktikumId = resolvePraktikumIdKelas(kelasId, kelas.data());
  if (praktikumId) {
    pastikanCakupanAslab(actor, praktikumId);
  }

  const ids: string[] =
    jenis === 'praktikan' ? (kelas.get('pesertaIds') ?? []) : asistenIdsOfClass(kelas.data());
  if (ids.length === 0) return [];
  const snaps = await db.getAll(...ids.map((id) => db.collection('users').doc(id)));
  return snaps
    .map((s) => ({
      uid: s.id,
      nama: String(s.get('nama') ?? (jenis === 'asprak' ? 'Asprak' : 'Praktikan')),
      sub: jenis === 'praktikan' ? `NIM ${s.get('nim') ?? '-'}` : String(s.get('email') ?? 'Asprak'),
    }))
    .sort((a, b) => a.nama.localeCompare(b.nama));
}

/** Keluarkan satu praktikan atau Asprak dari kelas secara atomik (bersihkan pesertaIds, kelasIds, subkoleksi peserta, dan enrollments). */
export async function hapusAnggotaKelas(
  body: Record<string, unknown>,
  actor: AslabActor,
): Promise<{ kelasId: string; uid: string; jenis: 'praktikan' | 'asprak' }> {
  const kelasId = teks(body.kelasId);
  const uid = teks(body.uid);
  const jenis = body.jenis === 'asprak' ? 'asprak' : 'praktikan';
  if (!kelasId || !uid) {
    throw new HttpError(400, 'distribusi/invalid-params', 'Parameter kelasId dan uid wajib diisi.');
  }

  const db = getAdminDb();
  const kelasRef = db.collection('classes').doc(kelasId);
  const preKelas = await kelasRef.get();
  if (!preKelas.exists) {
    throw new HttpError(404, 'distribusi/kelas-not-found', 'Kelas tidak ditemukan.');
  }

  const praktikumId = resolvePraktikumIdKelas(kelasId, preKelas.data());
  if (!praktikumId) {
    throw new HttpError(400, 'distribusi/invalid-praktikum', 'Identitas mata kuliah kelas tidak valid.');
  }
  pastikanCakupanAslab(actor, praktikumId);

  await db.runTransaction(async (tx) => {
    const kelasSnap = await tx.get(kelasRef);
    if (!kelasSnap.exists) {
      throw new HttpError(404, 'distribusi/kelas-not-found', 'Kelas tidak ditemukan.');
    }

    if (jenis === 'asprak') {
      const asalIds = asistenIdsOfClass(kelasSnap.data());
      if (!asalIds.includes(uid)) {
        throw new HttpError(404, 'distribusi/not-member', 'Asprak tidak terdaftar di kelas ini.');
      }
      if (asalIds.length <= 1) {
        throw new HttpError(400, 'distribusi/min-asprak', 'Kelas harus memiliki minimal 1 Asprak.');
      }
      const sisa = asalIds.filter((id) => id !== uid);
      const update: Record<string, unknown> = { asistenIds: sisa };
      if (kelasSnap.get('asistenId') === uid) {
        update.asistenId = sisa[0] ?? '';
      }
      tx.update(kelasRef, update);
      return;
    }

    const pesertaIds: string[] = Array.isArray(kelasSnap.get('pesertaIds')) ? kelasSnap.get('pesertaIds') : [];
    const userRef = db.collection('users').doc(uid);
    const pesertaDocRef = kelasRef.collection('peserta').doc(uid);
    const enrollRef = db.collection('enrollments').doc(enrollmentDocId(praktikumId, uid));

    const [userSnap, pesertaSnap, enrollSnap] = await Promise.all([
      tx.get(userRef),
      tx.get(pesertaDocRef),
      tx.get(enrollRef),
    ]);

    if (!pesertaIds.includes(uid) && !pesertaSnap.exists) {
      throw new HttpError(404, 'distribusi/not-member', 'Praktikan tidak terdaftar di kelas ini.');
    }

    tx.update(kelasRef, { pesertaIds: FieldValue.arrayRemove(uid) });
    if (pesertaSnap.exists) {
      tx.delete(pesertaDocRef);
    }
    if (userSnap.exists) {
      tx.update(userRef, { kelasIds: FieldValue.arrayRemove(kelasId) });
    }
    if (enrollSnap.exists && teks(enrollSnap.get('kelasId')) === kelasId) {
      tx.delete(enrollRef);
    }
  });

  return { kelasId, uid, jenis };
}
