# PPKApp — Midtrans Payment Gateway Backend (Next.js / Vercel)

Backend terpercaya untuk menangani pembuatan transaksi **Midtrans Sandbox**, verifikasi **callback/webhook**, sinkronisasi status pembayaran, serta pengiriman **notifikasi tagihan & pembayaran** pada aplikasi **PPKApp Presensi Praktikum** (**SRS-45 & SRS-46**).

## Fitur & Keamanan
- **Server-side secret:** `MIDTRANS_SERVER_KEY` dan `FIREBASE_SERVICE_ACCOUNT_JSON` hanya berada di environment variable server (Vercel / `.env.local`), tidak pernah masuk bundle React Native atau Git.
- **Nominal dari database:** `/api/payments/create` selalu mengambil `amount` dari koleksi Firestore `lateFees/{invoiceId}` (bukan dari payload client) dan memverifikasi kepemilikan `userId === req.auth.uid`.
- **Verifikasi berlapis webhook:** `/api/payments/webhook` memverifikasi `signature_key` SHA-512 (`timingSafeEqual`) sekaligus mengonfirmasi ulang status ke **Midtrans Status API** sebelum memperbarui Firestore secara idempoten.
- **Kontrak data dengan modul denda:**
  - Tagihan dibaca dari `lateFees/{sessionId}_{userId}` (`unpaid` -> `pending` -> `paid`).
  - Setiap percobaan pembayaran dicatat di `payments/{orderId}` dengan status `pending` | `success` | `failed`.
  - Dokumen `attendances` **tidak pernah diubah** oleh proses pembayaran.

## Menjalankan Lokal
```bash
cd backend
npm install
cp .env.example .env.local
# Isi MIDTRANS_SERVER_KEY dan FIREBASE_SERVICE_ACCOUNT_JSON di .env.local
npm run dev
```

## Deploy Gratis ke Vercel
1. Buka https://vercel.com/new lalu import repository GitHub ini.
2. Pada **Root Directory**, klik **Edit** lalu pilih folder **`backend`**.
3. Tambahkan **Environment Variables**:
   - `MIDTRANS_SERVER_KEY` = `SB-Mid-server-...` (dari Midtrans Sandbox -> Settings -> Access Keys)
   - `MIDTRANS_IS_PRODUCTION` = `false`
   - `FIREBASE_SERVICE_ACCOUNT_JSON` = JSON Service Account Firebase project (1 baris JSON atau Base64)
   - `APP_FINISH_REDIRECT_URL` = `ppkapppresensipraktikum://pembayaran-selesai`
   - `CRON_SECRET` = string acak panjang (`openssl rand -hex 32`). **Wajib** agar penutupan sesi otomatis berjalan.
4. Klik **Deploy**.
5. Salin URL produksi Vercel (mis. `https://ppkapp-payment.vercel.app`), lalu:
   - Di **Midtrans Sandbox -> Settings -> Configuration -> Payment Notification URL**, isi:
     `https://ppkapp-payment.vercel.app/api/payments/webhook`
   - Di `.env` root aplikasi Expo, isi:
     `EXPO_PUBLIC_PAYMENT_API_URL=https://ppkapp-payment.vercel.app`

## Penutupan Sesi Otomatis (Cron)

Endpoint `GET|POST /api/cron/close-sessions` menutup sesi berstatus `dibuka` yang jam selesainya sudah lewat
(maks. 15 sesi per panggilan; sisanya diambil panggilan berikutnya) sekaligus merekonsiliasi denda terlambat/alpha.

- **Autentikasi:** header `Authorization: Bearer <CRON_SECRET>`. Vercel Cron mengirimnya otomatis bila variabel
  `CRON_SECRET` diisi di Project Settings. Tanpa `CRON_SECRET`, endpoint menjawab 503; secret salah menjawab 401.
- **Jadwal:** didefinisikan di `backend/vercel.json`. Bawaan repo: `0 17 * * *` (UTC) = **00:00 WIB** setiap hari,
  aman untuk paket Vercel Hobby yang hanya mengizinkan cron maksimal sekali sehari. Ini berfungsi sebagai jaring
  pengaman; penutupan normal tetap lewat `/api/sessions/close` oleh Asprak.
- **Lebih sering (disarankan, mis. tiap 10 menit):** pakai paket Vercel Pro dan ubah `schedule` menjadi `*/10 * * * *`,
  atau panggil endpoint dari layanan cron eksternal (mis. cron-job.org, GitHub Actions) dengan header Bearer di atas.
- **Uji manual:**
  ```bash
  curl -H "Authorization: Bearer $CRON_SECRET" https://<domain-vercel>/api/cron/close-sessions
  ```
  Respons berisi `checkedOpen`, `expired`, `closed`, `failed`, dan `remaining`.
- Cron hanya berjalan pada deployment **production**. Pastikan Root Directory proyek Vercel adalah `backend`
  supaya `vercel.json` terbaca.

## Kelola Pengguna (Aslab)

Hanya role `aslab`; target hanya akun `asisten` / `praktikan`.

- `GET    /api/users` — daftar Asprak & praktikan.
- `POST   /api/users/suspend` `{ uid, suspended }` — tangguhkan / aktifkan (Auth `disabled` + `users.suspended`).
- `DELETE /api/users` `{ uid }` — hapus permanen: akun Firebase Auth, profil, `nimIndex`, keanggotaan kelas,
  `enrollments`, `pushTokens`, notifikasi. Riwayat presensi/izin/denda tetap disimpan sebagai arsip.
