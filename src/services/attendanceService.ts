// Presensi (SRS presensi). SATU-SATUNYA jalur menulis presensi:
//   - checkIn        : praktikan presensi sendiri dengan memasukkan kode unik sesi.
//   - checkInManual  : asisten pengampu mencatat presensi praktikan.
//   - resetPresensi / resetIzin : asisten mengembalikan status Hadir / Izin praktikan ke awal di Rekap. "Tidak hadir" TIDAK disimpan: dihitung di layar Rekap
//     untuk praktikan tanpa presensi dan tanpa izin setelah sesi ditutup / waktunya lewat.
// Format dokumen (harus sama dengan firestore.rules dan tipe `Attendance`):
//   attendances/{sessionId}_{uid} = { sessionId, kelasId, userId, nama, nim, waktuHadir, kode }
//   (`kode` hanya ada pada presensi sendiri oleh praktikan; harus sama dengan sessionCodes/{sessionId}.kode)
//   Presensi oleh asisten menambah dua field: { manual: true, dicatatOleh: <uid asisten> }
// - Presensi vs izin (ID izin = ID presensi = {sessionId}_{uid}): jika praktikan masih punya izin berstatus
//   `menunggu`, izin itu otomatis DIBATALKAN (dihapus) di transaksi yang sama dengan presensinya.
//   Jika izin sudah `diterima`, presensi DITOLAK. Izin `ditolak` dibiarkan sebagai catatan.
//   Keduanya ditegakkan juga oleh firestore.rules.
// - ID deterministik + rules `update/delete: false` => satu presensi per praktikan per sesi, ditegakkan SERVER.
// - Rules juga memeriksa status sesi `dibuka` saat commit, jadi sesi yang ditutup di tengah proses tetap ditolak.
// - Transaksi di bawah hanya untuk memberi pesan error yang jelas; keamanan tetap di rules.
import {
  deleteDoc,
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  type DocumentSnapshot,
  type FirestoreError,
} from "@react-native-firebase/firestore";

import { STATUS_IZIN, STATUS_SESI } from "../lib/constants";
import type { StatusIzin } from "../lib/constants";
import { db } from "../lib/firebase";
import type { Session } from "../lib/types";
import { buatKodePresensi, kodePresensiValid, normalisasiKode } from "../utils/kodePresensi";
import { waktuWib } from "./jadwalService";
import { evaluateAndCreateLateFee, type LateFeeEvaluationResult } from "./lateFeeService";
import { getErrorCode, isTimeoutError, withTimeout } from "./serviceUtils";

export type CheckInUser = {
  uid?: string;
  id?: string;
  name?: string;
  nama?: string;
  nim?: string;
};

export type CheckInResult =
  | { ok: true; lateFee?: LateFeeEvaluationResult }
  | { ok: false; message: string };

const CHECKIN_TIMEOUT_MS = 12000;

/** Jam selesai sesi (WIB) sudah terlewati. Kode presensi kedaluwarsa pada saat yang sama (expiresAt). */
export function jamSesiSudahLewat(
  sesi: Partial<Pick<Session, "tanggal" | "waktuSelesai">> | null | undefined,
  sekarang: number = Date.now()
): boolean {
  if (!sesi?.tanggal || !sesi?.waktuSelesai) return false;
  const akhir = waktuWib(sesi.tanggal, sesi.waktuSelesai);
  return !Number.isNaN(akhir) && sekarang >= akhir;
}

/** ID dokumen presensi. Harus sama dengan pola di firestore.rules. */
export function attendanceDocId(sessionId: string, uid: string): string {
  return `${sessionId}_${uid}`;
}

/**
 * Praktikan presensi sendiri. `kodeInput` = kode unik 5 karakter yang ditampilkan asisten.
 * Kode dikirim di dokumen presensi dan dicocokkan oleh firestore.rules dengan sessionCodes/{sessionId}
 * (praktikan tidak bisa membaca dokumen itu), jadi kode yang salah ditolak server.
 * Lokasi (opsional) disimpan untuk validasi radius lab.
 */
export async function checkIn(
  sessionId: string,
  user: CheckInUser,
  kodeInput: string,
  lokasi?: { lat: number; lng: number; akurasiMeter: number },
  jarakMeter?: number
): Promise<CheckInResult> {
  const uid = user?.uid || user?.id;
  const nama = (user?.nama || user?.name || "").trim();
  const nim = user?.nim || "";
  const kode = normalisasiKode(kodeInput ?? "");

  if (!sessionId || !uid) {
    return { ok: false, message: "ID sesi atau identitas pengguna tidak valid." };
  }
  if (!kodePresensiValid(kode)) {
    return { ok: false, message: "Masukkan kode presensi 5 karakter (huruf dan angka) dari asisten." };
  }

  try {
    const sessionRef = doc(db, "sessions", sessionId);
    const attendanceRef = doc(db, "attendances", attendanceDocId(sessionId, uid));
    // ID izin sama dengan ID presensi (lihat leaveDocId di leaveService; tidak diimpor agar tidak melingkar).
    const leaveRef = doc(db, "leaveRequests", attendanceDocId(sessionId, uid));

    await withTimeout(
      runTransaction(db, async (transaction: any) => {
        const sessionSnap = await transaction.get(sessionRef);
        if (!sessionSnap.exists()) {
          throw new Error("SESI_NOT_FOUND");
        }

        const sessionData = sessionSnap.data() as Partial<Session> | undefined;
        if (sessionData?.status !== STATUS_SESI.DIBUKA) {
          throw new Error("SESI_NOT_OPEN");
        }
        if (jamSesiSudahLewat(sessionData)) {
          throw new Error("SESI_WAKTU_HABIS");
        }

        const attSnap = await transaction.get(attendanceRef);
        if (attSnap.exists()) {
          throw new Error("ALREADY_ATTENDED");
        }

        // Semua baca dulu, baru tulis (syarat transaksi Firestore).
        const leaveSnap = await transaction.get(leaveRef);
        const izinStatus = leaveSnap.exists()
          ? (leaveSnap.data() as { status?: string } | undefined)?.status
          : undefined;
        if (izinStatus === STATUS_IZIN.DITERIMA) {
          throw new Error("IZIN_DITERIMA");
        }
        if (izinStatus === STATUS_IZIN.MENUNGGU) {
          // Praktikan memilih hadir: pengajuan izin yang belum diputuskan dibatalkan.
          transaction.delete(leaveRef);
        }

        const dataPresensi: any = {
          sessionId,
          kelasId: sessionData?.kelasId ?? "",
          userId: uid,
          nama,
          nim,
          waktuHadir: serverTimestamp(),
          kode,
        };
        if (lokasi) {
          dataPresensi.lokasi = { lat: lokasi.lat, lng: lokasi.lng };
          dataPresensi.akurasiMeter = lokasi.akurasiMeter;
        }
        if (typeof jarakMeter === 'number') {
          dataPresensi.jarakMeter = jarakMeter;
        }

        transaction.set(attendanceRef, dataPresensi);
      }),
      CHECKIN_TIMEOUT_MS
    );

    const lateFee = await evaluateAndCreateLateFee({ sessionId, userId: uid }).catch(
      () => undefined,
    );

    return { ok: true, lateFee };
  } catch (error: any) {
    const msg = error?.message || "";
    if (msg.includes("SESI_NOT_FOUND")) {
      return { ok: false, message: "Sesi praktikum tidak ditemukan." };
    }
    if (msg.includes("SESI_NOT_OPEN")) {
      return { ok: false, message: "Sesi praktikum belum dibuka atau sudah ditutup." };
    }
    if (msg.includes("SESI_WAKTU_HABIS")) {
      return {
        ok: false,
        message: "Jam sesi sudah berakhir, jadi kode presensi tidak berlaku lagi. Hubungi asisten jika kamu perlu dicatat hadir.",
      };
    }
    if (msg.includes("IZIN_DITERIMA")) {
      return {
        ok: false,
        message: "Izinmu pada sesi ini sudah diterima asisten, jadi kamu tidak bisa presensi.",
      };
    }
    if (msg.includes("ALREADY_ATTENDED")) {
      return { ok: false, message: "Kamu sudah melakukan presensi pada sesi ini." };
    }

    const code = getErrorCode(error);
    if (isTimeoutError(error) || code === "firestore/unavailable" || code === "firestore/deadline-exceeded") {
      return {
        ok: false,
        message:
          "Koneksi bermasalah. Presensi mungkin belum tercatat; periksa internet lalu cek status presensimu.",
      };
    }
    if (code === "firestore/permission-denied") {
      return {
        ok: false,
        message:
          "Presensi ditolak: kode presensi salah, izinmu baru saja diterima, sesi baru saja ditutup, atau kamu bukan peserta kelas ini.",
      };
    }
    return {
      ok: false,
      message: "Gagal melakukan presensi. Periksa koneksi internet lalu coba lagi.",
    };
  }
}

// ─── Kode unik presensi (sessionCodes) ───────────────────────────────────────
// sessionCodes/{sessionId} = { sessionId, asistenId (yang membuka sesi), kode, createdAt }
// Hanya asisten pengampu kelas (pembuat maupun partner) yang dapat membacanya; praktikan hanya bisa mengirim tebakan lewat
// dokumen presensi dan rules yang membandingkannya.

/** Isi dokumen sessionCodes untuk sesi ini (dipakai openSession dan pastikanKodePresensi).
 * Skema (SRS-26): { sessionId, dibuatOleh, kode, expiresAt, createdAt }.
 * expiresAt = akhir jam sesi (WIB). Rules presensi menolak kode yang sudah lewat expiresAt,
 * jadi QR tidak bisa dipakai lagi setelah jam praktikum selesai.
 */
export function dataKodePresensi(
  session: Pick<Session, "id" | "tanggal" | "waktuSelesai">,
  asistenId: string
) {
  return {
    sessionId: session.id,
    dibuatOleh: asistenId,
    kode: buatKodePresensi(),
    expiresAt: new Date(waktuWib(session.tanggal, session.waktuSelesai)),
    createdAt: serverTimestamp(),
  };
}

/** Real-time kode presensi sebuah sesi. `null` = belum ada. Hanya untuk asisten pengampu. */
export function subscribeKodePresensi(
  sessionId: string,
  onData: (kode: string | null) => void,
  onError?: (err: Error) => void
): () => void {
  return onSnapshot(
    doc(db, "sessionCodes", sessionId),
    (snap: DocumentSnapshot) => {
      const kode = snap.exists() ? (snap.data() as { kode?: string } | undefined)?.kode : null;
      onData(typeof kode === "string" ? kode : null);
    },
    (_err: FirestoreError) => onError?.(new Error("Gagal memuat kode presensi. Periksa koneksi internet kamu."))
  );
}

/**
 * Buat kode untuk sesi yang sudah dibuka tetapi belum punya kode (mis. dibuka sebelum fitur ini ada).
 * Kode tidak pernah ditimpa: rules menolak update, jadi dua perangkat asisten tidak bisa membuat dua kode.
 */
export async function pastikanKodePresensi(session: Session, asistenId: string): Promise<void> {
  // Kepemilikan (pengampu kelas sesi) ditegakkan firestore.rules.
  if (!session?.id || !asistenId || session.status !== STATUS_SESI.DIBUKA) return;
  try {
    await withTimeout(
      setDoc(doc(db, "sessionCodes", session.id), dataKodePresensi(session, asistenId)),
      CHECKIN_TIMEOUT_MS
    );
  } catch {
    // Gagal di sini (mis. kode sudah dibuat perangkat lain): listener subscribeKodePresensi
    // tetap menampilkan kode yang ada, atau layar menawarkan coba lagi.
  }
}

export type ManualCheckInTarget = { id: string; nama: string; nim?: string };

/**
 * Asisten pengampu mencatat presensi seorang praktikan (mis. HP praktikan bermasalah).
 * - Hanya saat sesi Dibuka dan hanya untuk peserta kelas sesi tersebut (ditegakkan firestore.rules).
 * - Seperti presensi mandiri: izin `diterima` menolak presensi, izin `menunggu` dibatalkan di transaksi
 *   yang sama. Karena rules tidak mengizinkan asisten menghapus izin, izin menunggu ditandai `ditolak`
 *   (dengan catatan otomatis). Penolakan izin `diterima` hanya dicek di klien.
 * - ID dokumen sama dengan presensi biasa, jadi satu praktikan tetap hanya satu presensi per sesi:
 *   mencatat praktikan yang sudah hadir ditolak server (dokumen ada = update = ditolak).
 * - Waktu hadir = waktu server saat dicatat.
 * - `nama` dan `nim` HARUS persis sama dengan profil praktikan (dicek rules), jadi tidak di-trim di sini.
 */
export async function checkInManual(
  session: Session,
  praktikan: ManualCheckInTarget,
  asistenId: string
): Promise<CheckInResult> {
  if (!session?.id || !praktikan?.id || !asistenId) {
    return { ok: false, message: "Data sesi atau praktikan tidak valid." };
  }
  if (session.status !== STATUS_SESI.DIBUKA) {
    return { ok: false, message: "Presensi hanya dapat dicatat saat sesi sedang dibuka." };
  }

  try {
    const attendanceRef = doc(db, "attendances", attendanceDocId(session.id, praktikan.id));
    // ID izin sama dengan ID presensi ({sessionId}_{uid}).
    const leaveRef = doc(db, "leaveRequests", attendanceDocId(session.id, praktikan.id));

    await withTimeout(
      runTransaction(db, async (transaction: any) => {
        // Semua baca dulu, baru tulis (syarat transaksi Firestore).
        const leaveSnap = await transaction.get(leaveRef);
        const izinStatus = leaveSnap.exists()
          ? (leaveSnap.data() as { status?: string } | undefined)?.status
          : undefined;
        if (izinStatus === STATUS_IZIN.DITERIMA) {
          throw new Error("IZIN_DITERIMA");
        }
        if (izinStatus === STATUS_IZIN.MENUNGGU) {
          // Asisten tidak boleh menghapus izin (rules), tapi boleh memutuskannya: pengajuan yang belum
          // diputuskan ditandai ditolak supaya tidak ada hadir + izin menunggu sekaligus.
          transaction.update(leaveRef, {
            status: STATUS_IZIN.DITOLAK,
            catatanAsisten: "Dibatalkan otomatis karena asisten mencatat kamu hadir pada sesi ini.",
          });
        }

        transaction.set(attendanceRef, {
          sessionId: session.id,
          kelasId: session.kelasId,
          userId: praktikan.id,
          nama: praktikan.nama,
          nim: praktikan.nim ?? "",
          waktuHadir: serverTimestamp(),
          manual: true,
          dicatatOleh: asistenId,
        });
      }),
      CHECKIN_TIMEOUT_MS
    );
    const lateFee = await evaluateAndCreateLateFee({
      sessionId: session.id,
      userId: praktikan.id,
    }).catch(() => undefined);

    return { ok: true, lateFee };
  } catch (error: any) {
    if ((error?.message || "").includes("IZIN_DITERIMA")) {
      return {
        ok: false,
        message: "Izin praktikan ini sudah diterima. Kembalikan izinnya ke awal dulu jika ingin mencatatnya hadir.",
      };
    }
    const code = getErrorCode(error);
    if (isTimeoutError(error) || code === "firestore/unavailable" || code === "firestore/deadline-exceeded") {
      return {
        ok: false,
        message:
          "Koneksi bermasalah. Presensi mungkin belum tercatat; periksa internet lalu cek rekap.",
      };
    }
    if (code === "firestore/permission-denied") {
      return {
        ok: false,
        message:
          "Presensi ditolak: praktikan sudah tercatat hadir, sesi baru saja ditutup, atau bukan peserta kelas ini.",
      };
    }
    return { ok: false, message: "Gagal mencatat presensi. Periksa koneksi internet lalu coba lagi." };
  }
}

// ─── Status manual oleh asisten (Rekap) ──────────────────────────────────────

type SesiAsisten = Pick<Session, "id" | "status">;

/**
 * Pastikan sesi sedang Dibuka. Mengembalikan pesan error atau null.
 * Bahwa asisten ini pengampu kelas sesi (pembuat atau partner) ditegakkan firestore.rules.
 */
function cekSesiManual(session: SesiAsisten, asistenId: string): string | null {
  if (!session?.id || !asistenId) return "Data sesi tidak valid.";
  if (session.status !== STATUS_SESI.DIBUKA) {
    return "Status praktikan hanya dapat diubah saat sesi sedang dibuka.";
  }
  return null;
}

function pesanGagalManual(error: unknown, aksi: string): CheckInResult {
  const code = getErrorCode(error);
  if (isTimeoutError(error) || code === "firestore/unavailable" || code === "firestore/deadline-exceeded") {
    return {
      ok: false,
      message: `Koneksi bermasalah. ${aksi} mungkin belum tersimpan; periksa internet lalu cek rekap.`,
    };
  }
  if (code === "firestore/permission-denied") {
    return {
      ok: false,
      message: `${aksi} ditolak: data praktikan sudah berubah, sesi baru saja ditutup, atau bukan peserta kelas ini.`,
    };
  }
  return { ok: false, message: `${aksi} gagal. Periksa koneksi internet lalu coba lagi.` };
}

/**
 * Kembalikan praktikan ke status awal untuk HADIR: hapus dokumen presensinya (mis. salah catat).
 * Setelah itu praktikan bisa presensi sendiri lagi. Hanya saat sesi Dibuka.
 */
export async function resetPresensi(
  session: SesiAsisten,
  praktikanId: string,
  asistenId: string
): Promise<CheckInResult> {
  const invalid = cekSesiManual(session, asistenId);
  if (invalid || !praktikanId) return { ok: false, message: invalid ?? "Data praktikan tidak valid." };

  try {
    await withTimeout(
      deleteDoc(doc(db, "attendances", attendanceDocId(session.id, praktikanId))),
      CHECKIN_TIMEOUT_MS
    );
    return { ok: true };
  } catch (error) {
    return pesanGagalManual(error, "Reset presensi");
  }
}

/**
 * Kembalikan praktikan ke status awal untuk IZIN.
 * Izin adalah ajuan praktikan (alasan & hasil AI miliknya), jadi TIDAK dihapus: statusnya
 * dikembalikan ke `menunggu` agar kembali masuk antrean tinjauan di tab Izin.
 */
export async function resetIzin(
  session: SesiAsisten,
  praktikanId: string,
  asistenId: string
): Promise<CheckInResult> {
  const invalid = cekSesiManual(session, asistenId);
  if (invalid || !praktikanId) return { ok: false, message: invalid ?? "Data praktikan tidak valid." };

  try {
    await withTimeout(
      updateDoc(doc(db, "leaveRequests", `${session.id}_${praktikanId}`), { status: "menunggu" }),
      CHECKIN_TIMEOUT_MS
    );
    return { ok: true };
  } catch (error) {
    return pesanGagalManual(error, "Reset izin");
  }
}

export function subscribeCheckInState(
  sessionId: string,
  uid: string,
  onChange: (state: {
    session: Session | null;
    attended: boolean;
    /** Status izin praktikan di sesi ini, atau null jika tidak mengajukan izin. */
    izinStatus: StatusIzin | null;
  }) => void,
  onError?: (err: Error) => void
): () => void {
  if (!sessionId || !uid) {
    onError?.(new Error("Parameter sessionId dan uid wajib diisi."));
    return () => {};
  }

  let sessionReady = false;
  let attReady = false;
  let leaveReady = false;
  let currentSession: Session | null = null;
  let currentAttended = false;
  let currentIzin: StatusIzin | null = null;

  const sessionRef = doc(db, "sessions", sessionId);
  const attRef = doc(db, "attendances", attendanceDocId(sessionId, uid));
  const leaveRef = doc(db, "leaveRequests", attendanceDocId(sessionId, uid));

  const emitIfReady = () => {
    if (sessionReady && attReady && leaveReady) {
      onChange({ session: currentSession, attended: currentAttended, izinStatus: currentIzin });
    }
  };

  const unsubSession = onSnapshot(
    sessionRef,
    (snap: DocumentSnapshot) => {
      sessionReady = true;
      currentSession = snap.exists() ? ({ id: snap.id, ...(snap.data() ?? {}) } as Session) : null;
      emitIfReady();
    },
    (_err: FirestoreError) => {
      onError?.(new Error("Gagal memuat status sesi praktikum. Periksa koneksi internet kamu."));
    }
  );

  const unsubAttendance = onSnapshot(
    attRef,
    (snap: DocumentSnapshot) => {
      attReady = true;
      currentAttended = snap.exists();
      emitIfReady();
    },
    (_err: FirestoreError) => {
      onError?.(new Error("Gagal memuat status presensi. Periksa koneksi internet kamu."));
    }
  );

  const unsubLeave = onSnapshot(
    leaveRef,
    (snap: DocumentSnapshot) => {
      leaveReady = true;
      const status = snap.exists() ? (snap.data() as { status?: StatusIzin } | undefined)?.status : null;
      currentIzin = status ?? null;
      emitIfReady();
    },
    (_err: FirestoreError) => {
      // Status izin hanya untuk tampilan; server tetap menolak presensi jika izin sudah diterima.
      leaveReady = true;
      currentIzin = null;
      emitIfReady();
    }
  );

  return () => {
    unsubSession();
    unsubAttendance();
    unsubLeave();
  };
}
