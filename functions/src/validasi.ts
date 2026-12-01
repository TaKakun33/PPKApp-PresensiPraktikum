// Validasi ulang di server. Aturannya SAMA dengan src/utils/excelPraktikan.ts di aplikasi,
// tapi server tidak memercayai hasil validasi aplikasi: semua baris diperiksa lagi di sini.

export const KODE_KELAS = ['A', 'B', 'C', 'D', 'E'] as const;
export const MAKS_BARIS = 500;
export const PASSWORD_MIN = 6;
const POLA_NIM = /^[0-9]{5,20}$/;
const POLA_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const POLA_JOB_ID = /^[A-Za-z0-9_-]{8,100}$/;

export type BarisPraktikan = { nama: string; nim: string; email: string; password: string; kelas: string };

export type PermintaanImport = { jobId: string; praktikum: string; rows: BarisPraktikan[] };

/** Sama persis dengan slugPraktikum() di src/services/classService.ts (bagian ID dokumen kelas). */
export function slugPraktikum(praktikum: string): string {
  return praktikum
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '');
}

const teks = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

/** Bentuk body harus benar; kalau tidak, seluruh permintaan ditolak (400). */
export function bacaPermintaan(body: unknown): PermintaanImport | string {
  if (!body || typeof body !== 'object') return 'Body harus JSON.';
  const b = body as Record<string, unknown>;
  const jobId = teks(b.jobId);
  const praktikum = teks(b.praktikum);
  if (!POLA_JOB_ID.test(jobId)) return 'jobId tidak valid.';
  if (!praktikum || !slugPraktikum(praktikum)) return 'Praktikum wajib diisi.';
  if (!Array.isArray(b.rows) || b.rows.length === 0) return 'Tidak ada baris yang dikirim.';
  if (b.rows.length > MAKS_BARIS) return `Maksimal ${MAKS_BARIS} baris per import.`;

  const rows = b.rows.map((r) => {
    const x = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
    return {
      nama: teks(x.nama),
      nim: teks(x.nim),
      email: teks(x.email).toLowerCase(),
      // Password tidak di-trim: spasi bisa jadi bagian password.
      password: typeof x.password === 'string' ? x.password : teks(x.password),
      kelas: teks(x.kelas).toUpperCase(),
    };
  });
  return { jobId, praktikum, rows };
}

/** Masalah satu baris (kosong = valid). Pesan dalam Bahasa Indonesia, tampil di layar hasil. */
export function masalahBaris(d: BarisPraktikan): string[] {
  const m: string[] = [];
  if (!d.nama) m.push('Nama kosong');
  else if (d.nama.length > 100) m.push('Nama terlalu panjang');
  if (!POLA_NIM.test(d.nim)) m.push('NIM harus 5–20 digit angka');
  if (!POLA_EMAIL.test(d.email)) m.push('Format email tidak valid');
  if (d.password.length < PASSWORD_MIN) m.push(`Password minimal ${PASSWORD_MIN} karakter`);
  if (!(KODE_KELAS as readonly string[]).includes(d.kelas)) m.push('Kelas harus A–E');
  return m;
}

/** NIM/email yang muncul lebih dari sekali dalam satu permintaan. */
export function cariDuplikat(rows: BarisPraktikan[]): { nim: Set<string>; email: Set<string> } {
  const hitung = (nilai: string[]) => {
    const n = new Map<string, number>();
    for (const v of nilai) if (v) n.set(v, (n.get(v) ?? 0) + 1);
    return new Set([...n].filter(([, c]) => c > 1).map(([v]) => v));
  };
  return { nim: hitung(rows.map((r) => r.nim)), email: hitung(rows.map((r) => r.email)) };
}
