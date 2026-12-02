# SRS-45 & SRS-46 — Integrasi Midtrans Sandbox (Next.js Vercel), Notifikasi, & Riwayat Pembayaran (Zafran)

Branch: `feat/midtrans-payment`

Dokumen ini menjelaskan arsitektur, langkah integrasi **Midtrans Sandbox + Vercel (Next.js)**, serta potongan aturan Firestore yang perlu ditempel PM pada `firestore.rules` dan `firestore.indexes.json`.

---

## 1. Arsitektur Client–Server–Payment Gateway

```mermaid
sequenceDiagram
    participant App as Aplikasi Expo (Praktikan)
    participant API as Backend Next.js (Vercel)
    participant FS as Cloud Firestore
    participant MT as Midtrans Sandbox

    App->>API: POST /api/payments/create (invoiceId + Bearer ID Token)
    API->>FS: Baca lateFees/{invoiceId} (cek pemilik & nominal DB)
    API->>MT: POST /snap/v1/transactions (Server Key di Vercel)
    MT-->>API: token + redirect_url
    API->>FS: Tulis payments/{orderId} (pending) & lateFees.status = pending
    API-->>App: orderId + redirectUrl
    App->>MT: Buka halaman pembayaran Snap (expo-web-browser)
    MT->>API: POST /api/payments/webhook (HTTP Notification)
    API->>API: Verifikasi SHA-512 signature_key (timingSafeEqual)
    API->>MT: GET /v2/{orderId}/status (verifikasi ulang ke Status API)
    API->>FS: Transaksi idempoten: update payments & lateFees (paid/unpaid)
    API->>App: Simpan inbox (penting: true) + kirim Expo Push Notification
    FS-->>App: onSnapshot real-time memperbarui layar Tagihan & Riwayat
```

### Kesesuaian Kontrak dengan Kode Damar (`lateFees`)
- **Koleksi tagihan:** menggunakan `lateFees/{sessionId}_{userId}` milik Damar (`src/services/lateFeeService.ts`) tanpa mengubah field yang sudah dipakai Dashboard Aslab (`AslabDashboardScreen`) maupun Rekap Asprak (`RecapScreen`).
- **Koleksi transaksi & riwayat:** menggunakan `payments/{orderId}` milik Zhafran dengan status standar brief Pertemuan 9: `pending` | `success` | `failed`.
- **Sinkronisasi status lunas:** saat webhook Midtrans terverifikasi `settlement` / `capture(accept)`, backend meng-update `payments.status = 'success'` **dan** `lateFees.status = 'paid'` + `paidAt`, sehingga Dashboard Aslab & Rekap Asprak otomatis membaca tagihan sebagai **Lunas**.
- **Integritas presensi:** proses pembayaran **tidak pernah mengubah** dokumen pada koleksi `attendances`.

---

## 2. Langkah Integrasi Midtrans Sandbox & Deploy Backend di Vercel

### Langkah 1 — Ambil Kunci Midtrans Sandbox
1. Login ke https://dashboard.midtrans.com (pastikan mode kiri atas di **Sandbox**, bukan Production).
2. Buka **Settings -> Access Keys**.
3. Salin **Server Key** (`SB-Mid-server-...`).
   > **PENTING:** Jangan pernah menaruh `SB-Mid-server-...` di file `.env` aplikasi Expo atau meng-commit ke Git!

### Langkah 2 — Siapkan Kredensial Firebase Admin (Koordinasi dengan PM)
1. Buka **Firebase Console -> Project Settings -> Service accounts**.
2. Klik **Generate new private key** untuk mengunduh file JSON Service Account (simpan di luar repo Git).
3. Ubah isi JSON tersebut menjadi **1 baris teks JSON** (atau encode ke Base64) untuk ditempel ke Vercel.

### Langkah 3 — Deploy Folder `backend` ke Vercel (Gratis)
1. Buka https://vercel.com/new lalu import repository GitHub **`PPKApp-PresensiPraktikum`**.
2. Pada bagian **Root Directory**, klik **Edit** dan pilih folder **`backend`** (Framework otomatis terdeteksi **Next.js**).
3. Buka bagian **Environment Variables**, tambahkan 4 variabel berikut:
   - `MIDTRANS_SERVER_KEY` = `SB-Mid-server-xxxxxxxxxxxxxxxx`
   - `MIDTRANS_IS_PRODUCTION` = `false`
   - `FIREBASE_SERVICE_ACCOUNT_JSON` = `{"type":"service_account",...}` *(isi JSON Service Account 1 baris)*
   - `APP_FINISH_REDIRECT_URL` = `ppkapppresensipraktikum://pembayaran-selesai`
4. Klik **Deploy** dan tunggu hingga selesai (~1 menit).
5. Uji di browser: buka `https://<nama-project>.vercel.app/api/health` -> pastikan mengembalikan:
   `{ "ok": true, "hasMidtransKey": true, "hasFirebaseCredentials": true }`.

### Langkah 4 — Pasang Webhook URL di Dashboard Midtrans Sandbox
1. Di **Midtrans Sandbox Dashboard**, buka **Settings -> Configuration**.
2. Isi kolom **Payment Notification URL** dengan:
   ```text
   https://<nama-project>.vercel.app/api/payments/webhook
   ```
3. Klik **Update** / **Save**, lalu tekan **Send test notification** -> pastikan respons `200 OK`.

### Langkah 5 — Hubungkan Aplikasi React Native / Expo ke Backend Vercel
1. Pada file `.env` di root repo aplikasi Expo, tambahkan URL publik Vercel (tanpa `/` di akhir):
   ```env
   EXPO_PUBLIC_PAYMENT_API_URL=https://<nama-project>.vercel.app
   ```
2. Jalankan ulang Metro dengan clear cache agar variabel `EXPO_PUBLIC_*` terbaca:
   ```bash
   npx expo start --dev-client -c
   ```

---

## 3. Catatan untuk PM — Penambahan `firestore.rules` & `firestore.indexes.json`

Sesuai pembagian kepemilikan file (§12), `firestore.rules` dikelola terpusat oleh PM. Tambahkan blok aturan berikut sebelum blok `match /{document=**}` di `firestore.rules`:

```javascript
    // --- lateFees (SRS-44 & SRS-45: Tagihan Denda Keterlambatan) ---
    // Baca : praktikan pemilik tagihan, asisten pengampu sesi, atau Aslab (Dashboard Aslab).
    // Tulis: status pembayaran final HANYA boleh diubah oleh backend (Admin SDK melewati rules).
    match /lateFees/{invoiceId} {
      allow get: if signedIn() && (
        (isPraktikan() && invoiceId.matches('^.+_' + request.auth.uid + '$'))
        || isAslab()
        || (exists(/databases/$(database)/documents/lateFees/$(invoiceId))
            && isPengampuSesi(resource.data.sessionId))
      );

      allow list: if signedIn() && (
        (isPraktikan() && resource.data.userId == request.auth.uid)
        || isAslab()
        || isPengampuSesi(resource.data.sessionId)
      );

      // Jika pembuatan awal lateFees masih dijalankan dari client (lateFeeService Damar),
      // izinkan create terbatas pada status 'unpaid'; update/delete tetap wajib false (hanya backend).
      allow create: if (isPraktikan() || isAsisten())
        && request.resource.data.status == 'unpaid'
        && request.resource.data.paymentOrderId == null
        && request.resource.data.paidAt == null
        && invoiceId == (request.resource.data.sessionId + '_' + request.resource.data.userId);

      allow update, delete: if false;
    }

    // --- payments (SRS-45 & SRS-46: Transaksi Midtrans & Riwayat Pembayaran) ---
    // Dibuat & diperbarui 100% oleh backend Next.js (Firebase Admin SDK).
    match /payments/{orderId} {
      allow read: if signedIn() && (
        (isPraktikan() && resource.data.userId == request.auth.uid)
        || isAslab()
      );
      allow write: if false;
    }
```

Opsional indeks komposit di `firestore.indexes.json` (untuk query masa depan bila memakai `orderBy` di server):
```json
{
  "collectionGroup": "lateFees",
  "queryScope": "COLLECTION",
  "fields": [
    { "fieldPath": "userId", "order": "ASCENDING" },
    { "fieldPath": "createdAt", "order": "DESCENDING" }
  ]
},
{
  "collectionGroup": "payments",
  "queryScope": "COLLECTION",
  "fields": [
    { "fieldPath": "userId", "order": "ASCENDING" },
    { "fieldPath": "createdAt", "order": "DESCENDING" }
  ]
}
```

---

## 4. Cara Menjalankan Pengujian

- **Unit test logika Midtrans, signature SHA-512, pemetaan status, & format pembayaran:**
  ```bash
  node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --disable-warning=ExperimentalWarning --test tests/payment.test.mjs
  ```
- **Cek tipe & lint aplikasi Expo:**
  ```bash
  npx tsc --noEmit
  npx eslint --no-cache .
  ```
- **Skenario uji Midtrans Sandbox:**
  1. **Sukses (VA / QRIS):** pilih BCA VA / QRIS di halaman Snap, salin nomor VA / kode QR, lalu bayar melalui https://simulator.sandbox.midtrans.com -> status berubah `Pending` -> `Success`, `lateFees.status` menjadi `paid`, notifikasi masuk ke perangkat & kotak masuk.
  2. **Pending:** pilih metode VA lalu tutup browser tanpa membayar -> status `Pending`, tombol **Lanjutkan Pembayaran** & **Cek Status Pembayaran** tampil.
  3. **Gagal / Expire:** batalkan transaksi dari Midtrans Dashboard -> status `payments` menjadi `Failed`, `lateFees` kembali dapat dibayar lewat tombol **Bayar Ulang**, notifikasi gagal masuk.
  4. **Keamanan:** kirim signature palsu ke `/api/payments/webhook` -> ditolak `403`; kirim `invoiceId` milik user lain ke `/api/payments/create` -> ditolak `403`; cek `attendances` setelah bayar -> status hadir tetap tidak berubah.
