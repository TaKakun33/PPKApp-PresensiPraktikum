// FILE AKMAL (feat/aslab-lab-management) — SRS-38, SRS-39.
// Service master lab untuk Aslab. Koleksi: labs/{kode} (lihat skema di utils/labSchema.ts dan
// docs/database/KOLEKSI_FIRESTORE.md). Aturan yang ditegakkan SERVER ada di firestore.rules (bagian labs);
// validasi di sini hanya untuk pesan yang ramah dan mencegah request yang pasti ditolak.
//
// Prinsip:
//  - Lab diarsipkan dulu (status 'arsip'); hanya lab ARSIP yang boleh dihapus permanen (ditegakkan rules).
//  - Membuat lab memakai transaksi: dokumen yang sudah ada TIDAK ditimpa (kode = ID dokumen). Percobaan ulang
//    dengan data yang sama oleh Aslab yang sama dianggap sukses (idempotent), karena timeout klien tidak
//    membatalkan transaksi dan lab bisa saja sudah tersimpan.
//  - Keunikan NAMA ditegakkan server lewat dokumen indeks labNames/{namaKey} yang dibuat/dipindah/dihapus
//    bersama dokumen lab dalam satu transaksi/batch (pola yang sama dengan nimIndex).
//  - Bulk simpan = satu transaksi per baris, jadi kegagalan satu baris tidak membatalkan baris lain
//    dan hasil per baris bisa ditampilkan.
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  updateDoc,
  writeBatch,
  type DocumentData,
  type FirestoreError,
  type QueryDocumentSnapshot,
} from '@react-native-firebase/firestore';

import { auth, db } from '../lib/firebase';
import {
  KODE_LAB_REGEX,
  STATUS_LAB,
  kunciNama,
  kunciNamaDoc,
  type HasilSimpanBaris,
  type LabData,
  type StatusLab,
} from '../utils/labSchema';
import { createAppError, getFriendlyError, isTimeoutError, withTimeout } from './serviceUtils';

const WRITE_TIMEOUT_MS = 15000;
/** Batas tunggu membaca ulang dokumen untuk memastikan hasil setelah timeout tulis. */
const VERIFIKASI_TIMEOUT_MS = 8000;

/** Lab sebagaimana dibaca layar Aslab. Field boleh kosong pada dokumen lama. */
export type LabAdmin = {
  kode: string;
  nama: string;
  lokasi: string;
  kapasitas: number | null;
  lat: number | null;
  lng: number | null;
  radiusMeter: number | null;
  mataKuliah: string[];
  mataKuliahIds: string[];
  graceMenit: number | null;
  status: StatusLab;
  /** ID doc indeks nama (labNames/{namaKey}); null pada lab lama yang belum pernah diubah sejak indeks ada. */
  namaKey: string | null;
  /** Uid Aslab pembuat; null pada dokumen lama. Dipakai mengenali percobaan ulang yang sama. */
  dibuatOleh: string | null;
  /** true bila koordinat & radius sudah lengkap (dibutuhkan presensi berbasis lokasi). */
  lokasiLengkap: boolean;
};

// ─── Pembacaan ────────────────────────────────────────────────────────────────

function angkaAtauNull(nilai: unknown): number | null {
  return typeof nilai === 'number' && Number.isFinite(nilai) ? nilai : null;
}

function daftarString(nilai: unknown): string[] {
  return Array.isArray(nilai) ? nilai.filter((x): x is string => typeof x === 'string') : [];
}

function mapLab(d: QueryDocumentSnapshot<DocumentData>): LabAdmin {
  const data = (d.data() ?? {}) as DocumentData;
  const lat = angkaAtauNull(data.lat);
  const lng = angkaAtauNull(data.lng);
  const radiusMeter = angkaAtauNull(data.radiusMeter);
  return {
    kode: d.id,
    nama: typeof data.nama === 'string' && data.nama ? data.nama : `Lab ${d.id}`,
    lokasi: typeof data.lokasi === 'string' ? data.lokasi : '',
    kapasitas: angkaAtauNull(data.kapasitas),
    lat,
    lng,
    radiusMeter,
    mataKuliah: daftarString(data.mataKuliah),
    mataKuliahIds: daftarString(data.mataKuliahIds),
    graceMenit: angkaAtauNull(data.graceMenit),
    // Dokumen lama tanpa status = aktif.
    status: data.status === STATUS_LAB.ARSIP ? STATUS_LAB.ARSIP : STATUS_LAB.AKTIF,
    namaKey: typeof data.namaKey === 'string' && data.namaKey ? data.namaKey : null,
    dibuatOleh: typeof data.dibuatOleh === 'string' && data.dibuatOleh ? data.dibuatOleh : null,
    lokasiLengkap: lat !== null && lng !== null && radiusMeter !== null,
  };
}

function urutLab(a: LabAdmin, b: LabAdmin): number {
  // Aktif dulu, lalu kode lebih pendek dulu, lalu abjad (sama dengan jadwalService).
  if (a.status !== b.status) return a.status === STATUS_LAB.AKTIF ? -1 : 1;
  return a.kode.length - b.kode.length || a.kode.localeCompare(b.kode);
}

/** Real-time seluruh lab (aktif + arsip) untuk layar kelola lab. Kembalikan fungsi unsubscribe. */
export function subscribeLabAdmin(
  onData: (labs: LabAdmin[], meta: { dariCache: boolean }) => void,
  onError?: (e: FirestoreError) => void,
): () => void {
  return onSnapshot(
    collection(db, 'labs'),
    { includeMetadataChanges: true },
    (snap) => onData(snap.docs.map(mapLab).sort(urutLab), { dariCache: snap.metadata.fromCache }),
    (err: FirestoreError) => onError?.(err),
  );
}

/** Konteks validasi duplikat (kode & nama) dari daftar lab yang sudah ada. */
export function konteksDuplikat(labs: LabAdmin[]): { kodeAda: Set<string>; namaAda: Set<string> } {
  return {
    kodeAda: new Set(labs.map((l) => l.kode.toUpperCase())),
    namaAda: new Set(labs.map((l) => kunciNama(l.nama))),
  };
}

// ─── Penulisan ────────────────────────────────────────────────────────────────

function uidAslab(): string {
  const uid = auth.currentUser?.uid;
  if (!uid) throw createAppError('app/unauthenticated', 'Silakan login kembali sebelum menyimpan lab.');
  return uid;
}

function periksaKode(kode: string): void {
  if (!KODE_LAB_REGEX.test(kode)) {
    throw createAppError('app/invalid-input', 'Kode lab tidak valid (huruf besar/angka, maksimal 10 karakter).');
  }
}

function samaDaftar(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** Dokumen lab tersimpan identik dengan `data` dan dibuat oleh `uid`? (mengenali percobaan ulang yang sama). */
function identikDenganData(d: DocumentData | undefined, data: LabData, uid: string): boolean {
  if (!d || d.dibuatOleh !== uid) return false;
  return (
    d.kode === data.kode
    && d.nama === data.nama
    && (d.lokasi ?? '') === data.lokasi
    && d.kapasitas === data.kapasitas
    && d.lat === data.lat
    && d.lng === data.lng
    && d.radiusMeter === data.radiusMeter
    && samaDaftar(daftarString(d.mataKuliah), data.mataKuliah)
    && samaDaftar(daftarString(d.mataKuliahIds), data.mataKuliahIds)
    && (d.graceMenit ?? null) === data.graceMenit
  );
}

/**
 * Lab di daftar yang sedang dimuat sama persis dengan `data` dan dibuat oleh akun ini? Dipakai layar untuk
 * mengenali percobaan ulang setelah timeout yang ternyata sudah tersimpan, supaya tidak muncul
 * "kode sudah terdaftar" untuk lab yang baru saja disimpan sendiri.
 */
export function sudahTersimpanOlehSaya(labs: readonly LabAdmin[], data: LabData): boolean {
  const uid = auth.currentUser?.uid;
  if (!uid) return false;
  const ada = labs.find((l) => l.kode === data.kode);
  return (
    !!ada
    && ada.dibuatOleh === uid
    && ada.nama === data.nama
    && ada.lokasi === data.lokasi
    && ada.kapasitas === data.kapasitas
    && ada.lat === data.lat
    && ada.lng === data.lng
    && ada.radiusMeter === data.radiusMeter
    && samaDaftar(ada.mataKuliah, data.mataKuliah)
    && samaDaftar(ada.mataKuliahIds, data.mataKuliahIds)
    && ada.graceMenit === data.graceMenit
  );
}

/** Baca ulang dokumen untuk memastikan hasil tulis setelah timeout. Null bila pembacaan juga gagal/timeout. */
async function bacaUntukVerifikasi(ref: ReturnType<typeof doc>): Promise<DocumentData | null | undefined> {
  try {
    const snap = await withTimeout(getDoc(ref), VERIFIKASI_TIMEOUT_MS);
    return snap.exists() ? snap.data() : undefined;
  } catch {
    return null;
  }
}

function errorBelumPasti(): Error {
  return createAppError(
    'app/unconfirmed',
    'Koneksi lambat, hasil penyimpanan belum bisa dipastikan. Periksa daftar lab dulu sebelum mencoba lagi.',
  );
}

/**
 * Tambah satu lab baru. `data` harus hasil validasiLab(..., 'tambah').
 * Gagal dengan pesan jelas bila kode sudah ada atau nama sudah dipakai lab lain.
 * `namaTerpakai` = kunci nama (kunciNama) lab yang sudah ada: pemeriksaan cepat di klien untuk pesan ramah dan
 * untuk lab lama yang belum punya indeks. Penegakan sebenarnya ada di server (doc indeks labNames dibuat dalam
 * transaksi yang sama, jadi dua Aslab yang membuat nama kembar bersamaan: salah satunya ditolak).
 *
 * Timeout TIDAK membatalkan transaksi yang sudah terkirim. Karena itu: (1) sinyal `batal` menghentikan transaksi
 * bila belum sempat mengirim commit, (2) setelah timeout dokumen dibaca ulang; bila ternyata sudah tersimpan
 * (identik, oleh akun ini) dianggap sukses, dan (3) mencoba lagi dengan data yang sama aman (idempotent).
 */
export async function createLab(data: LabData, namaTerpakai: ReadonlySet<string>): Promise<void> {
  periksaKode(data.kode);
  if (namaTerpakai.has(kunciNama(data.nama))) {
    throw createAppError('app/duplicate', `Nama lab "${data.nama}" sudah dipakai lab lain.`);
  }
  const uid = uidAslab();
  const ref = doc(db, 'labs', data.kode);
  const namaKey = kunciNamaDoc(data.nama);
  const refNama = doc(db, 'labNames', namaKey);
  const batal = { nilai: false };

  const transaksi = runTransaction(db, async (tx) => {
    // Dipanggil ulang tiap percobaan; bila timeout sudah lewat jangan mulai/ulangi tulis.
    if (batal.nilai) throw createAppError('app/cancelled', 'Penyimpanan dibatalkan karena waktu tunggu habis.');
    const snap = await tx.get(ref);
    const snapNama = await tx.get(refNama);
    if (snap.exists()) {
      // Percobaan ulang atas lab yang sudah tersimpan: sukses, bukan "kode sudah terdaftar".
      if (identikDenganData(snap.data(), data, uid)) return;
      throw createAppError('app/duplicate', `Kode lab ${data.kode} sudah terdaftar.`);
    }
    if (snapNama.exists()) {
      throw createAppError('app/duplicate', `Nama lab "${data.nama}" sudah dipakai lab lain.`);
    }
    tx.set(ref, {
      ...data,
      namaKey,
      status: STATUS_LAB.AKTIF,
      dibuatOleh: uid,
      dibuatPada: serverTimestamp(),
      diperbaruiOleh: uid,
      diperbaruiPada: serverTimestamp(),
    });
    tx.set(refNama, { kode: data.kode, dibuatOleh: uid, dibuatPada: serverTimestamp() });
  });

  try {
    await withTimeout(transaksi, WRITE_TIMEOUT_MS, () => {
      batal.nilai = true;
    });
  } catch (e) {
    if (!isTimeoutError(e)) throw e;
    const tersimpan = await bacaUntukVerifikasi(ref);
    if (identikDenganData(tersimpan ?? undefined, data, uid)) return;
    if (tersimpan === undefined) {
      // Terbaca dari server dan belum ada: transaksi dihentikan/ditolak, aman dicoba lagi.
      throw createAppError('app/timeout', 'Waktu tunggu habis. Lab belum tersimpan, silakan coba lagi.');
    }
    if (tersimpan) {
      // Kode itu ternyata sudah dipakai data lain (bukan percobaan kita).
      throw createAppError('app/duplicate', `Kode lab ${data.kode} sudah terdaftar.`);
    }
    throw errorBelumPasti();
  }
}

/**
 * Ubah data lab yang ada. `kode` pada `data` diabaikan (kode = ID dokumen, tidak bisa diubah). Tidak mengubah status.
 * `namaTerpakaiLain` = kunci nama lab LAIN (tanpa lab yang sedang diubah).
 * `labLama` = lab sebelum diubah (untuk tahu indeks nama lamanya). Bila indeks nama tidak berubah, ditulis dengan
 * updateDoc biasa (tetap antre saat offline); bila nama (kuncinya) berubah atau lab lama belum punya indeks,
 * dipakai transaksi supaya keunikan diperiksa server (perlu online).
 */
export async function updateLab(
  kode: string,
  data: LabData,
  namaTerpakaiLain: ReadonlySet<string>,
  labLama: Pick<LabAdmin, 'namaKey'>,
): Promise<void> {
  periksaKode(kode);
  if (namaTerpakaiLain.has(kunciNama(data.nama))) {
    throw createAppError('app/duplicate', `Nama lab "${data.nama}" sudah dipakai lab lain.`);
  }
  const uid = uidAslab();
  const ref = doc(db, 'labs', kode);
  const namaKey = kunciNamaDoc(data.nama);
  const isi = {
    nama: data.nama,
    lokasi: data.lokasi,
    kapasitas: data.kapasitas,
    lat: data.lat,
    lng: data.lng,
    radiusMeter: data.radiusMeter,
    mataKuliah: data.mataKuliah,
    mataKuliahIds: data.mataKuliahIds,
    graceMenit: data.graceMenit,
    diperbaruiOleh: uid,
    diperbaruiPada: serverTimestamp(),
  };

  if (labLama.namaKey === namaKey) {
    await withTimeout(updateDoc(ref, isi), WRITE_TIMEOUT_MS);
    return;
  }

  const refNamaBaru = doc(db, 'labNames', namaKey);
  const batal = { nilai: false };
  const transaksi = runTransaction(db, async (tx) => {
    if (batal.nilai) throw createAppError('app/cancelled', 'Penyimpanan dibatalkan karena waktu tunggu habis.');
    const snap = await tx.get(ref);
    if (!snap.exists()) throw createAppError('app/not-found', `Lab ${kode} tidak ditemukan.`);
    const keyLama = typeof snap.data()?.namaKey === 'string' ? (snap.data()?.namaKey as string) : '';
    if (keyLama === namaKey) {
      tx.update(ref, isi);
      return;
    }
    const snapNama = await tx.get(refNamaBaru);
    const dipakaiLain = snapNama.exists() && snapNama.data()?.kode !== kode;
    if (dipakaiLain) {
      throw createAppError('app/duplicate', `Nama lab "${data.nama}" sudah dipakai lab lain.`);
    }
    tx.update(ref, { ...isi, namaKey });
    // Indeks baru dibuat kecuali sudah ada dan memang milik lab ini (sisa percobaan sebelumnya).
    if (!snapNama.exists()) {
      tx.set(refNamaBaru, { kode, dibuatOleh: uid, dibuatPada: serverTimestamp() });
    }
    if (keyLama) tx.delete(doc(db, 'labNames', keyLama));
  });

  try {
    await withTimeout(transaksi, WRITE_TIMEOUT_MS, () => {
      batal.nilai = true;
    });
  } catch (e) {
    if (!isTimeoutError(e)) throw e;
    const tersimpan = await bacaUntukVerifikasi(ref);
    if (tersimpan && tersimpan.namaKey === namaKey) return;
    throw errorBelumPasti();
  }
}

/** Arsipkan (nonaktifkan) atau aktifkan kembali lab. Dokumen tidak dihapus. */
export async function setStatusLab(kode: string, status: StatusLab): Promise<void> {
  periksaKode(kode);
  const uid = uidAslab();
  const dasar = { status, diperbaruiOleh: uid, diperbaruiPada: serverTimestamp() };
  await withTimeout(
    updateDoc(
      doc(db, 'labs', kode),
      status === STATUS_LAB.ARSIP
        ? { ...dasar, diarsipkanOleh: uid, diarsipkanPada: serverTimestamp() }
        : dasar,
    ),
    WRITE_TIMEOUT_MS,
  );
}

/**
 * Hapus permanen satu lab beserta indeks namanya (satu batch). Server hanya mengizinkan jika lab sudah berstatus
 * 'arsip' dan pemanggil Aslab. `namaKey` = lab.namaKey dari daftar (null untuk lab lama tanpa indeks).
 */
export async function deleteLab(kode: string, namaKey: string | null): Promise<void> {
  periksaKode(kode);
  uidAslab();
  const batch = writeBatch(db);
  batch.delete(doc(db, 'labs', kode));
  if (namaKey) batch.delete(doc(db, 'labNames', namaKey));
  await withTimeout(batch.commit(), WRITE_TIMEOUT_MS);
}

export type BarisSimpan = { id: string; data: LabData };

/**
 * Simpan banyak lab (hasil review bulk). Satu transaksi per baris, berurutan, sehingga kegagalan satu
 * baris tidak membatalkan yang lain. Nama yang baru saja disimpan pada batch yang sama ikut dihitung
 * agar tidak ada nama kembar lolos. `onProgres` dipanggil setelah tiap baris selesai.
 */
export async function createLabsBulk(
  baris: BarisSimpan[],
  namaTerpakai: ReadonlySet<string>,
  onProgres?: (selesai: number, total: number) => void,
): Promise<Map<string, HasilSimpanBaris>> {
  const hasil = new Map<string, HasilSimpanBaris>();
  const nama = new Set(namaTerpakai);

  for (let i = 0; i < baris.length; i += 1) {
    const { id, data } = baris[i];
    try {
      await createLab(data, nama);
      nama.add(kunciNama(data.nama));
      hasil.set(id, { status: 'sukses' });
    } catch (e) {
      hasil.set(id, {
        status: 'gagal',
        pesan: getFriendlyError(e, 'Gagal menyimpan baris ini. Periksa koneksi lalu coba lagi.'),
      });
    }
    onProgres?.(i + 1, baris.length);
  }
  return hasil;
}
