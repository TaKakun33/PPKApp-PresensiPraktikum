// SRS-41 — Pemindahan anggota antar kelas (Programmer 2).
// Alur: mata kuliah → jenis (praktikan / Asprak) → kelas asal & tujuan → pilih anggota
// → ringkasan dampak → konfirmasi → dipindah langsung di Firestore → hasil per anggota.
// Perpindahan hanya mengubah keanggotaan kelas; jadwal sesi, data sesi, dan riwayat presensi tidak berubah.
import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import ConfirmModal from '../components/ConfirmModal';
import PrimaryButton from '../components/PrimaryButton';
import SelectField from '../components/SelectField';
import { Angka, BarisHasil, Chip, Kartu, gaya } from '../components/distribusi/DistribusiUI';
import { colors, layout } from '../constants/theme';
import { useAuth } from '../context/AuthContext';
import { MAKS_ASISTEN_KELAS } from '../lib/constants';
import type { ClassDoc } from '../lib/types';
import { getDaftarPraktikum, slugPraktikum } from '../services/classService';
import {
  ambilAnggota,
  ambilKelasPraktikum,
  pindahAnggota,
  type Anggota,
  type HasilProses,
  type JenisAnggota,
} from '../services/labDistributionService';

function labelKelas(k: ClassDoc): string {
  return k.kode ? `Kelas ${k.kode}` : k.namaKelas || k.id;
}

export default function PindahAnggotaScreen() {
  const { profile } = useAuth();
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
  const [progres, setProgres] = useState<string | null>(null);
  const [hasil, setHasil] = useState<HasilProses | null>(null);
  const [errorKirim, setErrorKirim] = useState<string | null>(null);

  useEffect(() => {
    const scope = profile?.praktikumIds ?? [];
    getDaftarPraktikum()
      .then((list) => {
        if (scope.length > 0 && !scope.includes('*')) {
          setDaftarPraktikum(list.filter((nama) => scope.includes(slugPraktikum(nama))));
        } else {
          setDaftarPraktikum(list);
        }
      })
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

  const asal = kelas?.find((k) => k.id === asalId) ?? null;
  const tujuan = kelas?.find((k) => k.id === tujuanId) ?? null;
  // Hanya kelompok lab (A1, A2, ...). Kelas induk A–D tidak ditampilkan: pembagian dari induk ke kelompok
  // dilakukan lewat menu Distribusi Praktikan.
  const kelasUrut = useMemo(
    () =>
      [...(kelas ?? [])].filter((k) => !/^[A-Z]$/.test((k.kode || k.namaKelas || '').trim().toUpperCase())).sort((a, b) => {
        const ka = a.kode || a.namaKelas || '';
        const kb = b.kode || b.namaKelas || '';
        return ka.charAt(0).localeCompare(kb.charAt(0)) || ka.length - kb.length || ka.localeCompare(kb);
      }),
    [kelas],
  );
  const labelOpsi = (k: ClassDoc) =>
    jenis === 'praktikan'
      ? `${labelKelas(k)} · ${k.pesertaIds.length} praktikan`
      : `${labelKelas(k)} · ${k.asistenIds.length}/${MAKS_ASISTEN_KELAS} Asprak`;

  // Praktikan kelas asal dibaca dari classes/{id}/peserta (klien); Asprak lewat backend (butuh email dari users).
  const [errorAnggota, setErrorAnggota] = useState<string | null>(null);
  useEffect(() => {
    if (!asal) return;
    let aktif = true;
    ambilAnggota(asal.id, jenis)
      .then((list) => {
        if (!aktif) return;
        setAnggota(list);
        setErrorAnggota(null);
      })
      .catch((e) => {
        if (!aktif) return;
        setAnggota([]);
        setErrorAnggota((e as Error)?.message ?? 'Daftar anggota tidak dapat dimuat.');
      });
    return () => {
      aktif = false;
    };
  }, [asal, jenis]);

  // Ringkasan dampak dihitung dari data saat ini; service memeriksa ulang per anggota.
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
  };

  const kirim = async () => {
    if (!asal || !tujuan) return;
    setKonfirmasi(false);
    setMengirim(true);
    setErrorKirim(null);
    try {
      setHasil(
        await pindahAnggota({
          jenis,
          asal,
          tujuan,
          uids: [...dipilih],
          onProgres: (selesai, total) => setProgres(`${selesai}/${total}`),
        }),
      );
    } catch (e) {
      setErrorKirim((e as Error)?.message ?? 'Pemindahan gagal. Coba kirim ulang.');
    } finally {
      setMengirim(false);
      setProgres(null);
    }
  };

  const header = <Stack.Screen options={{ headerShown: true, title: 'Pindah Anggota' }} />;
  const namaJenis = jenis === 'praktikan' ? 'praktikan' : 'Asprak';

  // Hasil
  if (hasil && asal && tujuan) {
    const perUid = new Map((anggota ?? []).map((a) => [a.uid, a]));
    const urut = [
      ...hasil.results.filter((r) => r.status === 'failed'),
      ...hasil.results.filter((r) => r.status !== 'failed'),
    ];
    return (
      <View style={styles.screen}>
        {header}
        {/* Kepala tetap diam; hanya daftar di bawahnya yang di-scroll. */}
        <View style={gaya.kepalaTetap}>
          <View style={styles.headerList}>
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
        </View>
        <FlatList
          style={gaya.flex}
          data={urut}
          keyExtractor={(r, i) => `${r.key}-${i}`}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
          renderItem={({ item }) => {
            const a = perUid.get(item.key);
            return <BarisHasil hasil={item} judul={a?.nama ?? item.key} sub={a?.sub} />;
          }}
        />
      </View>
    );
  }

  // Pilih & tinjau
  const bisaKirim = !!dampak && dampak.akanPindah > 0 && !dampak.melebihiKuota && !dampak.asalTanpaAsprak && !mengirim;
  return (
    <View style={styles.screen}>
      {header}
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 130 }]}>
        <View style={styles.headerList}>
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
              ) : kelasUrut.length < 2 ? (
                <Text style={gaya.teksError}>Butuh minimal dua kelompok (mis. A1 & A2) pada mata kuliah ini.</Text>
              ) : (
                <>
                  {/* Dropdown supaya tetap ringkas walau kelasnya banyak (A, A1, A2, ... F2). */}
                  <SelectField
                    label="Kelas asal"
                    value={asalId}
                    options={kelasUrut.map((k) => ({ value: k.id, label: labelOpsi(k) }))}
                    onChange={(id) => {
                      setAsalId(id);
                      if (tujuanId === id) setTujuanId(null);
                      reset();
                    }}
                    placeholder="Pilih kelas asal"
                    maksTampil={10}
                  />
                  <SelectField
                    label="Kelas tujuan"
                    value={tujuanId}
                    options={kelasUrut.filter((k) => k.id !== asalId).map((k) => ({ value: k.id, label: labelOpsi(k) }))}
                    onChange={(id) => setTujuanId(id)}
                    placeholder={asalId ? 'Pilih kelas tujuan' : 'Pilih kelas asal dulu'}
                    disabled={!asalId}
                    maksTampil={10}
                  />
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

          {errorKirim || errorAnggota ? (
            <Kartu error>
              <Text style={gaya.teksError}>{errorKirim ?? errorAnggota}</Text>
            </Kartu>
          ) : null}

          {asal && tujuan && anggota && anggota.length > 0 ? (
            <Kartu>
              <Text style={gaya.judul}>
                Pilih {namaJenis} ({dipilih.size}/{anggota.length})
              </Text>
              {/* Daftar anggota di-scroll di dalam kotak ini supaya kontrol di atas tetap terlihat. */}
              <ScrollView style={styles.kotakAnggota} contentContainerStyle={styles.isiAnggota} nestedScrollEnabled>
                {anggota.map((item) => {
                  const aktif = dipilih.has(item.uid);
                  return (
                    <Pressable
                      key={item.uid}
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
                })}
              </ScrollView>
            </Kartu>
          ) : null}
        </View>
      </ScrollView>

      <View style={[gaya.footer, { paddingBottom: insets.bottom + 12 }]}>
        <PrimaryButton
          label={mengirim ? `Memindahkan ${progres ?? ''}...` : errorKirim ? 'Kirim Ulang' : `Pindahkan ${dampak?.akanPindah ?? 0} Anggota`}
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
          `ke ${tujuan ? labelKelas(tujuan) : ''}. Jadwal sesi dan riwayat presensi tidak berubah.`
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
  kotakAnggota: { maxHeight: 380 },
  isiAnggota: { gap: 8 },
});
