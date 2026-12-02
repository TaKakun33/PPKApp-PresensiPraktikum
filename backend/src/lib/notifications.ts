import { FieldValue } from 'firebase-admin/firestore';

import { getAdminDb } from './firebaseAdmin';

export type PaymentNotifData = {
  layar: 'tagihan' | 'riwayat-pembayaran';
  id: string;
  orderId?: string;
  penting?: boolean;
};

export function formatRupiahServer(nominal: number): string {
  const bulat = Math.round(Number(nominal) || 0);
  return `Rp ${bulat.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

/**
 * Simpan notifikasi ke kotak masuk Firestore (`users/{uid}/notifications`) dengan `penting: true`
 * (agar tidak terhapus retensi 3 hari) sekaligus kirim Expo Push Notification ke perangkat pemilik.
 */
export async function sendServerNotification(params: {
  userId: string;
  judul: string;
  isi: string;
  data: PaymentNotifData;
}): Promise<void> {
  const { userId, judul, isi, data } = params;
  if (!userId) return;

  const db = getAdminDb();
  const payloadData: PaymentNotifData = { ...data, penting: true };

  await db.collection('users').doc(userId).collection('notifications').add({
    judul,
    isi,
    data: payloadData,
    dibaca: false,
    penting: true,
    dibuatPada: FieldValue.serverTimestamp(),
  });

  const tokenSnap = await db.collection('pushTokens').doc(userId).get();
  const pushToken = (tokenSnap.data() as { token?: string } | undefined)?.token?.trim();
  if (!pushToken) return;

  try {
    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        to: pushToken,
        title: judul,
        body: isi,
        data: payloadData,
        sound: 'default',
      }),
    });

    if (!res.ok) {
      console.error('[NotifServer] Expo Push error:', res.status, await res.text().catch(() => ''));
    }
  } catch (err) {
    console.error('[NotifServer] Gagal mengirim push notification:', err);
  }
}
