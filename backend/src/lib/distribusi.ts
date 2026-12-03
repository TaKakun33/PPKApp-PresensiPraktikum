// SRS-40 & SRS-41 — Distribusi praktikan & Asprak oleh Aslab (Programmer 2).
// Dipanggil route /api/distribusi/*. Ditulis dengan Firebase Admin SDK, jadi firestore.rules tidak perlu
// membuka izin tulis users/classes untuk klien, dan pembuatan akun tidak kena batas ±100 akun/jam.
// Bentuk data SAMA dengan yang ditulis aplikasi (authService.registerUser + classService.addPeserta):
//   nimIndex/{nim} { uid } · users/{uid} { nama, email, role, nim, kelasIds, createdAt }
//   classes/{kelasId}.pesertaIds / asistenIds · classes/{kelasId}/peserta/{uid} { nama, nim, ditambahkanPada }
// Sesi, jadwal, dan presensi TIDAK pernah disentuh.
// @ts-ignore firebase-admin is supplied at runtime by the backend environment.
import * as admin from 'firebase-admin';

const { FieldValue } = admin.firestore;
type DocumentData = Record<string, unknown>;

interface DokumenAdaDenganData extends admin.firestore.DocumentSnapshot<DocumentData> {
  exists: true;
}

import { getAdminAuth, getAdminDb, HttpError, verifyRequestUser } from './firebaseAdmin';
import {
  asistenIdsFromClassData as asistenIdsOfClass,
  resolvePraktikumIdKelas,
  slugPraktikum,
} from './p1Validation';

export { asistenIdsOfClass, resolvePraktikumIdKelas, slugPraktikum };

/** Normalisasi daftar asisten dari class data dengan fallback ke asistenId legacy. */
export function normalisasiAsistenIdsOf(data: Record<string, unknown> | undefined): string[] {
  if (data && data.asistenIds && Array.isArray(data.asistenIds)) {
    const ids = data.asistenIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
    if (ids.length > 0) return [...new Set(ids)];
  }
  const legacy = typeof data?.asistenId === 'string' ? data.asistenId.trim() : '';
  return legacy ? [legacy] : [];
};

export const MAKS_BARIS_PER_PERMINTAAN = 50;
export const MAKS_ASISTEN_KELAS = 2;
const KODE_KELAS = ['A', 'B', 'C', 'D', 'E'];
const POLA_NIM = /^[0-9]{5,20}$/;
const POLA_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const KONKURENSI = 5;

export type HasilBaris = { key: string; status: 'success' | 'failed'; reason?: string };

/** Wewenang: token valid + role pemanggil = aslab. Mengembalikan uid Aslab. */
export async function verifikasiAslab(req: Request): Promise<string> {
  const { uid } = await verifyRequestUser(req);
  const profil = await getAdminDb().collection('users').doc(uid).get();
  if (profil.get('role') !== 'aslab') {
    throw new HttpError(403, 'distribusi/forbidden', 'Hanya Aslab yang dapat mengelola distribusi praktikum.');
  }
  // Cakupan "sesuai mata kuliah tanggung jawabnya" (story Sprint 4) belum punya model data;
  // keputusan tim sementara: Aslab berwenang atas semua mata kuliah.
  return uid;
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

function bacaSlug(body: Record<string, unknown>): string {
  const slug = slugPraktikum(teks(body.praktikum));
  if (!slug) throw new HttpError(400, 'distribusi/invalid-praktikum', 'Mata kuliah wajib diisi.');
  return slug;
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

async function kelasYangAda(slug: string, kodes: string[]): Promise<Map<string, DocumentData>> {
  const db = getAdminDb();
  const unik = [...new Set(kodes.filter((k) => KODE_KELAS.includes(k)))];
  if (unik.length === 0) return new Map();
  const snaps = await db.getAll(...unik.map((k) => db.collection('classes').doc(`${slug}_${k}`)));
  return new Map<string, DocumentData>(
    snaps
      .filter((s: admin.firestore.DocumentSnapshot<DocumentData>) => s.exists)
      .map((s: admin.firestore.DocumentSnapshot<DocumentData>) => [s.id, s.data() ?? {}]),
  );
}

// ── SRS-40: import akun praktikan ─────────────────────────────────────────────

type BarisPraktikan = { nama: string; nim: string; email: string; password: string; kelas: string };

interface BarisAsprak {
  email: string;
  kelas: string;
}

function masalahPraktikan(d: BarisPraktikan): string[] {
  const m: string[] = [];
  if (d.nama.length < 3 || d.nama.length > 100) m.push('Nama harus 3–100 karakter');
  if (!POLA_NIM.test(d.nim)) m.push('NIM harus 5–20 digit angka');
  if (!POLA_EMAIL.test(d.email)) m.push('Format email tidak valid');
  if (d.password.length < 6) m.push('Password minimal 6 karakter');
  if (!KODE_KELAS.includes(d.kelas)) m.push('Kelas harus A–E');
  return m;
}

export async function importPraktikan(body: Record<string, unknown>): Promise<HasilBaris[]> {
  const slug = bacaSlug(body);
  const rows: BarisPraktikan[] = bacaRows(body).map((x) => ({
    nama: teks(x.nama).replace(/\s+/g, ' '),
    nim: teks(x.nim),
    email: teks(x.email).toLowerCase(),
    password: typeof x.password === 'string' ? x.password : teks(x.password), // tidak di-trim
    kelas: teks(x.kelas).toUpperCase(),
  }));

  const hitung = (vals: string[]) => vals.reduce((m, v) => m.set(v, (m.get(v) ?? 0) + 1), new Map<string, number>());
  const nimCount = hitung(rows.map((r) => r.nim));
  const emailCount = hitung(rows.map((r) => r.email));
  const kelas = await kelasYangAda(slug, rows.map((r) => r.kelas));
  const db = getAdminDb();
  const auth = getAdminAuth();

  return petaTerbatas(rows, KONKURENSI, async (d): Promise<HasilBaris> => {
    const gagal = (reason: string): HasilBaris => ({ key: d.nim, status: 'failed', reason });
    const masalah = masalahPraktikan(d);
    if (masalah.length) return gagal(masalah.join('; '));
    if ((nimCount.get(d.nim) ?? 0) > 1) return gagal('NIM muncul lebih dari sekali dalam data');
    if ((emailCount.get(d.email) ?? 0) > 1) return gagal('Email muncul lebih dari sekali dalam data');
    const kelasId = `${slug}_${d.kelas}`;
    if (!kelas.has(kelasId)) return gagal(`Kelas ${d.kelas} belum dibuat untuk mata kuliah ini`);
    if ((await db.collection('nimIndex').doc(d.nim).get()).exists) return gagal('NIM sudah terdaftar');

    let uid: string;
    try {
      uid = (await auth.createUser({ email: d.email, password: d.password, displayName: d.nama })).uid;
    } catch (e) {
      const kode = (e as { code?: string })?.code ?? '';
      if (kode === 'auth/email-already-exists') return gagal('Email sudah terdaftar');
      if (kode === 'auth/invalid-email') return gagal('Email ditolak oleh Firebase');
      if (kode === 'auth/invalid-password') return gagal('Password ditolak oleh Firebase');
      console.warn('[distribusi/import] createUser gagal:', kode);
      return gagal('Gagal membuat akun. Ulangi baris ini');
    }

    try {
      const batch = db.batch();
      batch.create(db.collection('nimIndex').doc(d.nim), { uid }); // gagal bila NIM sudah diklaim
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
      await batch.commit();
    } catch (e) {
      await auth.deleteUser(uid).catch(() => console.error('[distribusi/import] rollback akun gagal:', uid));
      if ((e as { code?: number })?.code === 6) return gagal('NIM sudah terdaftar');
      console.warn('[distribusi/import] simpan gagal:', (e as { code?: unknown })?.code);
      return gagal('Gagal menyimpan data, akun dibatalkan. Ulangi baris ini');
    }
    return { key: d.nim, status: 'success' };
  });
}

// ── SRS-41: distribusi Asprak (akun asisten yang sudah ada) ───────────────────

export async function distribusiAsprak(body: Record<string, unknown>): Promise<HasilBaris[]> {
  const slug = bacaSlug(body);
  const rows: BarisAsprak[] = bacaRows(body).map((x) => ({ email: teks(x.email).toLowerCase(), kelas: teks(x.kelas).toUpperCase() }));
  const db = getAdminDb();
  const results: HasilBaris[] = [];

  // Berurutan: beberapa baris bisa menulis kelas yang sama, dan kuota dihitung di dalam transaksi.
  for (const d of rows) {
    const gagal = (reason: string): HasilBaris => ({ key: d.email, status: 'failed', reason });
    if (!POLA_EMAIL.test(d.email)) {
      results.push(gagal('Format email tidak valid'));
      continue;
    }
    if (!KODE_KELAS.includes(d.kelas)) {
      results.push(gagal('Kelas harus A–E'));
      continue;
    }

    const akun = await db.collection('users').where('email', '==', d.email).limit(1).get();
    const asprak = akun.docs[0];
    if (!asprak || asprak.get('role') !== 'asisten') {
      results.push(gagal('Akun Asprak (role asisten) dengan email ini tidak ditemukan'));
      continue;
    }
    const ref = db.collection('classes').doc(`${slug}_${d.kelas}`);
    try {
      const alasan: string | null = await db.runTransaction(async (tx: admin.firestore.Transaction): Promise<string | null> => {
        const snap = await tx.get(ref);
        if (!snap.exists) return `Kelas ${d.kelas} belum dibuat`;
        const ids = normalisasiAsistenIdsOf(snap.data());
        if (ids.includes(asprak.id)) return `Sudah menjadi Asprak Kelas ${d.kelas}`;
        if (ids.length >= MAKS_ASISTEN_KELAS) return `Kelas ${d.kelas} sudah punya ${MAKS_ASISTEN_KELAS} Asprak`;
        tx.update(ref, {
          asistenIds: [...ids, asprak.id],
          // Kelas tanpa pembuat: Asprak pertama dicatat sebagai asistenId (dipakai fitur lama).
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

// ── SRS-41: pindah anggota antar kelas ────────────────────────────────────────

type JenisAnggota = 'asprak' | 'praktikan';

interface PembaruanAsistenKelas {
  asistenIds: string[];
  asistenId?: string;
}

interface DataPesertaKelas {
  nama: unknown;
  nim: string;
  ditambahkanPada: unknown;
}

export async function pindahAnggota(body: Record<string, unknown>): Promise<HasilBaris[]> {
  const jenis: JenisAnggota | null = body.jenis === 'asprak' ? 'asprak' : body.jenis === 'praktikan' ? 'praktikan' : null;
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
  const results: HasilBaris[] = [];

  for (const uid of uids) {
    try {
      // Satu transaksi per anggota: keluar dari asal & masuk tujuan selalu terjadi bersamaan.
      const alasan: string | null = await db.runTransaction(async (tx: admin.firestore.Transaction) => {
        const [asal, tujuan] = await Promise.all([tx.get(asalRef), tx.get(tujuanRef)]);
        if (!asal.exists || !tujuan.exists) return 'Kelas asal atau tujuan tidak ditemukan';
        const asalPraktikumId = resolvePraktikumIdKelas(dariId, asal.data());
        const tujuanPraktikumId = resolvePraktikumIdKelas(keId, tujuan.data());
        if (!asalPraktikumId || !tujuanPraktikumId) {
          return 'Identitas mata kuliah kelas asal/tujuan tidak valid; migrasikan dokumen kelas terlebih dahulu';
        }
        if (asalPraktikumId !== tujuanPraktikumId) return 'Kelas asal dan tujuan beda mata kuliah';

        if (jenis === 'asprak') {
          const asalIds = normalisasiAsistenIdsOf(asal.data());
          const tujuanIds = normalisasiAsistenIdsOf(tujuan.data());
          if (!asalIds.includes(uid)) return 'Bukan Asprak di kelas asal';
          if (tujuanIds.includes(uid)) return 'Sudah ada di kelas tujuan';
          if (tujuanIds.length >= MAKS_ASISTEN_KELAS) return 'Kuota Asprak kelas tujuan penuh';
          const sisaAsalIds = asalIds.filter((id) => id !== uid);
          const baruTujuanIds = [...tujuanIds, uid];
          const asalUpdate: PembaruanAsistenKelas = { asistenIds: sisaAsalIds };
          if (asal.get('asistenId') === uid) {
            asalUpdate.asistenId = sisaAsalIds[0] ?? '';
          }
          const tujuanUpdate: PembaruanAsistenKelas = { asistenIds: baruTujuanIds };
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
        tx.update(asalRef, { pesertaIds: FieldValue.arrayRemove(uid) });
        tx.update(tujuanRef, { pesertaIds: FieldValue.arrayUnion(uid) });
        tx.update(userRef, { kelasIds: [...kelasIds.filter((k) => k !== dariId), keId] });
        tx.delete(asalRef.collection('peserta').doc(uid));
        const dataPeserta: DataPesertaKelas = {
          nama: user.get('nama') ?? '',
          nim: String(user.get('nim') ?? ''),
          ditambahkanPada: FieldValue.serverTimestamp(),
        };
        tx.set(tujuanRef.collection('peserta').doc(uid), dataPeserta);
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

// ── Baca anggota kelas (untuk layar Pindah Anggota) ───────────────────────────

export type Anggota = { uid: string; nama: string; sub: string };

/** Aslab tidak bisa membaca users/peserta lewat rules, jadi daftar anggota diambil lewat backend. */
export async function anggotaKelas(kelasId: string, jenis: 'praktikan' | 'asprak'): Promise<Anggota[]> {
  const db = getAdminDb();
  const kelas = await db.collection('classes').doc(kelasId).get();
  if (!kelas.exists) throw new HttpError(404, 'distribusi/kelas-not-found', 'Kelas tidak ditemukan.');
  const ids: string[] =
    jenis === 'praktikan' ? (kelas.get('pesertaIds') ?? []) : normalisasiAsistenIdsOf(kelas.data());
  if (ids.length === 0) return [];
  const snaps = await db.getAll(...ids.map((id) => db.collection('users').doc(id)));
  return snaps
    .map((s: { id: string; get(fieldPath: string): unknown }) => ({
      uid: s.id,
      nama: String(s.get('nama') ?? (jenis === 'asprak' ? 'Asprak' : 'Praktikan')),
      sub: jenis === 'praktikan' ? `NIM ${s.get('nim') ?? '-'}` : String(s.get('email') ?? 'Asprak'),
    }))
    .sort((a: Anggota, b: Anggota) => a.nama.localeCompare(b.nama));
}
