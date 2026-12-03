// SRS-41 — Bulk distribusi Asprak (Programmer 2). Template & validasi TERPISAH dari import praktikan.
// Asprak memakai akun yang SUDAH ADA (role asisten): Excel hanya berisi email akun + kelas tujuan.
// Tidak ada password dan tidak ada pembuatan akun. Backend mencari akun dari email dan menolak
// email yang tidak terdaftar / bukan Asprak (hasil tampil per baris).
import { MAKS_ASISTEN_KELAS } from '../lib/constants';
import {
  POLA_EMAIL,
  bacaSheetPertama,
  bacaTabel,
  buatXlsx,
  kodeKelasValid,
  type KeputusanBaris,
} from './excelPraktikan';

export const KOLOM_ASPRAK = ['email', 'kelas'] as const;

/** nama hanya untuk tampilan (dari daftar akun Asprak); yang dikirim ke server tetap email + kelas. */
export type DataAsprak = { email: string; kelas: string; nama?: string };

export type BarisAsprak = {
  id: string;
  nomorBaris: number; // 0 = ditambahkan manual (input tunggal)
  data: DataAsprak;
  keputusan: KeputusanBaris;
  masalah: string[];
};

export function barisAsprakDariXlsx(bytes: Uint8Array): BarisAsprak[] {
  return bacaTabel(bacaSheetPertama(bytes), KOLOM_ASPRAK).map(({ nomorBaris, sel }) => ({
    id: `r${nomorBaris}`,
    nomorBaris,
    data: { email: sel('email').trim().toLowerCase(), kelas: sel('kelas').trim().toUpperCase() },
    keputusan: 'terima',
    masalah: [],
  }));
}

export function masalahAsprak(d: DataAsprak): string[] {
  const m: string[] = [];
  if (!d.email) m.push('Email kosong');
  else if (!POLA_EMAIL.test(d.email)) m.push('Format email tidak valid');
  if (!d.kelas) m.push('Kelas kosong');
  else if (!kodeKelasValid(d.kelas)) m.push('Kode kelas tidak valid (contoh: A1–F2 atau A–E)');
  return m;
}

/**
 * Validasi semua baris yang diterima: field, pasangan email+kelas ganda, dan jumlah Asprak per kelas
 * di file ini melebihi batas. Batas yang memperhitungkan Asprak yang sudah ada di kelas dicek backend.
 */
export function validasiAsprak(baris: BarisAsprak[]): BarisAsprak[] {
  const pasangan = new Map<string, number>();
  const perKelas = new Map<string, number>();
  for (const b of baris) {
    if (b.keputusan !== 'terima') continue;
    const k = `${b.data.email}|${b.data.kelas}`;
    pasangan.set(k, (pasangan.get(k) ?? 0) + 1);
    if (b.data.kelas) perKelas.set(b.data.kelas, (perKelas.get(b.data.kelas) ?? 0) + 1);
  }
  return baris.map((b) => {
    const m = masalahAsprak(b.data);
    if (b.keputusan === 'terima') {
      if ((pasangan.get(`${b.data.email}|${b.data.kelas}`) ?? 0) > 1) m.push('Asprak ganda di kelas yang sama');
      if ((perKelas.get(b.data.kelas) ?? 0) > MAKS_ASISTEN_KELAS) {
        m.push(`Kelas ${b.data.kelas} maksimal ${MAKS_ASISTEN_KELAS} Asprak`);
      }
    }
    return { ...b, masalah: m };
  });
}

/** Template unduhan Asprak: header + contoh FIKTIF. */
export function buatTemplateAsprak(): Uint8Array {
  return buatXlsx(
    [[...KOLOM_ASPRAK], ['asprak.satu@example.com', 'A1'], ['asprak.dua@example.com', 'B1']],
    'Asprak',
  );
}
