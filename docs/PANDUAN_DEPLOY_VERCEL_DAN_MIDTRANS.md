# Panduan Deploy Vercel + Integrasi Midtrans Sandbox (SRS-45/46)

Branch: `feat/midtrans-payment`
Backend: `backend/` (Next.js 15, Firebase Admin SDK)
Status dokumen: 2 Desember 2026

Dokumen ini adalah runbook operasional untuk men-deploy backend pembayaran ke Vercel dan menghubungkannya dengan Midtrans Sandbox. Dokumen teknis implementasi tetap ada di `docs/SRS-45-46_MIDTRANS_DAN_VERCEL.md`.

---

## 0. Perlu merge ke `main` dulu?

**Tidak wajib untuk sekadar deploy/uji.** Vercel bisa men-deploy branch mana pun. Namun ada tiga hal yang harus diperhatikan:

1. Untuk **webhook Midtrans**, gunakan URL HTTPS yang stabil. Jangan memakai URL deployment preview yang berubah setiap commit. URL yang berubah akan membuat callback Midtrans menuju deployment lama.
2. `main` saat ini **belum memiliki folder `backend/`**. Jadi kalau langsung deploy dari `main` dengan Root Directory `backend`, build akan gagal. Deploy harus dari branch `feat/midtrans-payment`, atau merge branch ini ke `main` terlebih dahulu.
3. Untuk **demo/final**, alur yang paling rapi adalah review -> merge ke `main` -> deploy production dari `main`.

Rekomendasi:

| Tujuan | Yang dilakukan |
|---|---|
| Uji Midtrans sekarang, belum mau merge | Push branch, deploy branch `feat/midtrans-payment` sebagai Production sementara, lalu setelah selesai ubah Production Branch kembali ke `main`. |
| Demo final / submission | Review PR, merge ke `main`, deploy ulang production dari `main`. |
| Hanya cek build | Deploy branch sebagai Preview. Tetapi jangan memakai URL preview untuk webhook Midtrans. |

---

## 1. Arsitektur yang dipakai

```text
Aplikasi Expo (Praktikan)
        |
        | POST /api/payments/create + Firebase ID Token
        v
Backend Next.js di Vercel
        |
        | baca nominal dari Firestore lateFees/{invoiceId}
        v
Midtrans Snap Sandbox
        |
        | praktikan membayar di browser
        v
Midtrans webhook -> POST /api/payments/webhook
        |
        | verifikasi signature + cek Status API Midtrans
        v
Firestore payments/{orderId} + lateFees/{invoiceId}
        |
        | onSnapshot real-time
        v
Layar Tagihan / Riwayat Pembayaran
```

Prinsip keamanan:

- `MIDTRANS_SERVER_KEY` dan `FIREBASE_SERVICE_ACCOUNT_JSON` **hanya** ada di environment backend/Vercel.
- Aplikasi Expo hanya menerima Snap token/redirect URL.
- Nominal pembayaran selalu dibaca dari Firestore, bukan dari payload client.
- Status final hanya ditulis backend setelah signature webhook valid dan Status API Midtrans dicek ulang.
- Pembayaran tidak pernah mengubah dokumen `attendances`.

---

## 2. Prasyarat

Siapkan:

- [ ] Akses ke repository GitHub `TaKakun33/PPKApp-PresensiPraktikum`.
- [ ] Akun Vercel yang terhubung ke GitHub.
- [ ] Akun Midtrans dan project dalam mode **Sandbox**.
- [ ] Firebase Console untuk project `praktikumppk-app`.
- [ ] Node.js dan npm di komputer untuk uji lokal.
- [ ] Branch `feat/midtrans-payment` sudah berisi folder `backend/`.

Yang **tidak boleh** dimasukkan ke Git:

- `MIDTRANS_SERVER_KEY`
- file JSON Firebase service account
- file `.env` / `.env.local` asli
- password akun praktikan

---

## 3. Push branch ke GitHub

Branch `feat/midtrans-payment` harus ada di remote sebelum diimpor Vercel.

```powershell
git status
git push -u origin feat/midtrans-payment
```

Cek:

```powershell
git branch -vv
```

Pastikan branch memiliki upstream `origin/feat/midtrans-payment`.

> Jika branch belum di-push, Vercel tidak akan menemukan kode backend saat memilih branch tersebut.

---

## 4. Siapkan Midtrans Sandbox

1. Login ke <https://dashboard.midtrans.com>.
2. Pastikan switch di kiri atas berada pada **Sandbox**, bukan Production.
3. Buka **Settings -> Access Keys**.
4. Salin **Server Key** yang berawalan `SB-Mid-server-...`.
5. Jangan menaruh key tersebut di `.env` aplikasi Expo, chat, screenshot, atau commit Git.
6. Webhook URL akan diisi setelah backend Vercel mendapatkan domain stabil.

Yang perlu dicatat:

| Item | Nilai |
|---|---|
| Environment | Sandbox |
| Server Key | `SB-Mid-server-...` (simpan di password manager/Vercel) |
| Client Key | Tidak diperlukan untuk alur backend ini |
| Payment Notification URL | Diisi pada Langkah 8 |

---

## 5. Siapkan kredensial Firebase Admin

1. Buka **Firebase Console -> Project Settings -> Service accounts**.
2. Klik **Generate new private key**.
3. Simpan file JSON di luar folder repository.
4. Untuk Vercel, ubah isi JSON menjadi **satu baris** atau encode Base64. Kode backend menerima keduanya.
5. Jangan commit file JSON tersebut. File service account lokal di root repo sudah di-ignore oleh `.gitignore`.

Nilai yang akan dipakai di Vercel:

```text
FIREBASE_SERVICE_ACCOUNT_JSON={"type":"service_account","project_id":"...","private_key":"-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n","client_email":"..."}
```

Alternatif jika tidak memakai JSON satu baris:

```text
FIREBASE_PROJECT_ID=praktikumppk-app
FIREBASE_CLIENT_EMAIL=firebase-adminsdk-xxx@praktikumppk-app.iam.gserviceaccount.com
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
```

Gunakan salah satu cara saja.

---

## 6. Deploy backend ke Vercel

### Opsi A — Deploy branch sekarang (disarankan untuk uji)

1. Buka <https://vercel.com/new>.
2. Import repository GitHub `PPKApp-PresensiPraktikum`.
3. Pada **Root Directory**, klik **Edit**, lalu pilih folder **`backend`**.
   - Framework harus terdeteksi **Next.js**.
   - Tidak perlu membuat `vercel.json`.
4. Buka **Environment Variables**, lalu tambahkan:

| Name | Value | Environment |
|---|---|---|
| `MIDTRANS_SERVER_KEY` | `SB-Mid-server-...` | Production, Preview |
| `MIDTRANS_IS_PRODUCTION` | `false` | Production, Preview |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | JSON service account satu baris/Base64 | Production, Preview |
| `APP_FINISH_REDIRECT_URL` | `ppkapppresensipraktikum://pembayaran-selesai` | Production, Preview |

5. Klik **Deploy**.
6. Setelah selesai, buka **Settings -> Git -> Production Branch**.
7. Untuk sementara isi dengan `feat/midtrans-payment` agar domain production memakai kode branch ini.
8. Setelah review selesai dan branch di-merge ke `main`, ubah kembali Production Branch ke `main` dan deploy ulang.

> Jangan memakai URL preview yang berubah-ubah untuk Payment Notification URL Midtrans.

### Opsi B — Merge ke `main` lalu deploy final

1. Buat PR dari `feat/midtrans-payment` ke `main`.
2. Pastikan quality gate lulus.
3. Merge PR.
4. Di Vercel, pastikan **Production Branch = `main`**.
5. Deploy ulang production.

### Opsi C — CLI Vercel (opsional)

Jika Vercel CLI sudah terpasang dan login:

```powershell
npm install -g vercel
vercel login

cd backend
vercel link
vercel --prod
```

Environment variable tetap harus diisi melalui dashboard Vercel atau `vercel env add`. Cara dashboard lebih mudah untuk tim.

### Opsi D - Repository milik kolaborator/organisasi

Kalau repository bukan milik akun GitHub-mu, kamu tetap bisa deploy. Pilih salah satu:

| Cara | Cocok untuk | Keterangan |
|---|---|---|
| Owner mengundangmu ke Vercel Team/Project | Kerja tim, auto-deploy dari GitHub | Paling rapi. Owner tetap pemilik project dan secret. |
| Fork repository ke akunmu | Demo cepat, ingin auto-deploy dari repo sendiri | Kode harus di-sync ulang kalau repo asli berubah. |
| Deploy lewat Vercel CLI dari folder lokal | Sekali deploy/demo, tanpa perlu akses owner | Tidak otomatis terhubung ke GitHub; deploy ulang manual. |
| GitHub Actions + Vercel Token | CI/CD tim | Perlu owner repository menambahkan secret dan workflow. |

#### Cara 1 - Minta owner memberi akses Vercel

1. Minta owner repository meng-install **Vercel GitHub App** dan memberikan akses ke repository tersebut.
2. Minta owner menambahkanmu sebagai member Vercel Team, atau membuat project lalu mengundangmu.
3. Setelah punya akses, buka project Vercel dan deploy dari branch yang disepakati.

Kalau repository tidak muncul di daftar **Import Git Repository**, biasanya Vercel GitHub App belum diberi akses ke repository itu. Hanya owner/admin repository atau owner organisasi yang bisa memperbaikinya.

#### Cara 2 - Fork repository

1. Buka repository di GitHub, klik **Fork**.
2. Clone fork-mu, lalu push branch `feat/midtrans-payment` ke fork tersebut.
3. Import fork di Vercel dengan **Root Directory = `backend`**.
4. Isi environment variable yang sama seperti Langkah 6.
5. Catat domain Vercel hasil deploy untuk webhook Midtrans.

Kekurangan: perubahan dari repository asli tidak masuk otomatis. Untuk demo sekali jalan biasanya cukup.

#### Cara 3 - Deploy lewat Vercel CLI dari komputer sendiri

Cara ini tidak memerlukan repository GitHub milikmu. Vercel akan meng-upload isi folder `backend` dari komputer ke project Vercel milikmu.

```powershell
# Dari root repository, pastikan branch yang benar sudah aktif
git branch --show-current

# Login ke Vercel (sekali saja)
npx vercel login
npx vercel whoami

# Masuk ke folder backend, BUKAN root Expo
cd backend

# Deploy pertama kali; ikuti prompt untuk membuat project
npx vercel

# Deploy ke production
npx vercel --prod
```

Penting:

- Jalankan perintah dari folder `backend`, supaya Vercel mendeteksi Next.js, bukan aplikasi Expo.
- `npx vercel` pertama kali akan membuat project baru di akun/team Vercel-mu.
- Environment variable **tidak** otomatis diambil dari `backend/.env.local`. Isi lewat dashboard Vercel atau `npx vercel env add`.
- Setelah environment variable diisi, jalankan `npx vercel --prod` lagi.
- Deploy CLI bersifat manual. Setiap ada perubahan kode, jalankan `npx vercel --prod` lagi.
- Jangan gunakan URL preview yang berubah-ubah untuk webhook Midtrans. Gunakan domain production project tersebut.

Kalau ingin auto-deploy dari GitHub setelahnya, minta owner menghubungkan repository ke project Vercel atau gunakan fork.

---

## 7. Verifikasi deployment

Buka:

```text
https://<domain-vercel>/api/health
```

Contoh PowerShell:

```powershell
Invoke-RestMethod https://<domain-vercel>/api/health | ConvertTo-Json
```

Respons yang diharapkan:

```json
{
  "ok": true,
  "service": "ppkapp-midtrans-backend",
  "environment": "sandbox",
  "hasMidtransKey": true,
  "hasFirebaseCredentials": true
}
```

Jika `hasMidtransKey` atau `hasFirebaseCredentials` bernilai `false`:

1. Periksa nama environment variable (harus sama persis).
2. Pastikan variabel dipasang untuk environment yang sedang dipakai (Production/Preview).
3. Redeploy. Perubahan environment tidak langsung masuk ke deployment lama.

Health check hanya memeriksa keberadaan konfigurasi, bukan membuktikan koneksi tulis ke Firestore atau transaksi Midtrans.

---

## 8. Pasang webhook Midtrans

1. Buka Midtrans Sandbox Dashboard.
2. Masuk ke **Settings -> Configuration**.
3. Isi **Payment Notification URL**:

```text
https://<domain-vercel>/api/payments/webhook
```

4. Simpan.
5. Klik **Send test notification**.
6. Respons `200 OK` berarti endpoint dapat dijangkau. Jika order tidak ditemukan, endpoint memang mengembalikan `200` dengan `ignored: true`; itu normal untuk test notification.
7. Jika muncul `403`, periksa kecocokan `MIDTRANS_SERVER_KEY` di Vercel dengan key Sandbox yang dipakai.

Endpoint webhook juga bisa dicek lewat browser dengan GET:

```text
https://<domain-vercel>/api/payments/webhook
```

GET hanya mengembalikan informasi bahwa endpoint aktif; notifikasi Midtrans memakai POST.

---

## 9. Hubungkan aplikasi Expo ke backend

Di `.env` root aplikasi (bukan `backend/.env`):

```env
EXPO_PUBLIC_PAYMENT_API_URL=https://<domain-vercel>
```

Aturan:

- Tanpa garis miring `/` di akhir.
- Jangan menaruh `MIDTRANS_SERVER_KEY` di file ini.
- Restart Metro dengan clear cache:

```powershell
npx expo start --dev-client -c
```

Untuk build EAS, `.env` root tidak ikut ter-upload karena di-ignore Git. Tambahkan `EXPO_PUBLIC_PAYMENT_API_URL` melalui **EAS environment variables** atau konfigurasi `env` di `eas.json`.

Untuk uji lokal backend:

```powershell
cd backend
Copy-Item .env.example .env.local
# isi .env.local dengan kredensial asli
npm install
npm run dev
```

Backend lokal berjalan di `http://localhost:3001`. Webhook Midtrans tidak bisa memanggil `localhost`; gunakan tunnel publik atau uji webhook langsung ke deployment Vercel.

---

## 10. Firestore Rules dan Indexes (wajib, milik PM)

Backend memakai Admin SDK sehingga bisa menulis walaupun rules belum diubah. Tetapi aplikasi client **tidak bisa membaca** `lateFees` dan `payments` sebelum rules ditambahkan. Akibatnya layar Tagihan/Riwayat akan gagal atau kosong.

Tambahkan blok berikut di `firestore.rules`, sebelum blok default `match /{document=**}`:

```javascript
    // --- lateFees (SRS-44 & SRS-45: Tagihan Denda Keterlambatan) ---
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

      allow create: if (isPraktikan() || isAsisten())
        && request.resource.data.status == 'unpaid'
        && request.resource.data.paymentOrderId == null
        && request.resource.data.paidAt == null
        && invoiceId == (request.resource.data.sessionId + '_' + request.resource.data.userId);

      allow update, delete: if false;
    }

    // --- payments (SRS-45 & SRS-46: Transaksi Midtrans & Riwayat) ---
    match /payments/{orderId} {
      allow read: if signedIn() && (
        (isPraktikan() && resource.data.userId == request.auth.uid)
        || isAslab()
      );
      allow write: if false;
    }
```

Catatan:

- `lateFees` sengaja hanya boleh dibuat client dengan status `unpaid`; perubahan status final dilakukan backend.
- `payments` hanya boleh dibaca pemilik atau Aslab; semua penulisan lewat backend.
- Jika nanti `lateFeeService` membaca `settings/lateFee`, PM juga perlu menambahkan aturan baca untuk dokumen tersebut. Saat ini service memakai nilai default jika dokumen tidak dapat dibaca.
- Setelah rules diubah, deploy:

```powershell
firebase deploy --only firestore:rules
```

Index komposit belum wajib untuk query saat ini karena client hanya memakai `where('userId', '==', uid)`. Jika nanti memakai `orderBy`, tambahkan index `userId + createdAt` untuk `lateFees` dan `payments`.

Uji rules dengan emulator:

```powershell
npm run test:rules
```

Firebase Emulator membutuhkan **JDK 21 atau lebih baru**. Jika masih memakai Java 8, test akan berhenti sebelum menjalankan aturan.

---

## 11. Uji end-to-end Midtrans Sandbox

### Skenario utama

1. Login sebagai praktikan yang memiliki tagihan `lateFees` berstatus `unpaid`.
2. Buka **Tagihan Denda**.
3. Tekan **Bayar**.
4. Pastikan backend membuat `payments/{orderId}` berstatus `pending` dan `lateFees.status` menjadi `pending`.
5. Di halaman Snap, pilih metode pembayaran Sandbox (misalnya BCA VA/QRIS).
6. Selesaikan pembayaran melalui simulator <https://simulator.sandbox.midtrans.com>.
7. Setelah webhook masuk:
   - `payments.status` menjadi `success`
   - `lateFees.status` menjadi `paid`
   - `paidAt` terisi
   - notifikasi pembayaran berhasil masuk
   - riwayat pembayaran menampilkan transaksi
8. Pastikan dokumen `attendances` tidak berubah.

### Skenario negatif

| Skenario | Hasil yang diharapkan |
|---|---|
| Praktikan membayar invoice milik user lain | `403` dari `/api/payments/create` |
| Signature webhook dipalsukan | `403` dari `/api/payments/webhook` |
| Webhook dikirim berulang | Tidak membuat transaksi ganda; update idempoten |
| Pembayaran pending lalu browser ditutup | Status tetap `pending`; tombol lanjutkan/cek status tersedia |
| Pembayaran expire/cancel | `payments.status = failed`; `lateFees.status = unpaid`; bisa bayar ulang |
| `attendances` dicek setelah pembayaran | Status kehadiran tidak berubah |
| Client mengirim nominal palsu | Nominal diabaikan; backend memakai nominal dari `lateFees` |

### Perintah uji lokal

```powershell
# Unit test logika Midtrans dan format pembayaran
node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --disable-warning=ExperimentalWarning --test tests/payment.test.mjs

# Typecheck aplikasi Expo
npx tsc --noEmit

# Lint aplikasi Expo
npx eslint --no-cache .

# Backend
cd backend
npm run typecheck
npm run build
```

---

## 12. Troubleshooting

| Gejala | Penyebab umum | Solusi |
|---|---|---|
| Build Vercel gagal, tidak menemukan Next.js | Root Directory masih root repo | Set **Root Directory = `backend`** |
| `hasMidtransKey: false` | Env belum diisi atau salah environment | Isi `MIDTRANS_SERVER_KEY`, redeploy |
| `hasFirebaseCredentials: false` | JSON service account tidak valid | Cek format satu baris/Base64, redeploy |
| `/api/payments/create` mengembalikan `401` | Token Firebase tidak terkirim/kedaluwarsa | Pastikan client mengirim `Authorization: Bearer <ID token>` dan user masih login |
| `/api/payments/create` mengembalikan `403` | Invoice milik user lain | Uji dengan akun pemilik invoice |
| Webhook `403` | Signature tidak cocok | Pastikan Server Key Vercel = key Sandbox yang menerbitkan transaksi |
| Webhook tidak masuk | URL salah atau memakai preview URL yang berubah | Gunakan domain production stabil, simpan ulang URL di Midtrans |
| Layar Tagihan kosong / permission denied | Rules `lateFees`/`payments` belum ditambahkan | PM menambahkan rules dan deploy |
| Status tetap pending | Webhook belum diproses | Buka Tagihan dan tekan **Cek Status**, atau cek log Vercel |
| Pembayaran sukses tetapi invoice belum lunas | Webhook gagal/terlambat | Cek log `/api/payments/webhook`, lalu gunakan sinkronisasi status |
| Deep link tidak kembali ke aplikasi | Menggunakan Expo Go / scheme tidak cocok | Gunakan development build; pastikan `APP_FINISH_REDIRECT_URL` dan scheme `ppkapppresensipraktikum` benar |

Log deployment dapat dilihat di Vercel: **Project -> Deployments -> Functions/Logs**.

---

## 13. Checklist keamanan sebelum demo

- [ ] `MIDTRANS_SERVER_KEY` hanya ada di Vercel, bukan di `.env` Expo atau Git.
- [ ] Service account JSON tidak pernah di-commit.
- [ ] `.env` asli dan `backend/.env.local` tidak masuk Git.
- [ ] `MIDTRANS_IS_PRODUCTION=false` untuk Sandbox.
- [ ] Webhook memakai HTTPS dan signature diverifikasi.
- [ ] Nominal selalu dibaca dari Firestore.
- [ ] `payments` hanya ditulis backend.
- [ ] `lateFees` tidak bisa diubah menjadi `paid` dari client.
- [ ] `attendances` tidak berubah karena pembayaran.
- [ ] Rules `lateFees`/`payments` sudah di-deploy.
- [ ] Minimal 20 akun praktikan tersedia untuk demo.
- [ ] Riwayat pembayaran tetap ada setelah aplikasi ditutup dan dibuka kembali.

---

## 14. Status workspace saat dokumen ini dibuat

| Item | Status |
|---|---|
| Branch | `feat/midtrans-payment` |
| HEAD | `4d96172` |
| `main` | `0fdf9f5` (belum memiliki folder `backend/`) |
| Branch di remote | Belum ada; perlu `git push -u origin feat/midtrans-payment` |
| Deployment Vercel dari workspace | Belum terhubung; tidak ada `backend/.vercel`, Vercel CLI, atau sesi login |
| `EXPO_PUBLIC_PAYMENT_API_URL` di `.env` root | Belum diisi |
| `backend/.env.local` | Belum ada |
| Firestore rules `lateFees`/`payments` | Belum ada di branch ini; harus ditambahkan PM |
| Unit test pembayaran | Lulus 7/7 |
| Typecheck Expo | Lulus |
| Typecheck backend | Lulus |
| Build backend | Lulus |
| ESLint | 0 error, 1 warning pada file generated `.expo/types/router.d.ts` |
| Rules test | Belum bisa dijalankan di mesin ini karena Java 1.8; Firebase membutuhkan JDK 21+ |

Kesimpulan: implementasi SRS-45/46 sudah siap diuji secara lokal, tetapi **belum bisa disebut ter-deploy** hanya dari workspace ini. Langkah minimum agar bisa demo end-to-end:

1. Push branch.
2. Deploy `backend` ke Vercel.
3. Isi empat environment variable backend.
4. Tambahkan rules `lateFees`/`payments`.
5. Isi `EXPO_PUBLIC_PAYMENT_API_URL`.
6. Pasang webhook Midtrans ke domain Vercel yang stabil.
7. Uji satu transaksi Sandbox sampai status `success`.
