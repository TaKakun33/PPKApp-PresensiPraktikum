// SRS-41 — Distribusi Asprak (Programmer 2). Entry point & template TERPISAH dari import praktikan.
// Memakai akun Asprak yang SUDAH ADA (email akun role asisten); tidak membuat akun.
// Alur: pilih mata kuliah → Excel (bulk) atau tambah satu (single) → tinjau per baris → konfirmasi
// → Asprak ditambahkan langsung ke kelas di Firestore → hasil per baris.
import { Stack } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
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
  Chip,
  Isian,
  Kartu,
  Lencana,
  gaya,
} from '../components/distribusi/DistribusiUI';
import { colors, layout } from '../constants/theme';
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
import { barisAsprakDariXlsx, validasiAsprak, type BarisAsprak, type DataAsprak } from '../utils/excelAsprak';
import { KODE_KELAS_VALID, kodeKelasValid } from '../utils/excelPraktikan';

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
      await bagikanTemplate('asprak');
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

  const simpanBaris = (data: DataAsprak) => {
    if (!baris) return;
    if (diubah === 'baru') {
      perbaruiBaris([...baris, { id: `m${Date.now()}`, nomorBaris: 0, data, keputusan: 'terima', masalah: [] }]);
    } else if (diubah) {
      perbaruiBaris(baris.map((b) => (b.id === diubah.id ? { ...b, data } : b)));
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
        <FlatList
          data={urut}
          keyExtractor={(r, i) => `${r.key}-${i}`}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
          ListHeaderComponent={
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
          }
          renderItem={({ item }) => (
            <BarisHasil hasil={item} judul={item.key} sub={`Kelas ${kelasPerEmail.get(item.key) ?? '-'}`} />
          )}
        />
      </View>
    );
  }

  // Langkah 2: review per baris
  return (
    <View style={styles.screen}>
      {header}
      <FlatList
        data={baris}
        keyExtractor={(b) => b.id}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 120 }]}
        ListHeaderComponent={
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
        }
        ListEmptyComponent={<Text style={gaya.caption}>Belum ada Asprak. Tekan “Tambah satu”.</Text>}
        renderItem={({ item }) => (
          <BarisReviewAsprak baris={item} onUbah={() => setDiubah(item)} onKeputusan={(k) => setKeputusan(item.id, k)} />
        )}
      />

      <View style={[gaya.footer, { paddingBottom: insets.bottom + 12 }]}>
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
          {baris.data.email || '(tanpa email)'}
        </Text>
        <Text style={gaya.caption}>Kelas {baris.data.kelas || '-'}</Text>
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

function ModalAsprak({
  awal,
  judul,
  onBatal,
  onSimpan,
}: {
  awal: DataAsprak;
  judul: string;
  onBatal: () => void;
  onSimpan: (d: DataAsprak) => void;
}) {
  const [d, setD] = useState<DataAsprak>(awal);
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onBatal} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={gaya.modalLatar}>
        <View style={gaya.modalKartu}>
          <Text style={gaya.judul}>{judul}</Text>
          <Isian
            label="Email akun Asprak"
            value={d.email}
            onChange={(v) => setD((p) => ({ ...p, email: v.trim().toLowerCase() }))}
            keyboardType="email-address"
            placeholder="nama@example.com"
          />
          <Isian
            label="Kode Kelas (mis. A1–F2 atau A–E)"
            value={d.kelas}
            onChange={(v) => setD((p) => ({ ...p, kelas: v.trim().toUpperCase().slice(0, 2) }))}
            placeholder="A1"
          />
          <View style={gaya.chipRow}>
            {KODE_KELAS_VALID.map((k) => (
              <Chip key={k} label={k} aktif={d.kelas === k} onPress={() => setD((p) => ({ ...p, kelas: k }))} />
            ))}
          </View>
          <View style={gaya.aksiRow}>
            <PrimaryButton label="Batal" variant="secondary" onPress={onBatal} style={gaya.flex} />
            <PrimaryButton label="Simpan" onPress={() => onSimpan(d)} style={gaya.flex} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: layout.screenPadding, paddingTop: 8, gap: 10 },
  headerList: { gap: 12, marginBottom: 4 },
});
