// FILE MILIK ZHAFRAN (feat/push-notif) — SRS-34, 35, 36
// Registrasi token push notifikasi ke Firestore dan pengiriman push notification.
// Pola error handling mengikuti serviceUtils.ts (createAppError & withTimeout).

import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import {
  addDoc,
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from '@react-native-firebase/firestore';
import { router } from 'expo-router';

import { auth, db } from '../lib/firebase';
import type { Profile, Session } from '../lib/types';
import { formatTanggal } from '../utils/format';
import { waktuWib } from './jadwalService';

// ─── KONFIGURASI FOREGROUND ────────────────────────────────────────────────────
// Tampilkan notifikasi meski aplikasi sedang aktif di layar (SRS-35).

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

// ─── TIPE ─────────────────────────────────────────────────────────────────────

/** Dokumen di koleksi pushTokens/{uid}. */
export type PushTokenDoc = {
  token: string;
  platform: 'android' | 'ios';
  namaDevice: string;
  email: string;
  diperbaruiPada: ReturnType<typeof serverTimestamp>;
};

/** Ambil nama perangkat yang mudah dibaca untuk identifikasi dokumen pushTokens di Firestore. */
function ambilNamaDevice(): string {
  const deviceName = Device.deviceName?.trim();
  const modelName = Device.modelName?.trim();
  const brand = Device.brand?.trim();

  if (deviceName && modelName) {
    const lowerDevice = deviceName.toLowerCase();
    const lowerModel = modelName.toLowerCase();
    if (lowerModel.includes(lowerDevice)) return modelName.slice(0, 150);
    if (lowerDevice.includes(lowerModel)) return deviceName.slice(0, 150);
    return `${deviceName} (${modelName})`.slice(0, 150);
  }
  if (deviceName) return deviceName.slice(0, 150);
  if (brand && modelName) {
    if (modelName.toLowerCase().startsWith(brand.toLowerCase())) {
      return modelName.slice(0, 150);
    }
    return `${brand} ${modelName}`.slice(0, 150);
  }
  if (modelName) return modelName.slice(0, 150);
  if (brand) return brand.slice(0, 150);
  return 'Perangkat tidak diketahui';
}

/** Masa simpan notifikasi biasa sebelum dihapus otomatis (3 hari). */
export const RETENSI_NOTIF_HARI = 3;
export const RETENSI_NOTIF_MS = RETENSI_NOTIF_HARI * 24 * 60 * 60 * 1000;

/** Data notifikasi untuk deep link. Harus sama dengan yang dicek di useNotifikasi & NotificationsScreen. */
export type NotifData = {
  layar?: 'detail-sesi' | 'izin' | 'jadwal' | 'tagihan' | 'riwayat-pembayaran';
  id?: string;
  /** Order ID Midtrans terkait (opsional, untuk notifikasi pembayaran). */
  orderId?: string;
  /** Tandai sebagai notifikasi penting dari asisten/sistem pembayaran (tidak dihapus otomatis setelah 3 hari). */
  penting?: boolean;
  /** Penanda bahwa notifikasi ini adalah pengingat lokal sebelum jadwal sesi dimulai. */
  pengingat?: boolean;
  /** Sidik jari jadwal untuk mendeteksi perubahan sesi saat sinkronisasi pengingat lokal. */
  kunciPengingat?: string;
};

/** Item riwayat notifikasi untuk kotak masuk (inbox) pengguna. */
export type NotifItem = {
  id: string;
  judul: string;
  isi: string;
  data: NotifData;
  dibaca: boolean;
  /** Jika true, notifikasi penting dari asisten tidak akan dihapus otomatis setelah 3 hari. */
  penting: boolean;
  dibuatPada: Date;
  sumber: 'firestore' | 'lokal';
};

/** True jika notifikasi biasa (bukan penting) sudah melewati batas simpan 3 hari. */
export function apakahNotifKedaluwarsa(
  item: Pick<NotifItem, 'penting' | 'dibuatPada'>,
  sekarangMs: number = Date.now(),
): boolean {
  if (item.penting) return false;
  return sekarangMs - item.dibuatPada.getTime() >= RETENSI_NOTIF_MS;
}

/**
 * Navigasi ke layar yang sesuai berdasarkan data notifikasi.
 * Dipakai saat notifikasi sistem diketuk (useNotifikasi) maupun saat item di kotak masuk diklik.
 */
export function navigasiDariNotif(data: NotifData | undefined, role: Profile['role']): boolean {
  if (!data?.layar) return false;

  if (role === 'aslab') {
    router.replace('/');
    return true;
  }

  switch (data.layar) {
    case 'detail-sesi':
      if (data.id) {
        router.push(`/session/${data.id}` as never);
        return true;
      }
      return false;
    case 'izin':
      router.push(role === 'asisten' ? '/asisten/izin' : '/praktikan/izin');
      return true;
    case 'jadwal':
      router.push(role === 'asisten' ? '/asisten/home' : '/praktikan/home');
      return true;
    case 'tagihan':
      // SRS-46: hanya pemilik tagihan (praktikan) yang dapat membuka halaman detail tagihannya.
      if (role !== 'praktikan') return false;
      if (data.id) {
        router.push({ pathname: '/pembayaran', params: { invoiceId: data.id } } as never);
      } else {
        router.push('/pembayaran' as never);
      }
      return true;
    case 'riwayat-pembayaran':
      if (role !== 'praktikan') return false;
      router.push('/pembayaran/riwayat' as never);
      return true;
    default:
      return false;
  }
}

// ─── REGISTRASI TOKEN — SRS-34 ────────────────────────────────────────────────

/**
 * Cek dan minta izin notifikasi sistem (dipakai push notification maupun pengingat lokal).
 * Mengembalikan false jika di web atau izin ditolak; tidak pernah melempar error.
 */
export async function pastikanIzinNotifikasi(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const { status: statusSekarang } = await Notifications.getPermissionsAsync();
    let statusAkhir = statusSekarang;

    if (statusSekarang !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      statusAkhir = status;
    }

    if (statusAkhir !== 'granted') {
      console.warn('[Notifikasi] Izin notifikasi ditolak pengguna. Fitur notifikasi tidak aktif.');
      return false;
    }
    return true;
  } catch (e) {
    console.warn('[Notifikasi] Gagal memeriksa izin notifikasi:', e);
    return false;
  }
}

/**
 * Minta izin notifikasi dan simpan push token ke Firestore (`pushTokens/{uid}`).
 * - Hanya mendaftarkan push token di perangkat nyata (bukan emulator/Expo Go).
 * - Izin notifikasi tetap diminta agar pengingat jadwal lokal juga bisa bekerja.
 * - Jika izin ditolak atau token gagal: kembalikan null, TIDAK melempar error.
 *   Aplikasi tetap berjalan (K7 / SRS-36).
 * @returns push token jika berhasil, null jika gagal/ditolak.
 */
export async function daftarkanPushToken(
  uid: string,
  email?: string,
): Promise<string | null> {
  // Cek & minta izin notifikasi terlebih dahulu (dipakai juga oleh pengingat jadwal lokal).
  const diizinkan = await pastikanIzinNotifikasi();
  if (!diizinkan) return null;

  // Push notification hanya berfungsi di perangkat fisik nyata.
  if (!Device.isDevice) {
    console.warn('[Notifikasi] Push notification hanya berjalan di perangkat nyata, bukan emulator.');
    return null;
  }

  // Dapatkan Expo push token.
  let token: string;
  try {
    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const result = await Notifications.getExpoPushTokenAsync({ projectId });
    token = result.data;
  } catch (e) {
    console.error('[Notifikasi] Gagal mendapatkan push token:', e);
    return null; // Gagal ambil token: aplikasi tetap jalan (SRS-36).
  }

  const emailTersimpan = (email?.trim() || auth.currentUser?.email?.trim() || '').slice(0, 254);
  if (!emailTersimpan) {
    console.warn('[Notifikasi] Email pengguna tidak tersedia; pendaftaran push token dilewati.');
    return null;
  }

  const namaDevice = ambilNamaDevice();

  // Simpan token ke Firestore: pushTokens/{uid}.
  try {
    await setDoc(doc(db, 'pushTokens', uid), {
      token,
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      namaDevice,
      email: emailTersimpan,
      diperbaruiPada: serverTimestamp(),
    } satisfies PushTokenDoc);
  } catch (e) {
    // Gagal simpan: token tidak terdaftar, notif tidak akan diterima.
    // Tapi aplikasi tetap berjalan (SRS-36).
    console.error('[Notifikasi] Gagal menyimpan token ke Firestore:', e);
    return null;
  }

  console.log('[Notifikasi] Token berhasil didaftarkan:', token);
  return token;
}

// ─── PENGIRIMAN NOTIFIKASI — SRS-35 ───────────────────────────────────────────

/**
 * Kirim push notification ke beberapa pengguna (berdasarkan uid).
 * - Ambil token dari koleksi `pushTokens`.
 * - Hanya uid yang punya token yang menerima notifikasi.
 * - Gagal mengirim: dicatat di console, TIDAK melempar error
 *   (agar tidak mengganggu alur utama seperti buka sesi atau keputusan izin).
 *
 * @param userIds - Daftar uid penerima.
 * @param judul   - Judul notifikasi.
 * @param isi     - Isi/body notifikasi.
 * @param data    - Data deep link (layar tujuan + id).
 */
export async function kirimNotifikasi(
  userIds: string[],
  judul: string,
  isi: string,
  data?: NotifData,
): Promise<void> {
  if (userIds.length === 0) return;

  // Simpan riwayat notifikasi ke kotak masuk Firestore: users/{uid}/notifications.
  // Gagal simpan riwayat tidak boleh membatalkan pengiriman push notification.
  const penting = Boolean(data?.penting);
  await Promise.all(
    userIds.map((uid) =>
      addDoc(collection(db, 'users', uid, 'notifications'), {
        judul,
        isi,
        data: data ?? {},
        dibaca: false,
        penting,
        dibuatPada: serverTimestamp(),
      }).catch((e) => {
        console.warn('[Notifikasi] Gagal menyimpan riwayat notifikasi ke Firestore:', e);
      }),
    ),
  );

  // Ambil token dari Firestore. Firestore `in` query max 30 item, pecah jika lebih.
  const tokens: string[] = [];
  const potongan: string[][] = [];
  for (let i = 0; i < userIds.length; i += 30) {
    potongan.push(userIds.slice(i, i + 30));
  }

  for (const ids of potongan) {
    try {
      const snap = await getDocs(
        query(collection(db, 'pushTokens'), where('__name__', 'in', ids)),
      );
      snap.docs.forEach((d) => {
        const tokenData = d.data() as Partial<PushTokenDoc>;
        if (tokenData.token) tokens.push(tokenData.token);
      });
    } catch (e) {
      console.error('[Notifikasi] Gagal mengambil token dari Firestore:', e);
      return; // Batalkan pengiriman jika token tidak bisa diambil.
    }
  }

  if (tokens.length === 0) return; // Tidak ada penerima yang terdaftar.

  // Kirim ke Expo Push Notification Service.
  // Docs: https://docs.expo.dev/push-notifications/sending-notifications/
  const messages = tokens.map((token) => ({
    to: token,
    title: judul,
    body: isi,
    data: data ?? {},
    sound: 'default' as const,
  }));

  try {
    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'Accept-Encoding': 'gzip, deflate',
      },
      body: JSON.stringify(messages),
    });

    if (!response.ok) {
      const teks = await response.text();
      console.error('[Notifikasi] Expo Push API error:', response.status, teks);
    }
  } catch (e) {
    // Jaringan bermasalah: notif tidak terkirim, tapi fitur utama tetap jalan.
    console.error('[Notifikasi] Gagal mengirim ke Expo Push API:', e);
  }
}

// ─── KOTAK MASUK NOTIFIKASI (INBOX) ───────────────────────────────────────────

function toDate(value: unknown): Date {
  if (value && typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate();
  }
  if (value instanceof Date) return value;
  return new Date();
}

/**
 * Subscribe real-time ke kotak masuk notifikasi pengguna (`users/{uid}/notifications`).
 * Jika Firestore rules belum aktif atau error, panggilan tetap aman (tidak crash).
 */
export function subscribeNotifikasi(
  uid: string,
  onData: (items: NotifItem[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  const q = query(
    collection(db, 'users', uid, 'notifications'),
    orderBy('dibuatPada', 'desc'),
    limit(50),
  );

  return onSnapshot(
    q,
    (snap) => {
      const items: NotifItem[] = snap.docs.map((d) => {
        const raw = d.data() as {
          judul?: string;
          isi?: string;
          data?: NotifData;
          dibaca?: boolean;
          penting?: boolean;
          dibuatPada?: unknown;
        };
        const data = raw.data ?? {};
        return {
          id: d.id,
          judul: raw.judul ?? 'Notifikasi',
          isi: raw.isi ?? '',
          data,
          dibaca: Boolean(raw.dibaca),
          penting: Boolean(raw.penting ?? data.penting),
          dibuatPada: toDate(raw.dibuatPada),
          sumber: 'firestore',
        };
      });
      onData(items);
    },
    (err) => {
      console.warn('[Notifikasi] Gagal berlangganan kotak masuk Firestore:', err);
      onError?.(err);
    },
  );
}

/** Tandai satu notifikasi Firestore sebagai sudah dibaca. */
export async function tandaiNotifikasiDibaca(uid: string, notifId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid, 'notifications', notifId), { dibaca: true });
  } catch (e) {
    console.warn('[Notifikasi] Gagal menandai notifikasi dibaca:', e);
  }
}

/** Tandai semua notifikasi Firestore yang belum dibaca sebagai sudah dibaca. */
export async function tandaiSemuaNotifikasiDibaca(uid: string, notifIds: string[]): Promise<void> {
  if (notifIds.length === 0) return;
  try {
    const batch = writeBatch(db);
    notifIds.forEach((id) => {
      batch.update(doc(db, 'users', uid, 'notifications', id), { dibaca: true });
    });
    await batch.commit();
  } catch (e) {
    console.warn('[Notifikasi] Gagal menandai semua notifikasi dibaca:', e);
  }
}

/**
 * Hapus otomatis notifikasi biasa (bukan penting) di Firestore yang usianya sudah >= 3 hari.
 * Notifikasi penting dari asisten (`penting: true`) tidak pernah dihapus.
 */
export async function hapusNotifikasiKedaluwarsa(uid: string, notifIds: string[]): Promise<void> {
  if (notifIds.length === 0) return;
  try {
    const batch = writeBatch(db);
    notifIds.forEach((id) => {
      batch.delete(doc(db, 'users', uid, 'notifications', id));
    });
    await batch.commit();
  } catch (e) {
    console.warn('[Notifikasi] Gagal menghapus notifikasi kedaluwarsa:', e);
  }
}

// ─── PENGINGAT JADWAL AKAN DATANG (LOCAL SCHEDULED NOTIFICATIONS) ─────────────
// Menjadwalkan pengingat lokal di perangkat praktikan untuk setiap sesi `belum_dibuka`:
//   - H-1 (24 jam sebelum sesi mulai)
//   - 30 menit sebelum sesi mulai
// Disinkronkan ulang secara idempotent setiap daftar sesi berubah (dibuat/diubah/dibuka/dihapus).

// v2: channel Android tidak bisa diubah setelah dibuat, jadi ID diganti agar pengaturan suara baru berlaku.
const CHANNEL_PENGINGAT_ID = 'pengingat-jadwal-v2';
const PREFIX_PENGINGAT_SESI = 'pengingat-sesi:';
const MAKS_PENGINGAT_TERJADWAL = 40; // Batas aman di bawah limit 64 notifikasi terjadwal iOS.
const PENGINGAT_H1_MS = 24 * 60 * 60 * 1000;
const PENGINGAT_30M_MS = 30 * 60 * 1000;
const MARGIN_TRIGGER_MS = 5 * 1000;

type TargetPengingat = {
  identifier: string;
  triggerMs: number;
  judul: string;
  isi: string;
  data: NotifData;
};

let channelPengingatSiap = false;
let antreanPengingat: Promise<void> = Promise.resolve();

function antrekanPengingat(kerja: () => Promise<void>): Promise<void> {
  const jalankan = antreanPengingat.then(kerja, kerja);
  antreanPengingat = jalankan.catch(() => {});
  return jalankan;
}

async function pastikanChannelPengingat(): Promise<void> {
  if (Platform.OS !== 'android' || channelPengingatSiap) return;
  await Notifications.setNotificationChannelAsync(CHANNEL_PENGINGAT_ID, {
    name: 'Pengingat Jadwal Praktikum',
    importance: AndroidImportance.HIGH,
    // Tanpa properti `sound` => memakai suara notifikasi bawaan sistem.
    // (String 'default' dianggap nama file suara kustom oleh expo-notifications.)
    vibrationPattern: [0, 250, 250, 250],
  });
  channelPengingatSiap = true;
}

function bangunTargetPengingat(
  uid: string,
  sessions: Session[],
  sekarangMs: number,
): TargetPengingat[] {
  const kandidat: TargetPengingat[] = [];
  const batasMinimumMs = sekarangMs + MARGIN_TRIGGER_MS;

  for (const sesi of sessions) {
    if (sesi.status !== 'belum_dibuka') continue;
    const mulaiMs = waktuWib(sesi.tanggal, sesi.waktuMulai);
    if (Number.isNaN(mulaiMs) || mulaiMs <= batasMinimumMs) continue;

    const tanggalTeks = formatTanggal(`${sesi.tanggal}T00:00:00`);
    const tambah = (kode: 'h1' | 'm30', triggerMs: number, judul: string, isi: string) => {
      if (triggerMs <= batasMinimumMs) return;
      const kunciPengingat = `${triggerMs}|${sesi.praktikum}|${sesi.ruangan}|${sesi.tanggal}|${sesi.waktuMulai}|${sesi.waktuSelesai}`;
      kandidat.push({
        identifier: `${PREFIX_PENGINGAT_SESI}${uid}:${sesi.id}:${kode}`,
        triggerMs,
        judul,
        isi,
        data: {
          layar: 'detail-sesi',
          id: sesi.id,
          penting: false,
          pengingat: true,
          kunciPengingat,
        },
      });
    };

    tambah(
      'h1',
      mulaiMs - PENGINGAT_H1_MS,
      'Pengingat Praktikum Besok ⏰',
      `${sesi.praktikum} besok (${tanggalTeks}) pukul ${sesi.waktuMulai}–${sesi.waktuSelesai} WIB di ${sesi.ruangan}.`,
    );

    tambah(
      'm30',
      mulaiMs - PENGINGAT_30M_MS,
      'Praktikum Dimulai 30 Menit Lagi 🔔',
      `${sesi.praktikum} mulai pukul ${sesi.waktuMulai} WIB di ${sesi.ruangan}. Bersiap untuk presensi!`,
    );
  }

  return kandidat
    .sort((a, b) => a.triggerMs - b.triggerMs)
    .slice(0, MAKS_PENGINGAT_TERJADWAL);
}

/**
 * Sinkronkan notifikasi pengingat lokal (H-1 dan 30 menit sebelum mulai) dengan daftar sesi praktikan.
 * Aman dipanggil berulang kali: hanya membatalkan/menjadwalkan pengingat yang benar-benar berubah.
 */
export function sinkronkanPengingatSesi(uid: string, sessions: Session[]): Promise<void> {
  return antrekanPengingat(async () => {
    if (Platform.OS === 'web') return;

    try {
      const { status } = await Notifications.getPermissionsAsync();
      if (status !== 'granted') return;

      await pastikanChannelPengingat();

      const targetList = bangunTargetPengingat(uid, sessions, Date.now());
      const targetMap = new Map(targetList.map((t) => [t.identifier, t]));

      const terjadwal = await Notifications.getAllScheduledNotificationsAsync();
      const pengingatLama = new Map<string, string>();

      for (const req of terjadwal) {
        if (!req.identifier.startsWith(PREFIX_PENGINGAT_SESI)) continue;
        const data = (req.content.data ?? {}) as Partial<NotifData>;
        pengingatLama.set(req.identifier, String(data.kunciPengingat ?? ''));
      }

      // Batalkan pengingat lama yang sudah tidak relevan atau jadwalnya berubah.
      for (const [id, kunciLama] of pengingatLama) {
        const target = targetMap.get(id);
        if (!target || target.data.kunciPengingat !== kunciLama) {
          await Notifications.cancelScheduledNotificationAsync(id);
          pengingatLama.delete(id);
        }
      }

      // Jadwalkan pengingat baru atau yang baru saja diubah jadwalnya.
      for (const target of targetList) {
        if (pengingatLama.has(target.identifier)) continue;

        const trigger: Notifications.DateTriggerInput = {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(target.triggerMs),
          ...(Platform.OS === 'android' ? { channelId: CHANNEL_PENGINGAT_ID } : {}),
        };

        await Notifications.scheduleNotificationAsync({
          identifier: target.identifier,
          content: {
            title: target.judul,
            body: target.isi,
            data: target.data,
            sound: true, // suara bawaan sistem
          },
          trigger,
        });
      }
    } catch (e) {
      console.warn('[Notifikasi] Gagal menyinkronkan pengingat jadwal sesi:', e);
    }
  });
}

/**
 * Batalkan semua pengingat jadwal sesi lokal di perangkat (misalnya saat logout atau ganti ke akun asisten).
 */
export function batalkanSemuaPengingatSesi(): Promise<void> {
  return antrekanPengingat(async () => {
    if (Platform.OS === 'web') return;

    try {
      const terjadwal = await Notifications.getAllScheduledNotificationsAsync();
      await Promise.all(
        terjadwal
          .filter((req) => req.identifier.startsWith(PREFIX_PENGINGAT_SESI))
          .map((req) => Notifications.cancelScheduledNotificationAsync(req.identifier)),
      );
    } catch (e) {
      console.warn('[Notifikasi] Gagal membatalkan pengingat jadwal sesi:', e);
    }
  });
}