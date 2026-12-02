// Lokasi presensi lab (SRS-27/31): baca koordinat + radius dan ubah lokasi oleh Asisten.
// Dokumen labs/{kode} dikelola Aslab (SRS-38/39), jadi daftar lab TIDAK boleh di-hardcode:
// lab baru buatan Aslab (mis. "LAB1") harus langsung bisa dipakai untuk presensi dan kelola lokasi.
import {
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  updateDoc,
} from '@react-native-firebase/firestore';

import { auth, db } from '../lib/firebase';
import { KODE_LAB_REGEX } from '../utils/labSchema';
import { createAppError, withTimeout } from './serviceUtils';

/** Kode lab = ID dokumen labs/{kode} (huruf besar/angka, 1–10 karakter; sama dengan firestore.rules). */
export type LabCode = string;

export type LabLocation = {
  kode: LabCode;
  exists: boolean;
  nama: string | null;
  lat: number | null;
  lng: number | null;
  radiusMeter: number | null;
  /** Toleransi keterlambatan per lab (menit); null = ikut default global. Belum dipakai presensi (menunggu kontrak SRS-44). */
  graceMenit: number | null;
};

export type LabLocationInput = {
  lat: number;
  lng: number;
  radiusMeter: number;
};

const WRITE_TIMEOUT_MS = 15000;

function readOptionalNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function validateLocation({ lat, lng, radiusMeter }: LabLocationInput): void {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw createAppError('app/invalid-input', 'Latitude harus berupa angka antara -90 dan 90.');
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw createAppError('app/invalid-input', 'Longitude harus berupa angka antara -180 dan 180.');
  }
  if (!Number.isFinite(radiusMeter) || radiusMeter < 10 || radiusMeter > 200) {
    throw createAppError('app/invalid-input', 'Radius harus berupa angka antara 10 dan 200 meter.');
  }
}

function toLabLocation(kode: string, data: { [field: string]: unknown } | undefined, exists: boolean): LabLocation {
  return {
    kode,
    exists,
    nama: typeof data?.nama === 'string' ? data.nama : null,
    lat: readOptionalNumber(data?.lat),
    lng: readOptionalNumber(data?.lng),
    radiusMeter: readOptionalNumber(data?.radiusMeter),
    graceMenit: readOptionalNumber(data?.graceMenit),
  };
}

function urutLab(a: LabLocation, b: LabLocation): number {
  // Kode lebih pendek dulu, lalu abjad (sama dengan jadwalService).
  return a.kode.length - b.kode.length || a.kode.localeCompare(b.kode);
}

/**
 * Semua lab AKTIF di koleksi labs (untuk layar Kelola Lokasi Lab). Lab berstatus 'arsip' tidak ditampilkan;
 * dokumen lama tanpa status dianggap aktif. Tidak membuat dokumen dan tidak mengarang nilai.
 */
export async function getLabs(): Promise<LabLocation[]> {
  const snap = await getDocs(collection(db, 'labs'));
  return snap.docs
    .filter((d) => (d.data() as { status?: unknown } | undefined)?.status !== 'arsip')
    .map((d) => toLabLocation(d.id, d.data() as { [field: string]: unknown } | undefined, true))
    .sort(urutLab);
}

/**
 * Lokasi SATU lab menurut kodenya (dipakai presensi: sessions.labKode). Lab arsip tetap dibaca supaya sesi
 * yang sudah dijadwalkan sebelum diarsipkan masih bisa dipresensi. `exists` = false bila dokumen tidak ada.
 */
export async function getLabLocation(kode: string): Promise<LabLocation> {
  const snapshot = await getDoc(doc(db, 'labs', kode));
  return toLabLocation(kode, snapshot.data() as { [field: string]: unknown } | undefined, snapshot.exists());
}

/** Update only location/audit fields on an existing lab document. */
export async function updateLabLocation(
  kode: LabCode,
  location: LabLocationInput,
): Promise<void> {
  if (!KODE_LAB_REGEX.test(kode)) {
    throw createAppError('app/invalid-input', 'Kode lab tidak valid.');
  }
  validateLocation(location);

  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw createAppError('app/unauthenticated', 'Silakan login kembali sebelum menyimpan lokasi.');
  }

  await withTimeout(
    updateDoc(doc(db, 'labs', kode), {
      lat: location.lat,
      lng: location.lng,
      radiusMeter: location.radiusMeter,
      diperbaruiOleh: uid,
      diperbaruiPada: serverTimestamp(),
    }),
    WRITE_TIMEOUT_MS,
  );
}
