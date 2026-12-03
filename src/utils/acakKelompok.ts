// Pembagian acak anggota kelas induk (A–D) ke kelompok lab (A1, A2, ...). Murni (tanpa Firestore),
// supaya bisa diuji dan dipakai ulang. `acak` bisa diganti untuk pengujian yang deterministik.

/** Acak urutan (Fisher–Yates) tanpa mengubah array asal. */
export function acakUrutan<T>(items: readonly T[], acak: () => number = Math.random): T[] {
  const hasil = [...items];
  for (let i = hasil.length - 1; i > 0; i--) {
    const j = Math.floor(acak() * (i + 1));
    [hasil[i], hasil[j]] = [hasil[j], hasil[i]];
  }
  return hasil;
}

/**
 * Acak lalu bagi rata bergiliran ke `jumlah` kelompok. Selisih ukuran antarkelompok paling banyak 1
 * (mis. 51 orang → 26 & 25). Kode kelompok = huruf kelas induk + nomor (A → A1, A2, ...).
 */
export function bagiKeKelompok<T>(
  items: readonly T[],
  hurufInduk: string,
  jumlah: number,
  acak: () => number = Math.random,
): { kode: string; anggota: T[] }[] {
  const kelompok = Array.from({ length: jumlah }, (_, i) => ({ kode: `${hurufInduk}${i + 1}`, anggota: [] as T[] }));
  acakUrutan(items, acak).forEach((item, i) => kelompok[i % jumlah].anggota.push(item));
  return kelompok;
}
