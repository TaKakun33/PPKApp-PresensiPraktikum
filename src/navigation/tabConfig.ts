// FILE AKMAL (feat/auth-leave-ai) — SRS-12. Daftar tab per peran.
// Menambah tab baru = tambah satu entri di sini + satu file route di src/app/<peran>/<name>.tsx.
import type Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';

type IoniconsName = ComponentProps<typeof Ionicons>['name'];

export type TabDef = { name: string; title: string; icon: IoniconsName };

export const PRAKTIKAN_TABS: TabDef[] = [
  { name: 'home', title: 'Home', icon: 'home-outline' },
  { name: 'peta', title: 'Peta', icon: 'map-outline' },
  { name: 'presensi', title: 'Presensi', icon: 'qr-code' },
  { name: 'izin', title: 'Izin', icon: 'document-text-outline' },
  { name: 'riwayat', title: 'Riwayat', icon: 'time-outline' },
];

export const ASISTEN_TABS: TabDef[] = [
  { name: 'home', title: 'Home', icon: 'home-outline' },
  { name: 'peta', title: 'Peta', icon: 'map-outline' },
  { name: 'kelola', title: 'Kelola Sesi', icon: 'settings-outline' },
  { name: 'rekap', title: 'Rekap', icon: 'list-outline' },
  { name: 'izin', title: 'Izin', icon: 'document-text-outline' },
];

// SRS-38/39 (Akmal): navbar Aslab. `labs` = Master Lab (folder src/app/aslab/labs berisi Stack: daftar, form, bulk).
// `dashboard` (SRS-42, Damar) dan `distribusi` (SRS-40/41, Yuda) masih layar sementara sampai fiturnya masuk;
// saat siap, cukup ganti isi file route-nya. Perubahan tab dikoordinasikan dengan PM (tabConfig milik PM).
export const ASLAB_TABS: TabDef[] = [
  { name: 'dashboard', title: 'Dashboard', icon: 'grid-outline' },
  { name: 'labs', title: 'Lab', icon: 'flask-outline' },
  { name: 'kelas', title: 'Kelas', icon: 'school-outline' },
  { name: 'pengguna', title: 'Pengguna', icon: 'person-circle-outline' },
  { name: 'distribusi', title: 'Distribusi', icon: 'people-outline' },
];
