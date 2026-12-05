// SRS-41 — Distribusi Asprak (Programmer 2). Entry point & template TERPISAH dari import praktikan.
// Memakai akun Asprak yang SUDAH ADA (email akun role asisten); tidak membuat akun.
// Alur: pilih mata kuliah → Excel (bulk) atau tambah satu (pilih nama Asprak dulu, lalu pilih kelasnya)
// → tinjau per baris → konfirmasi → Asprak ditempatkan ke kelas lewat backend → hasil per baris.
import { Stack } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import ConfirmModal from '../components/ConfirmModal';
import PrimaryButton from '../components/PrimaryButton';
import SelectField from '../components/SelectField';
import {
  AksiKecil,
  Angka,
  BarisHasil,
  Isian,
  Kartu,
  Lencana,
  gaya,
} from '../components/distribusi/DistribusiUI';
import { colors, font, layout, radius } from '../constants/theme';
import { useAuth } from '../context/AuthContext';
import { MAKS_ASISTEN_KELAS } from '../lib/constants';
import type { ClassDoc } from '../lib/types';
import { getDaftarPraktikum, slugPraktikum } from '../services/classService';
import {
  ambilKelasPraktikum,
  bagikanTemplate,
  distribusiAsprak,
  pilihFileXlsx,
  type HasilProses,
} from '../services/labDistributionService';
import { ambilDaftarPengguna, type Pengguna } from '../services/userManagementService';
import { barisAsprakDariXlsx, validasiAsprak, type BarisAsprak, type DataAsprak } from '../utils/excelAsprak';
import { kodeKelasValid } from '../utils/excelPraktikan';

function statusBaris(b: BarisAsprak): 'valid' | 'invalid' | 'tolak' {
  if (b.keputusan === 'tolak') return 'tolak';
  return b.masalah.length ? 'invalid' : 'valid';
}

/** Validasi file + kondisi kelas saat ini (kuota Asprak per kelas; kelas baru otomatis dibuat server). */
function validasiDenganKelas(baris: BarisAsprak[], kelas: ClassDoc[]): BarisAsprak[] {
  const perKode = new Map(kelas.filter((k) => k.kode).map((k) => [k.kode as string, k]));
  const tambahanPerKode = new Map<string, number>();
  for (const b of baris) {
    if (b.keputusan === 'terima') tambahanPerKode.set(b.data.kelas, (tambahanPerKode.get(b.data.kelas) ?? 0) + 1);
  }
  return validasiAsprak(baris).map((b) => {
    if (b.keputusan !== 'terima' || !kodeKelasValid(b.data.kelas)) return b;
    const cls = perKode.get(b.data.kelas);
    if (!cls) return b;
    const m = [...b.masalah];
    if (cls.asistenIds.length + (tambahanPerKode.get(b.data.kelas) ?? 0) > MAKS_ASISTEN_KELAS) {
      m.push(`Kelas ${b.data.kelas} sudah punya ${cls.asistenIds.length} Asprak (maks ${MAKS_ASISTEN_KELAS})`);
    }
    return { ...b, masalah: m };
  });
}

export default function DistribusiAsprakScreen() {
  const { profile } = useAuth();
  const insets = useSafeAreaInsets();
  const [daftarPraktikum, setDaftarPraktikum] = useState<string[] | null>(null);
  const [praktikum, setPraktikum] = useState<string | null>(null);
  const [kelas, setKelas] = useState<ClassDoc[] | null>(null);
  const [baris, setBaris] = useState<BarisAsprak[] | null>(null);
  const [sumber, setSumber] = useState('');
  const [memuatFile, setMemuatFile] = useState(false);
  const [diubah, setDiubah] = useState<BarisAsprak | 'baru' | null>(null);
  const [konfirmasi, setKonfirmasi] = useState(false);
  const [mengirim, setMengirim] = useState(false);
  const [progres, setProgres] = useState<string | null>(null);
  const [hasil, setHasil] = useState<HasilProses | null>(null);
  const [errorKirim, setErrorKirim] = useState<string | null>(null);
  // Daftar review dibatasi setinggi MAKS_KARTU_REVIEW kartu (diukur dari kartu pertama) dan footer melayang.
  const [tinggiKartu, setTinggiKartu] = useState(0);
  const [tinggiFooter, setTinggiFooter] = useState(0);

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

  const siapKirim = useMemo(() => (baris ?? []).filter((b) => statusBaris(b) === 'valid'), [baris]);
  const jumlah = useMemo(() => {
    const r = { valid: 0, invalid: 0, tolak: 0 };
    (baris ?? []).forEach((b) => r[statusBaris(b)]++);
    return r;
  }, [baris]);

  const perbaruiBaris = (next: BarisAsprak[]) => {
    setBaris(validasiDenganKelas(next, kelas ?? []));
    setHasil(null);
    setErrorKirim(null);
  };

  const pilihPraktikum = (p: string) => {
    setPraktikum(p);
    setKelas(null);
    setBaris(null);
  };

  const pilihFile = async () => {
    setMemuatFile(true);
    try {
      const file = await pilihFileXlsx();
      if (!file) return;
      const b = barisAsprakDariXlsx(file.bytes);
      setSumber(file.nama);
      perbaruiBaris(b);
    } catch (e) {
      Alert.alert('File tidak dapat dibaca', (e as Error)?.message || 'Pastikan file .xlsx tidak rusak.');
    } finally {
      setMemuatFile(false);
    }
  };

  const unduhTemplate = async () => {
    try {
      const tujuan = await bagikanTemplate('asprak');
      if (tujuan === 'folder') {
        Alert.alert('Template tersimpan', 'File template_distribusi_asprak.xlsx sudah tersimpan di folder yang kamu pilih.');
      }
    } catch (e) {
      Alert.alert('Gagal', (e as Error)?.message ?? 'Template tidak dapat dibuat.');
    }
  };

  const mulaiManual = () => {
    setSumber('Input manual');
    perbaruiBaris([]);
    setDiubah('baru');
  };

  const setKeputusan = (id: string, keputusan: BarisAsprak['keputusan']) => {
    if (baris) perbaruiBaris(baris.map((b) => (b.id === id ? { ...b, keputusan } : b)));
  };

  /** Satu Asprak bisa ditempatkan ke beberapa kelompok sekaligus: tiap kelompok menjadi satu baris review. */
  const simpanBaris = (data: DataAsprak, kodeKelompok: string[]) => {
    if (!baris || kodeKelompok.length === 0) return;
    const stempel = Date.now();
    const baru = (kode: string, i: number): BarisAsprak => ({
      id: `m${stempel}-${i}`,
      nomorBaris: 0,
      data: { ...data, kelas: kode },
      keputusan: 'terima',
      masalah: [],
    });
    if (diubah === 'baru') {
      perbaruiBaris([...baris, ...kodeKelompok.map(baru)]);
    } else if (diubah) {
      const [pertama, ...lainnya] = kodeKelompok;
      perbaruiBaris([
        ...baris.map((b) => (b.id === diubah.id ? { ...b, data: { ...data, kelas: pertama } } : b)),
        ...lainnya.map((k, i) => baru(k, i + 1)),
      ]);
    }
    setDiubah(null);
  };

  const ulang = () => {
    setBaris(null);
    setHasil(null);
    setErrorKirim(null);
  };

  const kirim = async () => {
    if (!praktikum) return;
    setKonfirmasi(false);
    setMengirim(true);
    setErrorKirim(null);
    try {
      setHasil(
        await distribusiAsprak({
          praktikum,
          baris: siapKirim,
          onProgres: (selesai, total) => setProgres(`${selesai}/${total}`),
        }),
      );
    } catch (e) {
      setErrorKirim((e as Error)?.message ?? 'Distribusi gagal. Coba kirim ulang.');
    } finally {
      setMengirim(false);
      setProgres(null);
    }
  };

  const header = <Stack.Screen options={{ headerShown: true, title: 'Distribusi Asprak' }} />;

  // Langkah 1: mata kuliah + sumber data
  if (!baris) {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
        {header}
        <Kartu>
          <Text style={gaya.judul}>1. Mata kuliah</Text>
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
          {kelas ? <RingkasanKelas kelas={kelas} /> : null}
        </Kartu>

        <Kartu>
          <Text style={gaya.judul}>2. Data Asprak</Text>
          <Text style={gaya.caption}>
            Gunakan email akun Asprak yang sudah terdaftar. Kolom template: email, kelas. Tidak ada akun baru yang
            dibuat.
          </Text>
          <PrimaryButton label="Unduh Template Asprak" icon="download-outline" variant="secondary" onPress={unduhTemplate} />
          <PrimaryButton
            label={memuatFile ? 'Membaca file...' : 'Pilih File Excel'}
            icon="document-attach-outline"
            onPress={pilihFile}
            loading={memuatFile}
            disabled={!kelas || memuatFile}
          />
          <PrimaryButton
            label="Tambah Satu Asprak"
            icon="person-add-outline"
            variant="secondary"
            onPress={mulaiManual}
            disabled={!kelas}
          />
          {!kelas ? <Text style={gaya.caption}>Pilih mata kuliah terlebih dahulu.</Text> : null}
        </Kartu>
      </ScrollView>
    );
  }

  // Langkah 3: hasil
  if (hasil) {
    const kelasPerEmail = new Map(baris.map((b) => [b.data.email, b.data.kelas]));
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
              <Text style={gaya.judul}>Hasil distribusi · {praktikum}</Text>
              <View style={gaya.ringkasRow}>
                <Angka label="Dikirim" nilai={hasil.total} />
                <Angka label="Berhasil" nilai={hasil.success} warna={colors.success} />
                <Angka label="Gagal" nilai={hasil.failed} warna={colors.danger} />
              </View>
            </Kartu>
            <PrimaryButton label="Distribusi Lagi" variant="secondary" onPress={ulang} />
          </View>
        </View>
        <FlatList
          style={gaya.flex}
          data={urut}
          keyExtractor={(r, i) => `${r.key}-${i}`}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
          renderItem={({ item }) => (
            <BarisHasil hasil={item} judul={item.key} sub={`Kelas ${kelasPerEmail.get(item.key) ?? '-'}`} />
          )}
        />
      </View>
    );
  }

  // Langkah 2: review per baris
  const tinggiDaftar = tinggiKartu * MAKS_KARTU_REVIEW + JARAK_KARTU * (MAKS_KARTU_REVIEW - 1);
  return (
    <View style={styles.screen}>
      {header}
      {/* Ringkasan tetap diam; hanya daftar kartu Asprak yang di-scroll (maks. 4 kartu terlihat). */}
      <View style={[styles.content, styles.kepalaStatis]}>
        <View style={styles.headerList}>
          <Kartu>
            <Text style={gaya.judul} numberOfLines={1}>
              {sumber}
            </Text>
            <Text style={gaya.caption}>Mata kuliah: {praktikum}</Text>
            <View style={gaya.ringkasRow}>
              <Angka label="Valid" nilai={jumlah.valid} warna={colors.success} />
              <Angka label="Invalid" nilai={jumlah.invalid} warna={colors.danger} />
              <Angka label="Ditolak" nilai={jumlah.tolak} warna={colors.textSecondary} />
            </View>
            <View style={gaya.aksiRow}>
              <PrimaryButton label="Tambah satu" size="sm" variant="secondary" onPress={() => setDiubah('baru')} />
              <PrimaryButton label="Mulai ulang" size="sm" variant="secondary" onPress={ulang} />
            </View>
          </Kartu>
          {errorKirim ? (
            <Kartu error>
              <Text style={gaya.teksError}>{errorKirim}</Text>
            </Kartu>
          ) : null}
        </View>
      </View>
      <FlatList
        data={baris}
        keyExtractor={(b) => b.id}
        style={[styles.daftar, tinggiKartu > 0 && baris.length > 0 ? { maxHeight: tinggiDaftar } : null]}
        contentContainerStyle={styles.isiDaftar}
        nestedScrollEnabled
        ListEmptyComponent={<Text style={gaya.caption}>Belum ada Asprak. Tekan “Tambah satu”.</Text>}
        renderItem={({ item, index }) => (
          <View onLayout={index === 0 ? (e) => setTinggiKartu(e.nativeEvent.layout.height) : undefined}>
            <BarisReviewAsprak baris={item} onUbah={() => setDiubah(item)} onKeputusan={(k) => setKeputusan(item.id, k)} />
          </View>
        )}
      />
      {/* Ruang untuk footer melayang supaya kartu terakhir tidak tertutup tombol. */}
      <View style={{ height: tinggiFooter }} />

      <View
        style={[gaya.footer, { paddingBottom: insets.bottom + 12 }]}
        onLayout={(e) => setTinggiFooter(e.nativeEvent.layout.height)}
      >
        <PrimaryButton
          label={mengirim ? `Memproses ${progres ?? ''}...` : errorKirim ? 'Kirim Ulang' : `Tempatkan ${siapKirim.length} Asprak`}
          icon="people-outline"
          onPress={() => setKonfirmasi(true)}
          loading={mengirim}
          disabled={mengirim || siapKirim.length === 0 || jumlah.invalid > 0}
        />
        {jumlah.invalid > 0 ? (
          <Text style={gaya.caption}>Perbaiki atau tolak baris invalid terlebih dahulu.</Text>
        ) : null}
      </View>

      <ConfirmModal
        visible={konfirmasi}
        title="Tempatkan Asprak?"
        message={
          `${siapKirim.length} Asprak akan ditambahkan ke kelas ${praktikum}. ` +
          'Jadwal sesi dan riwayat presensi tidak berubah.'
        }
        confirmLabel="Tempatkan"
        onConfirm={kirim}
        onCancel={() => setKonfirmasi(false)}
      />

      {diubah ? (
        <ModalAsprak
          awal={diubah === 'baru' ? { email: '', kelas: '' } : diubah.data}
          kelas={kelas ?? []}
          judul={diubah === 'baru' ? 'Tambah Asprak' : 'Ubah Asprak'}
          onBatal={() => setDiubah(null)}
          onSimpan={simpanBaris}
        />
      ) : null}
    </View>
  );
}

function RingkasanKelas({ kelas }: { kelas: ClassDoc[] }) {
  if (kelas.length === 0) return <Text style={gaya.teksError}>Belum ada kelas untuk mata kuliah ini.</Text>;
  return (
    <View style={gaya.chipRow}>
      {kelas.map((k) => (
        <Lencana key={k.id} jenis={k.asistenIds.length >= MAKS_ASISTEN_KELAS ? 'netral' : 'baik'}>
          {`${k.kode ? `Kelas ${k.kode}` : k.namaKelas}: ${k.asistenIds.length}/${MAKS_ASISTEN_KELAS} Asprak`}
        </Lencana>
      ))}
    </View>
  );
}

function BarisReviewAsprak({
  baris,
  onUbah,
  onKeputusan,
}: {
  baris: BarisAsprak;
  onUbah: () => void;
  onKeputusan: (k: BarisAsprak['keputusan']) => void;
}) {
  const s = statusBaris(baris);
  return (
    <View style={[gaya.baris, s === 'tolak' && gaya.barisDitolak]}>
      <View style={gaya.flex}>
        <Text style={gaya.nama} numberOfLines={1}>
          {baris.nomorBaris ? `${baris.nomorBaris}. ` : ''}
          {baris.data.nama || baris.data.email || '(tanpa email)'}
        </Text>
        <Text style={gaya.caption}>
          {baris.data.nama ? `${baris.data.email} · ` : ''}Kelas {baris.data.kelas || '-'}
        </Text>
        {s === 'invalid' ? <Text style={gaya.teksError}>{baris.masalah.join(' · ')}</Text> : null}
        <View style={gaya.aksiRow}>
          <AksiKecil icon="create-outline" label="Ubah" onPress={onUbah} a11y={`Ubah ${baris.data.email}`} />
          <AksiKecil
            icon={s === 'tolak' ? 'checkmark-circle-outline' : 'close-circle-outline'}
            label={s === 'tolak' ? 'Terima' : 'Tolak'}
            onPress={() => onKeputusan(s === 'tolak' ? 'terima' : 'tolak')}
            a11y={`${s === 'tolak' ? 'Terima' : 'Tolak'} ${baris.data.email}`}
          />
        </View>
      </View>
      <Lencana jenis={s === 'valid' ? 'baik' : s === 'invalid' ? 'buruk' : 'netral'}>
        {s === 'valid' ? 'Valid' : s === 'invalid' ? 'Invalid' : 'Ditolak'}
      </Lencana>
    </View>
  );
}

/**
 * Tambah/ubah satu Asprak dalam dua langkah: (1) pilih nama dari daftar akun Asprak yang sudah ada,
 * (2) pilih Kelas (A, B, …) lalu satu atau beberapa kelompoknya (A1, A2; kelompok penuh tidak bisa dipilih). Belum ada yang ditulis ke server di sini;
 * baris masuk ke daftar review dan baru ditempatkan setelah tombol "Tempatkan" dikonfirmasi.
 */
function ModalAsprak({
  awal,
  judul,
  kelas,
  onBatal,
  onSimpan,
}: {
  awal: DataAsprak;
  judul: string;
  kelas: ClassDoc[];
  onBatal: () => void;
  onSimpan: (d: DataAsprak, kodeKelompok: string[]) => void;
}) {
  const [d, setD] = useState<DataAsprak>(awal);
  const [langkah, setLangkah] = useState<'asprak' | 'kelas'>(awal.email ? 'kelas' : 'asprak');
  const [daftar, setDaftar] = useState<Pengguna[] | null>(null);
  const [errorDaftar, setErrorDaftar] = useState<string | null>(null);
  const [cari, setCari] = useState('');
  const [huruf, setHuruf] = useState<string | null>(awal.kelas ? awal.kelas.charAt(0) : null);
  const [kelompok, setKelompok] = useState<string[]>(awal.kelas ? [awal.kelas] : []);

  useEffect(() => {
    let aktif = true;
    ambilDaftarPengguna()
      .then((list) => {
        if (aktif) setDaftar(list.filter((p) => p.role === 'asisten' && !p.suspended));
      })
      .catch((e) => {
        if (aktif) setErrorDaftar((e as Error)?.message ?? 'Daftar Asprak gagal dimuat.');
      });
    return () => {
      aktif = false;
    };
  }, []);

  const hasilCari = useMemo(() => {
    const q = cari.trim().toLowerCase();
    return (daftar ?? [])
      .filter((p) => !q || p.nama.toLowerCase().includes(q) || p.email.toLowerCase().includes(q))
      .sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
  }, [daftar, cari]);

  const kelasUrut = useMemo(
    () => [...kelas].filter((k) => k.kode).sort((a, b) => (a.kode ?? '').localeCompare(b.kode ?? '')),
    [kelas],
  );
  // Kelas induk = huruf pertama kode kelompok (A1/A2 → A). Kode lama satu huruf (A–E) jadi kelasnya sendiri.
  const daftarHuruf = useMemo(() => [...new Set(kelasUrut.map((k) => (k.kode as string).charAt(0)))], [kelasUrut]);
  const kelompokHuruf = kelasUrut.filter((k) => huruf && (k.kode as string).charAt(0) === huruf);
  const penuh = (k: ClassDoc) => k.asistenIds.length >= MAKS_ASISTEN_KELAS;
  const toggleKelompok = (kode: string) =>
    setKelompok((prev) => (prev.includes(kode) ? prev.filter((x) => x !== kode) : [...prev, kode]));
  const tersediaHuruf = kelompokHuruf.filter((k) => !penuh(k)).map((k) => k.kode as string);
  const semuaHurufDipilih = tersediaHuruf.length > 0 && tersediaHuruf.every((k) => kelompok.includes(k));
  const toggleSemuaHuruf = () =>
    setKelompok((prev) =>
      semuaHurufDipilih
        ? prev.filter((x) => !tersediaHuruf.includes(x))
        : [...prev, ...tersediaHuruf.filter((x) => !prev.includes(x))],
    );

  const pilihAsprak = (p: Pengguna) => {
    setD((prev) => ({ ...prev, email: p.email.toLowerCase(), nama: p.nama }));
    setLangkah('kelas');
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onBatal} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={gaya.modalLatar}>
        <View style={gaya.modalKartu}>
          <Text style={gaya.judul}>{judul}</Text>
          <Text style={gaya.caption}>
            {langkah === 'asprak' ? 'Langkah 1 dari 2 · Pilih Asprak' : 'Langkah 2 dari 2 · Pilih kelas tujuan'}
          </Text>

          {langkah === 'asprak' ? (
            <>
              <Isian label="Cari nama atau email" value={cari} onChange={setCari} keyboardType="email-address" placeholder="Ketik nama Asprak" />
              {daftar === null && !errorDaftar ? <ActivityIndicator color={colors.primaryText} /> : null}
              {errorDaftar ? <Text style={gaya.teksError}>{errorDaftar}</Text> : null}
              {daftar && hasilCari.length === 0 ? (
                <Text style={gaya.caption}>Tidak ada akun Asprak yang cocok.</Text>
              ) : null}
              <ScrollView style={modal.daftar} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                {hasilCari.map((p) => (
                  <Pressable
                    key={p.uid}
                    onPress={() => pilihAsprak(p)}
                    style={({ pressed }) => [modal.opsi, pressed && modal.opsiTekan]}
                    accessibilityRole="button"
                    accessibilityLabel={`Pilih ${p.nama}`}
                  >
                    <View style={modal.avatar}>
                      <Text style={modal.avatarTeks}>{p.nama.trim().charAt(0).toUpperCase() || '?'}</Text>
                    </View>
                    <View style={gaya.flex}>
                      <Text style={gaya.nama} numberOfLines={1}>
                        {p.nama}
                      </Text>
                      <Text style={gaya.caption} numberOfLines={1}>
                        {p.email}
                      </Text>
                    </View>
                  </Pressable>
                ))}
              </ScrollView>
              <PrimaryButton label="Batal" variant="secondary" onPress={onBatal} />
            </>
          ) : (
            <>
              <View style={[modal.opsi, modal.opsiAktif]}>
                <View style={modal.avatar}>
                  <Text style={modal.avatarTeks}>{(d.nama || d.email).trim().charAt(0).toUpperCase() || '?'}</Text>
                </View>
                <View style={gaya.flex}>
                  <Text style={gaya.nama} numberOfLines={1}>
                    {d.nama || d.email}
                  </Text>
                  {d.nama ? (
                    <Text style={gaya.caption} numberOfLines={1}>
                      {d.email}
                    </Text>
                  ) : null}
                </View>
                <Pressable onPress={() => setLangkah('asprak')} hitSlop={8} accessibilityRole="button">
                  <Text style={modal.ganti}>Ganti</Text>
                </Pressable>
              </View>

              {kelasUrut.length === 0 ? (
                <Text style={gaya.teksError}>Belum ada kelas untuk mata kuliah ini. Buat dulu di tab Kelas.</Text>
              ) : (
                <>
                  <Text style={gaya.label}>Kelas</Text>
                  <View style={gaya.chipRow}>
                    {daftarHuruf.map((h) => {
                      const aktif = huruf === h;
                      const jumlahDipilih = kelompok.filter((x) => x.charAt(0) === h).length;
                      return (
                        <Pressable
                          key={h}
                          onPress={() => setHuruf(h)}
                          style={[gaya.chip, aktif && gaya.chipAktif]}
                          accessibilityRole="tab"
                          accessibilityState={{ selected: aktif }}
                          accessibilityLabel={`Kelas ${h}`}
                        >
                          <Text style={[gaya.chipTeks, aktif && gaya.chipTeksAktif]}>
                            {h}
                            {jumlahDipilih > 0 ? ` (${jumlahDipilih})` : ''}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  {huruf ? (
                    <>
                      <View style={modal.barisLabel}>
                        <Text style={gaya.label}>Kelompok kelas {huruf}</Text>
                        {kelompokHuruf.length > 1 && tersediaHuruf.length > 0 ? (
                          <Pressable onPress={toggleSemuaHuruf} hitSlop={8} accessibilityRole="button">
                            <Text style={modal.ganti}>{semuaHurufDipilih ? 'Batalkan semua' : `Semua kelompok ${huruf}`}</Text>
                          </Pressable>
                        ) : null}
                      </View>
                      <View style={gaya.chipRow}>
                        {kelompokHuruf.map((k) => {
                          const kode = k.kode as string;
                          const full = penuh(k) && !kelompok.includes(kode);
                          const aktif = kelompok.includes(kode);
                          return (
                            <Pressable
                              key={k.id}
                              onPress={() => toggleKelompok(kode)}
                              disabled={full}
                              style={[gaya.chip, aktif && gaya.chipAktif, full && gaya.redup]}
                              accessibilityRole="checkbox"
                              accessibilityState={{ checked: aktif, disabled: full }}
                              accessibilityLabel={`Kelompok ${kode}, ${k.asistenIds.length} dari ${MAKS_ASISTEN_KELAS} Asprak`}
                            >
                              <Text style={[gaya.chipTeks, aktif && gaya.chipTeksAktif]}>
                                {kode} · {k.asistenIds.length}/{MAKS_ASISTEN_KELAS}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </>
                  ) : (
                    <Text style={gaya.caption}>Pilih kelas dulu untuk melihat kelompoknya.</Text>
                  )}

                  {kelompok.length > 0 ? (
                    <Text style={gaya.caption}>Ditempatkan di: {[...kelompok].sort().join(', ')}</Text>
                  ) : null}
                </>
              )}

              <View style={gaya.aksiRow}>
                <PrimaryButton label="Batal" variant="secondary" onPress={onBatal} style={gaya.flex} />
                <PrimaryButton
                  label={kelompok.length > 1 ? `Simpan (${kelompok.length})` : 'Simpan'}
                  onPress={() => onSimpan(d, [...kelompok].sort())}
                  disabled={!d.email || kelompok.length === 0}
                  style={gaya.flex}
                />
              </View>
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const modal = StyleSheet.create({
  daftar: { maxHeight: 300 },
  opsi: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: radius.input,
  },
  opsiTekan: { backgroundColor: colors.tint },
  opsiAktif: { backgroundColor: colors.tint, borderWidth: 1, borderColor: colors.primary },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  avatarTeks: { fontSize: 14, fontFamily: font.bold, color: colors.text },
  ganti: { fontSize: 13, fontFamily: font.bold, color: colors.primaryText },
  barisLabel: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});

const MAKS_KARTU_REVIEW = 4;
const JARAK_KARTU = 10;

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: layout.screenPadding, paddingTop: 8, gap: 10 },
  headerList: { gap: 12, marginBottom: 4 },
  kepalaStatis: { paddingBottom: 10 },
  daftar: { flexGrow: 0, flexShrink: 1 },
  isiDaftar: { paddingHorizontal: layout.screenPadding, paddingBottom: 10, gap: JARAK_KARTU },
});
