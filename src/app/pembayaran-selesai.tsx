// FILE MILIK ZHAFRAN (feat/midtrans-payment) — SRS-45.
// Target deep link callback Midtrans Snap (`ppkapppresensipraktikum://pembayaran-selesai`).
// Status akhir tetap diverifikasi server melalui webhook / Status API, bukan ditentukan dari redirect ini.
import { Redirect } from 'expo-router';

export default function PembayaranSelesaiRoute() {
  return <Redirect href={'/pembayaran' as never} />;
}
