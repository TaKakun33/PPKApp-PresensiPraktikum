// Cache memori sederhana (per instance serverless yang masih "hangat") untuk data Firestore yang jarang berubah.
// Setiap evaluasi denda sebelumnya membaca ulang pengaturan denda, dokumen lab, dan profil pemanggil; dengan cache
// ini panggilan berurutan dalam beberapa menit cukup membaca dokumen presensi/izin/tagihan yang memang berubah.
// Cache TIDAK dipakai untuk keputusan yang harus selalu segar (status sesi, presensi, izin, tagihan).

type Entri<T> = { kedaluwarsa: number; nilai: T };

export function buatTtlCache<T>(ttlMs: number, maksEntri = 200) {
  const isi = new Map<string, Entri<T>>();

  return {
    async ambil(kunci: string, muat: () => Promise<T>): Promise<T> {
      const sekarang = Date.now();
      const ada = isi.get(kunci);
      if (ada && ada.kedaluwarsa > sekarang) return ada.nilai;

      const nilai = await muat();
      if (isi.size >= maksEntri) {
        const tertua = isi.keys().next().value;
        if (tertua !== undefined) isi.delete(tertua);
      }
      isi.set(kunci, { kedaluwarsa: sekarang + ttlMs, nilai });
      return nilai;
    },
    hapus(kunci: string) {
      isi.delete(kunci);
    },
  };
}
