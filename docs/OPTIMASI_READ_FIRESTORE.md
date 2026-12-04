# Optimasi Read Firestore

Ringkasan perubahan untuk menekan jumlah read harian (kuota Spark: 50.000 read/hari, termasuk read dari backend Admin SDK).

| # | Perubahan | File |
|---|-----------|------|
| 1 | Dashboard Aslab tidak lagi mendengarkan seluruh `sessions` dan `lateFees`; dibatasi jendela bulan berjalan + 14 hari | `aslabDashboardService.ts`, `lateFeeService.ts` |
| 2 | Daftar kelas/praktikum dibaca sekali dan di-cache 5 menit (sebelumnya tiap layar membaca seluruh `classes`) | `classService.ts`, `serviceUtils.ts`, `KelolaUserScreen.tsx` |
| 3 | Layar Rekap & Presensi Manual hanya mendengarkan izin untuk sesi terpilih | `sessionService.ts`, `RecapScreen.tsx`, `ManualAttendanceScreen.tsx` |
| 4 | Tutup otomatis sesi lupa-ditutup diberi jeda 10 menit per sesi (sebelumnya bisa diulang tiap menit) | `sessionService.ts` |
| 5 | Kotak masuk notifikasi: 50 -> 20 dokumen | `notificationService.ts` |
| 6 | Tab Peta: jendela sesi 7 -> 3 hari (`JENDELA_HARI`) | `aktivitasLab.ts`, `LabInfoSheet.tsx` |
| 7 | Backend evaluasi denda: cache pengaturan denda, grace lab, dan role pemanggil; sesi tidak dibaca dua kali | `backend/src/lib/lateFees.ts`, `ttlCache.ts` |
| 8 | Backend tutup sesi: presensi tepat waktu tidak lagi membuka transaksi (hemat 2 read per presensi) | `backend/src/lib/lateFees.ts` |

Nilai yang bisa disetel: `JENDELA_HARI`, `HARI_KE_DEPAN_DASHBOARD`, `BATAS_NOTIF_INBOX`, `TTL_SEMUA_KELAS_MS`, `JEDA_ULANG_TUTUP_OTOMATIS_MS`.
