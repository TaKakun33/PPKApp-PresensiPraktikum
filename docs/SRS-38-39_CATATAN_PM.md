# SRS-38/39 — Master Lab & Bulk Lab (Akmal) — catatan untuk PM

Branch: `feat/aslab-lab-management`. Dokumen ini melengkapi `docs/database/KOLEKSI_FIRESTORE.md` (skema `labs`).

## Fitur
- **SRS-38 Master lab** (tab *Lab* Aslab): daftar real-time, cari, filter aktif/arsip, tambah, ubah, arsip / aktifkan kembali.
  Lab diarsipkan dulu; hanya lab **arsip** yang bisa dihapus permanen oleh Aslab (rules `delete`). Lab arsip tidak tampil di peta.
- **SRS-39 Bulk/single insert lab**: tambah satu lab (form) dan Bulk Lab (template `.xlsx` → preview semua baris →
  edit / lengkapi / terima / tolak → konfirmasi → hasil per baris). Bulk lab terpisah dari bulk praktikan dan Asprak.
  Kolom `mata_kuliah` bersifat **opsional** (revisi): lab adalah ruangan fisik (B, C, D, AP) yang dipakai banyak mata kuliah
  (lihat sheet Jadwal Praktikum). Dikosongkan = ruangan tidak dibatasi; diisi (dipisah `;`) = sesi di lab itu hanya untuk mata
  kuliah yang tercantum. Brief dosen menyebut "berdasarkan satu mata kuliah": file dengan satu mata kuliah di semua baris tetap valid.
  CATATAN: selama `labMendukungKelas()` di `firestore.rules` masih ada, mengisi mata kuliah tetap membatasi sesi. Usulan ke PM:
  longgarkan/hapus aturan itu dan simpan `labId` pada kelas (`classes`).
- **Arsip**: lab arsip tetap terbaca (sesi lama, peta, presensi), tetapi **ditolak server** untuk jadwal sesi baru dan
  perubahan jadwal (`labAktif()` di `firestore.rules`; `sessionService` menolak lebih awal dengan pesan ramah).
  Sesi yang sudah dijadwalkan di lab itu tetap bisa dibuka/ditutup.
- **Relasi mata kuliah**: jadwal sesi hanya boleh di lab yang mendukung praktikum kelasnya (`labMendukungKelas()` di
  `firestore.rules`, dicek juga `sessionService.siapkanJadwal`; dropdown *Ruangan Lab* di `SessionFormScreen` hanya
  menampilkan lab yang cocok). Lab/kelas lama tanpa `mataKuliahIds`/`praktikumId` tidak dibatasi.
- **Keunikan nama lab di server**: dokumen indeks `labNames/{namaKey}` (pola `nimIndex`) dibuat/dipindah/dihapus bersama
  dokumen lab. Lab lama dapat indeks saat pertama kali diubah. Lihat `docs/database/KOLEKSI_FIRESTORE.md` bagian 4a.
- **Bulk lab**: baris yang persis sama dengan dua contoh template (L1/L2) ditandai tidak valid sampai diedit atau ditolak.
- **Simpan lab saat jaringan lambat**: timeout klien tidak membatalkan transaksi, jadi `createLab` bersifat idempotent
  (percobaan ulang dengan data identik oleh akun yang sama dianggap sukses) dan membaca ulang dokumen setelah timeout.
- **Kompatibilitas lab baru**: presensi (`CheckInScreen`) dan Kelola Lokasi Lab (`LabLocationScreen`) membaca dokumen
  `labs/{kode}` dari database, bukan daftar tetap `AP, B, C, D`.

## Keputusan terbuka yang butuh PM (PDF §11.2 "Makna lab tujuan")
Arti "lab" belum dikunci: ruangan fisik, kelompok praktikum, atau relasi kelas-lab. Implementasi sengaja **tidak
menetapkannya**: UI dan dokumen hanya memakai kata "lab"; yang disimpan hanya kode, nama, lokasi (teks), kapasitas,
koordinat, radius presensi, mata kuliah, `graceMenit`, dan status.
Satu hal di luar SRS-38/39 sudah mengandaikan lab = tempat eksklusif: `labBookings` melarang dua sesi di lab yang sama pada
slot yang sama (SRS-16, Hadrian). Bila PM memutuskan lab = kelompok, aturan bentrok itu yang perlu ditinjau, bukan master lab.
Jika keputusan sudah ada: sesuaikan teks UI (`LabManagementScreen`, `LabFormFields`), label dropdown "Ruangan Lab"
(`SessionFormScreen`, milik PM/Hadrian), dan satu paragraf ini.

### Keputusan PM yang masih terbuka
- **Peringatan sesi mendatang saat mengarsipkan lab.** Aslab tidak boleh membaca `sessions`/`labBookings` (rules +
   tes menegaskannya), jadi aplikasi belum bisa menghitung sesi mendatang di sebuah lab. Sementara, dialog arsip hanya
   mengingatkan Aslab untuk memastikan ke Asprak. Pilihan: (a) beri Aslab hak baca terbatas ke `labBookings`,
   (b) tunggu Dashboard Aslab (SRS-42) menyediakan datanya, atau (c) terima peringatan teks saja. Perlu diputuskan bersama Damar.

## Keterbatasan yang diketahui
- **Bulk lab tidak punya catatan job.** Simpan berjalan satu transaksi per baris, berurutan; hasil per baris hanya ada di
  layar. Bila aplikasi tertutup di tengah jalan, hasil itu hilang. Cara melanjutkan: unggah file yang SAMA lagi (termasuk isi kolom
  mata_kuliah). Baris yang isinya persis sama dengan lab yang sudah tersimpan oleh akun yang sama otomatis ditandai
  "Tersimpan" dan tidak disimpan ulang (`tandaiSudahTersimpan` di `labSchema.ts`); sisanya ditinjau dan disimpan seperti biasa.
  Baris yang diedit setelah tersimpan, atau lab yang dibuat akun Aslab lain, dianggap data berbeda (muncul sebagai kode/nama terdaftar).
  Maksimal 200 baris per file, jadi unggah ulang tetap murah. Catatan job tersimpan (resume otomatis) sengaja belum dibuat karena
  butuh koleksi/rules baru.
- **Library `xlsx`** dipasang dari tarball resmi SheetJS 0.20.3 (`package.json`), bukan registry npm: versi npm 0.18.5 tidak
  lagi dirawat dan punya kerentanan yang diketahui (prototype pollution, ReDoS). Setelah `git pull`, jalankan `npm install`
  (bukan `npm ci`) sekali agar `package-lock.json` ikut diperbarui, lalu commit lock itu. Cek ulang dengan `npm audit`.

## File di luar kepemilikan Akmal yang disentuh (perlu persetujuan PM — §12)
`firestore.rules` (`isAslab`, `labDataValid`, aturan `labs`, `labAktif` pada `jadwalValid`), `tabConfig.ts` (`ASLAB_TABS`),
`RoleGuard.tsx`, `app/index.tsx`, `app/_layout.tsx`, `LoginScreen.tsx`, `RegisterScreen.tsx`, `AuthLoadingGate.tsx`
(redirect Aslab → `/aslab/labs`), `jadwalService.ts` (`subscribeLabs` membuang lab arsip; `getLab` membawa `status`, `mataKuliahIds`, `graceMenit`),
`sessionService.ts` (tolak lab arsip dan lab yang tidak mendukung praktikum kelas), `SessionFormScreen.tsx` (filter dropdown lab
menurut praktikum kelas), `serviceUtils.ts` (`withTimeout` menerima callback `onTimeout`), `labService.ts` (daftar lab dinamis), `CheckInScreen.tsx`, `types.ts`
(`Lab.status`), `FloatingTabBar.tsx` (sembunyikan bar saat layar anak terbuka), `package.json` (`expo-document-picker`,
`expo-sharing`, `xlsx`, `expo-modules-core` sebagai dependensi langsung karena `labTemplateService.ts` mengimpornya).

## Belum dikerjakan / bergantung pada anggota lain
(Poin peringatan sesi mendatang sudah dirangkum di "Daftar keputusan PM" di atas.)
- `graceMenit` tersimpan per lab dan kini terbaca lewat `getLab`/`getLabLocation`, tetapi belum dipakai logika presensi mana pun;
  kontrak (per lab atau global, arti nilai `null`, penghitungan "terlambat") menunggu SRS-44 (Damar) dan PM.
- Peringatan "lab ini masih punya sesi mendatang" saat mengarsipkan butuh Aslab boleh membaca `sessions`/`labBookings`.
  Rules sekarang melarangnya (ada tes yang menegaskannya); sebaiknya diputuskan bersama Dashboard Aslab (SRS-42).

## Cara menjalankan
- Build ulang development build (ada modul native baru): `npx expo run:android`.
- Rules: `npm run test:rules` (Firebase Emulator). Cek tipe: `npx tsc --noEmit`. Lint: `npx eslint --no-cache .`.
- Logika lab (tanpa emulator): `npm run test:lab` (butuh Node >= 22.6; `.ts` dimuat lewat type-stripping bawaan Node).
- Data contoh untuk emulator: `npm run emulator` lalu `npm run seed:emulator` (opsi `-- --reset` mengosongkan dulu). Akun uji dan
  password dicetak di akhir proses.
