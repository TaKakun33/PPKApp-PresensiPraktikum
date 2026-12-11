# Praktikum Apps (PPKApp - Presensi Praktikum)

**Praktikum Apps** adalah aplikasi mobile **Portal Terpadu Kegiatan Praktikum & Laboratorium** berbasis **React Native (Expo)**, **Firebase (Auth & Cloud Firestore)**, dan **Backend Next.js (Vercel)** untuk mengelola seluruh operasional praktikum secara real-time bagi tiga peran: **Praktikan**, **Asisten Praktikum (Asprak)**, dan **Asisten Laboratorium (Aslab)**.

Ringkasan cakupan aplikasi:
- **Praktikan:** memantau jadwal & sesi, melihat peta & aktivitas lab, melakukan presensi (kode unik/QR + validasi lokasi GPS), mengajukan izin (dengan klasifikasi sentimen lokal/AI), melihat riwayat kehadiran & izin, menerima notifikasi, serta membayar tagihan denda keterlambatan via Midtrans Sandbox.
- **Asisten (Asprak):** melihat kelas yang diampu, menjadwalkan serta membuka/menutup sesi praktikum, menampilkan kode/QR presensi, melakukan presensi manual, memantau rekap real-time, dan memeriksa pengajuan izin praktikan.
- **Aslab:** memantau dashboard operasional & denda, mengelola Master Lab (single & bulk Excel), mengelola Master Kelas, melakukan bulk/single import akun praktikan, distribusi Asprak & pemindahan anggota, mengelola akun pengguna (tangguhkan/hapus), serta membebaskan denda keterlambatan.

![React Native](https://img.shields.io/badge/React_Native-0.88-61DAFB?logo=react&logoColor=white)
![Expo](https://img.shields.io/badge/Expo_SDK-58-000020?logo=expo&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white)
![Firebase](https://img.shields.io/badge/Firebase-Auth_%26_Firestore-FFCA28?logo=firebase&logoColor=black)
![Next.js](https://img.shields.io/badge/Backend-Next.js_15_%2B_Admin_SDK-000000?logo=nextdotjs&logoColor=white)
![Status](https://img.shields.io/badge/status-Sprint_1--4_Complete-brightgreen)

---

## Daftar Isi

- [Deskripsi Project](#deskripsi-project)
  - [Ringkasan Perkembangan per Sprint](#ringkasan-perkembangan-per-sprint)
  - [Alur Penting Aplikasi](#alur-penting-aplikasi)
- [Spesifikasi Kebutuhan (SRS)](#spesifikasi-kebutuhan-srs)
  - [Sprint 1 (SRS-01 – SRS-10)](#sprint-1-srs-01--srs-10)
  - [Sprint 2 (SRS-11 – SRS-25)](#sprint-2-srs-11--srs-25)
  - [Sprint 3 (SRS-26 – SRS-36)](#sprint-3-srs-26--srs-36)
  - [Sprint 4 (SRS-37 – SRS-46)](#sprint-4-srs-37--srs-46)
- [Pembagian Tugas per Sprint](#pembagian-tugas-per-sprint)
  - [Sprint 1](#sprint-1)
  - [Sprint 2](#sprint-2)
  - [Sprint 3](#sprint-3)
  - [Sprint 4](#sprint-4)
- [Struktur Folder](#struktur-folder)
  - [Root Project](#root-project)
  - [Aplikasi Mobile (`src/`)](#aplikasi-mobile-src)
  - [Model AI Lokal (`ai/`)](#model-ai-lokal-ai)
  - [Backend Terpercaya (`backend/`)](#backend-terpercaya-backend)
- [Penjelasan Backend](#penjelasan-backend)
  - [Daftar Endpoint API](#daftar-endpoint-api)
  - [Modul Inti (`backend/src/lib/`)](#modul-inti-backendsrclib)
- [Ketergantungan & Solusi Paralel](#ketergantungan--solusi-paralel)

---

## Deskripsi Project

Praktikum Apps dikembangkan bertahap dalam empat sprint dari prototipe lokal hingga sistem manajemen praktikum penuh dengan validasi server-side dan integrasi payment gateway.

### Ringkasan Perkembangan per Sprint

| Sprint | Fokus Utama | Hasil Kunci |
|---|---|---|
| **Sprint 1** | Prototipe alur dasar (data dummy & state lokal) | Pemilih peran Asisten/Praktikan, navigasi tab per peran, daftar & detail sesi, presensi anti-ganda dengan Bottom Sheet, riwayat, buka/tutup sesi via Modal, dan rekap kehadiran. |
| **Sprint 2** | Autentikasi, database real-time, & AI izin | Integrasi Firebase Auth, Cloud Firestore real-time, Security Rules, CRUD kelas & sesi (slot 2 jam + booking lab), kode presensi 5 karakter, presensi manual asisten, profil akun, pengajuan & review izin dengan klasifikasi sentimen lokal (`ai/sentiment.js`), serta redesign UI. |
| **Sprint 3** | Lokasi GPS, QR Code, Peta Lab, & Push Notifikasi | Presensi berbasis validasi jarak & radius GPS di server, scan QR Code, pengaturan lokasi lab, tab Peta interaktif dengan aktivitas lab real-time, push notification + kotak masuk notifikasi (hapus otomatis 3 hari), multi-tema (light/dark), dan tab Home terpadu. |
| **Sprint 4** | Peran Aslab, Backend Terpercaya, Denda, & Midtrans | Role terpisah `aslab`, Master Lab (single & bulk Excel), Master Kelas & koleksi `enrollments`, Kelola Pengguna (tangguhkan/hapus), bulk import akun praktikan & distribusi Asprak/pindah anggota via backend Next.js, Dashboard Aslab, evaluasi grace period & denda keterlambatan (termasuk pembebasan denda), serta pembayaran Midtrans Sandbox dengan verifikasi webhook & riwayat persisten. |

### Alur Penting Aplikasi

**1. Alur Operasional Sesi & Presensi (Sprint 1 – Sprint 3):**
```text
Asprak login → menjadwalkan & membuka sesi (kode 5 karakter / QR dibuat)
  → Notifikasi terkirim ke peserta kelas
  → Praktikan membuka tab Presensi → validasi jarak GPS & akurasi (≤ 100 m) + input kode / scan QR
  → Firestore Rules memverifikasi status sesi, kode, radius, & anti-ganda
  → Rekap hadir ter-update real-time (Asprak juga dapat mencatat presensi manual)
  → Asprak menutup sesi melalui backend (/api/sessions/close)
  → Jika lupa ditutup, cron terjadwal (/api/cron/close-sessions) menutup sesi yang jam selesainya sudah lewat
```

**2. Alur Pengajuan Izin & Klasifikasi AI (Sprint 2 – Sprint 3):**
```text
Praktikan memilih sesi & mengisi alasan izin
  → Model sentimen EDOM lokal (di perangkat) memberi label positif / netral / negatif
  → Pengajuan tersimpan di Firestore (status: Menunggu)
  → Asprak memeriksa alasan + hasil sentimen → menerima / menolak izin
  → Notifikasi hasil terkirim ke praktikan; izin Diterima bebas dari denda keterlambatan
```

**3. Alur Peta Aktivitas Lab (Sprint 3):**
```text
Pengguna (Praktikan / Asprak) membuka tab Peta
  → Peta menampilkan marker seluruh lab aktif beserta posisi GPS pengguna
  → Mengetuk marker lab menampilkan praktikum yang sedang berlangsung, jadwal berikutnya, & jarak
```

**4. Alur Administrasi Aslab & Distribusi (Sprint 4):**
```text
Aslab login → kelola Master Lab (form / bulk Excel) & Master Kelas
  → Upload Excel praktikan/Asprak → preview, edit, accept/deny per baris
  → Backend (Admin SDK) membuat akun Firebase Auth, profil Firestore, & enrollment kelas
  → Aslab dapat memindahkan anggota antar kelas tanpa mengubah jadwal/riwayat sesi
  → Aslab dapat menangguhkan/menghapus akun di tab Kelola Pengguna
```

**5. Alur Denda Keterlambatan & Pembayaran Midtrans (Sprint 4):**
```text
Praktikan presensi melewati grace period → backend mengevaluasi & membuat 1 tagihan denda idempoten
  → Notifikasi tagihan terkirim ke praktikan
  → Praktikan membuka Tagihan → backend membuat transaksi Midtrans Snap (/api/payments/create)
  → Praktikan menyelesaikan pembayaran di halaman Snap
  → Webhook Midtrans diverifikasi (SHA-512 + Status API) → status tagihan jadi paid & masuk Riwayat
  (Alternatif: Aslab dapat membebaskan tagihan unpaid via /api/late-fees/waive → status waived)

Catatan aturan denda:
- Keterlambatan dihitung dari waktu sesi dibuka (`openedAt`) atau jadwal mulai (mana yang lebih akhir) + grace period.
- Peserta yang tidak hadir dan tidak punya izin diterima kena **denda alpha** saat sesi ditutup (default Rp15.000; terlambat default Rp5.000). Izin berstatus *menunggu* ditunda; jika kemudian ditolak, denda alpha dibuat saat penolakan.
- Transaksi Midtrans Snap berlaku **10 menit**; jika kedaluwarsa/gagal, praktikan dapat membayar ulang (tagihan kembali `unpaid`). Pembayaran hanya bisa dilakukan di hari yang sama dengan jadwal praktikum (maks. 23:59 WIB).
```

## Spesifikasi Kebutuhan (SRS)
### Sprint 1 (SRS-01 – SRS-10)

| Kode | Modul | Kebutuhan | Penanggung Jawab |
|---|---|---|---|
| SRS-01 | Peran & identitas *(prototipe Sprint 1; digantikan SRS-11, SRS-12, SRS-37)* | Pengguna memilih peran (Asisten / Praktikan) dan identitas lewat form. Tombol lanjut aktif hanya jika pilihan lengkap; jika belum, tampil pesan validasi. | Aqiatillah Rezi Zhafran |
| SRS-02 | Peran & identitas *(navigasi per peran kini lewat `RoleGuard`/`RoleTabs`, SRS-12 & SRS-37)* | Navigasi menyesuaikan peran, dan pengguna dapat berganti peran atau identitas dari dalam aplikasi. | Aqiatillah Rezi Zhafran |
| SRS-03 | Jadwal & detail | Daftar sesi menampilkan nama praktikum, kelas, waktu, dan status (badge berwarna). Sesi disaring sesuai kelas praktikan atau pengampu asisten. Jika kosong, tampil empty state. | Hadrian Shandhy Yudha |
| SRS-04 | Jadwal & detail | Menekan sesi membuka layar detail berisi praktikum, kelas, tanggal, waktu, ruangan, asisten, dan status. | Hadrian Shandhy Yudha |
| SRS-05 | Presensi | Praktikan dapat presensi hanya saat sesi Dibuka. Sistem mencatat waktu hadir dan menampilkan Bottom Sheet berisi nama sesi dan waktu hadir sebagai umpan balik. | Damar Ilham Adhitama |
| SRS-06 | Presensi | Presensi ganda pada sesi yang sama ditolak dengan pesan jelas. Tombol presensi nonaktif beserta alasannya saat sesi belum dibuka atau sudah ditutup. Setelah presensi, tampil status "Sudah hadir". | Damar Ilham Adhitama |
| SRS-07 | Riwayat | Praktikan melihat riwayat kehadirannya sendiri (sesi, kelas, waktu hadir). Jika belum pernah presensi, tampil empty state. | Damar Ilham Adhitama |
| SRS-08 | Kelola sesi | Asisten dapat membuka sesi (Belum Dibuka) dan menutup sesi (Dibuka) melalui Modal konfirmasi. Tombol aksi menyesuaikan status sesi. | Naufal Rayan Attallah |
| SRS-09 | Kelola sesi | Setelah buka atau tutup sesi, status berubah di semua tampilan terkait dan muncul umpan balik berhasil. | Naufal Rayan Attallah |
| SRS-10 | Rekap | Asisten melihat daftar praktikan yang sudah presensi (nama, NIM, waktu) beserta jumlahnya. Rekap ter-update setiap ada presensi baru. Jika kosong, tampil empty state atau info sesi belum dibuka. | Naufal Rayan Attallah |

### Sprint 2 (SRS-11 – SRS-25)

| Kode | Modul | Kebutuhan | Penanggung Jawab |
|---|---|---|---|
| SRS-11 | Autentikasi | Registrasi (nama, email, password, peran, NIM untuk praktikan), login, dan logout lewat Firebase Auth. Profil dan peran disimpan di Firestore. Input tidak valid dan kegagalan autentikasi menampilkan pesan jelas. | Akmal Kafli Anan |
| SRS-12 | Autentikasi | Belum login diarahkan ke Login; navigasi (Stack/Tab) menyesuaikan peran; sesi login bertahan setelah aplikasi ditutup. | Akmal Kafli Anan |
| SRS-13 | Pengajuan izin | Praktikan memilih sesi dan mengisi alasan. Pengajuan disimpan di Firestore berstatus Menunggu dan dapat dipantau. | Akmal Kafli Anan |
| SRS-14 | Integrasi AI | Alasan dikirim ke model AI; kategori sentimen ditampilkan dan disimpan bersama pengajuan. Jika AI gagal, izin tetap tersimpan tanpa kategori. | Akmal Kafli Anan |
| SRS-15 *(direvisi di Sprint 4)* | Data praktikum | Pada Sprint 2 Asisten mengelola kelas dan peserta. Sejak Sprint 4 (P1-03) kelas, peserta, dan distribusi Asprak dikelola **Aslab lewat backend** (`/api/distribusi/*`); Asisten pengampu hanya **melihat** kelas dan daftar pesertanya (read-only). | Hadrian Shandhy Yudha |
| SRS-16 | Data praktikum | Asisten dapat tambah, ubah, hapus sesi dan jadwal (praktikum, kelas, tanggal, waktu, ruangan). | Hadrian Shandhy Yudha |
| SRS-17 | Jadwal | Daftar sesi real-time dengan badge status, disaring sesuai kelas praktikan atau pengampu asisten. Ada state loading, kosong, dan error. | Hadrian Shandhy Yudha |
| SRS-18 | Detail sesi | Layar detail sesi ter-update real-time tanpa restart. | Hadrian Shandhy Yudha |
| SRS-19 | Presensi | Praktikan presensi hanya saat sesi Dibuka. Data tersimpan per praktikan per sesi; presensi ganda ditolak. Bottom Sheet sukses tetap ada. | Damar Ilham Adhitama |
| SRS-20 | Presensi | Tombol presensi nonaktif beserta alasannya saat sesi belum dibuka atau ditutup; status "Sudah hadir" mengikuti data Firestore. | Damar Ilham Adhitama |
| SRS-21 | Riwayat | Praktikan melihat riwayat kehadiran dan status izinnya sendiri. Jika kosong, tampil empty state. | Damar Ilham Adhitama |
| SRS-22 | Keamanan | Firebase Security Rules membatasi akses dan perubahan data sesuai identitas dan peran. | Damar Ilham Adhitama |
| SRS-23 | Kelola sesi | Asisten membuka dan menutup sesi lewat Modal konfirmasi; status tersimpan dan berubah real-time di semua tampilan. | Naufal Rayan Attallah |
| SRS-24 | Rekap | Daftar praktikan yang sudah presensi (nama, NIM, waktu) beserta jumlah, ter-update otomatis. Jika kosong, tampil empty state. | Naufal Rayan Attallah |
| SRS-25 | Pemeriksaan izin | Asisten melihat pengajuan beserta alasan dan hasil klasifikasi AI, lalu menerima atau menolak. Keputusan terlihat oleh praktikan. | Naufal Rayan Attallah |

### Sprint 3 (SRS-26 – SRS-36)

| Kode | Modul | Kebutuhan | Penanggung Jawab |
|---|---|---|---|
| SRS-26 | Halaman presensi | Halaman presensi khusus, terpisah dari detail sesi. Praktikan melihat info sesi yang akan diikuti dan statusnya, lalu presensi dari halaman ini (termasuk opsi presensi QR Code). | Damar Ilham Adhitama |
| SRS-27 | Validasi lokasi presensi | Aplikasi mengambil lokasi perangkat dan menghitung jarak ke lab sesi. Presensi hanya tercatat jika sesi Dibuka dan berada dalam radius (ditegakkan juga di Security Rules), serta presensi ganda tetap ditolak. | Damar Ilham Adhitama |
| SRS-28 | Kondisi perangkat saat presensi | Hasil cek lokasi ditampilkan jelas: di dalam radius, di luar radius (beserta jaraknya), lokasi tidak didapat, izin lokasi ditolak, GPS mati, atau koneksi terputus. | Damar Ilham Adhitama |
| SRS-29 | Pengelolaan lokasi lab | Pengaturan koordinat (pakai lokasi saat ini atau isi manual) dan radius tiap lab disimpan di koleksi `labs` di Firestore dengan pembatasan akses sesuai peran. | Naufal Rayan Attallah |
| SRS-30 | Validasi & kondisi pengaturan lokasi | Input koordinat dan radius divalidasi (radius 10–200 m). Kondisi izin lokasi ditolak, GPS mati, dan offline ditangani dengan pesan jelas; perubahan langsung terbaca presensi dan peta. | Naufal Rayan Attallah |
| SRS-31 | Peta lab interaktif | Tab Peta (praktikan & asisten) menampilkan marker semua lab aktif dan marker posisi pengguna yang diperbarui mengikuti perangkat. Marker lab dapat dipilih untuk melihat info lab. | Akmal Kafli Anan |
| SRS-32 | Informasi aktivitas lab | Info lab menampilkan praktikum yang sedang berlangsung dan berikutnya (nama praktikum, kelas, waktu, status) dari data sesi Firestore secara real-time. | Akmal Kafli Anan |
| SRS-33 | Kondisi perangkat di peta | Izin lokasi ditolak, GPS mati, atau lokasi belum tersedia: peta tetap tampil tanpa marker pengguna disertai info. Koneksi putus dan data kosong ditangani. | Akmal Kafli Anan |
| SRS-34 | Registrasi notifikasi | Aplikasi meminta izin notifikasi dan menyimpan push token pengguna ke Firestore (koleksi `pushTokens`). | Aqiatillah Rezi Zhafran |
| SRS-35 | Notifikasi peristiwa | Push notification terkirim saat sesi dibuka, jadwal sesi dibuat/diubah (ke peserta kelas), dan izin diterima/ditolak (ke pengaju izin); hanya pengguna terkait yang menerima. | Aqiatillah Rezi Zhafran |
| SRS-36 | Respons & kondisi notifikasi | Mengetuk notifikasi membuka layar yang sesuai. Jika izin notifikasi ditolak atau token gagal didapat, aplikasi tetap berjalan normal dan pengguna diberi info. | Aqiatillah Rezi Zhafran |

### Sprint 4 (SRS-37 – SRS-46)

| Kode | Modul | Kebutuhan | Penanggung Jawab |
|---|---|---|---|
| SRS-37 | Role & akses Aslab | Penambahan role terpisah `aslab` dengan akses sesuai cakupan lab dan tidak dapat dipilih sendiri pada registrasi publik; pemisahan akses ditegakkan pada navigasi, Firestore Rules, dan backend. | Naufal Rayan Attallah |
| SRS-38 | Master lab | Aslab mengelola data master lab (daftar, detail, tambah, ubah, arsip/aktifkan kembali) mencakup kode, nama, lokasi, koordinat, radius, mata kuliah, dan konfigurasi keterlambatan. | Akmal Kafli Anan |
| SRS-39 | Bulk/single insert lab | Alur khusus tambah satu lab dan bulk insert lab via template `.xlsx`, preview baris per baris, edit/lengkapi/accept/deny sebelum simpan, serta validasi keunikan kode/nama lab. | Akmal Kafli Anan |
| SRS-40 | Bulk account import & distribusi praktikan | Aslab mengunggah file Excel (nama, NIM, email, password, kelas), meninjau baris, lalu backend terpercaya membuat akun Firebase Auth, profil Firestore, dan penempatan kelas/lab secara aman. | Hadrian Shandhy Yudha & Naufal Rayan Attallah |
| SRS-41 | Distribusi Asprak & pemindahan anggota | Alur terpisah single/bulk distribusi Asprak ke kelas (cek bentrok jadwal) serta pemindahan anggota antar kelas tanpa mengubah jadwal atau riwayat sesi. | Hadrian Shandhy Yudha |
| SRS-42 | Dashboard Aslab | Menampilkan ringkasan jumlah lab/praktikan, status praktikum per lab, lokasi/waktu, sesi berjalan/berikutnya, aktivitas, dan ringkasan denda dengan filter hari/minggu/bulan. | Damar Ilham Adhitama |
| SRS-43 | Pengelolaan sesi Asprak | Asprak melihat kelas, jadwal, dan sesi tanggung jawabnya serta membuka, memantau presensi, dan menutup sesi secara real-time tersinkron dengan praktikan. | Damar Ilham Adhitama |
| SRS-44 | Grace period & denda | Evaluasi keterlambatan berdasarkan waktu presensi terhadap jadwal mulai sesi dan grace period lab; satu tagihan idempoten per kejadian; izin diterima bebas denda; pembayaran tidak mengubah status hadir. Keterlambatan dihitung dari waktu sesi dibuka (`openedAt`) atau jadwal mulai (mana yang lebih akhir). Peserta tanpa presensi dan tanpa izin diterima dikenai **denda alpha** (default Rp15.000, `eventType: absent_alpha`) saat sesi ditutup; denda terlambat default Rp5.000. Nominal dan grace dapat diatur di `settings/lateFee`. | Damar Ilham Adhitama |
| SRS-45 | Midtrans Sandbox | Pembuatan transaksi pembayaran denda melalui backend (nominal dibaca dari DB), verifikasi signature SHA-512 & Status API pada callback/webhook, serta pencegahan transaksi ganda. Transaksi Snap kedaluwarsa dalam 10 menit dan dapat dibuat ulang; pembayaran hanya di hari yang sama dengan jadwal praktikum (maks. 23:59 WIB). | Aqiatillah Rezi Zhafran |
| SRS-46 | Riwayat & notifikasi pembayaran | Notifikasi tagihan baru dan status pembayaran (berhasil/gagal/pending) hanya ke pemilik tagihan, serta riwayat pembayaran persisten lengkap dengan nominal, waktu, dan status. | Aqiatillah Rezi Zhafran |

**Catatan revisi SRS:** SRS-01/02 adalah prototipe Sprint 1 dan sudah digantikan autentikasi Firebase (SRS-11/12) serta role `aslab` (SRS-37). SRS-15 direvisi karena hak tulis kelas dipindah ke Aslab/backend. SRS-44 dan SRS-45 diperluas dengan denda alpha dan aturan kedaluwarsa pembayaran sesuai implementasi terkini.

---

## Pembagian Tugas per Sprint
### Sprint 1

| Anggota | Peran | SRS | Cakupan (SRS & Realisasi Commit) | File Utama | Branch |
|---|---|---|---|---|---|
| **Akmal Kafli Anan** | **Project Manager** | - | Inisialisasi proyek Expo, store bersama, struktur & data dummy, pengelolaan repo GitHub, review PR, dan merge seluruh fitur Sprint 1. | `src/context/`, `src/data/`, `src/constants/`, `src/app/_layout.tsx` | `main` |
| Aqiatillah Rezi Zhafran | Programmer | SRS-01, SRS-02 | Form pilih peran & identitas dengan validasi, navigasi Stack & Bottom Tab per peran, pemasangan font Plus Jakarta Sans; **tambahan commit:** audit & perbaikan konsistensi UI, warna, safe area bottom sheet, tab bar, badge status, dan rekap. | `RoleSelectScreen`, `src/app/praktikan/_layout.tsx`, `src/app/asisten/_layout.tsx` | `feat/role-navigation`, `fix/after-audit-minor` |
| Hadrian Shandhy Yudha | Programmer | SRS-03, SRS-04 | Daftar jadwal sesi dengan penyaringan per pengguna, empty state, detail sesi, komponen `StatusBadge` & `EmptyState`, serta tampilan status presensi & zona waktu di detail sesi. | `SessionDetailScreen.tsx`, `StatusBadge.tsx`, `EmptyState.tsx` *(dan `ScheduleScreen`/`SessionCard` versi awal)* | `feat/schedule-detail` |
| Damar Ilham Adhitama | Programmer | SRS-05, SRS-06, SRS-07 | Layar presensi praktikan, validasi presensi ganda, pencatatan waktu, `SuccessBottomSheet`, status "Sudah hadir", dan layar riwayat kehadiran dengan empty state. | `CheckInScreen.tsx`, `HistoryScreen.tsx`, `SuccessBottomSheet.tsx` | `feat/student-checkin-history` |
| Naufal Rayan Attallah | Programmer | SRS-08, SRS-09, SRS-10 | Buka dan tutup sesi lewat `ConfirmModal`, umpan balik berhasil, serta layar rekap daftar hadir otomatis. | `ManageSessionScreen.tsx`, `RecapScreen.tsx`, `ConfirmModal.tsx` | `feat/assistant-session-recap` |

### Sprint 2

| Anggota | Peran | SRS | Cakupan (SRS & Realisasi Commit) | File Utama | Branch |
|---|---|---|---|---|---|
| **Aqiatillah Rezi Zhafran** | **Project Manager** | - | Fondasi Firebase Auth & Firestore (`@react-native-firebase`), kontrak koleksi, stub service, plugin `withFirebaseBom.js`, review & merge PR #6–#16; **tambahan commit:** redesign UI modern & dashboard `HomeScreen`, pemilih tanggal & dropdown jam pada form sesi, serta perbaikan hasil review Sprint 2. | `src/lib/firebase.ts`, `plugins/withFirebaseBom.js`, `HomeScreen.tsx`, `SessionFormScreen.tsx`, `README.md` | `main`, `feat/ui-new-model`, `fix/hasil-review-sprint2` |
| Akmal Kafli Anan | Programmer | SRS-11, 12, 13, 14 | Registrasi (termasuk pembatasan `allowedAssistants`), login, logout, `AuthContext`, `RoleTabs` & `RoleGuard`, pengajuan/batal/ulang izin, integrasi model sentimen lokal (`ai/sentiment.js`); **tambahan commit:** layar `ProfileScreen` (ubah nama & password), kode presensi unik 5 karakter (`sessionCodes`), layar presensi manual asisten (`ManualAttendanceScreen`), batas 1 sesi dibuka sekaligus, anti-bentrok izin vs presensi, dan penguatan `firestore.rules`. | `LoginScreen.tsx`, `RegisterScreen.tsx`, `ProfileScreen.tsx`, `LeaveRequestScreen.tsx`, `ManualAttendanceScreen.tsx`, `AuthContext.tsx`, `authService.ts`, `leaveService.ts`, `aiService.ts`, `sessionCodeService.ts`, `src/navigation/` | `feat/auth-leave-ai`, `fix/presensi-dan-izin`, `fix/Asisten` |
| Hadrian Shandhy Yudha | Programmer | SRS-15, 16, 17, 18 | CRUD kelas & peserta, CRUD jadwal sesi, daftar & detail sesi real-time, penanganan koneksi putus & validasi tanggal lewat; **tambahan commit (evaluasi Sprint 2):** skema koleksi `labs`, sistem slot 2 jam & `labBookings`, kelas A–E dengan partner 2 asisten, komponen `SelectField`, serta dokumentasi awal `docs/database/KOLEKSI_FIRESTORE.md`. | `ManageClassScreen.tsx`, `SessionFormScreen.tsx`, `SessionDetailScreen.tsx`, `SelectField.tsx`, `classService.ts`, `sessionService.ts`, `jadwalService.ts`, `docs/database/KOLEKSI_FIRESTORE.md` | `feat/classsessioncrud`, `fix/evaluasi-sprint2` |
| Damar Ilham Adhitama | Programmer | SRS-19, 20, 21, 22 | Presensi Firestore anti-ganda, status tombol real-time, `SuccessBottomSheet`, riwayat kehadiran & izin praktikan, serta fondasi `firestore.rules`. | `CheckInScreen.tsx`, `HistoryScreen.tsx`, `SuccessBottomSheet.tsx`, `attendanceService.ts`, `historyService.ts`, `firestore.rules` | `feat/checkinhistoryrules` |
| Naufal Rayan Attallah | Programmer | SRS-23, 24, 25 | Buka & tutup sesi real-time dengan `ConfirmModal`, rekap daftar hadir real-time, serta pemeriksaan & keputusan izin asisten lengkap dengan hasil sentimen AI. | `ManageSessionScreen.tsx`, `RecapScreen.tsx`, `LeaveReviewScreen.tsx`, `ConfirmModal.tsx` | `feat/session-recap-review` |

### Sprint 3

| Anggota | Peran | SRS | Cakupan (SRS & Realisasi Commit) | File Utama | Branch |
|---|---|---|---|---|---|
| **Hadrian Shandhy Yudha** | **Project Manager** | - | Koordinasi kontrak data & kepemilikan file Sprint 3, review & merge PR #19–#35; **tambahan commit:** sistem multi-tema warna (palet 60-30-10 kontras AA, light & dark mode via `PemilihTema`, `TemaButton`, `scripts/gen_themes.py`), perbaikan mekanisme QR (render tanpa canvas, scanner full-screen, auto-submit saat scan, validasi server), dan perbaikan daftar peserta kelas. | `src/constants/themes.ts`, `PemilihTema.tsx`, `TemaButton.tsx`, `scripts/gen_themes.py`, `QrPresensi.tsx`, `QrScannerKamera.tsx`, `QrScannerPresensi.tsx` | `main`, `ui/design`, `fix/hasil-tes-evaluasi` |
| Damar Ilham Adhitama | Programmer | SRS-26, 27, 28 | Halaman presensi khusus (`CheckInScreen`), pengambilan & validasi jarak lokasi GPS ke lab (`lokasiService.ts`, `geo.ts`), fitur presensi QR Code, penanganan kondisi perangkat (izin/GPS/offline), serta perbaikan mekanisme QR & menu presensi. | `CheckInScreen.tsx`, `lokasiService.ts`, `attendanceService.ts`, `utils/geo.ts`, `QrPresensi.tsx`, `QrScannerPresensi.tsx` | `feat/presensi-lokasi` |
| Naufal Rayan Attallah | Programmer | SRS-29, 30 | Pengelolaan koordinat & radius lokasi lab (input manual & GPS, validasi radius 10–200 m), sinkronisasi akurasi GPS, dan pembersihan lab nonaktif. *(Layar lamanya kemudian digantikan oleh Master Lab Aslab di Sprint 4.)* | `labService.ts` *(dan `LabLocationScreen.tsx` sebelum digantikan Master Lab)* | `feat/lokasi-lab-refresh` |
| Akmal Kafli Anan | Programmer | SRS-31, 32, 33 | Tab Peta interaktif praktikan & asisten (`MapsScreen`), `app.config.ts` (Google Maps API key via env), penanda lab & posisi pengguna real-time, panel info aktivitas & jarak lab; **tambahan commit:** pengubahan tab Jadwal menjadi `AsistenHomeScreen` & jadwal berkelompok di `HomeScreen`, pengelompokan status sesi (`kelompokSesi.ts`), tutup otomatis sesi lupa-ditutup (di aplikasi dan di server via cron, tepat saat jam selesai), anti-bentrok presensi manual vs izin, dan perbaikan banner lokasi/offline. | `MapsScreen.tsx`, `AsistenHomeScreen.tsx`, `src/components/peta/`, `usePosisiPengguna.ts`, `labActivityService.ts`, `utils/aktivitasLab.ts`, `utils/kelompokSesi.ts`, `app.config.ts` | `feat/peta-lab`, `fix/review-sprint3` |
| Aqiatillah Rezi Zhafran | Programmer | SRS-34, 35, 36 | Registrasi izin & token push (`pushTokens`, `notificationService.ts`, `useNotifikasi.ts`), notifikasi peristiwa (buka sesi, jadwal baru/diubah, pengingat jadwal, izin diterima/ditolak), tap notifikasi ke layar tujuan; **tambahan commit:** kotak masuk notifikasi (`NotificationContext`, `NotificationsScreen`, `NotificationButton`) dengan hapus otomatis 3 hari, serta perapian UI Home, Kelola Sesi, Rekap, Izin, dan Riwayat. | `notificationService.ts`, `NotificationContext.tsx`, `NotificationsScreen.tsx`, `NotificationButton.tsx`, `useNotifikasi.ts` | `feat/push-notif`, `fix/review-sprint3` |

### Sprint 4

| Anggota | Peran | SRS | Cakupan (SRS & Realisasi Commit) | File Utama | Branch |
|---|---|---|---|---|---|
| **Naufal Rayan Attallah** | **Project Manager** | SRS-37 + Integrasi | Penambahan role `aslab` & kontrol akses dasar, penetapan kontrak integrasi Sprint 4, review & merge PR #37–#55, serta koordinasi pengujian lintas peran. | `src/lib/constants.ts`, `src/lib/types.ts`, `src/navigation/RoleGuard.tsx`, `firestore.rules` | `feat/sprint4-integration`, `main` |
| Akmal Kafli Anan | Programmer | SRS-38, 39 | Master Lab Aslab (daftar, form tambah/ubah, arsip, bulk import `.xlsx` + preview per baris), navigasi tab Aslab (`src/app/aslab/`), rules `labs` & `labNames`, mode uji Firebase Emulator (`seed-emulator.mjs`, `labSchema.test.mjs`, `firestore.rules.test.mjs`); **tambahan commit:** fitur tab **Kelola Pengguna** (`KelolaUserScreen`, `/api/users`, `/api/users/suspend` untuk tangguhkan/hapus akun & aksi massal), optimasi baca Firestore klien saat kuota ketat, endpoint & tombol **Bebaskan Denda** (`/api/late-fees/waive`), pembatasan akurasi GPS ≤ 100 m, penutupan sesi wajib lewat backend, simpan template `.xlsx` ke folder pilihan, perketatan `firestore.rules`, dan pembaruan `docs/database/KOLEKSI_FIRESTORE.md`. | `LabManagementScreen.tsx`, `LabFormScreen.tsx`, `LabBulkImportScreen.tsx`, `KelolaUserScreen.tsx`, `labManagementService.ts`, `labTemplateService.ts`, `userManagementService.ts`, `utils/labSchema.ts`, `backend/src/lib/kelolaUser.ts`, `backend/src/app/api/users/*`, `backend/src/app/api/late-fees/waive/route.ts`, `scripts/seed-emulator.mjs`, `tests/labSchema.test.mjs`, `tests/firestore.rules.test.mjs` | `feat/aslab-lab-management`, `feat/kelola-user`, `fix/aslab-baca-data-kuota-habis`, `feat/aslab-denda-hardening` |
| Hadrian Shandhy Yudha | Programmer | SRS-40, 41 | Bulk/single account import & distribusi praktikan via Excel dengan review per baris, distribusi Asprak & Papan Asprak, pemindahan anggota antar kelas, layar hub distribusi & endpoint backend distribusi; **tambahan commit:** penyempurnaan Master Kelas per kelas induk, komponen `Segmen`, penyeragaman header tab semua peran, ringkasan Dashboard Aslab, filter kelas & pengaman hapus akun di Kelola Pengguna, serta perbaikan dropdown izin. | `LabDistributionScreen.tsx`, `ImportPraktikanScreen.tsx`, `DistribusiPraktikanScreen.tsx`, `DistribusiAsprakScreen.tsx`, `PapanAsprakScreen.tsx`, `PindahAnggotaScreen.tsx`, `Segmen.tsx`, `labDistributionService.ts`, `utils/excelPraktikan.ts`, `utils/excelAsprak.ts`, `utils/acakKelompok.ts`, `backend/src/lib/distribusi.ts`, `backend/src/app/api/distribusi/*` | `feat/aslab-distribution`, `ui/design` |
| Damar Ilham Adhitama | Programmer | SRS-42, 43, 44 | Dashboard Aslab (ringkasan lab, praktikan, sesi berjalan/berikutnya, aktivitas, denda, filter waktu), pengelolaan & sinkronisasi sesi Asprak (`ManageSessionScreen`, `ManualAttendanceScreen`, `RecapScreen`, `SessionDetailScreen`), serta mekanisme grace period & evaluasi denda keterlambatan (`lateFeeService.ts`, `rekap.ts`). | `AslabDashboardScreen.tsx`, `aslabDashboardService.ts`, `lateFeeService.ts`, `ManageSessionScreen.tsx`, `utils/rekap.ts`, `src/app/aslab/dashboard.tsx` | `feat/aslab-dashboard-late-fees` |
| Aqiatillah Rezi Zhafran | Programmer | SRS-45, 46 | Pembangunan server **Backend Next.js (Vercel)** (`backend/`), integrasi Midtrans Sandbox (`/api/payments/create`, `/api/payments/webhook`, `/api/payments/sync`), layar Tagihan & Riwayat Pembayaran persisten (`PaymentScreen`, `PaymentHistoryScreen`), notifikasi tagihan/pembayaran (`/api/late-fees/notify`), dan `tests/payment.test.mjs`; **tambahan commit:** pengamanan server-side P1 (`/api/late-fees/evaluate`, `/api/sessions/close`, `/api/notifications/send`, subkoleksi `peserta` kelas, pembatasan layar Asprak read-only), fitur **Master Kelas Aslab** (`MasterKelasScreen`, `/api/distribusi/kelas`, `/api/distribusi/assign-praktikan`, koleksi `enrollments`, cakupan `praktikumIds`/`labCodes` Aslab, kode kelas fleksibel A1–F2/A–E, cek bentrok jadwal Asprak), `tests/securityP1.test.mjs`, serta pembersihan minor & penghapusan fitur lupa password. | `backend/`, `PaymentScreen.tsx`, `PaymentHistoryScreen.tsx`, `MasterKelasScreen.tsx`, `paymentService.ts`, `utils/paymentFormat.ts`, `tests/payment.test.mjs`, `tests/securityP1.test.mjs` | `feat/midtrans-payment`, `fix/midtrans-payment`, `fix/asprak-integrity`, `fix/minor-fitur` |

---

## Struktur Folder
### Root Project

```text
PPKApp-PresensiPraktikum/
├── ai/                         # Model sentimen EDOM lokal untuk klasifikasi alasan izin
├── assets/                     # Ikon aplikasi, splash screen, dan gambar ilustrasi
├── backend/                    # Server backend Next.js 15 + Firebase Admin SDK (Vercel)
├── docs/
│   └── database/
│       └── KOLEKSI_FIRESTORE.md # Dokumentasi lengkap koleksi Cloud Firestore (Sprint 1–4)
├── plugins/
│   └── withFirebaseBom.js      # Plugin Expo untuk menyelaraskan Firebase BOM Android
├── scripts/
│   ├── gen_themes.py           # Generator palet warna WCAG AA untuk src/constants/themes.ts
│   └── seed-emulator.mjs       # Script seeding data uji untuk Firebase Emulator
├── src/                        # Kode utama aplikasi mobile Expo / React Native
├── tests/                      # Unit test rules, skema lab, Midtrans, dan validasi P1
│   ├── firestore.rules.test.mjs
│   ├── labSchema.test.mjs
│   ├── payment.test.mjs
│   └── securityP1.test.mjs
├── app.config.ts               # Konfigurasi dinamis Expo (Google Maps API key & expo-location)
├── app.json                    # Konfigurasi statis Expo
├── eas.json                    # Konfigurasi EAS Build
├── firebase.json               # Konfigurasi emulator & deployment rules/indexes Firebase
├── firestore.indexes.json      # Definisi composite index Firestore
├── firestore.rules             # Security Rules Cloud Firestore
├── package.json                # Dependency dan script npm proyek mobile
└── README.md
```

### Aplikasi Mobile (`src/`)

```text
src/
├── app/                        # Route berbasis file Expo Router
│   ├── _layout.tsx             # Root layout + AuthProvider & NotificationProvider
│   ├── index.tsx               # Gerbang redirect awal berdasarkan peran pengguna
│   ├── login.tsx               # Halaman login
│   ├── register.tsx            # Halaman registrasi (praktikan & asisten terdaftar)
│   ├── profile.tsx             # Profil akun (ubah nama & password)
│   ├── notifications.tsx       # Kotak masuk notifikasi
│   ├── kelas.tsx               # Daftar kelas yang diampu Asprak
│   ├── session-form.tsx        # Form tambah / ubah jadwal sesi
│   ├── presensi-manual.tsx     # Pencatatan presensi manual oleh Asprak
│   ├── pembayaran-selesai.tsx  # Deep-link callback setelah pembayaran Midtrans
│   ├── session/[id].tsx        # Detail sesi praktikum
│   ├── praktikan/              # Tab Praktikan: home, peta, presensi, izin, riwayat
│   ├── asisten/                # Tab Asisten: home, peta, kelola, rekap, izin
│   ├── aslab/                  # Tab Aslab: dashboard, labs (daftar/form/import), kelas, pengguna, distribusi
│   ├── distribusi/             # Alur distribusi Aslab: praktikan, kelompok, asprak, papan-asprak, pindah
│   └── pembayaran/             # Layar tagihan denda & riwayat pembayaran praktikan
├── screens/                    # Implementasi layar (31 layar aktif)
│   ├── LoginScreen.tsx, RegisterScreen.tsx, ProfileScreen.tsx
│   ├── HomeScreen.tsx, AsistenHomeScreen.tsx, AslabDashboardScreen.tsx
│   ├── CheckInScreen.tsx, ManualAttendanceScreen.tsx, HistoryScreen.tsx, RecapScreen.tsx
│   ├── ManageClassScreen.tsx, ManageSessionScreen.tsx, SessionDetailScreen.tsx, SessionFormScreen.tsx
│   ├── LeaveRequestScreen.tsx, LeaveReviewScreen.tsx, MapsScreen.tsx, NotificationsScreen.tsx
│   ├── LabManagementScreen.tsx, LabFormScreen.tsx, LabBulkImportScreen.tsx, MasterKelasScreen.tsx
│   ├── LabDistributionScreen.tsx, ImportPraktikanScreen.tsx, DistribusiPraktikanScreen.tsx
│   ├── DistribusiAsprakScreen.tsx, PapanAsprakScreen.tsx, PindahAnggotaScreen.tsx, KelolaUserScreen.tsx
│   └── PaymentScreen.tsx, PaymentHistoryScreen.tsx
├── components/                 # Komponen UI reusable
│   ├── Card.tsx, ConfirmModal.tsx, EmptyState.tsx, ErrorState.tsx, LoadingState.tsx
│   ├── FloatingTabBar.tsx, KelompokHeader.tsx, PemilihTema.tsx, PilihKodeGeser.tsx
│   ├── PrimaryButton.tsx, ScreenHeader.tsx, Segmen.tsx, SelectField.tsx, StatusBadge.tsx
│   ├── SuccessBottomSheet.tsx, QrPresensi.tsx, QrScannerKamera.tsx, QrScannerPresensi.tsx
│   ├── distribusi/             # DistribusiUI.tsx, GuardDistribusi.tsx
│   ├── lab/                    # FieldInput.tsx, LabFormFields.tsx
│   └── peta/                   # KondisiBanner.tsx, LabInfoSheet.tsx, PenandaPeta.tsx, PosisiInfoSheet.tsx
├── context/                    # State global: AuthContext.tsx, NotificationContext.tsx
├── navigation/                 # RoleGuard, RoleTabs, tabConfig, AuthLoadingGate, & tombol header
├── hooks/                      # useAutoScrollKeInput, useNamaKelas, useNotifikasi, usePosisiPengguna, useScrollKeFieldFokus
├── lib/                        # firebase.ts, constants.ts, types.ts, temaTersimpan.ts
├── constants/                  # theme.ts, themes.ts (multi-tema light & dark)
├── types/                      # Deklarasi tipe tambahan (sentiment-js.d.ts)
├── utils/                      # Helper murni: acakKelompok, aktivitasLab, excelAsprak, excelPraktikan, format, geo, kelompokSesi, kodePresensi, labSchema, namaRingkas, paymentFormat, rekap
└── services/                   # Lapisan akses Firestore, Backend API, Lokasi, Notifikasi, & AI
    ├── aiService.ts, aslabDashboardService.ts, attendanceService.ts, authService.ts
    ├── classService.ts, historyService.ts, jadwalService.ts, labActivityService.ts
    ├── labDistributionService.ts, labManagementService.ts, labService.ts, labTemplateService.ts
    ├── lateFeeService.ts, leaveService.ts, lokasiService.ts, notificationService.ts
    ├── paymentService.ts, serviceUtils.ts, sessionCodeService.ts, sessionService.ts
    └── userManagementService.ts
```

### Model AI Lokal (`ai/`)

Berjalan sepenuhnya secara lokal di perangkat untuk membantu asisten membaca sentimen alasan izin:

```text
ai/
├── model-edom.json             # Data model klasifikasi sentimen EDOM (positif / netral / negatif)
├── sentiment.js                # Classifier JavaScript yang dipanggil oleh src/services/aiService.ts
├── requirements.txt            # Daftar dependensi Python (scikit-learn, numpy, dll.) bila model dilatih ulang
└── README.md                   # Panduan penggunaan dan catatan pelatihan model
```

### Backend Terpercaya (`backend/`)

```text
backend/
├── src/
│   ├── app/
│   │   ├── layout.tsx          # Root layout halaman status backend
│   │   ├── page.tsx            # Halaman ringkasan layanan & daftar endpoint aktif
│   │   └── api/
│   │       ├── health/route.ts                     # Cek status layanan & konfigurasi env
│   │       ├── distribusi/
│   │       │   ├── kelas/route.ts                  # CRUD kelas (A1–F2 / A–E)
│   │       │   ├── import-praktikan/route.ts       # Bulk/single buat akun Auth + profil + enroll
│   │       │   ├── assign-praktikan/route.ts       # Masukkan praktikan lama ke kelas via NIM
│   │       │   ├── asprak/route.ts                 # Distribusi Asprak ke kelas (cek bentrok)
│   │       │   ├── pindah/route.ts                 # Pindah anggota antar kelas
│   │       │   └── anggota/route.ts                # Lihat & keluarkan anggota kelas
│   │       ├── sessions/
│   │       │   └── close/route.ts                  # Tutup sesi + rekonsiliasi denda server
│   │       ├── cron/
│   │       │   └── close-sessions/route.ts         # Tutup otomatis sesi yang jam selesainya lewat (dipanggil cron)
│   │       ├── late-fees/
│   │       │   ├── evaluate/route.ts               # Evaluasi keterlambatan & buat tagihan denda
│   │       │   ├── notify/route.ts                 # Kirim notifikasi tagihan denda (idempoten)
│   │       │   └── waive/route.ts                  # Pembebasan denda oleh Aslab (status waived)
│   │       ├── payments/
│   │       │   ├── create/route.ts                 # Buat transaksi Midtrans Snap
│   │       │   ├── webhook/route.ts                # Callback HTTP Notification Midtrans
│   │       │   └── sync/route.ts                   # Sinkronisasi status via Midtrans Status API
│   │       ├── notifications/
│   │       │   └── send/route.ts                   # Kirim inbox + Expo Push untuk kelas Asprak
│   │       └── users/
│   │           ├── route.ts                        # Daftar & hapus permanen pengguna (Auth + Firestore)
│   │           └── suspend/route.ts                # Tangguhkan / aktifkan kembali akun
│   └── lib/
│       ├── firebaseAdmin.ts    # Inisialisasi Firebase Admin SDK & verifikasi Bearer ID Token
│       ├── cors.ts             # Helper header CORS & respons JSON standar
│       ├── distribusi.ts       # Logika bisnis kelas, import akun, enrollment, & pindah anggota
│       ├── lateFees.ts         # Evaluasi grace period, backfill denda saat tutup sesi
│       ├── midtrans.ts         # Klien Midtrans Snap/Status API & verifikasi signature SHA-512
│       ├── paymentProcessor.ts # Pemrosesan transaksi idempoten & update status payments/lateFees
│       ├── notifications.ts    # Pengiriman inbox Firestore & Expo Push Notification server-side
│       ├── kelolaUser.ts       # Logika daftar, penangguhan, dan penghapusan akun oleh Aslab
│       ├── p1Validation.ts     # Validasi murni kode kelas, cakupan Aslab, & bentrok jadwal
│       └── ttlCache.ts         # Cache TTL in-memory untuk menghemat kuota read Firestore
├── .env.example                # Contoh environment variable server (Midtrans, Firebase Admin, CRON_SECRET)
├── vercel.json                 # Jadwal Vercel Cron untuk /api/cron/close-sessions
├── next.config.mjs             # Konfigurasi Next.js
├── package.json                # Dependency backend (next 15, firebase-admin 13)
└── README.md                   # Panduan lokal & deploy Vercel
```

---

## Penjelasan Backend

Folder `backend/` adalah layanan **Next.js ** yang di-deploy ke **Vercel** dan memakai **Firebase Admin SDK**. Backend ini menjadi lapisan terpercaya (*trusted server*) untuk seluruh operasi sensitif yang tidak dilakukan langsung oleh aplikasi mobile:

- **Keamanan kredensial:** `MIDTRANS_SERVER_KEY`, `CRON_SECRET`, dan kredensial `FIREBASE_SERVICE_ACCOUNT_JSON` hanya hidup di environment server, tidak pernah masuk bundle aplikasi atau Git.
- **Otorisasi server-side:** Setiap request dari aplikasi wajib membawa header `Authorization: Bearer <Firebase ID Token>`. Backend memverifikasi token, mengecek status akun (`suspended`), peran (`aslab` / `asisten` / `praktikan`), dan cakupan mata kuliah/lab dari database—bukan mempercayai payload klien.
- **Integritas data & idempotency:** Nominal pembayaran selalu dibaca dari `lateFees/{invoiceId}` di Firestore, webhook diverifikasi dengan SHA-512 (`timingSafeEqual`) + konfirmasi ulang ke Midtrans Status API, dan pembuatan denda/pembayaran menggunakan kunci transaksional agar tidak terjadi duplikasi.

### Daftar Endpoint API

| Kelompok | Endpoint | Aktor | Fungsi yang Ditangani |
|---|---|---|---|
| **Kesehatan** | `GET /api/health` | Publik | Memeriksa status server, mode Midtrans (`sandbox`/`production`), ketersediaan secret, dan daftar route aktif. |
| **Distribusi & Kelas** | `POST`, `DELETE /api/distribusi/kelas` | Aslab / Asprak | Menambah dan menghapus kelas dengan kode fleksibel (`A1`–`F2` / `A`–`E`) sesuai cakupan mata kuliah. |
| | `POST /api/distribusi/import-praktikan` | Aslab | Bulk/single import praktikan: membuat akun Firebase Auth, profil `users/{uid}`, klaim `nimIndex`, dan `enrollments` (aturan 1 kelas per matkul). |
| | `POST /api/distribusi/assign-praktikan` | Aslab | Menempatkan praktikan yang sudah punya akun ke kelas berdasarkan NIM tanpa password. |
| | `POST /api/distribusi/asprak` | Aslab | Menugaskan Asprak ke kelas dengan pemeriksaan bentrok jadwal antar sesi. |
| | `POST /api/distribusi/pindah` | Aslab | Memindahkan anggota antar kelas secara atomik dengan cek bentrok & sinkronisasi `enrollments` tanpa mengubah riwayat sesi. |
| | `GET`, `DELETE /api/distribusi/anggota` | Aslab | Mengambil daftar anggota kelas dan mengeluarkan anggota dari kelas. |
| **Sesi & Denda** | `POST /api/sessions/close` | Asprak / Aslab | Menutup sesi secara resmi di server sekaligus melakukan rekonsiliasi/backfill seluruh tagihan denda keterlambatan sesi tersebut. |
| | `GET`, `POST /api/cron/close-sessions` | Penjadwal (Vercel Cron) | Menutup otomatis sesi `dibuka` yang jam selesainya sudah lewat (maks. 15 sesi per panggilan) dan merekonsiliasi denda. Wajib header `Authorization: Bearer <CRON_SECRET>`; tanpa `CRON_SECRET` di server, semua panggilan ditolak (503). |
| | `POST /api/late-fees/evaluate` | Praktikan / Asprak | Mengevaluasi keterlambatan presensi terhadap `graceMenit` lab dan membuat tagihan denda idempoten di `lateFees/`. |
| | `POST /api/late-fees/notify` | Asprak / Aslab | Mengirim notifikasi tagihan denda baru ke pemilik tagihan secara idempoten. |
| | `POST /api/late-fees/waive` | Aslab | Membebaskan tagihan berstatus `unpaid` menjadi `waived` (dengan alasan) tanpa mengubah catatan kehadiran di `attendances`. |
| **Pembayaran** | `POST /api/payments/create` | Praktikan | Membaca nominal dari `lateFees/{invoiceId}`, memverifikasi kepemilikan, mengunci transaksi, dan membuat token + URL Midtrans Snap. |
| | `POST /api/payments/webhook` | Midtrans | Menerima HTTP Notification Midtrans, memverifikasi SHA-512 `signature_key` + Status API, memperbarui `payments` & `lateFees`, lalu mengirim notifikasi hasil. |
| | `POST /api/payments/sync` | Praktikan | Menyinkronkan status transaksi secara manual ke Midtrans Status API saat pengguna kembali ke aplikasi. |
| **Notifikasi** | `POST /api/notifications/send` | Asprak | Menulis kotak masuk notifikasi dan mengirim Expo Push Notification ke peserta kelas yang diampu. |
| **Pengguna** | `GET`, `DELETE /api/users` | Aslab | Membaca daftar akun Asprak & praktikan serta menghapus akun secara permanen (Firebase Auth + Firestore). |
| | `POST /api/users/suspend` | Aslab | Menangguhkan (`suspended: true` + `disabled` di Auth) atau mengaktifkan kembali akun pengguna. |

### Modul Inti (`backend/src/lib/`)

| File | Tanggung Jawab |
|---|---|
| `firebaseAdmin.ts` | Singleton Firebase Admin SDK (`auth` & `firestore`), verifikasi Bearer token, `HttpError`, dan deteksi kuota Firestore habis. |
| `distribusi.ts` | Validasi & eksekusi CRUD kelas, pembuatan akun praktikan massal, penempatan via NIM, distribusi Asprak, pindah anggota, serta resolusi cakupan `praktikumIds`/`labCodes` Aslab. |
| `lateFees.ts` | Perhitungan keterlambatan berbasis waktu server (`openedAt`/jadwal) & `graceMenit` lab, pembuatan invoice idempoten (terlambat dan alpha), dan rekonsiliasi saat penutupan sesi. |
| `midtrans.ts` | Pemanggilan Midtrans Snap & Status API serta verifikasi `signature_key` SHA-512 (`timingSafeEqual`). |
| `paymentProcessor.ts` | Pemetaan status Midtrans ke status aplikasi (`pending`/`success`/`failed`) dan pembaruan atomik `payments` & `lateFees`. |
| `notifications.ts` | Penyimpanan dokumen inbox Firestore dan pengiriman batch Expo Push Notification. |
| `kelolaUser.ts` | Otorisasi Aslab untuk melihat daftar pengguna, menangguhkan/mengaktifkan akun, dan penghapusan permanen. |
| `p1Validation.ts` | Fungsi validasi murni (kode kelas `A1`–`F2`, cakupan matkul Aslab, bentrok jadwal) yang diuji di `tests/securityP1.test.mjs`. |
| `ttlCache.ts` & `cors.ts` | Cache in-memory singkat untuk menekan jumlah read Firestore serta pembungkus header CORS/JSON. |

---

## Ketergantungan & Solusi Paralel

Karena pengembangan melibatkan 5 anggota yang bekerja bersamaan di branch terpisah pada setiap sprint, ketergantungan lintas modul dikelola dengan kontrak data dan lapisan abstraksi berikut:

| Ketergantungan | Sprint / SRS Terkait | Solusi Paralel yang Diterapkan |
|---|---|---|
| Semua layar butuh identitas & peran pengguna | Sprint 1–4 (SRS-01, 11, 12, 37) | Menggunakan `AuthContext` dan `RoleGuard` terpusat; pada awal sprint disediakan stub `useAuth()` / data dummy sehingga layar lain dapat dikerjakan sebelum modul autentikasi & role `aslab` selesai di-merge. |
| Banyak layar membaca daftar sesi, kelas, & lab secara bersamaan | Sprint 1–4 (SRS-03, 13, 17, 23, 32, 42) | Seluruh layar mengakses data melalui lapisan `src/services/` (`sessionService`, `classService`, `labManagementService`, `labActivityService`) dengan listener real-time Firestore dan cache singkat agar status konsisten tanpa state salinan. |
| Presensi GPS & Peta bergantung pada koordinat koleksi `labs` | Sprint 3 (SRS-27, 29, 31) | Koordinat awal lab (`lat`, `lng`, `radiusMeter`) disiapkan sejak hari pertama Sprint 3 dengan kontrak field terkunci, sehingga presensi lokasi, peta interaktif, dan pengaturan lokasi dapat dikembangkan & diuji secara mandiri. |
| Pengaturan notifikasi & event pemicu menyentuh alur sesi, izin, & pembayaran | Sprint 3–4 (SRS-35, 46) | Kontrak fungsi notifikasi (`notificationService.ts` di klien & `sendServerNotification` di backend) dikunci sejak awal; operasi lintas-pengguna dipusatkan ke endpoint backend `/api/notifications/send` dan `/api/late-fees/notify`. |
| Distribusi Excel & Master Kelas butuh data lab valid dan pembuatan akun Auth | Sprint 4 (SRS-38, 40, 41) | Pemisahan tegas antara Master Lab (`labs` + `labNames`), Master Kelas (`classes` + `enrollments`), dan backend Admin SDK (`/api/distribusi/*`) dengan kontrak payload/respons yang disepakati sebelum integrasi. |
| Pembayaran Midtrans bergantung pada struktur tagihan denda | Sprint 4 (SRS-44, 45, 46) | Kontrak koleksi `lateFees/{sessionId}_{userId}` (ID deterministik, nominal, status `unpaid`/`pending`/`paid`/`waived`) dikunci di awal sehingga evaluasi denda dan pembayaran Midtrans dapat dibangun paralel tanpa saling menunggu. |
| Perubahan `firestore.rules` berpotensi memblokir fitur anggota lain | Sprint 2–4 (SRS-22, 27, 37, 45) | Setiap anggota menguji blok rules-nya secara lokal memakai Firebase Emulator (`npm run test:rules` & `npm run emulator`), sementara integrasi dan deploy rules final dikoordinasikan oleh PM setelah merge. |
