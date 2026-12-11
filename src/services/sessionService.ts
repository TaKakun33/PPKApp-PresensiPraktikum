// FILE MILIK PM — service Firestore untuk sesi, presensi, dan izin.
// Semua fungsi subscribe mengembalikan fungsi unsubscribe (panggil di useEffect cleanup).
// Koleksi Firestore:
//   sessions     : dokumen sesi (Session)
//   attendances  : dokumen presensi (Attendance)
//   leaveRequests: pengajuan izin (LeaveRequest)
//   labBookings  : booking lab per slot (lihat jadwalService)
// Sesi milik KELAS: semua asisten pengampu kelas (maks. 2) bisa membuka, menutup, dan mengubahnya,
// dan karena keduanya mendengarkan dokumen yang sama, status sesi selalu sama di kedua perangkat.
// Bagian "KELOLA JADWAL" di akhir file ditambahkan Hadrian (feat/classsessioncrud, SRS-16).
import { getIdToken } from "@react-native-firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentSnapshot,
  type FirestoreError,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from "@react-native-firebase/firestore";

import { STATUS_IZIN } from "../lib/constants";
import type { StatusIzin, StatusSesi } from "../lib/constants";
import { auth, db } from "../lib/firebase";
import type { Attendance, ClassDoc, LeaveRequest, Profile, Session } from "../lib/types";
import { dataKodePresensi } from "./attendanceService";
import { evaluateAndCreateLateFee } from "./lateFeeService";
import { BATAS_LEWAT_SESI_DIBUKA_MS } from "../utils/aktivitasLab";
import { formatTanggal } from "../utils/format";
import { labMendukungPraktikum } from "../utils/labSchema";
import {
  asistenIdsKelas,
  isTertunda,
  labelKelas,
  subscribeClassesForAsisten,
  subscribePerKelasAsisten,
  tungguTulis,
} from "./classService";
import {
  bookingId,
  cekBentrokSesi,
  getLab,
  getSlot,
  hariIniWib,
  slotSudahLewat,
  waktuWib,
} from "./jadwalService";
// Zhafran (feat/push-notif, SRS-35): kirim push notification saat sesi dibuka, jadwal dibuat/diubah, izin diputuskan.
import { kirimNotifikasi } from "./notificationService";
import { getErrorCode, isTimeoutError, withTimeout } from "./serviceUtils";

/** Durasi setiap sesi praktikum: tepat 2 jam (satu slot). */
export const DURASI_SESI_MENIT = 120;

// helper
function mapDoc<T>(snap: QueryDocumentSnapshot | DocumentSnapshot): T {
  return { id: snap.id, ...(snap.data() ?? {}) } as T;
}

function subscribeCollectionWhere<T>(
  collectionName: string,
  field: string,
  value: string,
  onData: (items: T[]) => void,
  onError?: (e: Error) => void
): () => void {
  const q = query(collection(db, collectionName), where(field, "==", value));
  return onSnapshot(
    q,
    (snap: QuerySnapshot) => onData(snap.docs.map((d) => mapDoc<T>(d))),
    (err: FirestoreError) => onError?.(err)
  );
}

/** Kelas yang diampu asisten ini. Melempar Error jika kelas tidak ada / bukan pengampunya. */
async function getKelasDiampu(kelasId: string, asistenId: string): Promise<ClassDoc> {
  const snap = await getDoc(doc(db, "classes", kelasId));
  if (!snap.exists()) throw new Error("Kelas tidak ditemukan.");
  const d = (snap.data() ?? {}) as Partial<ClassDoc>;
  const asistenIds = asistenIdsKelas(d);
  if (!asistenIds.includes(asistenId)) {
    throw new Error("Hanya asisten pengampu kelas ini yang dapat mengelola sesinya.");
  }
  return {
    id: kelasId,
    namaKelas: d.namaKelas ?? "",
    praktikum: d.praktikum ?? "",
    asistenId: d.asistenId ?? "",
    asistenIds,
    pesertaIds: Array.isArray(d.pesertaIds) ? d.pesertaIds : [],
    praktikumId: d.praktikumId,
  };
}

async function getOwnedSession(sessionId: string, asistenId: string) {
  const ref = doc(db, "sessions", sessionId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error("Sesi tidak ditemukan.");

  const sesi = { ...(snap.data() as Session), id: sessionId };
  const kelas = await getKelasDiampu(sesi.kelasId, asistenId);
  return { ref, sesi, kelas };
}

// SESI

/**
 * Real-time listener sesi milik user.
 * - Praktikan : sesi di kelas yang dia ikuti (berdasarkan field kelasId vs kelasIds profil).
 * - Asisten   : sesi semua kelas yang dia ampu (sebagai pembuat atau partner).
 * Panggil unsubscribe() saat komponen unmount.
 */
export function subscribeSessions(
  profile: Profile,
  onData: (sessions: Session[]) => void,
  onError?: (e: Error) => void
): () => void {
  if (profile.role === "asisten") {
    return subscribePerKelasAsisten<Session>(
      profile.id,
      (kelasId, kirim, gagal) => subscribeCollectionWhere<Session>("sessions", "kelasId", kelasId, kirim, gagal),
      onData,
      onError
    );
  }

  if (profile.role !== "praktikan") {
    onData([]);
    return () => {};
  }

  const kelasIds = profile.kelasIds ?? [];
  if (kelasIds.length === 0) {
    // Hindari query `in` dengan array kosong karena Firestore melempar error.
    onData([]);
    return () => {};
  }

  // Batas klausa `in` Firestore adalah 30 item: kelas dipecah per 30 lalu hasilnya digabung.
  const potongan: string[][] = [];
  for (let i = 0; i < kelasIds.length; i += 30) potongan.push(kelasIds.slice(i, i + 30));

  const hasil = new Map<number, Session[]>();
  const unsubs = potongan.map((ids, i) =>
    onSnapshot(
      query(collection(db, "sessions"), where("kelasId", "in", ids)),
      (snap: QuerySnapshot) => {
        hasil.set(i, snap.docs.map((d) => mapDoc<Session>(d)));
        if (hasil.size === potongan.length) onData([...hasil.values()].flat());
      },
      (err: FirestoreError) => onError?.(err)
    )
  );
  return () => unsubs.forEach((u) => u());
}

/** Ambil satu sesi (satu kali, bukan listener). */
export async function getSession(sessionId: string): Promise<Session | null> {
  const snap = await getDoc(doc(db, "sessions", sessionId));
  return snap.exists() ? mapDoc<Session>(snap) : null;
}

/** Real-time listener satu sesi (untuk halaman detail). */
export function subscribeSession(
  sessionId: string,
  onData: (session: Session | null) => void,
  onError?: (e: Error) => void
): () => void {
  return onSnapshot(
    doc(db, "sessions", sessionId),
    (snap: DocumentSnapshot) => onData(snap.exists() ? mapDoc<Session>(snap) : null),
    (err: FirestoreError) => onError?.(err)
  );
}

/** Kelas yang diampu asisten (sekali baca). */
function getKelasAsisten(asistenId: string): Promise<ClassDoc[]> {
  let unsub: (() => void) | null = null;
  let selesai = false;
  const akhiri = () => {
    selesai = true;
    unsub?.();
  };

  const promise = new Promise<ClassDoc[]>((resolve, reject) => {
    unsub = subscribeClassesForAsisten(
      asistenId,
      (classes) => {
        akhiri();
        resolve(classes);
      },
      (e) => {
        akhiri();
        reject(e);
      }
    );
    if (selesai) unsub();
  });

  return withTimeout(promise, 12000).catch((e) => {
    akhiri();
    throw e;
  });
}

/**
 * Sesi hanya bisa dibuka pada jam yang dibooking: [tanggal jam mulai, tanggal jam selesai) WIB
 * (evaluasi Sprint 2 poin 11). Aturan yang sama ditegakkan firestore.rules dengan waktu server.
 * Mengembalikan pesan penolakan, atau null jika sekarang boleh dibuka.
 */
export function alasanTidakBisaDibuka(sesi: Pick<Session, "tanggal" | "waktuMulai" | "waktuSelesai">): string | null {
  const mulai = waktuWib(sesi.tanggal, sesi.waktuMulai);
  const selesai = waktuWib(sesi.tanggal, sesi.waktuSelesai);
  if (Number.isNaN(mulai) || Number.isNaN(selesai)) return "Jadwal sesi tidak valid.";
  const sekarang = Date.now();
  const jam = `${labelTanggal(sesi.tanggal)} ${labelWaktu(sesi)} WIB`;
  if (sekarang < mulai) return `Sesi baru bisa dibuka pada jam yang dibooking (${jam}).`;
  if (sekarang >= selesai) return `Jam sesi sudah lewat (${jam}). Ubah jadwal atau buat sesi baru.`;
  return null;
}

/**
 * Buka sesi (belum_dibuka → dibuka). Hanya asisten pengampu kelas, hanya pada jam yang dibooking,
 * dan hanya jika tidak ada sesi lain di kelas-kelas yang dia ampu yang sedang dibuka.
 * Throws jika tidak diizinkan atau Firestore gagal.
 */
/**
 * Kirim notifikasi TANPA ditunggu. Saat sinyal jelek, penulisan kotak masuk dan panggilan Expo Push
 * bisa menggantung lama; aksi asisten (buka sesi, ubah jadwal, putuskan izin) tidak boleh ikut
 * tertahan. Gagal kirim cukup dicatat di log.
 */
function kirimDiLatar(label: string, kerja: () => Promise<void>): void {
  kerja().catch((e) => console.error(`[${label}] Gagal kirim notifikasi:`, e));
}

/**
 * Hapus kunci openLocks/{uid} yang yatim: sesi yang ditunjuk sudah tidak berstatus `dibuka` (mis. penutupan
 * server berhasil tetapi penghapusan kunci gagal). Kunci milik sesi yang masih dibuka dibiarkan; rules
 * kemudian menolak pembukaan sesi baru. Gagal membersihkan tidak fatal: batch pembuka tetap diperiksa rules.
 */
async function bersihkanKunciYatim(uid: string, sessionIdBaru: string): Promise<void> {
  try {
    const kunciRef = doc(db, "openLocks", uid);
    const kunci = await withTimeout(getDoc(kunciRef), 12000);
    if (!kunci.exists()) return;
    const sessionId = (kunci.data() as { sessionId?: string } | undefined)?.sessionId;
    if (!sessionId || sessionId === sessionIdBaru) return;
    const sesiKunci = await withTimeout(getDoc(doc(db, "sessions", sessionId)), 12000);
    if (sesiKunci.exists() && (sesiKunci.data() as Partial<Session>)?.status === "dibuka") return;
    await withTimeout(deleteDoc(kunciRef), 12000);
  } catch {
    // diabaikan: rules tetap menjadi penentu
  }
}

export async function openSession(sessionId: string, asistenId: string): Promise<void> {
  const { ref, sesi, kelas } = await getOwnedSession(sessionId, asistenId);
  if (sesi.status === "dibuka") throw new Error("Sesi sudah dibuka.");
  if (sesi.status === "ditutup") {
    throw new Error("Sesi yang sudah ditutup tidak dapat dibuka kembali.");
  }
  const alasan = alasanTidakBisaDibuka(sesi);
  if (alasan) throw new Error(alasan);

  // Satu asisten hanya boleh punya SATU sesi dibuka dalam satu waktu (termasuk sesi yang dibuka
  // partnernya di kelas lain yang juga dia ampu). Pemeriksaan di aplikasi: rules tidak bisa query.
  // Sesi lama yang lupa ditutup (sudah lewat jam selesai) ditutup otomatis lebih dulu agar tidak memblokir.
  const kelasAsisten = await getKelasAsisten(asistenId);
  for (const kelas of kelasAsisten) {
    const sedangDibuka = await withTimeout(
      getDocs(
        query(
          collection(db, "sessions"),
          where("kelasId", "==", kelas.id),
          where("status", "==", "dibuka"),
          limit(5)
        )
      ),
      12000
    );
    for (const d of sedangDibuka.docs) {
      if (d.id === sessionId) continue;
      const sesiLain = { ...(d.data() as Session), id: d.id };
      if (sesiLupaDitutup(sesiLain)) {
        // Penutupan sesi hanya lewat backend (rules menolak dibuka -> ditutup dari klien) agar denda direkonsiliasi.
        await tutupSesiLewatBackend(d.id).catch(() => false);
        continue;
      }
      throw new Error(
        `Sesi ${labelKelas(kelas)} (${kelas.praktikum}) masih dibuka. Tutup sesi tersebut sebelum membuka sesi lain.`
      );
    }
  }

  // Kunci "satu sesi dibuka per asisten" (openLocks/{uid}) untuk setiap asisten pengampu kelas ini.
  // Pemeriksaan di atas hanya pesan ramah; kuncinya yang ditegakkan firestore.rules (sesi tidak bisa
  // dibuka bila salah satu pengampu masih punya kunci). Kunci yatim (sesinya sudah tidak dibuka) dibersihkan dulu.
  const pengampuIds = kelas.asistenIds && kelas.asistenIds.length > 0 ? kelas.asistenIds : [kelas.asistenId];
  for (const uid of pengampuIds) {
    await bersihkanKunciYatim(uid, sessionId);
  }

  // Sesi dibuka, kode unik presensinya, dan kunci sesi dibuat dalam satu batch (atomik): sesi yang dibuka
  // selalu punya kode dan kunci. Kode disimpan di koleksi terpisah karena dokumen sesi bisa dibaca praktikan.
  const batch = writeBatch(db);
  batch.update(ref, { status: "dibuka" as StatusSesi, openedAt: serverTimestamp() });
  batch.set(doc(db, "sessionCodes", sessionId), dataKodePresensi({ ...sesi, id: sessionId }, asistenId));
  for (const uid of pengampuIds) {
    batch.set(doc(db, "openLocks", uid), {
      sessionId,
      kelasId: sesi.kelasId,
      dibukaOleh: asistenId,
      createdAt: serverTimestamp(),
    });
  }
  try {
    await withTimeout(batch.commit(), 15000);
  } catch (e) {
    if (isTimeoutError(e)) {
      throw new Error("Koneksi bermasalah. Sesi belum dapat dibuka; periksa internet lalu coba lagi.");
    }
    if (getErrorCode(e) === "firestore/permission-denied") {
      throw new Error(
        "Sesi tidak dapat dibuka: masih ada sesi lain yang dibuka oleh asisten pengampu kelas ini, atau di luar jam yang dibooking. Tutup sesi lain lalu coba lagi."
      );
    }
    throw e;
  }

  // SRS-35: Kirim notifikasi ke seluruh praktikan kelas saat sesi dibuka.
  // Gagal kirim notif tidak boleh mengganggu alur buka sesi (dikirim di latar, tidak ditunggu).
  kirimDiLatar("openSession", async () => {
    const kelasSnap = await getDoc(doc(db, "classes", sesi.kelasId));
    const pesertaIds = (kelasSnap.data()?.pesertaIds ?? []) as string[];
    if (pesertaIds.length > 0) {
      await kirimNotifikasi(
        pesertaIds,
        "Sesi Dibuka! 🔓",
        `Sesi ${sesi.praktikum} di ${sesi.ruangan} sudah dibuka. Segera presensi!`,
        { layar: "detail-sesi", id: sessionId },
      );
    }
  });
}

/**
 * Tutup sesi (dibuka → ditutup). Hanya asisten pengampu.
 */
const BACKEND_API_BASE = (process.env.EXPO_PUBLIC_PAYMENT_API_URL ?? "").trim().replace(/\/+$/, "");

async function tutupSesiLewatBackend(sessionId: string): Promise<boolean> {
  if (!BACKEND_API_BASE) return false;
  const user = auth.currentUser;
  if (!user) return false;
  const token = await withTimeout(getIdToken(user), 8000);
  const res = await withTimeout(
    fetch(`${BACKEND_API_BASE}/api/sessions/close`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ sessionId }),
    }),
    20000,
  );
  const json = (await res.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
  if (!res.ok || !json?.ok) {
    throw new Error(json?.message || `Gagal menutup sesi di server (kode ${res.status}).`);
  }
  return true;
}

/** Tutup sesi yang sedang dibuka sekaligus rekonsiliasi seluruh denda keterlambatan di server. */
export async function closeSession(sessionId: string, asistenId: string): Promise<void> {
  const { sesi } = await getOwnedSession(sessionId, asistenId);
  if (sesi.status !== "dibuka") {
    throw new Error("Hanya sesi yang sedang dibuka yang bisa ditutup.");
  }

  // Penutupan sesi WAJIB lewat backend: server menutup sesi sekaligus merekonsiliasi denda semua presensi
  // terlambat (termasuk praktikan yang sempat offline saat presensi). firestore.rules menolak penutupan dari
  // klien, jadi tidak ada lagi jalur fallback langsung ke Firestore.
  const ok = await tutupSesiLewatBackend(sessionId);
  if (!ok) {
    throw new Error(
      "Server tidak dapat dihubungi (EXPO_PUBLIC_PAYMENT_API_URL belum diatur atau sesi login berakhir). Sesi belum ditutup."
    );
  }
}

/** Sesi `dibuka` yang lupa ditutup: jam selesai jadwalnya sudah terlewati (toleransi: BATAS_LEWAT_SESI_DIBUKA_MS). */
export function sesiLupaDitutup(sesi: Pick<Session, "status" | "tanggal" | "waktuSelesai">, sekarang: number = Date.now()): boolean {
  if (sesi.status !== "dibuka") return false;
  const selesai = waktuWib(sesi.tanggal, sesi.waktuSelesai);
  return !Number.isNaN(selesai) && sekarang >= selesai + BATAS_LEWAT_SESI_DIBUKA_MS;
}

/**
 * Tutup otomatis sesi `dibuka` yang sudah lewat jam selesai sekaligus evaluasi ulang denda di server.
 * Ini cadangan di sisi aplikasi; penutupan utama dijalankan server lewat /api/cron/close-sessions.
 */
// Jeda antar percobaan tutup-otomatis per sesi. Layar Kelola Sesi memanggil fungsi ini tiap menit; tanpa jeda,
// sesi yang gagal ditutup (offline, ditolak server, dll.) memicu panggilan backend berulang yang tiap kalinya
// membaca semua presensi sesi itu + satu transaksi per presensi.
const JEDA_ULANG_TUTUP_OTOMATIS_MS = 10 * 60 * 1000;
const percobaanTutupOtomatis = new Map<string, number>();

export async function tutupSesiLupaDitutup(sesi: Session[]): Promise<void> {
  const sekarang = Date.now();
  await Promise.all(
    sesi
      .filter((item) => sesiLupaDitutup(item))
      .filter((item) => {
        const terakhir = percobaanTutupOtomatis.get(item.id);
        if (terakhir !== undefined && sekarang - terakhir < JEDA_ULANG_TUTUP_OTOMATIS_MS) return false;
        percobaanTutupOtomatis.set(item.id, sekarang);
        return true;
      })
      .map(async (item) => {
        // Tanpa fallback ke Firestore langsung: rules menolaknya. Kalau gagal, dicoba lagi setelah jeda.
        await tutupSesiLewatBackend(item.id).catch(() => false);
      })
  );
}

// PRESENSI

/** Real-time listener semua presensi satu sesi (untuk rekap asisten). */
export function subscribeAttendances(
  sessionId: string,
  onData: (attendances: Attendance[]) => void,
  onError?: (e: Error) => void
): () => void {
  return subscribeCollectionWhere<Attendance>(
    "attendances",
    "sessionId",
    sessionId,
    (items) => onData(items.map(normalisasiPresensi)),
    onError
  );
}

/**
 * Dokumen presensi lama (sebelum format disatukan) memakai `name` / `checkedInAt`.
 * Dinormalkan ke `nama` / `waktuHadir` supaya rekap tetap terbaca untuk data lama.
 */
export function normalisasiPresensi(item: Attendance): Attendance {
  const legacy = item as Attendance & { name?: string; checkedInAt?: unknown };
  return {
    ...item,
    nama: item.nama ?? legacy.name ?? "",
    waktuHadir: item.waktuHadir ?? legacy.checkedInAt ?? null,
  };
}

/** Real-time listener presensi milik satu praktikan (untuk riwayat). */
export function subscribeMyAttendances(
  userId: string,
  onData: (attendances: Attendance[]) => void,
  onError?: (e: Error) => void
): () => void {
  return subscribeCollectionWhere<Attendance>(
    "attendances",
    "userId",
    userId,
    (items) => onData(items.map(normalisasiPresensi)),
    onError
  );
}

// Catatan: penulisan presensi HANYA lewat attendanceService.checkIn (satu format dokumen).

// IZIN

/** Real-time listener pengajuan izin milik satu praktikan. */
export function subscribeMyLeaveRequests(
  userId: string,
  onData: (requests: LeaveRequest[]) => void,
  onError?: (e: Error) => void
): () => void {
  return subscribeCollectionWhere<LeaveRequest>("leaveRequests", "userId", userId, onData, onError);
}

/** Real-time listener semua izin di kelas yang diampu asisten (pembuat maupun partner). */
export function subscribeLeaveRequestsForAsisten(
  asistenId: string,
  onData: (requests: LeaveRequest[]) => void,
  onError?: (e: Error) => void
): () => void {
  return subscribePerKelasAsisten<LeaveRequest>(
    asistenId,
    (kelasId, kirim, gagal) =>
      subscribeCollectionWhere<LeaveRequest>("leaveRequests", "kelasId", kelasId, kirim, gagal),
    onData,
    onError
  );
}

/**
 * Real-time izin untuk SATU sesi. Dipakai layar Rekap & Presensi Manual yang hanya butuh izin sesi terpilih,
 * sehingga tidak perlu membaca seluruh izin dari semua kelas asisten (subscribeLeaveRequestsForAsisten).
 * `kelasId` wajib ikut di query karena firestore.rules membatasi baca izin per kelas pengampu.
 */
export function subscribeLeaveRequestsForSession(
  kelasId: string,
  sessionId: string,
  onData: (requests: LeaveRequest[]) => void,
  onError?: (e: Error) => void
): () => void {
  if (!kelasId || !sessionId) {
    onData([]);
    return () => {};
  }
  return onSnapshot(
    query(collection(db, "leaveRequests"), where("kelasId", "==", kelasId), where("sessionId", "==", sessionId)),
    (snap: QuerySnapshot) => onData(snap.docs.map((d) => mapDoc<LeaveRequest>(d))),
    (err: FirestoreError) => onError?.(err)
  );
}

// Pengajuan izin (sisi praktikan) ada di leaveService.submitLeave: ID dokumen deterministik + klasifikasi AI.

/**
 * Asisten menerima atau menolak pengajuan izin.
 */
export async function updateLeaveStatus(
  leaveId: string,
  asistenId: string,
  status: Exclude<StatusIzin, "menunggu">,
  catatanAsisten?: string
): Promise<void> {
  const ref = doc(db, "leaveRequests", leaveId);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error("Pengajuan izin tidak ditemukan.");

  const request = snap.data() as LeaveRequest;
  await getKelasDiampu(request.kelasId, asistenId);
  if (request.status !== STATUS_IZIN.MENUNGGU) {
    throw new Error("Pengajuan izin ini sudah ditinjau.");
  }

  await updateDoc(ref, {
    status,
    catatanAsisten: (catatanAsisten ?? "").trim().slice(0, 500),
  });

  // SRS-35: Kirim notifikasi ke praktikan pengaju saat izin diputuskan.
  // Gagal kirim notif tidak boleh mengganggu alur keputusan izin (dikirim di latar, tidak ditunggu).
  kirimDiLatar("updateLeaveStatus", async () => {
    const statusLabel = status === STATUS_IZIN.DITERIMA ? "Diterima ✅" : "Ditolak ❌";
    await kirimNotifikasi(
      [request.userId],
      `Izin ${statusLabel}`,
      `Pengajuan izinmu untuk sesi ${request.praktikum} telah ${status}.`,
      { layar: "izin", id: leaveId, penting: true },
    );

    // Jika izin ditolak setelah sesi ditutup (praktikan tidak hadir), server otomatis membentuk denda alpha Rp 15.000.
    if (status === STATUS_IZIN.DITOLAK && request.sessionId && request.userId) {
      await evaluateAndCreateLateFee({
        sessionId: request.sessionId,
        userId: request.userId,
      });
    }
  });
}

// KELOLA JADWAL (Hadrian, SRS-16; disesuaikan evaluasi Sprint 2)
// Format simpan: tanggal "2026-11-20", waktuMulai/waktuSelesai "10:10" (jam WIB, dari slot).
// Sesi wajib memakai lab (koleksi labs) dan slot tetap 2 jam. Setiap sesi memegang satu dokumen
// labBookings/{lab}_{tanggal}_{slot} yang ditulis dalam batch yang sama: lab tidak bisa dibooking
// dua sesi pada slot yang sama (ditegakkan server). Jadwal hanya bisa diubah selama Belum Dibuka.

export type SessionInput = { kelasId: string; tanggal: string; labKode: string; slot: number };

const POLA_TANGGAL = /^(\d{4})-(\d{2})-(\d{2})$/;

function tanggalValid(tanggal: string): boolean {
  const cocok = POLA_TANGGAL.exec(tanggal);
  if (!cocok) return false;
  const [y, m, d] = cocok.slice(1).map(Number);
  const tgl = new Date(y, m - 1, d);
  return tgl.getFullYear() === y && tgl.getMonth() === m - 1 && tgl.getDate() === d;
}

/** Validasi input jadwal. Melempar Error berisi pesan siap tampil. */
export function validasiSesi(input: SessionInput): SessionInput {
  const data: SessionInput = {
    kelasId: input.kelasId,
    tanggal: input.tanggal.trim(),
    labKode: input.labKode,
    slot: input.slot,
  };
  if (!data.kelasId) throw new Error("Pilih kelas terlebih dahulu.");
  if (!tanggalValid(data.tanggal)) {
    throw new Error("Tanggal harus berformat TTTT-BB-HH, contoh 2026-11-20.");
  }
  if (!data.labKode) throw new Error("Pilih ruangan lab.");
  if (!getSlot(data.slot)) throw new Error("Pilih jam sesi.");
  return data;
}

function tolakJadwalLewat(tanggal: string, slot: number) {
  if (tanggal < hariIniWib()) throw new Error("Tanggal sesi tidak boleh sebelum hari ini.");
  const s = getSlot(slot);
  if (s && slotSudahLewat(tanggal, s)) throw new Error("Jam sesi tersebut sudah lewat. Pilih jam lain.");
}

async function getEditableSession(sessionId: string, asistenId: string) {
  const owned = await getOwnedSession(sessionId, asistenId);
  if (owned.sesi.status !== "belum_dibuka") {
    throw new Error("Jadwal tidak bisa diubah atau dihapus setelah sesi dibuka.");
  }
  return owned;
}

/** Siapkan isi dokumen sesi: cek kelas, lab, bentrok, lalu turunkan praktikum/ruangan/jam. */
async function siapkanJadwal(asistenId: string, data: SessionInput, kecualiSessionId?: string) {
  const kelas = await getKelasDiampu(data.kelasId, asistenId);
  const lab = await getLab(data.labKode);
  if (!lab) throw new Error(`Lab ${data.labKode} tidak ada di daftar lab.`);
  // SRS-38: lab arsip tidak boleh dipakai jadwal baru. Server juga menolak (firestore.rules → labAktif).
  if (lab.status === "arsip") {
    throw new Error(`${lab.nama} sudah diarsipkan Aslab dan tidak bisa dipakai untuk jadwal. Pilih lab lain.`);
  }
  // SRS-38: lab hanya untuk praktikum yang didukungnya. Server juga menegakkan (firestore.rules → labMendukungKelas).
  if (!labMendukungPraktikum(lab.mataKuliahIds, kelas.praktikumId)) {
    throw new Error(`${lab.nama} tidak mendukung praktikum ${kelas.praktikum}. Pilih lab lain.`);
  }
  const slot = getSlot(data.slot)!;
  await cekBentrokSesi({
    kelasId: kelas.id,
    pesertaIds: kelas.pesertaIds,
    asistenIds: kelas.asistenIds,
    labKode: lab.kode,
    tanggal: data.tanggal,
    slot: slot.slot,
    kecualiSessionId,
  });
  return {
    jadwal: {
      kelasId: kelas.id,
      praktikum: kelas.praktikum,
      tanggal: data.tanggal,
      waktuMulai: slot.mulai,
      waktuSelesai: slot.selesai,
      labKode: lab.kode,
      ruangan: lab.nama,
      slot: slot.slot,
    },
    booking: { kelasId: kelas.id, labKode: lab.kode, tanggal: data.tanggal, slot: slot.slot },
    pesertaIds: kelas.pesertaIds,
  };
}

/** Pesan untuk penolakan server saat menyimpan jadwal (biasanya lab baru saja dibooking orang lain). */
function pesanSimpanJadwal(e: unknown): never {
  if (isTertunda(e)) throw e;
  const code = String((e as { code?: unknown } | null)?.code ?? "");
  if (code.includes("permission-denied")) {
    throw new Error(
      "Jadwal ditolak server: lab pada jam tersebut baru saja dibooking sesi lain, lab sudah diarsipkan Aslab, lab tidak mendukung praktikum kelas ini, atau kamu bukan pengampu kelas ini."
    );
  }
  throw e;
}

/** Tambah sesi baru (status Belum Dibuka). Mengembalikan id sesi. */
export async function createSession(asistenId: string, input: SessionInput): Promise<string> {
  const data = validasiSesi(input);
  tolakJadwalLewat(data.tanggal, data.slot);
  const { jadwal, booking, pesertaIds } = await siapkanJadwal(asistenId, data);

  const ref = doc(collection(db, "sessions"));
  const sesi: Omit<Session, "id"> = { ...jadwal, asistenId, status: "belum_dibuka" };
  const batch = writeBatch(db);
  batch.set(ref, sesi);
  batch.set(doc(db, "labBookings", bookingId(booking.labKode, booking.tanggal, booking.slot)), {
    ...booking,
    sessionId: ref.id,
  });
  try {
    await tungguTulis(batch.commit());
  } catch (e) {
    pesanSimpanJadwal(e);
  }

  // SRS-35: Kirim notifikasi ke seluruh praktikan kelas saat jadwal sesi baru dibuat.
  // Gagal kirim notif tidak boleh mengganggu alur tambah sesi (dikirim di latar, tidak ditunggu).
  if (pesertaIds.length > 0) {
    kirimDiLatar("createSession", async () => {
      const tanggalTeks = formatTanggal(`${jadwal.tanggal}T00:00:00`);
      await kirimNotifikasi(
        pesertaIds,
        "Jadwal Sesi Baru 📅",
        `Sesi ${jadwal.praktikum} dijadwalkan pada ${tanggalTeks}, ${jadwal.waktuMulai}–${jadwal.waktuSelesai} WIB di ${jadwal.ruangan}.`,
        { layar: "jadwal", id: ref.id, penting: true },
      );
    });
  }

  return ref.id;
}

/** Ubah jadwal sesi (tanggal, lab, jam). Kelas sesi tidak bisa diganti. Hanya saat Belum Dibuka. */
export async function updateSession(
  sessionId: string,
  asistenId: string,
  input: SessionInput
): Promise<void> {
  const data = validasiSesi(input);
  const { ref, sesi } = await getEditableSession(sessionId, asistenId);
  if (data.kelasId !== sesi.kelasId) throw new Error("Kelas sesi tidak bisa diganti. Buat sesi baru.");
  tolakJadwalLewat(data.tanggal, data.slot);
  const { jadwal, booking } = await siapkanJadwal(asistenId, data, sessionId);

  const idLama = sesi.labKode && sesi.slot ? bookingId(sesi.labKode, sesi.tanggal, sesi.slot) : null;
  const idBaru = bookingId(booking.labKode, booking.tanggal, booking.slot);
  const batch = writeBatch(db);
  batch.update(ref, jadwal);
  if (idLama !== idBaru) {
    batch.set(doc(db, "labBookings", idBaru), { ...booking, sessionId });
    if (idLama) batch.delete(doc(db, "labBookings", idLama));
  }
  try {
    await tungguTulis(batch.commit());
  } catch (e) {
    pesanSimpanJadwal(e);
  }

  // SRS-35: Kirim notifikasi ke praktikan kelas saat jadwal sesi diubah.
  // Gagal kirim notif tidak boleh mengganggu alur ubah jadwal (dikirim di latar, tidak ditunggu).
  kirimDiLatar("updateSession", async () => {
    const kelasSnap = await getDoc(doc(db, "classes", sesi.kelasId));
    const pesertaIds = (kelasSnap.data()?.pesertaIds ?? []) as string[];
    if (pesertaIds.length > 0) {
      await kirimNotifikasi(
        pesertaIds,
        "Jadwal Sesi Diubah 📅",
        `Jadwal sesi ${sesi.praktikum} telah diperbarui. Cek jadwal terbaru kamu.`,
        { layar: "jadwal", id: sessionId, penting: true },
      );
    }
  });
}

/** Hapus sesi beserta booking lab-nya. Ditolak jika sudah dibuka atau sudah ada pengajuan izin. */
export async function deleteSession(sessionId: string, asistenId: string): Promise<void> {
  const { ref, sesi } = await getEditableSession(sessionId, asistenId);
  const izin = await getDocs(
    query(
      collection(db, "leaveRequests"),
      where("kelasId", "==", sesi.kelasId),
      where("sessionId", "==", sessionId),
      limit(1)
    )
  );
  if (!izin.empty) {
    throw new Error("Sesi ini sudah punya pengajuan izin, jadi tidak bisa dihapus.");
  }
  const batch = writeBatch(db);
  batch.delete(ref);
  if (sesi.labKode && sesi.slot) batch.delete(doc(db, "labBookings", bookingId(sesi.labKode, sesi.tanggal, sesi.slot)));
  await tungguTulis(batch.commit());
}

/** "2026-11-20" -> "20 Nov 2026". Format lain ditampilkan apa adanya. */
export function labelTanggal(tanggal: string): string {
  return tanggalValid(tanggal) ? formatTanggal(`${tanggal}T00:00:00`) : tanggal;
}

/** "08:00", "10:00" -> "08.00 - 10.00" */
export function labelWaktu(sesi: Pick<Session, "waktuMulai" | "waktuSelesai">): string {
  const fmt = (jam: string) => (jam ?? "").replace(":", ".");
  return `${fmt(sesi.waktuMulai)} - ${fmt(sesi.waktuSelesai)}`;
}

/** Urutkan sesi berdasarkan tanggal lalu waktu mulai (terdekat lebih dulu). */
export function urutkanSesi(list: Session[]): Session[] {
  return [...list].sort((a, b) =>
    `${a.tanggal} ${a.waktuMulai}`.localeCompare(`${b.tanggal} ${b.waktuMulai}`)
  );
}