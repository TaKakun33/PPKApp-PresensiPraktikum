// FILE MILIK ZHAFRAN (feat/push-notif) — SRS-34, 36
// Hook yang dipasang di NotificationProvider (_layout.tsx):
//   - Mendaftarkan push token saat user login (SRS-34).
//   - Meneruskan notifikasi yang masuk ke kotak masuk in-app.
//   - Navigasi ke layar yang sesuai saat notifikasi diketuk (SRS-36).

import { useEffect, useRef } from 'react';
import * as Notifications from 'expo-notifications';

import type { Profile } from '../lib/types';
import {
  daftarkanPushToken,
  navigasiDariNotif,
  type NotifData,
} from '../services/notificationService';

export type IncomingNotifPayload = {
  id: string;
  judul: string;
  isi: string;
  data: NotifData;
  dibaca: boolean;
  penting: boolean;
  dibuatPada: Date;
};

function ekstrakNotif(
  notification: Notifications.Notification,
  dibaca: boolean,
): IncomingNotifPayload {
  const content = notification.request.content;
  const data = (content.data ?? {}) as NotifData;
  return {
    id: notification.request.identifier || `local-${Date.now()}`,
    judul: content.title || 'Notifikasi',
    isi: content.body || '',
    data,
    dibaca,
    penting: Boolean(data.penting),
    dibuatPada: notification.date ? new Date(notification.date) : new Date(),
  };
}

/**
 * Efek berjalan ulang setiap kali profile.id atau profile.role berubah (login/logout).
 *
 * @param profile      - Profil pengguna yang sedang login, atau null jika belum login.
 * @param onNotifMasuk - Callback opsional untuk menyimpan notifikasi masuk ke kotak masuk.
 */
export function useNotifikasi(
  profile: Profile | null,
  onNotifMasuk?: (payload: IncomingNotifPayload) => void,
  onIzinSelesai?: () => void,
): void {
  // Ref untuk cleanup listener agar tidak memory leak.
  const listenerForegroundRef = useRef<Notifications.EventSubscription | null>(null);
  const listenerResponseRef = useRef<Notifications.EventSubscription | null>(null);
  const onNotifMasukRef = useRef(onNotifMasuk);
  const onIzinSelesaiRef = useRef(onIzinSelesai);

  useEffect(() => {
    onNotifMasukRef.current = onNotifMasuk;
  }, [onNotifMasuk]);

  useEffect(() => {
    onIzinSelesaiRef.current = onIzinSelesai;
  }, [onIzinSelesai]);

  useEffect(() => {
    // Tidak ada user yang login: tidak perlu mendaftar atau memasang listener.
    if (!profile) {
      listenerForegroundRef.current?.remove();
      listenerResponseRef.current?.remove();
      return;
    }

    let aktif = true;

    // SRS-34: Daftarkan token saat user login, lalu kabari provider setelah cek izin selesai
    // agar sinkronisasi pengingat jadwal lokal tidak terlewat pada login pertama.
    // Aslab belum menerima notifikasi push dan firestore.rules (pushTokens) hanya mengizinkan Asisten/Praktikan
    // menulis token; mendaftarkan token Aslab selalu berujung permission-denied. Lewati untuk Aslab.
    if (profile.role === 'aslab') {
      onIzinSelesaiRef.current?.();
    } else {
      void daftarkanPushToken(profile.id, profile.email).finally(() => {
        if (aktif) onIzinSelesaiRef.current?.();
      });
    }

    // SRS-36: Tangani notifikasi yang masuk saat app di foreground.
    // setNotificationHandler di notificationService.ts sudah mengurus tampilannya.
    listenerForegroundRef.current = Notifications.addNotificationReceivedListener(
      (notification: Notifications.Notification) => {
        console.log('[useNotifikasi] Notifikasi diterima (foreground):', notification.request.identifier);
        onNotifMasukRef.current?.(ekstrakNotif(notification, false));
      },
    );

    // SRS-36: Tangani ketukan notifikasi → navigasi ke layar yang sesuai.
    listenerResponseRef.current = Notifications.addNotificationResponseReceivedListener(
      (response: Notifications.NotificationResponse) => {
        const payload = ekstrakNotif(response.notification, true);
        onNotifMasukRef.current?.(payload);
        navigasiDariNotif(payload.data, profile.role);
      },
    );

    return () => {
      aktif = false;
      // Cleanup saat logout atau profile berubah.
      listenerForegroundRef.current?.remove();
      listenerResponseRef.current?.remove();
    };
    // Re-run hanya jika user ganti (id/email) atau role berubah.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id, profile?.email, profile?.role]);
}
