// SRS-40 — POST /bulkImportPraktikan (Programmer 2). Kontrak: lihat header src/services/labDistributionService.ts.
//
// Alur:
//   1. Aplikasi mengirim baris yang sudah diterima di layar review.
//   2. verifikasiAslab: ID token valid + role pemanggil = aslab (401/403 bila tidak).
//   3. kelasYangBerwenang: Aslab hanya boleh mengisi kelas dalam cakupannya.
//   4. Per baris: buat akun Firebase Authentication.
//   5. Per baris, satu batch: nimIndex/{nim}, users/{uid}, classes/{kelasId}.pesertaIds,
//      classes/{kelasId}/peserta/{uid}. Kalau batch gagal, akun Auth dihapus lagi (rollback).
//
// Idempotency: importJobs/{jobId} mencatat pemilik, status, dan hasil. Kirim ulang dengan jobId yang
// sama mengembalikan hasil tersimpan, bukan memproses ulang. Koleksi ini tidak bisa dibaca klien
// (default deny di firestore.rules) karena berisi NIM.
//
// Password hanya dipakai untuk createUser: TIDAK disimpan, dikembalikan, maupun ditulis ke log.
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { onRequest } from 'firebase-functions/v2/https';

import {
  type BarisPraktikan,
  bacaPermintaan,
  cariDuplikat,
  KODE_KELAS,
  masalahBaris,
  type PermintaanImport,
  slugPraktikum,
} from './validasi';
import { HttpError, kelasYangBerwenang, verifikasiAslab } from './wewenang';

type Hasil = { key: string; status: 'success' | 'failed'; reason?: string };

const KONKURENSI = 5;
/** Job berstatus "proses" lebih lama dari ini dianggap macet dan boleh diproses ulang. */
const JOB_MACET_MS = 6 * 60 * 1000;

// Kode gRPC Firestore.
const SUDAH_ADA = 6;
const BISA_DICOBA_ULANG = new Set([4, 8, 10, 14]); // DEADLINE_EXCEEDED, RESOURCE_EXHAUSTED, ABORTED, UNAVAILABLE

export const bulkImportPraktikan = onRequest(
  { region: 'asia-southeast2', timeoutSeconds: 300, memory: '512MiB', maxInstances: 2 },
  async (req, res) => {
    try {
      if (req.method !== 'POST') throw new HttpError(405, 'Gunakan POST.');
      const uidAslab = await verifikasiAslab(req.get('Authorization'));
      const p = bacaPermintaan(req.body);
      if (typeof p === 'string') throw new HttpError(400, p);

      const tersimpan = await klaimJob(p, uidAslab);
      if (tersimpan) {
        res.json(ringkas(tersimpan));
        return;
      }

      const jobRef = getFirestore().doc(`importJobs/${p.jobId}`);
      let results: Hasil[];
      try {
        results = await proses(p, uidAslab);
      } catch (e) {
        await jobRef.update({ status: 'gagal' }).catch(() => undefined);
        throw e;
      }
      await jobRef.update({ status: 'selesai', results, selesaiPada: FieldValue.serverTimestamp() });

      const r = ringkas(results);
      logger.info('bulkImportPraktikan selesai', { jobId: p.jobId, total: r.total, success: r.success, failed: r.failed });
      res.json(r);
    } catch (e) {
      if (e instanceof HttpError) {
        res.status(e.status).json({ error: e.message });
        return;
      }
      logger.error('bulkImportPraktikan error', { pesan: (e as Error)?.message });
      res.status(500).json({ error: 'Terjadi kesalahan server.' });
    }
  },
);

function ringkas(results: Hasil[]) {
  const success = results.filter((r) => r.status === 'success').length;
  return { total: results.length, success, failed: results.length - success, results };
}

/**
 * Mendaftarkan jobId secara atomik. Mengembalikan hasil lama bila job ini sudah selesai,
 * atau null bila pemanggil boleh memproses sekarang.
 */
async function klaimJob(p: PermintaanImport, uidAslab: string): Promise<Hasil[] | null> {
  const db = getFirestore();
  const ref = db.doc(`importJobs/${p.jobId}`);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const baru = {
      jenis: 'bulkImportPraktikan',
      oleh: uidAslab,
      praktikum: p.praktikum,
      total: p.rows.length,
      status: 'proses',
      dibuatPada: FieldValue.serverTimestamp(),
    };
    if (!snap.exists) {
      tx.create(ref, baru);
      return null;
    }
    if (snap.get('oleh') !== uidAslab) throw new HttpError(409, 'jobId sudah dipakai.');
    const status = snap.get('status');
    if (status === 'selesai') return (snap.get('results') ?? []) as Hasil[];

    const mulai = (snap.get('dibuatPada') as Timestamp | undefined)?.toMillis() ?? 0;
    if (status === 'proses' && Date.now() - mulai < JOB_MACET_MS) {
      throw new HttpError(409, 'Import ini masih diproses. Tunggu sebentar lalu kirim ulang.');
    }
    // Gagal atau macet: proses ulang. Baris yang dulu sudah berhasil akan tercatat "sudah terdaftar".
    tx.set(ref, baru);
    return null;
  });
}

async function proses(p: PermintaanImport, uidAslab: string): Promise<Hasil[]> {
  const db = getFirestore();
  const slug = slugPraktikum(p.praktikum);
  const idKelas = (kelas: string) => `${slug}_${kelas}`;

  // Kelas target dibaca sekali, bukan per baris.
  const kodeDipakai = [...new Set(p.rows.map((r) => r.kelas))].filter((k) =>
    (KODE_KELAS as readonly string[]).includes(k),
  );
  const snaps = kodeDipakai.length ? await db.getAll(...kodeDipakai.map((k) => db.doc(`classes/${idKelas(k)}`))) : [];
  const kelasAda = new Set(snaps.filter((s) => s.exists).map((s) => s.id));
  const berwenang = await kelasYangBerwenang(uidAslab, [...kelasAda]);
  const duplikat = cariDuplikat(p.rows);

  return petaTerbatas(p.rows, KONKURENSI, (row) =>
    prosesBaris(row, { kelasId: idKelas(row.kelas), kelasAda, berwenang, duplikat }),
  );
}

type Konteks = {
  kelasId: string;
  kelasAda: Set<string>;
  berwenang: Set<string>;
  duplikat: { nim: Set<string>; email: Set<string> };
};

async function prosesBaris(row: BarisPraktikan, k: Konteks): Promise<Hasil> {
  const gagal = (reason: string): Hasil => ({ key: row.nim, status: 'failed', reason });

  const masalah = masalahBaris(row);
  if (masalah.length) return gagal(masalah.join('; '));
  if (k.duplikat.nim.has(row.nim)) return gagal('NIM muncul lebih dari sekali dalam data yang dikirim');
  if (k.duplikat.email.has(row.email)) return gagal('Email muncul lebih dari sekali dalam data yang dikirim');
  if (!k.kelasAda.has(k.kelasId)) return gagal(`Kelas ${row.kelas} untuk praktikum ini belum dibuat`);
  if (!k.berwenang.has(k.kelasId)) return gagal('Aslab tidak berwenang mengelola kelas ini');

  const db = getFirestore();
  // Cek awal agar tidak membuat akun Auth yang pasti gagal. Penjaga akhirnya tetap batch.create di bawah.
  if ((await db.doc(`nimIndex/${row.nim}`).get()).exists) return gagal('NIM sudah terdaftar');

  // Langkah 4: akun Authentication.
  let uid: string;
  try {
    uid = (await getAuth().createUser({ email: row.email, password: row.password, displayName: row.nama })).uid;
  } catch (e) {
    const kode = (e as { code?: string })?.code ?? '';
    if (kode === 'auth/email-already-exists') return gagal('Email sudah terdaftar');
    if (kode === 'auth/invalid-email') return gagal('Email ditolak oleh Firebase');
    if (kode === 'auth/invalid-password') return gagal('Password ditolak oleh Firebase');
    logger.warn('createUser gagal', { kode });
    return gagal('Gagal membuat akun, coba kirim ulang');
  }

  // Langkah 5: profil + keanggotaan kelas, satu batch (pola yang sama dengan registerUser + addPeserta).
  // Akun baru belum punya kelas lain, jadi cek bentrok jadwal (cekBentrokPeserta) tidak diperlukan.
  const tulis = () => {
    const batch = db.batch();
    batch.create(db.doc(`nimIndex/${row.nim}`), { uid });
    batch.set(db.doc(`users/${uid}`), {
      nama: row.nama,
      email: row.email,
      role: 'praktikan',
      nim: row.nim,
      kelasIds: [k.kelasId],
      createdAt: FieldValue.serverTimestamp(),
    });
    batch.update(db.doc(`classes/${k.kelasId}`), { pesertaIds: FieldValue.arrayUnion(uid) });
    batch.set(db.doc(`classes/${k.kelasId}/peserta/${uid}`), {
      nama: row.nama,
      nim: row.nim,
      ditambahkanPada: FieldValue.serverTimestamp(),
    });
    return batch.commit();
  };

  try {
    try {
      await tulis();
    } catch (e) {
      // Banyak baris menulis dokumen kelas yang sama: contention sesekali wajar, coba sekali lagi.
      if (!BISA_DICOBA_ULANG.has((e as { code?: number })?.code ?? -1)) throw e;
      await new Promise((r) => setTimeout(r, 300 + Math.random() * 700));
      await tulis();
    }
  } catch (e) {
    await getAuth()
      .deleteUser(uid)
      .catch(() => logger.error('Rollback akun gagal, hapus manual di Firebase Console', { uid }));
    if ((e as { code?: number })?.code === SUDAH_ADA) return gagal('NIM sudah terdaftar');
    logger.warn('Simpan profil gagal', { kode: (e as { code?: unknown })?.code });
    return gagal('Gagal menyimpan data, akun dibatalkan. Coba kirim ulang');
  }

  return { key: row.nim, status: 'success' };
}

/** Seperti Promise.all(items.map(fn)), tapi paling banyak `n` berjalan bersamaan. Urutan hasil = urutan input. */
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
