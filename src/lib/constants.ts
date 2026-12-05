export const STATUS_SESI = {
  BELUM: "belum_dibuka",
  DIBUKA: "dibuka",
  DITUTUP: "ditutup",
} as const;

export const STATUS_IZIN = {
  MENUNGGU: "menunggu",
  DITERIMA: "diterima",
  DITOLAK: "ditolak",
} as const;

export type StatusSesi = (typeof STATUS_SESI)[keyof typeof STATUS_SESI];
export type StatusIzin = (typeof STATUS_IZIN)[keyof typeof STATUS_IZIN];
export type Role = "aslab" | "asisten" | "praktikan";
export type PublicRegisterRole = "asisten" | "praktikan";

// Status disimpan sebagai kode; tampilkan ke pengguna lewat STATUS_LABEL.
export const STATUS_LABEL: Record<StatusSesi, string> = {
  belum_dibuka: "Belum Dibuka",
  dibuka: "Dibuka",
  ditutup: "Ditutup",
};

// Kelas praktikum preset (mendukung format roster A1–F2 dan format lama A–E).
export const KODE_KELAS = [
  "A1", "A2", "B1", "B2", "C1", "C2", "D1", "D2", "E1", "E2", "F1", "F2",
  "A", "B", "C", "D", "E",
] as const;
export const POLA_KODE_KELAS = /^[A-Z][0-9]?$/;
export type KodeKelas = string;

export function kodeKelasValid(kode: string): boolean {
  return POLA_KODE_KELAS.test(kode.trim().toUpperCase());
}

// Maksimal asisten pengampu per kelas (pembuat + satu partner).
export const MAKS_ASISTEN_KELAS = 2;

// Slot waktu tetap: setiap sesi tepat 2 jam (jam WIB). Sama dengan daftar di firestore.rules.
export const SLOT_WAKTU = [
  { slot: 1, mulai: "08:00", selesai: "10:00" },
  { slot: 2, mulai: "10:10", selesai: "12:10" },
  { slot: 3, mulai: "13:00", selesai: "15:00" },
  { slot: 4, mulai: "15:40", selesai: "17:40" },
  { slot: 5, mulai: "18:15", selesai: "20:15" },
] as const;
export type SlotWaktu = (typeof SLOT_WAKTU)[number];

// Batas akurasi GPS untuk presensi (meter). HARUS sama dengan batas `akurasiMeter` di firestore.rules (dalamRadiusLab).
export const BATAS_AKURASI_GPS_METER = 100;
