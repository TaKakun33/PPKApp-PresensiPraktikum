# Struktur Data — Cloud Firestore (NoSQL)

Aplikasi memakai **Cloud Firestore**, yaitu basis data NoSQL berbasis dokumen. Data disimpan
dalam **koleksi** (setara "tabel"), dan setiap koleksi berisi **dokumen** (setara "baris") berupa
pasangan field–nilai. Firestore tidak memakai relasi atau JOIN. Penghubung antardata hanya
berupa field yang menyimpan ID dokumen lain (misalnya `kelasId`).

Keamanan dan validasi data ditegakkan di server lewat [`firestore.rules`](../../firestore.rules).
Klien tidak bisa menulis data yang melanggar aturan tersebut.

Sebagian data **hanya ditulis oleh backend** (Next.js + Firebase Admin SDK di folder `backend/`, yang
melewati rules): kelas dan peserta, enrollment, tagihan denda, transaksi pembayaran, penutupan sesi,
penangguhan akun, dan notifikasi lintas pengguna. Kolom *Ditulis oleh* pada tiap koleksi di bawah
menjelaskan siapa yang boleh menulis.

Dokumen ini mencakup Sprint 1–4. Pembagian peran: **praktikan**, **asisten (Asprak)**, dan **Aslab**
(asisten laboratorium, peran Sprint 4).

## Ringkasan koleksi

| No | Koleksi | Fungsi singkat |
|---|---|---|
| 1 | `users` | Profil setiap akun (praktikan, asisten, dan Aslab) |
| 2 | `allowedAssistants` | Daftar email yang boleh mendaftar sebagai asisten |
| 3 | `nimIndex` | Penjamin NIM tidak dipakai dua akun |
| 4 | `labs` | Master lab praktikum (kode, nama, lokasi, koordinat, radius, mata kuliah, status aktif/arsip) |
| 4a | `labNames` | Penjamin nama lab tidak kembar (indeks, pola sama dengan `nimIndex`) |
| 5 | `classes` | Kelas A–E per praktikum, asisten pengampu (maks. 2), dan pesertanya |
| 5a | `classes/{id}/peserta` | Nama dan NIM praktikan, terpisah untuk setiap kelas |
| 6 | `sessions` | Jadwal sesi praktikum per kelas |
| 7 | `labBookings` | Pemakaian lab per tanggal dan jam, agar lab tidak bentrok |
| 8 | `sessionCodes` | Kode presensi rahasia setiap sesi yang dibuka |
| 8a | `openLocks` | Kunci "satu sesi dibuka per asisten" (dibuat saat sesi dibuka, dihapus saat ditutup) |
| 9 | `attendances` | Catatan kehadiran praktikan per sesi |
| 10 | `leaveRequests` | Pengajuan izin praktikan per sesi |
| 11 | `lateFees` | Tagihan denda keterlambatan (satu kejadian terlambat = satu tagihan) |
| 12 | `payments` | Transaksi pembayaran denda lewat Midtrans (riwayat pembayaran) |
| 13 | `enrollments` | Penjamin satu praktikan hanya di satu kelas per mata kuliah |
| 14 | `settings` | Pengaturan global (nominal denda dan grace period default) |
| 15 | `pushTokens` | Token Expo Push per pengguna |
| 16 | `users/{uid}/notifications` | Kotak masuk notifikasi per pengguna |
Jam sesi tidak disimpan sebagai koleksi karena nilainya tetap: lima slot masing-masing tepat
2 jam (08.00–10.00, 10.10–12.10, 13.00–15.00, 15.40–17.40, 18.15–20.15 WIB). Daftar ini ada di
`src/lib/constants.ts` (`SLOT_WAKTU`) dan dicek ulang oleh `firestore.rules`.

## Penjelasan per koleksi

### 1. `users`: profil pengguna
- **Fungsi:** menyimpan identitas setiap akun yang login. Field `role` menentukan menu yang
  tampil: menu praktikan, asisten, atau Aslab.
- **ID dokumen:** UID dari Firebase Authentication.
- **Field:** `nama`, `email`, `role` (`praktikan`/`asisten`/`aslab`), `nim` (praktikan saja), `kelasIds`
  (daftar kelas yang diikuti praktikan), `createdAt`, `suspended` (opsional; `true` = akun ditangguhkan Aslab,
  diatur lewat backend `/api/users/suspend`; akun juga di-disable di Firebase Auth),
  `praktikumIds` / `labCodes` (khusus Aslab: cakupan mata kuliah dan lab tanggung jawabnya; `['*']` = semua).
- **Ditulis oleh:** pengguna sendiri saat registrasi publik (praktikan dan asisten saja). Akun **Aslab tidak
  bisa mendaftar sendiri**: dibuat admin lewat Firebase Console. Pengguna hanya boleh mengubah namanya. `kelasIds`, `suspended`, dan akun hasil import
  hanya diubah backend (Admin SDK).

### 2. `allowedAssistants`: email asisten yang diizinkan
- **Fungsi:** mencegah sembarang orang mendaftar sebagai asisten. Registrasi asisten ditolak
  jika emailnya tidak ada di koleksi ini.
- **ID dokumen:** email dalam huruf kecil, misalnya `asisten1@gmail.com`.
- **Field:** bebas, karena yang dicek hanya keberadaan dokumennya.
- **Ditulis oleh:** admin lewat Firebase Console. Aplikasi tidak bisa menulis koleksi ini.

### 3. `nimIndex`: keunikan NIM
- **Fungsi:** menjamin satu NIM hanya dimiliki satu akun. Firestore tidak punya *unique
  constraint*, jadi NIM dijadikan ID dokumen. Dokumen dengan ID yang sama tidak bisa dibuat
  dua kali.
- **ID dokumen:** NIM.
- **Field:** `uid` (pemilik NIM).
- **Ditulis oleh:** praktikan saat registrasi, dalam satu batch bersama dokumen `users`.
  Setelah itu dokumen tidak bisa diubah atau dibaca dari aplikasi.

### 4. `labs`: master lab
- **Fungsi:** daftar lab yang boleh dipakai jadwal sesi, sekaligus data lokasi untuk presensi dan
  peta. Arti "lab" (ruangan fisik, kelompok, atau relasi kelas-lab) belum dikunci PM — lihat
  `docs/SRS-38-39_CATATAN_PM.md`; skema ini tidak mengasumsikannya. Form Tambah Sesi menampilkan lab **aktif** sebagai dropdown **Ruangan Lab**. Dikelola Aslab
  (SRS-38/39) lewat layar Master Lab, Tambah/Ubah Lab, dan Bulk Lab.
- **ID dokumen:** kode lab, yaitu huruf besar/angka tanpa spasi, 1–10 karakter (mis. `B`, `C`, `D`,
  `AP`, `LAB1`). ID tidak bisa diubah dan dokumen yang sudah ada tidak bisa ditimpa.
- **Field:** `kode`, `nama` (2–60 karakter), `lokasi` (teks, opsional, maks. 120), `kapasitas`
  (1–500), `lat` (-90..90), `lng` (-180..180), `radiusMeter` (10–200), `mataKuliah` (daftar nama,
  maks. 10), `mataKuliahIds` (slug tiap mata kuliah, sama polanya dengan `classes.praktikumId`;
  panjang sama dengan `mataKuliah`), `graceMenit` (toleransi keterlambatan 0–120 menit atau `null`
  = ikut default global `settings/lateFee`; **dipakai backend** saat menghitung keterlambatan, lihat
  bagian 11 `lateFees`), `namaKey` (ID dokumen indeks nama di
  `labNames`; lab lama yang belum pernah diubah belum punya), `status` (`aktif`/`arsip`),
  audit `dibuatOleh`, `dibuatPada`, `diperbaruiOleh`, `diperbaruiPada`, serta `diarsipkanOleh` dan
  `diarsipkanPada` saat diarsipkan. Dokumen lama yang hanya berisi `kode`, `nama`, `kapasitas`
  (+ koordinat) tetap valid: tanpa `status` dianggap aktif, field lain dianggap belum diatur.
- **Arsip lalu hapus:** lab diarsipkan dulu; hanya lab berstatus `arsip` yang boleh dihapus permanen oleh Aslab
  (rules menolak delete untuk lab aktif, Asisten, dan Praktikan). Lab `arsip` tidak tampil di peta. Lab berstatus `arsip` tetap terbaca, tetapi **ditolak server**
  untuk jadwal sesi baru dan perubahan jadwal (`labAktif()` di `firestore.rules`). Sesi yang sudah
  dijadwalkan di lab itu tetap bisa dibuka dan ditutup.
- **Ditulis oleh:** Aslab membuat, mengubah, mengarsipkan, mengaktifkan kembali, dan menghapus (hanya yang arsip) lab. Asisten
  hanya memperbarui `lat`, `lng`, `radiusMeter` (+ audit) lewat layar Kelola Lokasi Lab; praktikan
  tidak bisa menulis. Semua pengguna yang login (Asisten, Praktikan, Aslab) dapat membaca.
- **Relasi mata kuliah:** sesi baru atau perubahan jadwal hanya boleh memakai lab yang mendukung praktikum
  kelasnya: `classes.praktikumId` harus ada di `labs.mataKuliahIds` (`labMendukungKelas()` di
  `firestore.rules`). Lab lama tanpa `mataKuliahIds` (atau daftar kosong) dan kelas lama tanpa
  `praktikumId` tidak dibatasi. Slug dihitung sama di kedua sisi (`slugMataKuliah` di `labSchema.ts` =
  `slugPraktikum` di `classService.ts`). Form sesi hanya menampilkan lab yang cocok dengan kelas terpilih.
- **Catatan:** keunikan **kode** dijamin ID dokumen. Keunikan **nama** dijamin server lewat `labNames`
  (bagian 4a) untuk lab yang punya `namaKey`; aplikasi tetap memeriksa daftar yang dimuat untuk pesan
  yang ramah dan untuk lab lama yang belum punya indeks.

### 4a. `labNames`: keunikan nama lab
- **Fungsi:** menjamin satu nama lab hanya dipakai satu lab, juga saat dua Aslab menyimpan nama yang sama
  bersamaan (pengecekan di aplikasi saja tidak cukup untuk itu). Sama seperti `nimIndex`, nama dijadikan
  ID dokumen sehingga dokumen yang sama tidak bisa dibuat dua kali.
- **ID dokumen:** `namaKey` = `n:` + nama yang dirapikan (huruf kecil, spasi tunggal; `/` diganti `∕`),
  dari `kunciNamaDoc` di `src/utils/labSchema.ts`. Awalan `n:` mencegah ID terlarang Firestore (`.`, `..`).
- **Field:** `kode` (lab pemilik nama), `dibuatOleh`, `dibuatPada`.
- **Ditulis oleh:** Aslab, selalu dalam satu batch/transaksi bersama dokumen `labs` yang menunjuknya
  (`labs.namaKey`): lab baru membuat indeksnya, ganti nama membuat indeks baru dan menghapus yang lama,
  hapus lab ikut menghapus indeksnya. Dokumen indeks tidak bisa diubah. Hanya Aslab yang bisa membaca.
- **Batasan:** rules memeriksa bahwa lab dan indeksnya saling menunjuk, tetapi tidak menghitung ulang
  `namaKey` dari `nama` (normalisasi huruf kecil Unicode bisa berbeda antara klien dan rules). Klien yang
  tidak memakai `kunciNamaDoc` bisa mengakali keunikan; di luar model ancaman ini (hanya Aslab yang menulis).
- **Lab lama (backfill):** lab yang dibuat sebelum indeks ada tidak punya `namaKey`. Indeksnya dibuat otomatis
  saat lab itu diubah lewat layar Ubah Lab. Untuk memasang sekaligus lewat Console: pada tiap lab buat dokumen
  `labNames/{namaKey}` dengan `kode` dan tambahkan `namaKey` yang sama di dokumen lab-nya.

### 5. `classes`: kelas praktikum
- **Fungsi:** mengelompokkan praktikan ke dalam kelas (kode satu huruf, mis. `A`, dan kelompok turunannya
  dengan satu angka, mis. `A1`, `B2`; pola `^[A-Z][0-9]?$`) untuk sebuah praktikum. Kelas menjadi
  dasar pembuatan sesi, presensi, dan rekap.
- **ID dokumen:** `{praktikumId}_{kode}`, misalnya `praktikum-ppk_A`. Karena ID-nya tetap, satu
  praktikum hanya bisa punya satu Kelas A, satu Kelas B, dan seterusnya.
- **Field:** `namaKelas` dan `kode` (`A`–`E`), `praktikum`, `praktikumId`, `asistenId` (pembuat),
  `asistenIds` (asisten pengampu, **maksimal 2**), `pesertaIds` (UID praktikan peserta).
- **Ditulis oleh:** asisten. Asisten pertama membuat kelas. Asisten kedua yang memilih
  praktikum dan kelas yang sama otomatis bergabung sebagai *partner*. Asisten ketiga ditolak
  server. Partner bisa keluar selama masih ada satu asisten lain.

### 5a. `classes/{id}/peserta`: nama praktikan per kelas
- **Fungsi:** daftar nama dan NIM praktikan yang terpisah untuk setiap kelas, sehingga isi
  setiap kelas bisa dibaca langsung di Firebase Console.
- **ID dokumen:** UID praktikan.
- **Field:** `nama`, `nim`, `ditambahkanPada`.
- **Ditulis oleh:** asisten pengampu saat menambah atau mengeluarkan peserta, dalam satu batch
  bersama `pesertaIds`. Isinya harus sama dengan profil praktikan.

### 6. `sessions`: sesi praktikum
- **Fungsi:** jadwal pertemuan sebuah kelas. Status sesi mengatur kapan presensi dan izin
  bisa dilakukan.
- **ID dokumen:** dibuat otomatis.
- **Field:** `kelasId`, `praktikum`, `asistenId` (pembuat sesi), `tanggal`, `slot` (1–5),
  `waktuMulai`, `waktuSelesai`, `labKode`, `ruangan` (nama lab), `status`
  (`belum_dibuka` → `dibuka` → `ditutup`), `openedAt`, `closedAt`.
- **Ditulis oleh:** asisten pengampu kelas, baik pembuat maupun partner. Keduanya mendengarkan
  dokumen yang sama, sehingga saat satu asisten membuka sesi, layar partnernya ikut berubah.
  Jadwal hanya bisa diubah selama sesi belum dibuka, dan sesi hanya bisa dibuka pada jam yang
  dibooking (dicek dengan waktu server).
- **Penutupan otomatis:** sesi `dibuka` yang jam selesainya sudah lewat ditutup server oleh
  `GET|POST /api/cron/close-sessions` (dijadwalkan via `backend/vercel.json`, memakai `CRON_SECRET`;
  `closedBy` = `system:cron`).
- **Penutupan sesi hanya lewat backend.** Perubahan `dibuka` → `ditutup` **ditolak rules** jika dari klien;
  harus lewat `POST /api/sessions/close` (Admin SDK). Server menutup sesi sekaligus merekonsiliasi denda
  seluruh presensi terlambat (`closedBy` = UID penutup), sehingga praktikan yang sempat offline saat
  presensi tetap ditagih. Field tambahan yang ditulis server: `closedBy`.

### 7. `labBookings`: pemakaian lab
- **Fungsi:** mencatat lab yang sudah dipakai pada tanggal dan jam tertentu. Dipakai untuk
  menolak sesi yang bentrok di lab yang sama dan untuk menonaktifkan jam yang sudah dibooking
  di form.
- **ID dokumen:** `{labKode}_{tanggal}_{slot}`, misalnya `A_2026-11-23_2`. Karena ID-nya tetap,
  satu lab hanya bisa dibooking satu sesi pada jam yang sama.
- **Field:** `sessionId`, `kelasId`, `labKode`, `tanggal`, `slot`.
- **Ditulis oleh:** asisten pengampu, selalu dalam satu batch bersama dokumen sesinya (dibuat,
  dipindah, atau dihapus bersama sesi).

### 8. `sessionCodes`: kode presensi
- **Fungsi:** menyimpan kode 5 karakter yang diumumkan asisten di kelas. Kode disimpan
  terpisah dari `sessions` agar praktikan tidak bisa membacanya langsung dari database.
- **ID dokumen:** sama dengan ID sesi.
- **Field:** `sessionId`, `dibuatOleh` (UID asisten yang membuka sesi), `kode`, `expiresAt` (kode tidak
  berlaku lagi setelahnya), `createdAt`.
- **Data lama:** dokumen yang dibuat sebelum skema ini memakai `asistenId` dan tidak punya `expiresAt`/`dibuatOleh`.
  Dokumen seperti itu tidak lolos rules presensi (fail closed), sehingga hanya aman untuk sesi lama yang sudah
  ditutup. Sesi baru selalu menulis skema di atas.
- **Ditulis oleh:** asisten pengampu saat membuka sesi. Kode tidak bisa diubah atau dihapus.

### 8a. `openLocks`: kunci satu sesi dibuka per asisten
- **Fungsi:** menjamin di server bahwa satu asisten hanya punya satu sesi `dibuka` pada satu waktu. Rules
  tidak bisa menjalankan query ("adakah sesi lain yang dibuka?"), jadi aturan itu dibuat lewat dokumen kunci.
- **ID dokumen:** UID asisten. Setiap pembukaan sesi membuat satu kunci untuk SETIAP asisten pengampu kelas
  sesi itu (pembuka dan partner), sehingga partner juga tidak bisa membuka sesi lain selama sesi itu berjalan.
- **Field:** `sessionId`, `kelasId`, `dibukaOleh`, `createdAt`.
- **Aturan:** sesi `belum_dibuka` -> `dibuka` hanya lolos jika kunci semua pengampu belum ada dan dibuat dalam batch
  yang sama. Dibuat bersama pembukaan sesi; dihapus backend (Admin SDK) saat sesi ditutup. Pengampu boleh
  menghapus kunci yatim (sesinya sudah tidak `dibuka`). Tidak bisa diubah, dan tidak bisa di-list dari klien.
- **Data lama:** sesi yang sudah `dibuka` sebelum fitur ini tidak punya kunci; pembatasan untuk sesi itu tetap
  hanya dicek aplikasi sampai sesinya ditutup.

### 9. `attendances`: presensi
- **Fungsi:** bukti kehadiran praktikan pada suatu sesi. Data ini menjadi sumber rekap
  kehadiran dan riwayat praktikan.
- **ID dokumen:** `{sessionId}_{uid}`. Karena ID-nya tetap, satu praktikan hanya bisa punya
  satu presensi per sesi.
- **Field:** `sessionId`, `kelasId`, `userId`, `nama`, `nim`, `waktuHadir` (waktu server),
  `kode`, `lokasi` {`lat`,`lng`}, `akurasiMeter`, `jarakMeter` (presensi mandiri) atau
  `manual` + `dicatatOleh` (presensi oleh asisten).
- **Validasi lokasi di server (rules):** jarak dihitung ulang dari `lokasi` ke koordinat lab sesi dan harus
  di dalam `radiusMeter`; `akurasiMeter` harus 0–100 m (titik GPS yang sangat tidak akurat ditolak);
  `jarakMeter` kiriman aplikasi hanya data tampilan dan wajib masuk akal (0 sampai radius + 10 m).
- **Izin diterima:** presensi mandiri maupun manual ditolak rules bila izin sesi itu berstatus `diterima`.
- **Ditulis oleh:** praktikan dengan kode yang benar, atau asisten pengampu, dan hanya
  selama sesi berstatus `dibuka`. Dokumen tidak bisa diubah. **Status kehadiran tidak pernah diubah oleh
  denda maupun pembayaran.**

### 10. `leaveRequests`: izin
- **Fungsi:** pengajuan izin tidak hadir beserta keputusan asisten. Hasil klasifikasi AI
  disimpan sebagai informasi pendukung dan tidak menentukan keputusan.
- **ID dokumen:** `{sessionId}_{uid}`, sehingga satu praktikan hanya punya satu izin per sesi.
- **Field:** `sessionId`, `kelasId`, `asistenId`, `praktikum`, `userId`, `nama`, `nim`, `alasan`,
  `kategoriAI`, `aiStatus`, `status` (`menunggu`/`diterima`/`ditolak`), `catatanAsisten`,
  `createdAt`.
- **Ditulis oleh:** praktikan (mengajukan, mengajukan ulang setelah ditolak, membatalkan) dan
  asisten pengampu kelas (menerima atau menolak).

### 11. `lateFees`: tagihan denda keterlambatan
- **Fungsi:** satu dokumen = satu kejadian denda. Ada dua jenis (`eventType`): `late_attendance` (presensi setelah
  titik mulai + grace period) dan `absent_alpha` (peserta tanpa presensi dan tanpa izin diterima, dibuat saat sesi
  ditutup atau saat izin ditolak setelah sesi tutup). Titik mulai = yang lebih akhir antara jadwal `waktuMulai` dan
  `openedAt` (waktu sesi dibuka). Presensi tepat waktu (sampai akhir grace period) tidak menghasilkan tagihan.
- **ID dokumen:** `{sessionId}_{userId}` (sama dengan ID presensi). Karena ID-nya tetap, **satu kejadian
  keterlambatan hanya bisa punya satu tagihan**; dibuat dalam transaksi yang mengecek keberadaannya.
- **Field:** `invoiceNumber`, `eventType` (`late_attendance` | `absent_alpha`), `sessionId`, `kelasId`, `labKode`, `praktikum`,
  `ruangan`, `tanggalSesi`, `waktuMulaiSesi`, `userId`, `nama`, `nim` (identitas praktikan + sesi + presensi
  terkait), `sessionStartMs`, `gracePeriodMinutes`, `attendedAt`, `attendedAtMs`, `lateMinutes`,
  `minutesPastGrace`, `amount` (nominal tetap), `currency` (`IDR`), `status`, `attendanceStatus` (`hadir` untuk terlambat, `alpha` untuk tidak hadir),
  `paymentOrderId`, `paidAt`, `notifiedCreatedAt`, `paymentLockAt` (kunci sementara saat membuat transaksi),
  `createdAt`, `updatedAt`; bila dibebaskan: `waivedBy`, `waivedAt`, `waivedReason`.
- **Status:** `unpaid` (belum dibayar) → `pending` (transaksi Midtrans berjalan) → `paid` (lunas), atau kembali
  `unpaid` bila pembayaran gagal/kedaluwarsa. `waived` = dibebaskan Aslab (hanya dari `unpaid`, lewat
  `POST /api/late-fees/waive`; Aslab harus berwenang atas mata kuliah kelas tagihan). Di aplikasi: tombol
  **Bebaskan** pada daftar tagihan di tab Denda Dashboard Aslab (muncul hanya untuk tagihan Belum Lunas,
  dengan konfirmasi; praktikan menerima notifikasi).
- **Konfigurasi denda:** grace period diambil berurutan dari `labs.graceMenit` → `sessions.gracePeriodMinutes`
  → `settings/lateFee.gracePeriodMinutes` → default 15 menit. Nominal dari `settings/lateFee.amount`
  (default Rp5.000 untuk terlambat) dan `settings/lateFee.alphaAmount` (default Rp15.000 untuk alpha). Semua dibaca server; klien tidak bisa menentukan nominal.
- **Izin:** praktikan yang izinnya `diterima` tidak membuat presensi, tercatat tidak hadir dengan izin, dan
  **tidak ditagih** (baik terlambat maupun alpha). Izin `menunggu` menunda denda alpha; bila kemudian `ditolak`, denda alpha dibuat. Keputusan izin tidak pernah mengubah catatan kehadiran menjadi hadir.
- **Ditulis oleh:** **hanya backend** (`/api/late-fees/evaluate`, `/api/sessions/close`, `/api/late-fees/waive`,
  `/api/payments/*`). Rules menolak semua create/update/delete dari klien.
- **Dibaca oleh:** praktikan pemilik tagihan, asisten pengampu sesi, dan Aslab (Dashboard dan riwayat keuangan).

### 12. `payments`: transaksi pembayaran (Midtrans Sandbox)
- **Fungsi:** riwayat percobaan pembayaran denda. Satu tagihan bisa punya beberapa transaksi (mis. gagal lalu
  dibayar ulang), tetapi hanya satu yang aktif.
- **ID dokumen:** `orderId` unik (`PPK-<waktu>-<acak>`, maks. 50 karakter sesuai batas Midtrans).
- **Field:** `orderId`, `invoiceId`, `invoiceNumber`, `userId`, `nama`, `nim`, `sessionId`, `kelasId`, `labKode`,
  `praktikum`, `ruangan`, `tanggalSesi`, `waktuMulaiSesi`, `lateMinutes`, `amount`, `currency`,
  `status` (`pending`/`success`/`failed`), `midtransStatus` (status mentah Midtrans), `paymentType`,
  `snapToken`, `redirectUrl`, `transactionTime`, `expiresAt`, `paidAt`, `pendingNotified`, `createdAt`, `updatedAt`.
- **Masa berlaku:** transaksi Snap kedaluwarsa dalam 10 menit (`expiresAt`). Bila kedaluwarsa/gagal, tagihan kembali
  `unpaid` dan praktikan dapat membuat transaksi baru. Pembayaran hanya diterima di hari yang sama dengan jadwal
  praktikum (maks. 23:59 WIB).
- **Alur:** aplikasi → `POST /api/payments/create` (backend memakai Server Key, yang tidak pernah ada di aplikasi)
  → halaman Snap Midtrans → webhook `POST /api/payments/webhook` (signature SHA-512 diverifikasi, lalu status
  dikonfirmasi ulang ke Midtrans Status API dan nominal dicocokkan) → `payments` dan `lateFees` diperbarui dalam
  satu transaksi yang idempoten → notifikasi ke praktikan. `POST /api/payments/sync` memverifikasi manual dengan
  jalur yang sama. Status **tidak pernah** ditentukan dari klaim aplikasi.
- **Ditulis oleh:** hanya backend. **Dibaca oleh:** praktikan pemilik transaksi dan Aslab.

### 13. `enrollments`: satu kelas per mata kuliah
- **Fungsi:** menjamin seorang praktikan hanya terdaftar di satu kelas untuk tiap mata kuliah.
- **ID dokumen:** `{praktikumId}_{uid}`; dokumen yang sudah ada tidak bisa dibuat lagi.
- **Field:** `praktikumId`, `praktikum`, `kelasId`, `kode`, `userId`, `nim`, `nama`, `updatedAt`.
- **Ditulis oleh:** hanya backend (`/api/distribusi/*`), dalam transaksi bersama `classes.pesertaIds` dan
  `users.kelasIds`. **Dibaca oleh:** praktikan pemilik, asisten, dan Aslab.

### 14. `settings`: pengaturan global
- **Fungsi:** konfigurasi kebijakan denda yang berlaku bila lab tidak punya `graceMenit` sendiri.
- **Dokumen:** `settings/lateFee` dengan field `gracePeriodMinutes` (menit toleransi), `amount` (denda terlambat,
  rupiah) dan `alphaAmount` (denda alpha, rupiah). Nilai nominal minimal 1000. Bila tidak ada, backend memakai
  default 15 menit, Rp5.000, dan Rp15.000.
- **Ditulis oleh:** admin lewat Firebase Console. Klien tidak dapat membaca maupun menulis
  (ditolak aturan default); hanya backend yang membacanya (di-cache beberapa menit untuk menghemat read).

### 15. `pushTokens`: token notifikasi push
- **Fungsi:** menyimpan token Expo Push perangkat pengguna agar notifikasi sampai walau aplikasi ditutup.
- **ID dokumen:** UID pengguna.
- **Field:** `token`, `platform` (`android`/`ios`), `namaDevice`, `email`, `diperbaruiPada`.
- **Ditulis oleh:** pemilik UID sendiri (praktikan/asisten). Hanya pemilik yang bisa membaca tokennya;
  pengiriman lintas pengguna dilakukan backend (`/api/notifications/send`) yang membaca token lewat Admin SDK.

### 16. `users/{uid}/notifications`: kotak masuk notifikasi
- **Fungsi:** riwayat notifikasi (tagihan denda baru, pembayaran berhasil/gagal/menunggu, denda dibebaskan,
  pengumuman Asprak) yang bisa dilihat dan diketuk di aplikasi.
- **ID dokumen:** otomatis.
- **Field:** `judul`, `isi`, `data` (`layar`, `id`, `orderId`, `penting`), `dibaca`, `penting`, `dibuatPada`.
- **Ditulis oleh:** backend untuk notifikasi sistem dan lintas pengguna; pemilik hanya boleh menandai
  `dibaca: true` dan menghapus notifikasi biasa berumur ≥ 3 hari. Notifikasi `penting` (tagihan dan pembayaran)
  tidak bisa dihapus dari klien, sehingga riwayat tetap ada setelah aplikasi ditutup dan dibuka kembali.

## Pemetaan evaluasi Sprint 2

| # | Evaluasi | Penyelesaian |
|---|---|---|
| 1 | NoSQL → SQL | Asprak mengizinkan tetap NoSQL asalkan setiap koleksi dijelaskan (dokumen ini) |
| 2 | Lab A, B, C, D, AP punya tabel | Koleksi `labs` |
| 3 | Sesi tepat 2 jam | Jam dipilih dari 5 slot tetap 2 jam; rules menolak jam lain |
| 4 | Maks. 2 asisten per kelas | `classes.asistenIds`; rules hanya mengizinkan bergabung jika pengampu baru 1 |
| 5 | Kelas A–E punya tabel | `classes` dengan `kode` A–E dan ID `{praktikumId}_{kode}` (unik per praktikum) |
| 6 | Jadwal praktikan tidak bentrok | Dicek aplikasi saat membuat/mengubah sesi dan saat menambah peserta (lewat `labBookings` + `classes`) |
| 7 | Lab tidak bentrok | `labBookings/{lab}_{tanggal}_{slot}`: dokumen yang sudah ada tidak bisa dibuat lagi |
| 8 | Partner asisten konsisten | Sesi milik kelas; kedua pengampu membaca dan mengubah dokumen sesi yang sama secara real-time |
| 9 | Rekap pakai dropdown | Dropdown "Sesi / Kelas" di layar Rekap |
| 10 | Izin pilih kelas dulu | Kelas wajib dipilih sebelum sesi dan alasan |
| 11 | Buka sesi hanya di jam booking | Dicek aplikasi dan rules (`request.time` di antara jam mulai dan selesai WIB) |
| 12 | Praktikan terpisah per kelas | Subkoleksi `classes/{id}/peserta` |
| 13 | Tambah praktikan lebih mudah | Cari berdasarkan awalan NIM atau nama, lalu tekan Tambah |
| 14 | Jam yang sudah dibooking tidak bisa dipilih | Form membaca `labBookings` dan menonaktifkan jam yang terpakai atau sudah lewat |
| 15 | Dropdown kelas dan ruangan lab | Form sesi: dropdown Kelas, Ruangan Lab, dan Jam |

## Pemetaan kebutuhan Sprint 4

| # | Kebutuhan | Penyelesaian |
|---|---|---|
| 1 | Aslab mengelola lab dan distribusi | Peran `aslab`; koleksi `labs`/`labNames`; backend `/api/distribusi/*` (import praktikan dan asprak terpisah, pindah anggota) dengan cakupan mata kuliah |
| 2 | Dashboard Aslab | Membaca `labs`, `classes`, `sessions`, `lateFees` (filter hari/minggu/bulan) |
| 3 | Asprak mengelola sesi | Rules `sessions`: Asprak membuka sesi; penutupan lewat backend; sinkron real-time |
| 4 | Keterlambatan dan denda | `lateFees` (ID `{sessionId}_{userId}` = satu tagihan per kejadian), grace period dari `labs`/`settings`, izin diterima = bebas denda |
| 5 | Payment gateway | `payments` + backend Midtrans (create, webhook, sync); verifikasi signature dan Status API |
| 6 | Notifikasi dan riwayat | `users/{uid}/notifications` (penting, tidak terhapus), riwayat dari `payments` |

## Catatan desain

- **Data disalin, bukan di-JOIN.** `nama` dan `nim` ikut disimpan di `attendances`,
  `leaveRequests`, dan `classes/{id}/peserta` supaya daftar bisa ditampilkan tanpa membaca
  `users` satu per satu.
- **ID dokumen dipakai sebagai pengganti *unique constraint*.** Contohnya `nimIndex/{nim}`,
  `classes/{praktikumId}_{kode}`, `labBookings/{lab}_{tanggal}_{slot}`,
  `attendances/{sessionId}_{uid}`, dan `leaveRequests/{sessionId}_{uid}`.
- **Bentrok jadwal praktikan dicek aplikasi.** Rules Firestore tidak bisa menjalankan query,
  jadi pengecekan peserta yang mengikuti dua kelas pada jam yang sama dilakukan aplikasi
  sebelum menyimpan.
- **Backend sebagai penulis tepercaya.** Data yang menyangkut uang dan kepemilikan (`lateFees`, `payments`,
  `enrollments`, `classes`) tidak bisa ditulis klien sama sekali; backend memakai Admin SDK sehingga rules
  tidak berlaku bagi backend, dan otorisasi backend dilakukan manual (verifikasi ID token + cek peran + cakupan).
- **Rules juga menghitung read.** Setiap `get()`/`exists()` di rules dihitung sebagai satu pembacaan dokumen
  (lihat `docs/OPTIMASI_READ_FIRESTORE.md`).
- **Koleksi lain ditolak.** Aturan default di `firestore.rules` menolak baca dan tulis ke
  koleksi yang tidak terdaftar di atas.

## Setup admin (sekali, oleh pemilik project Firebase)

1. **Deploy rules dan indeks:** `firebase deploy --only firestore` dari root repo (memakai
   `firebase.json`). Indeks `users (role, nim)` dan `users (role, nama)` dibutuhkan untuk
   pencarian praktikan. Cara lain: tempel isi `firestore.rules` di Console → Firestore → Rules,
   dan buat dua indeks itu di Console → Firestore → Indexes.
   **Deploy ulang rules setiap ada perubahan**, termasuk batas akurasi GPS presensi dan larangan menutup
   sesi dari klien.
   Backend (`backend/`) di-deploy terpisah ke Vercel; isi `MIDTRANS_SERVER_KEY` dan
   `FIREBASE_SERVICE_ACCOUNT_JSON` di environment variable server, lalu isi `EXPO_PUBLIC_PAYMENT_API_URL`
   di aplikasi (**wajib**: penutupan sesi kini hanya lewat backend).
2. **Buat akun Aslab dan pengaturan denda (Console):**
   - Akun Aslab: buat user di Authentication, lalu dokumen `users/{uid}` dengan `nama`, `email`,
     `role: "aslab"`, dan `praktikumIds` (daftar slug mata kuliah, atau `["*"]` untuk semua) atau `labCodes`.
   - Pengaturan denda (opsional): dokumen `settings/lateFee` dengan `gracePeriodMinutes` (number) dan
     `amount` (number, rupiah). Tanpa dokumen ini backend memakai 15 menit dan Rp5.000.
3. **Isi koleksi `labs`**: cara termudah lewat aplikasi (login sebagai Aslab → Master Lab → Tambah Lab
   atau Bulk Lab). Alternatif manual di Console → Firestore → *Start collection* `labs`, dengan empat
   dokumen berikut (field lain bisa dilengkapi Aslab lewat layar Ubah Lab):

   | ID dokumen | `kode` (string) | `nama` (string) | `kapasitas` (number) |
   |---|---|---|---|
   | `B` | `B` | `Lab B` | 40 |
   | `C` | `C` | `Lab C` | 40 |
   | `D` | `D` | `Lab D` | 40 |
   | `AP` | `AP` | `Lab AP` | 40 |

4. **Data lama:** kelas yang dibuat sebelum perubahan ini (nama bebas, satu asisten) dan sesi
   tanpa lab tetap terbaca, tetapi tidak bisa diberi partner atau diubah jadwalnya. Untuk data
   uji, sebaiknya hapus kelas dan sesi lama, lalu buat ulang lewat aplikasi.
