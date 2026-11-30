// SRS-41 — Pemindahan anggota antar kelas (Programmer 2).
// Alur: mata kuliah → jenis (praktikan / Asprak) → kelas asal & tujuan → pilih anggota
// → ringkasan dampak → konfirmasi → backend memindahkan → hasil per anggota.
// Layar ini HANYA membaca data; perpindahan ditulis backend dalam satu transaksi dan tidak mengubah
// jadwal sesi, data sesi, maupun riwayat presensi.
import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import ConfirmModal from '../components/ConfirmModal';
import PrimaryButton from '../components/PrimaryButton';
import SelectField from '../components/SelectField';
import { Angka, BannerSimulasi, BarisHasil, Chip, Kartu, gaya } from '../components/distribusi/DistribusiUI';
import { colors, layout } from '../constants/theme';
import { MAKS_ASISTEN_KELAS } from '../lib/constants';
import type { ClassDoc } from '../lib/types';
import { getDaftarPraktikum, getNamaPengguna, subscribePeserta } from '../services/classService';
import {
  MODE_SIMULASI,
  ambilKelasPraktikum,
  buatJobId,
  kirimPindahAnggota,
  type HasilProses,
  type JenisAnggota,
} from '../services/labDistributionService';

type Anggota = { uid: string; nama: string; sub: string };

function labelKelas(k: ClassDoc): string {
  return k.kode ? `Kelas ${k.kode}` : k.namaKelas || k.id;
}

export default function PindahAnggotaScreen() {
  const insets = useSafeAreaInsets();
  const [daftarPraktikum, setDaftarPraktikum] = useState<string[] | null>(null);
  const [praktikum, setPraktikum] = useState<string | null>(null);
  const [kelas, setKelas] = useState<ClassDoc[] | null>(null);
  const [jenis, setJenis] = useState<JenisAnggota>('praktikan');
  const [asalId, setAsalId] = useState<string | null>(null);
  const [tujuanId, setTujuanId] = useState<string | null>(null);
  const [anggota, setAnggota] = useState<Anggota[] | null>(null);
  const [dipilih, setDipilih] = useState<Set<string>>(new Set());
  const [konfirmasi, setKonfirmasi] = useState(false);
  const [mengirim, setMengirim] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [hasil, setHasil] = useState<HasilProses | null>(null);
  const [errorKirim, setErrorKirim] = useState<string | null>(null);

  useEffect(() => {
    getDaftarPraktikum()
      .then(setDaftarPraktikum)
      .catch(() => setDaftarPraktikum([]));
  }, []);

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

  const asal = kelas?.find((k) => k.id === asalId) ?? null;
  const tujuan = kelas?.find((k) => k.id === tujuanId) ?? null;

  // Anggota kelas asal: praktikan lewat profil peserta, Asprak lewat nama pengguna.
  useEffect(() => {
    if (!asal) return;
    let aktif = true;
    if (jenis === 'praktikan') {
      const berhenti = subscribePeserta(
        asal.pesertaIds,
        (list) => {
          if (!aktif) return;
          setAnggota(
            list
              .map((p) => ({ uid: p.id, nama: p.nama, sub: `NIM ${p.nim ?? '-'}` }))
              .sort((a, b) => a.nama.localeCompare(b.nama)),
          );
        },
        () => {
          if (aktif) setAnggota([]);
        },
      );
      return () => {
        aktif = false;
        berhenti();
      };
    }
    Promise.all(
      asal.asistenIds.map(async (uid) => ({ uid, nama: (await getNamaPengguna(uid)) ?? 'Asprak', sub: 'Asprak' })),
    )
      .then((list) => {
        if (aktif) setAnggota(list);
      })
      .catch(() => {
        if (aktif) setAnggota([]);
      });
    return () => {
      aktif = false;
    };
  }, [asal, jenis]);

  // Ringkasan dampak dihitung dari data saat ini; backend tetap memeriksa ulang.
  const dampak = useMemo(() => {
    if (!asal || !tujuan) return null;
    const uids = [...dipilih];
    const anggotaTujuan = new Set(jenis === 'praktikan' ? tujuan.pesertaIds : tujuan.asistenIds);
    const sudahDiTujuan = uids.filter((u) => anggotaTujuan.has(u)).length;
    const akanPindah = uids.length - sudahDiTujuan;
    return {
      total: uids.length,
      sudahDiTujuan,
      akanPindah,
      melebihiKuota: jenis === 'asprak' && tujuan.asistenIds.length + akanPindah > MAKS_ASISTEN_KELAS,
      asalTanpaAsprak: jenis === 'asprak' && akanPindah > 0 && asal.asistenIds.length - akanPindah <= 0,
    };
  }, [asal, tujuan, dipilih, jenis]);

  const reset = (opsi: { kelas?: boolean } = {}) => {
    if (opsi.kelas) {
      setAsalId(null);
      setTujuanId(null);
    }
    setAnggota(null);
    setDipilih(new Set());
    setJobId(null);
    setHasil(null);
    setErrorKirim(null);
  };

  const togglePilih = (uid: string) => {
    setDipilih((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
    setJobId(null);
  };

  const kirim = async () => {
    if (!asal || !tujuan) return;
    setKonfirmasi(false);
    setMengirim(true);
    setErrorKirim(null);
    const id = jobId ?? buatJobId('pnd'); // sama saat kirim ulang
    setJobId(id);
    try {
      setHasil(
        await kirimPindahAnggota({ jobId: id, jenis, dariKelasId: asal.id, keKelasId: tujuan.id, uids: [...dipilih] }),
      );
    } catch (e) {
      setErrorKirim((e as Error)?.message ?? 'Pemindahan gagal. Coba kirim ulang.');
    } finally {
      setMengirim(false);
    }
  };

  const header = <Stack.Screen options={{ headerShown: true, title: 'Pindah Anggota' }} />;
  const namaJenis = jenis === 'praktikan' ? 'praktikan' : 'Asprak';

  // ── Hasil ────────────────────────────────────────────────────────────────────
  if (hasil && asal && tujuan) {
    const perUid = new Map((anggota ?? []).map((a) => [a.uid, a]));
    const urut = [
      ...hasil.results.filter((r) => r.status === 'failed'),
      ...hasil.results.filter((r) => r.status !== 'failed'),
    ];
    return (
      <View style={styles.screen}>
        {header}
        <FlatList
          data={urut}
          keyExtractor={(r, i) => `${r.key}-${i}`}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
          ListHeaderComponent={
            <View style={styles.headerList}>
              {hasil.simulasi ? <BannerSimulasi /> : null}
              <Kartu>
                <Text style={gaya.judul}>
                  {labelKelas(asal)} → {labelKelas(tujuan)}
                </Text>
                <View style={gaya.ringkasRow}>
                  <Angka label="Dikirim" nilai={hasil.total} />
                  <Angka label="Berhasil" nilai={hasil.success} warna={colors.success} />
                  <Angka label="Gagal" nilai={hasil.failed} warna={colors.danger} />
                </View>
              </Kartu>
              <PrimaryButton label="Pindahkan Lagi" variant="secondary" onPress={() => reset()} />
            </View>
          }
          renderItem={({ item }) => {
            const a = perUid.get(item.key);
            return <BarisHasil hasil={item} judul={a?.nama ?? item.key} sub={a?.sub} />;
          }}
        />
      </View>
    );
  }

  // ── Pilih & tinjau ───────────────────────────────────────────────────────────
  const bisaKirim = !!dampak && dampak.akanPindah > 0 && !dampak.melebihiKuota && !mengirim;
  return (
    <View style={styles.screen}>
      {header}
      <FlatList
        data={asal && tujuan ? (anggota ?? []) : []}
        keyExtractor={(a) => a.uid}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 130 }]}
        ListHeaderComponent={
          <View style={styles.headerList}>
            {MODE_SIMULASI ? <BannerSimulasi /> : null}
            <Kartu>
              <Text style={gaya.judul}>1. Mata kuliah & jenis anggota</Text>
              {daftarPraktikum === null ? (
                <ActivityIndicator color={colors.primaryText} />
              ) : (
                <SelectField
                  label="Mata kuliah"
                  value={praktikum}
                  options={daftarPraktikum.map((p) => ({ value: p, label: p }))}
                  onChange={(p) => {
                    setPraktikum(p);
                    setKelas(null);
                    reset({ kelas: true });
                  }}
                  placeholder="Pilih mata kuliah"
                  emptyText="Belum ada mata kuliah."
                />
              )}
              <View style={gaya.chipRow}>
                <Chip
                  label="Praktikan"
                  aktif={jenis === 'praktikan'}
                  onPress={() => {
                    setJenis('praktikan');
                    reset();
                  }}
                />
                <Chip
                  label="Asprak"
                  aktif={jenis === 'asprak'}
                  onPress={() => {
                    setJenis('asprak');
                    reset();
                  }}
                />
              </View>
            </Kartu>

            {praktikum ? (
              <Kartu>
                <Text style={gaya.judul}>2. Kelas asal & tujuan</Text>
                {kelas === null ? (
                  <ActivityIndicator color={colors.primaryText} />
                ) : kelas.length < 2 ? (
                  <Text style={gaya.teksError}>Butuh minimal dua kelas pada mata kuliah ini.</Text>
                ) : (
                  <>
                    <Text style={gaya.label}>Asal</Text>
                    <View style={gaya.chipRow}>
                      {kelas.map((k) => (
                        <Chip
                          key={k.id}
                          label={labelKelas(k)}
                          aktif={asalId === k.id}
                          onPress={() => {
                            setAsalId(k.id);
                            if (tujuanId === k.id) setTujuanId(null);
                            reset();
                          }}
                        />
                      ))}
                    </View>
                    <Text style={gaya.label}>Tujuan</Text>
                    <View style={gaya.chipRow}>
                      {kelas.map((k) => (
                        <Chip
                          key={k.id}
                          label={labelKelas(k)}
                          aktif={tujuanId === k.id}
                          disabled={k.id === asalId}
                          onPress={() => {
                            setTujuanId(k.id);
                            setJobId(null);
                          }}
                        />
                      ))}
                    </View>
                  </>
                )}
              </Kartu>
            ) : null}

            {asal && tujuan ? (
              <Kartu>
                <Text style={gaya.judul}>3. Pilih {namaJenis}</Text>
                {anggota === null ? <ActivityIndicator color={colors.primaryText} /> : null}
                {anggota && anggota.length > 0 ? (
                  <View style={gaya.aksiRow}>
                    <PrimaryButton
                      label={dipilih.size === anggota.length ? 'Batal pilih semua' : 'Pilih semua'}
                      size="sm"
                      variant="secondary"
                      onPress={() =>
                        setDipilih(dipilih.size === anggota.length ? new Set() : new Set(anggota.map((a) => a.uid)))
                      }
                    />
                  </View>
                ) : null}
                {anggota && anggota.length === 0 ? (
                  <Text style={gaya.caption}>Kelas asal belum punya {namaJenis}.</Text>
                ) : null}
              </Kartu>
            ) : null}

            {dampak && asal && tujuan && dampak.total > 0 ? (
              <Kartu error={dampak.melebihiKuota}>
                <Text style={gaya.judul}>Ringkasan dampak</Text>
                <Text style={gaya.caption}>
                  {dampak.akanPindah} {namaJenis} dipindah dari {labelKelas(asal)} ke {labelKelas(tujuan)}.
                </Text>
                {dampak.sudahDiTujuan > 0 ? (
                  <Text style={gaya.caption}>{dampak.sudahDiTujuan} sudah terdaftar di kelas tujuan dan akan dilewati.</Text>
                ) : null}
                {dampak.melebihiKuota ? (
                  <Text style={gaya.teksError}>Kelas tujuan akan melebihi {MAKS_ASISTEN_KELAS} Asprak.</Text>
                ) : null}
                {dampak.asalTanpaAsprak ? (
                  <Text style={gaya.teksError}>Kelas asal tidak akan punya Asprak setelah pemindahan.</Text>
                ) : null}
                <Text style={gaya.caption}>
                  Jadwal sesi, data sesi, dan riwayat presensi tidak berubah.
                  {jenis === 'praktikan' ? ' Praktikan akan melihat jadwal kelas tujuan.' : ''}
                </Text>
              </Kartu>
            ) : null}

            {errorKirim ? (
              <Kartu error>
                <Text style={gaya.teksError}>{errorKirim}</Text>
              </Kartu>
            ) : null}
          </View>
        }
        renderItem={({ item }) => {
          const aktif = dipilih.has(item.uid);
          return (
            <Pressable
              onPress={() => togglePilih(item.uid)}
              style={[gaya.baris, aktif && styles.barisDipilih]}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: aktif }}
              accessibilityLabel={item.nama}
            >
              <Ionicons
                name={aktif ? 'checkbox' : 'square-outline'}
                size={22}
                color={aktif ? colors.primary : colors.textSecondary}
              />
              <View style={gaya.flex}>
                <Text style={gaya.nama}>{item.nama}</Text>
                <Text style={gaya.caption}>{item.sub}</Text>
              </View>
            </Pressable>
          );
        }}
      />

      <View style={[gaya.footer, { paddingBottom: insets.bottom + 12 }]}>
        <PrimaryButton
          label={mengirim ? 'Memindahkan...' : errorKirim ? 'Kirim Ulang' : `Pindahkan ${dampak?.akanPindah ?? 0} Anggota`}
          icon="swap-horizontal-outline"
          onPress={() => setKonfirmasi(true)}
          loading={mengirim}
          disabled={!bisaKirim}
        />
      </View>

      <ConfirmModal
        visible={konfirmasi}
        title="Pindahkan anggota?"
        message={
          `${dampak?.akanPindah ?? 0} ${namaJenis} dipindah dari ${asal ? labelKelas(asal) : ''} ` +
          `ke ${tujuan ? labelKelas(tujuan) : ''}. Jadwal sesi dan riwayat presensi tidak berubah.` +
          (MODE_SIMULASI ? '\n\nMode simulasi: tidak ada data yang benar-benar diubah.' : '')
        }
        confirmLabel="Pindahkan"
        onConfirm={kirim}
        onCancel={() => setKonfirmasi(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: layout.screenPadding, paddingTop: 8, gap: 10 },
  headerList: { gap: 12, marginBottom: 4 },
  barisDipilih: { borderColor: colors.primary },
});
