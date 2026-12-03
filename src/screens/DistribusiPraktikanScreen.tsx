// Distribusi Praktikan ke kelompok lab (Programmer 2).
// Kelas induk (A–D, sesuai data resmi kampus) adalah tempat praktikan masuk saat import. Fitur ini mengacak
// anggota kelas induk lalu membaginya rata ke DUA kelompok lab: A → A1/A2, B → B1/B2, dst.
// Bisa satu kelas saja atau "Semua kelas" sekaligus (tiap kelas diacak sendiri-sendiri).
// Penulisan memakai endpoint yang sudah ada: kelompok yang belum ada dibuat lewat /api/distribusi/kelas,
// lalu anggota dipindah lewat /api/distribusi/pindah (enrollment ikut pindah, aturan 1 kelas per matkul
// tetap terjaga). Kelas induk "A" tetap mewakili gabungan A1 + A2 karena huruf kode kelompok = kelas resminya.
import { Stack } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import ConfirmModal from '../components/ConfirmModal';
import PrimaryButton from '../components/PrimaryButton';
import Segmen from '../components/Segmen';
import SelectField from '../components/SelectField';
import { Angka, BarisHasil, Kartu, Lencana, gaya } from '../components/distribusi/DistribusiUI';
import { colors, layout } from '../constants/theme';
import { useAuth } from '../context/AuthContext';
import type { ClassDoc } from '../lib/types';
import { getDaftarPraktikum, slugPraktikum } from '../services/classService';
import {
  ambilAnggota,
  ambilKelasPraktikum,
  buatKelasBackend,
  pindahAnggota,
  type Anggota,
  type HasilBaris,
} from '../services/labDistributionService';
import { bagiKeKelompok } from '../utils/acakKelompok';

/** Setiap kelas induk selalu dibagi ke 2 kelompok: Abjad-1 dan Abjad-2. */
const JUMLAH_KELOMPOK = 2;
const SEMUA = 'semua';

type Kelompok = { kode: string; anggota: Anggota[] };
type PembagianKelas = { induk: ClassDoc; kelompok: Kelompok[] };
type HasilKirim = HasilBaris & { kode: string };

/** Kelas induk = kelas berkode satu huruf (A–Z). */
const isInduk = (k: ClassDoc) => /^[A-Z]$/.test(k.kode ?? '');

export default function DistribusiPraktikanScreen() {
  const { profile } = useAuth();
  const insets = useSafeAreaInsets();
  const [daftarPraktikum, setDaftarPraktikum] = useState<string[] | null>(null);
  const [praktikum, setPraktikum] = useState<string | null>(null);
  const [kelas, setKelas] = useState<ClassDoc[] | null>(null);
  // Pilihan kelas induk: id satu kelas, atau SEMUA.
  const [pilihan, setPilihan] = useState<string | null>(null);
  const [anggota, setAnggota] = useState<Map<string, Anggota[]> | null>(null);
  const [errorAnggota, setErrorAnggota] = useState<string | null>(null);
  const [pembagian, setPembagian] = useState<PembagianKelas[] | null>(null);
  // Filter pratinjau saat "Semua kelas": null = tampilkan semua, atau id kelas induk tertentu.
  const [filterPratinjau, setFilterPratinjau] = useState<string | null>(null);
  const [konfirmasi, setKonfirmasi] = useState(false);
  const [mengirim, setMengirim] = useState(false);
  const [progres, setProgres] = useState<string | null>(null);
  const [hasil, setHasil] = useState<HasilKirim[] | null>(null);
  const [errorKirim, setErrorKirim] = useState<string | null>(null);

  useEffect(() => {
    const scope = profile?.praktikumIds ?? [];
    getDaftarPraktikum()
      .then((list) =>
        setDaftarPraktikum(
          scope.length > 0 && !scope.includes('*') ? list.filter((n) => scope.includes(slugPraktikum(n))) : list,
        ),
      )
      .catch(() => setDaftarPraktikum([]));
  }, [profile?.praktikumIds]);

  useEffect(() => {
    if (!praktikum) return;
    let aktif = true;
    ambilKelasPraktikum(praktikum)
      .then((k) => {
        if (aktif) setKelas(k);
      })
      .catch(() => {
        if (aktif) setKelas([]);
      });
    return () => {
      aktif = false;
    };
  }, [praktikum]);

  const daftarInduk = useMemo(
    () => (kelas ?? []).filter(isInduk).sort((a, b) => (a.kode ?? '').localeCompare(b.kode ?? '')),
    [kelas],
  );
  // Kelas induk yang diproses: satu kelas, atau semua yang masih punya praktikan.
  const indukTerpilih = useMemo(
    () =>
      pilihan === SEMUA
        ? daftarInduk.filter((k) => k.pesertaIds.length > 0)
        : daftarInduk.filter((k) => k.id === pilihan),
    [pilihan, daftarInduk],
  );
  const kunciInduk = indukTerpilih.map((k) => k.id).join(',');

  useEffect(() => {
    if (!kunciInduk) return;
    let aktif = true;
    const ids = kunciInduk.split(',');
    Promise.all(ids.map((id) => ambilAnggota(id, 'praktikan').then((a) => [id, a] as const)))
      .then((pasangan) => {
        if (!aktif) return;
        setErrorAnggota(null);
        setAnggota(new Map(pasangan));
      })
      .catch((e) => {
        if (aktif) setErrorAnggota((e as Error)?.message ?? 'Daftar praktikan gagal dimuat.');
      });
    return () => {
      aktif = false;
    };
  }, [kunciInduk]);

  function pilihInduk(id: string | null) {
    setPilihan(id);
    setFilterPratinjau(null);
    setAnggota(null);
    setErrorAnggota(null);
    setPembagian(null);
    setHasil(null);
    setErrorKirim(null);
  }

  const pilihPraktikum = (p: string) => {
    setPraktikum(p);
    setKelas(null);
    pilihInduk(null);
  };

  const totalAnggota = indukTerpilih.reduce((n, k) => n + (anggota?.get(k.id)?.length ?? 0), 0);

  /** Acak tiap kelas induk sendiri-sendiri lalu bagi rata ke Abjad-1 / Abjad-2. */
  const acak = () => {
    if (!anggota) return;
    setPembagian(
      indukTerpilih
        .filter((k) => (anggota.get(k.id)?.length ?? 0) > 0)
        .map((k) => ({ induk: k, kelompok: bagiKeKelompok(anggota.get(k.id) ?? [], k.kode as string, JUMLAH_KELOMPOK) })),
    );
    setErrorKirim(null);
  };

  const kelasPerKode = useMemo(() => new Map((kelas ?? []).map((k) => [k.kode ?? '', k])), [kelas]);
  const kelompokBaru = (pembagian ?? []).flatMap((p) => p.kelompok).filter((g) => !kelasPerKode.has(g.kode)).map((g) => g.kode);

  const kirim = async () => {
    if (!praktikum || !pembagian) return;
    setKonfirmasi(false);
    setMengirim(true);
    setErrorKirim(null);
    const semua: HasilKirim[] = [];
    try {
      // 1. Buat kelompok yang belum ada, lalu ambil ulang supaya punya dokumen kelasnya.
      for (const kode of kelompokBaru) {
        setProgres(`Membuat kelas ${kode}...`);
        await buatKelasBackend({ praktikum, kode });
      }
      const terbaru = kelompokBaru.length > 0 ? await ambilKelasPraktikum(praktikum) : (kelas ?? []);
      if (kelompokBaru.length > 0) setKelas(terbaru);
      // 2. Pindahkan anggota per kelas induk, per kelompok.
      for (const { induk, kelompok } of pembagian) {
        for (const g of kelompok) {
          if (g.anggota.length === 0) continue;
          const tujuan = terbaru.find((k) => k.kode === g.kode);
          if (!tujuan) {
            g.anggota.forEach((a) =>
              semua.push({ key: a.uid, status: 'failed', reason: `Kelas ${g.kode} tidak ditemukan`, kode: g.kode }),
            );
            continue;
          }
          // Kegagalan satu kelompok (timeout/koneksi) dicatat lalu LANJUT ke kelompok berikutnya,
          // supaya "Semua kelas" tidak berhenti di tengah. Baris yang gagal bisa diulang dengan acak lagi.
          try {
            const r = await pindahAnggota({
              jenis: 'praktikan',
              asal: induk,
              tujuan,
              uids: g.anggota.map((a) => a.uid),
              onProgres: (selesai, total) => setProgres(`Kelompok ${g.kode}: ${selesai}/${total}`),
            });
            r.results.forEach((x) => semua.push({ ...x, kode: g.kode }));
          } catch (e) {
            const alasan = (e as Error)?.message ?? 'Gagal mengirim';
            g.anggota.forEach((a) => semua.push({ key: a.uid, status: 'failed', reason: alasan, kode: g.kode }));
          }
        }
      }
      setHasil(semua);
    } catch (e) {
      if (semua.length > 0) setHasil(semua);
      setErrorKirim((e as Error)?.message ?? 'Distribusi gagal. Coba lagi.');
    } finally {
      setMengirim(false);
      setProgres(null);
    }
  };

  const header = <Stack.Screen options={{ headerShown: true, title: 'Distribusi Praktikan' }} />;
  const labelPilihan = pilihan === SEMUA ? 'semua kelas' : `Kelas ${indukTerpilih[0]?.kode ?? ''}`;

  // Hasil
  if (hasil) {
    const namaPerUid = new Map([...(anggota?.values() ?? [])].flat().map((a) => [a.uid, a]));
    const gagal = hasil.filter((r) => r.status === 'failed');
    const urut = [...gagal, ...hasil.filter((r) => r.status !== 'failed')];
    return (
      <View style={styles.screen}>
        {header}
        {/* Kepala tetap diam; hanya daftar di bawahnya yang di-scroll. */}
        <View style={gaya.kepalaTetap}>
          <View style={styles.kepala}>
            <Kartu>
              <Text style={gaya.judul}>
                Hasil distribusi · {labelPilihan} {praktikum}
              </Text>
              <View style={gaya.ringkasRow}>
                <Angka label="Diproses" nilai={hasil.length} />
                <Angka label="Berhasil" nilai={hasil.length - gagal.length} warna={colors.success} />
                <Angka label="Gagal" nilai={gagal.length} warna={colors.danger} />
              </View>
              {errorKirim ? <Text style={gaya.teksError}>{errorKirim}</Text> : null}
            </Kartu>
            <PrimaryButton label="Distribusi Kelas Lain" variant="secondary" onPress={() => pilihInduk(null)} />
          </View>
        </View>
        <FlatList
          style={gaya.flex}
          data={urut}
          keyExtractor={(r, i) => `${r.key}-${i}`}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
          renderItem={({ item }) => {
            const a = namaPerUid.get(item.key);
            return (
              <BarisHasil
                hasil={item}
                judul={a?.nama ?? item.key}
                sub={`${a?.sub ? `${a.sub} · ` : ''}Kelompok ${item.kode}`}
              />
            );
          }}
        />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      {header}
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 120 }]}>
        <Kartu>
          <Text style={gaya.judul}>1. Kelas induk</Text>
          <Text style={gaya.caption}>
            Praktikan kelas induk (A–D, sesuai data resmi) diacak lalu dibagi rata ke 2 kelompok lab: A → A1/A2,
            B → B1/B2, dst. Kelas induk tetap mewakili gabungan kelompoknya.
          </Text>
          {daftarPraktikum === null ? (
            <ActivityIndicator color={colors.primaryText} />
          ) : (
            <SelectField
              label="Mata kuliah"
              value={praktikum}
              options={daftarPraktikum.map((p) => ({ value: p, label: p }))}
              onChange={pilihPraktikum}
              placeholder="Pilih mata kuliah"
              emptyText="Belum ada mata kuliah."
            />
          )}
          {praktikum && kelas === null ? <ActivityIndicator color={colors.primaryText} /> : null}
          {kelas && daftarInduk.length === 0 ? (
            <Text style={gaya.teksError}>Belum ada kelas induk (A–D) untuk mata kuliah ini.</Text>
          ) : null}
          {daftarInduk.length > 0 ? (
            <Segmen
              opsi={[
                ...(daftarInduk.length > 1
                  ? [{ key: SEMUA, label: 'Semua', sub: String(daftarInduk.reduce((n, k) => n + k.pesertaIds.length, 0)) }]
                  : []),
                ...daftarInduk.map((k) => ({ key: k.id, label: k.kode as string, sub: String(k.pesertaIds.length) })),
              ]}
              aktif={pilihan}
              onPilih={pilihInduk}
            />
          ) : null}
        </Kartu>

        {indukTerpilih.length > 0 || pilihan === SEMUA ? (
          <Kartu>
            <Text style={gaya.judul}>2. Acak ke kelompok</Text>
            {errorAnggota ? <Text style={gaya.teksError}>{errorAnggota}</Text> : null}
            {anggota === null && !errorAnggota && indukTerpilih.length > 0 ? (
              <ActivityIndicator color={colors.primaryText} />
            ) : null}
            {anggota || indukTerpilih.length === 0 ? (
              <>
                <Text style={gaya.caption}>
                  {totalAnggota > 0
                    ? `${totalAnggota} praktikan di ${indukTerpilih.map((k) => k.kode).join(', ')} akan dibagi ke ` +
                      indukTerpilih.map((k) => `${k.kode}1/${k.kode}2`).join(', ') +
                      '. Tiap kelas diacak sendiri-sendiri.'
                    : 'Tidak ada praktikan di kelas induk ini (mungkin sudah didistribusikan).'}
                </Text>
                <PrimaryButton
                  label={pembagian ? 'Acak Ulang' : pilihan === SEMUA ? 'Acak Semua Kelas' : 'Acak Praktikan'}
                  icon="shuffle"
                  variant={pembagian ? 'secondary' : 'primary'}
                  onPress={acak}
                  disabled={totalAnggota === 0 || mengirim}
                />
              </>
            ) : null}
          </Kartu>
        ) : null}

        {pembagian ? (
          <>
            <Text style={styles.subjudul}>Pratinjau pembagian</Text>
            {pembagian.length > 1 ? (
              <Segmen
                opsi={[
                  { key: SEMUA, label: 'Semua' },
                  ...pembagian.map(({ induk }) => ({ key: induk.id, label: induk.kode as string })),
                ]}
                aktif={filterPratinjau ?? SEMUA}
                onPilih={(key) => setFilterPratinjau(key === SEMUA ? null : key)}
              />
            ) : null}
            {pembagian
              .filter(({ induk }) => !filterPratinjau || induk.id === filterPratinjau)
              .map(({ induk, kelompok }) => (
              <Kartu key={induk.id}>
                <Text style={gaya.judul}>
                  Kelas {induk.kode} · {kelompok.reduce((n, g) => n + g.anggota.length, 0)} praktikan
                </Text>
                {kelompok.map((g) => (
                  <View key={g.kode} style={styles.kelompok}>
                    <View style={styles.barisKepala}>
                      <Text style={gaya.nama}>Kelompok {g.kode}</Text>
                      <Lencana jenis={kelasPerKode.has(g.kode) ? 'baik' : 'netral'}>
                        {kelasPerKode.has(g.kode) ? `${g.anggota.length} orang` : `${g.anggota.length} orang · baru`}
                      </Lencana>
                    </View>
                    <ScrollView style={styles.daftarNama} nestedScrollEnabled>
                      {g.anggota.map((a, i) => (
                        <Text key={a.uid} style={styles.nama} numberOfLines={1}>
                          {i + 1}. {a.nama} <Text style={gaya.caption}>{a.sub}</Text>
                        </Text>
                      ))}
                    </ScrollView>
                  </View>
                ))}
              </Kartu>
              ))}
          </>
        ) : null}

        {errorKirim ? (
          <Kartu error>
            <Text style={gaya.teksError}>{errorKirim}</Text>
          </Kartu>
        ) : null}
      </ScrollView>

      <View style={[gaya.footer, { paddingBottom: insets.bottom + 12 }]}>
        <PrimaryButton
          label={mengirim ? (progres ?? 'Memproses...') : 'Distribusikan'}
          icon="git-branch-outline"
          onPress={() => setKonfirmasi(true)}
          loading={mengirim}
          disabled={!pembagian || mengirim}
        />
        {!pembagian ? <Text style={gaya.caption}>Acak praktikan dulu untuk melihat pratinjau.</Text> : null}
      </View>

      <ConfirmModal
        visible={konfirmasi}
        title="Distribusikan praktikan?"
        message={
          `${(pembagian ?? []).reduce((n, p) => n + p.kelompok.reduce((m, g) => m + g.anggota.length, 0), 0)} ` +
          `praktikan ${praktikum} dibagi ke ` +
          (pembagian ?? [])
            .flatMap((p) => p.kelompok)
            .map((g) => `${g.kode} (${g.anggota.length})`)
            .join(', ') +
          '.' +
          (kelompokBaru.length ? ` Kelas ${kelompokBaru.join(', ')} dibuat otomatis.` : '') +
          ' Riwayat presensi tidak berubah.'
        }
        confirmLabel="Distribusikan"
        onConfirm={kirim}
        onCancel={() => setKonfirmasi(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: layout.screenPadding, paddingTop: 8, gap: 10 },
  kepala: { gap: 12, marginBottom: 4 },
  subjudul: { ...gaya.label, marginTop: 4 },
  kelompok: { gap: 6, paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.border },
  barisKepala: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  daftarNama: { maxHeight: 150 },
  nama: { fontSize: 13, lineHeight: 22, color: colors.text },
});
