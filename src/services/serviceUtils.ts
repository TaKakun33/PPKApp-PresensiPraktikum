// FILE AKMAL (feat/auth-leave-ai) — helper kecil yang dipakai authService, leaveService, aiService.
// Isinya: error aplikasi dengan kode, batas waktu (timeout) untuk promise, dan pemetaan error ke pesan ramah.

export type CodedError = Error & { code: string };

/** Buat error aplikasi sendiri. Kode berawalan "app/" dan message-nya sudah siap ditampilkan ke pengguna. */
export function createAppError(code: string, message: string): CodedError {
  return Object.assign(new Error(message), { code });
}

export function getErrorCode(e: unknown): string {
  if (typeof e === 'object' && e !== null && 'code' in e) {
    const code = (e as { code: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return '';
}

/**
 * Batasi waktu tunggu sebuah promise.
 * Penting untuk Firestore: saat offline, operasi tulis TIDAK gagal, promise-nya menggantung
 * sampai koneksi kembali. Tanpa timeout, tombol kirim akan loading selamanya.
 *
 * PERHATIAN: ini hanya MENOLAK promise pembungkus; operasi di dalamnya TIDAK dibatalkan dan bisa saja tetap
 * berhasil di server. `onTimeout` dipanggil sekali saat batas waktu terlewat, supaya pemanggil bisa memberi
 * sinyal berhenti ke operasi yang bisa dihentikan (mis. transaksi yang belum mengirim commit) dan/atau memeriksa
 * hasil sebenarnya sebelum melaporkan "gagal".
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, onTimeout?: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        onTimeout?.();
      } finally {
        reject(createAppError('app/timeout', 'Waktu tunggu habis.'));
      }
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function isTimeoutError(e: unknown): boolean {
  return getErrorCode(e) === 'app/timeout';
}

/** Pesan ramah untuk error Firestore / jaringan / error aplikasi. */
export function getFriendlyError(e: unknown, fallback: string): string {
  const code = getErrorCode(e);

  if (code.startsWith('app/') && code !== 'app/timeout' && e instanceof Error && e.message) {
    return e.message;
  }

  switch (code) {
    case 'firestore/permission-denied':
      return 'Akses ditolak. Kamu tidak memiliki izin untuk tindakan ini.';
    case 'firestore/unauthenticated':
      return 'Sesi login berakhir. Silakan login kembali.';
    case 'firestore/unavailable':
    case 'firestore/deadline-exceeded':
    case 'app/timeout':
      return 'Koneksi bermasalah. Periksa internet kamu lalu coba lagi.';
    case 'auth/network-request-failed':
      return 'Periksa koneksi internet kamu.';
    default:
      return fallback;
  }
}

// CACHE BACA-SEKALI (hemat kuota read Firestore)
// `getDocs` selalu menagih read untuk SEMUA dokumen hasil query, setiap dipanggil. Data yang jarang berubah
// (daftar kelas, daftar praktikum) cukup dibaca sekali lalu dipakai ulang beberapa menit oleh semua layar.
type EntriCache = { waktu: number; nilai?: unknown; janji?: Promise<unknown> };
const cacheBacaSekali = new Map<string, EntriCache>();

/**
 * Jalankan `ambil` hanya jika cache untuk `kunci` kosong/kedaluwarsa. Panggilan bersamaan berbagi satu janji
 * (satu kali baca walau banyak layar meminta). Jika `ambil` gagal, cache tidak diisi.
 */
export function bacaDenganCache<T>(kunci: string, ttlMs: number, ambil: () => Promise<T>): Promise<T> {
  const sekarang = Date.now();
  const ada = cacheBacaSekali.get(kunci);
  if (ada) {
    if (ada.janji) return ada.janji as Promise<T>;
    if (sekarang - ada.waktu < ttlMs) return Promise.resolve(ada.nilai as T);
  }
  const janji = ambil().then(
    (nilai) => {
      cacheBacaSekali.set(kunci, { waktu: Date.now(), nilai });
      return nilai;
    },
    (e) => {
      cacheBacaSekali.delete(kunci);
      throw e;
    },
  );
  cacheBacaSekali.set(kunci, { waktu: sekarang, janji });
  return janji;
}

/** Buang cache untuk `kunci` (atau semua yang berawalan `kunci`) setelah data terkait diubah. */
export function buangCache(awalanKunci: string): void {
  for (const k of [...cacheBacaSekali.keys()]) {
    if (k.startsWith(awalanKunci)) cacheBacaSekali.delete(k);
  }
}
