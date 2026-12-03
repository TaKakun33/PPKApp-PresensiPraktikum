// Ringkas nama untuk header (satu baris, ukuran huruf tetap):
// - Nama ≤ 21 karakter ditulis utuh (batas yang muat di header).
// - Lebih dari itu: 2 kata pertama lengkap, kata ke-3 dst jadi inisial; bila masih > 21 karakter,
//   kata kedua ikut disingkat ("Kristoforus Bonaventura" → "Kristoforus B.").
//   "Antonius Riandaruputra Saktitama Anughrayasa" → "Antonius Riandaruputra S. A."
//   "Adhyaksa Margandatua Banjarnahor"            → "Adhyaksa Margandatua B."
//   "Hadrian Shandhy Yudha"                       → tetap utuh (21 karakter).
// Nama lengkap tetap tampil di layar Profil.

/** Panjang maksimal nama yang muat satu baris di header dengan ukuran huruf normal. */
const MAKS_KARAKTER = 21;
/** Jumlah kata yang tetap ditulis lengkap bila nama terlalu panjang. */
const KATA_LENGKAP = 2;

export function namaRingkas(nama: string | null | undefined): string {
  const kata = (nama ?? '').trim().split(/\s+/).filter(Boolean);
  const utuh = kata.join(' ');
  if (utuh.length <= MAKS_KARAKTER) return utuh;
  const ringkas = (jumlahLengkap: number) =>
    [...kata.slice(0, jumlahLengkap), ...kata.slice(jumlahLengkap).map((k) => `${k.charAt(0).toUpperCase()}.`)].join(' ');
  const duaKata = ringkas(KATA_LENGKAP);
  // Bila 2 kata lengkap pun masih kepanjangan (mis. "Kristoforus Bonaventura"), kata kedua ikut disingkat.
  return duaKata.length <= MAKS_KARAKTER ? duaKata : ringkas(1);
}
