// SRS-40 — Layar bulk / single insert akun praktikan (Programmer 2, branch feat/aslab-distribution).
// Alur: pilih mata kuliah → unduh template / pilih file Excel ATAU tambah satu per satu → tinjau setiap baris (ubah, terima,
// tolak) → konfirmasi → akun dibuat langsung di Firebase (tanpa server) → hasil per baris.
// Password hanya disimpan di memori layar ini, tidak pernah ditampilkan utuh di daftar maupun di log.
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
  Chip,
  Isian,
  Kartu,
  Lencana,
  gaya,
} from '../components/distribusi/DistribusiUI';
import { colors, layout } from '../constants/theme';
import { useAuth } from '../context/AuthContext';
import { getDaftarPraktikum, slugPraktikum } from '../services/classService';
import {
  bagikanTemplate,
  importPraktikan,
  pilihFileXlsx,
  type HasilProses,
} from '../services/labDistributionService';
import {
  KODE_KELAS_VALID,
  bacaSheetPertama,
  barisDariSheet,
  ringkasReview,
  validasiSemua,
  type BarisImport,
  type DataBaris,
} from '../utils/excelPraktikan';

type Filter = 'semua' | 'valid' | 'invalid' | 'tolak';

/** "data 12" untuk data dari Excel, "input manual" untuk data dari form tambah satu. */
function labelBaris(b: BarisImport): string {
  return b.nomorBaris > 0 ? `data ${b.nomorBaris}` : 'input manual';
}

function statusBaris(b: BarisImport): 'valid' | 'invalid' | 'tolak' {
  if (b.keputusan === 'tolak') return 'tolak';
  return b.masalah.length ? 'invalid' : 'valid';
}

export default function ImportPraktikanScreen() {
  const { profile } = useAuth();
  const insets = useSafeAreaInsets();
  const [daftarPraktikum, setDaftarPraktikum] = useState<string[] | null>(null);
  const [praktikum, setPraktikum] = useState<string | null>(null);
  const [namaFile, setNamaFile] = useState<string | null>(null);
  const [baris, setBaris] = useState<BarisImport[] | null>(null);
  const [memuatFile, setMemuatFile] = useState(false);
  const [filter, setFilter] = useState<Filter>('semua');
  const [diubah, setDiubah] = useState<BarisImport | 'baru' | null>(null);
  const [konfirmasi, setKonfirmasi] = useState(false);
  const [mengirim, setMengirim] = useState(false);
  const [progres, setProgres] = useState<{ selesai: number; total: number } | null>(null);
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

  const ringkasan = useMemo(() => (baris ? ringkasReview(baris) : null), [baris]);
  const barisTampil = useMemo(
    () => (baris ?? []).filter((b) => filter === 'semua' || statusBaris(b) === filter),
    [baris, filter],
  );
  const siapKirim = useMemo(() => (baris ?? []).filter((b) => statusBaris(b) === 'valid'), [baris]);
  const dataPerNim = useMemo(() => new Map((baris ?? []).map((b) => [b.data.nim, b.data])), [baris]);

  // Setiap perubahan baris = data berubah, jadi hasil lama tidak berlaku lagi.
  const perbaruiBaris = (next: BarisImport[]) => {
    setBaris(validasiSemua(next));
    setHasil(null);
    setErrorKirim(null);
  };

  const unduhTemplate = async () => {
    try {
      const tujuan = await bagikanTemplate('praktikan');
      if (tujuan === 'folder') {
        Alert.alert('Template tersimpan', 'File template_import_praktikan.xlsx sudah tersimpan di folder yang kamu pilih.');
      }
    } catch (e) {
      Alert.alert('Gagal', (e as Error)?.message ?? 'Template tidak dapat dibuat.');
    }
  };

  const pilihFile = async () => {
    setMemuatFile(true);
    try {
      const file = await pilihFileXlsx();
      if (!file) return;
      const hasilBaca = barisDariSheet(bacaSheetPertama(file.bytes));
      setNamaFile(file.nama);
      setFilter('semua');
      perbaruiBaris(hasilBaca);
    } catch (e) {
      Alert.alert('File tidak dapat dibaca', (e as Error)?.message || 'Pastikan file .xlsx tidak rusak.');
    } finally {
      setMemuatFile(false);
    }
  };

  const ulangDariAwal = () => {
    setBaris(null);
    setNamaFile(null);
    setHasil(null);
    setErrorKirim(null);
  };

  // Ulangi hanya baris yang gagal (mis. kena batas ±100 akun/jam): kembali ke review berisi baris itu saja.
  const ulangiYangGagal = () => {
    if (!baris || !hasil) return;
    const nimGagal = new Set(hasil.results.filter((r) => r.status === 'failed').map((r) => r.key));
    setFilter('semua');
    perbaruiBaris(baris.filter((b) => b.keputusan === 'terima' && nimGagal.has(b.data.nim)));
  };

  const setKeputusan = (id: string, keputusan: BarisImport['keputusan']) => {
    if (baris) perbaruiBaris(baris.map((b) => (b.id === id ? { ...b, keputusan } : b)));
  };

  const tolakSemuaInvalid = () => {
    if (baris) perbaruiBaris(baris.map((b) => (statusBaris(b) === 'invalid' ? { ...b, keputusan: 'tolak' } : b)));
  };

  // Single insert: mulai daftar kosong lalu langsung buka form tambah.
  const mulaiManual = () => {
    setNamaFile('Input manual');
    setFilter('semua');
    perbaruiBaris([]);
    setDiubah('baru');
  };

  const simpanUbahan = (data: DataBaris) => {
    if (!baris) return;
    if (diubah === 'baru') {
      perbaruiBaris([...baris, { id: `m${Date.now()}`, nomorBaris: 0, data, keputusan: 'terima', masalah: [] }]);
    } else if (diubah) {
      perbaruiBaris(baris.map((b) => (b.id === diubah.id ? { ...b, data } : b)));
    }
    setDiubah(null);
  };

  const kirim = async () => {
    if (!praktikum) return;
    setKonfirmasi(false);
    setMengirim(true);
    setErrorKirim(null);
    setProgres({ selesai: 0, total: siapKirim.length });
    try {
      setHasil(
        await importPraktikan({
          praktikum,
          baris: siapKirim,
          onProgres: (selesai, total) => setProgres({ selesai, total }),
        }),
      );
    } catch (e) {
      setErrorKirim((e as Error)?.message ?? 'Import gagal. Coba kirim ulang.');
    } finally {
      setMengirim(false);
      setProgres(null);
    }
  };

  const header = <Stack.Screen options={{ headerShown: true, title: 'Import Praktikan' }} />;

  // Langkah 1: pilih mata kuliah + file
  if (!baris) {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
        {header}
        <Kartu>
          <Text style={gaya.judul}>1. Mata kuliah tujuan</Text>
          {daftarPraktikum === null ? (
            <ActivityIndicator color={colors.primaryText} />
          ) : (
            <SelectField
              label="Mata kuliah"
              value={praktikum}
              options={daftarPraktikum.map((p) => ({ value: p, label: p }))}
              onChange={setPraktikum}
              placeholder="Pilih mata kuliah"
              emptyText="Belum ada mata kuliah. Buat kelas terlebih dahulu."
            />
          )}
          <Text style={gaya.caption}>Praktikan masuk ke kelas induk sesuai kolom kelas di Excel (A–D). Pembagian ke kelompok lab A1/A2 dilakukan di menu Distribusi Praktikan.</Text>
        </Kartu>

        <Kartu>
          <Text style={gaya.judul}>2. Data praktikan</Text>
          <Text style={gaya.caption}>
            Bulk: file Excel dengan kolom nama, nim, email, password, kelas (maks. 500 baris, 2 MB). Single: isi
            data satu praktikan lewat form.
          </Text>
          <PrimaryButton label="Unduh Template" icon="download-outline" variant="secondary" onPress={unduhTemplate} />
          <PrimaryButton
            label={memuatFile ? 'Membaca file...' : 'Pilih File Excel'}
            icon="document-attach-outline"
            onPress={pilihFile}
            loading={memuatFile}
            disabled={!praktikum || memuatFile}
          />
          <PrimaryButton
            label="Tambah Satu Praktikan"
            icon="person-add-outline"
            variant="secondary"
            onPress={mulaiManual}
            disabled={!praktikum}
          />
          {!praktikum ? <Text style={gaya.caption}>Pilih mata kuliah terlebih dahulu.</Text> : null}
        </Kartu>
      </ScrollView>
    );
  }

  // Langkah 3: hasil
  if (hasil) {
    // Baris gagal di atas supaya langsung terlihat.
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
              <Text style={gaya.judul}>Hasil import · {praktikum}</Text>
              <View style={gaya.ringkasRow}>
                <Angka label="Dikirim" nilai={hasil.total} />
                <Angka label="Berhasil" nilai={hasil.success} warna={colors.success} />
                <Angka label="Gagal" nilai={hasil.failed} warna={colors.danger} />
              </View>
              {hasil.failed > 0 ? (
                <Text style={gaya.caption}>
                  Lihat alasan tiap baris gagal di bawah. Perbaiki datanya bila perlu, lalu ulangi hanya baris
                  tersebut.
                </Text>
              ) : null}
            </Kartu>
            {hasil.failed > 0 ? (
              <PrimaryButton label={`Ulangi ${hasil.failed} Baris Gagal`} icon="refresh" onPress={ulangiYangGagal} />
            ) : null}
            <PrimaryButton label="Import File Lain" variant="secondary" onPress={ulangDariAwal} />
          </View>
        </View>
        <FlatList
          style={gaya.flex}
          data={urut}
          keyExtractor={(r, i) => `${r.key}-${i}`}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
          renderItem={({ item }) => {
            const d = dataPerNim.get(item.key);
            return (
              <BarisHasil
                hasil={item}
                judul={d ? d.nama : `NIM ${item.key}`}
                sub={d ? `NIM ${d.nim} · Kelas ${d.kelas} · ${d.email}` : undefined}
              />
            );
          }}
        />
      </View>
    );
  }

  // Langkah 2: review per baris
  const adaInvalid = (ringkasan?.invalid ?? 0) > 0;
  const tinggiDaftar = tinggiKartu * MAKS_KARTU_REVIEW + JARAK_KARTU * (MAKS_KARTU_REVIEW - 1);
  return (
    <View style={styles.screen}>
      {header}
      {/* Ringkasan & filter tetap diam; hanya daftar kartu data yang di-scroll (maks. 4 kartu terlihat). */}
      <View style={[styles.content, styles.kepalaStatis]}>
        <View style={styles.headerList}>
          <Kartu>
            <Text style={gaya.judul} numberOfLines={1}>
              {namaFile}
            </Text>
            <Text style={gaya.caption}>Mata kuliah: {praktikum}</Text>
            {ringkasan ? (
              <View style={gaya.ringkasRow}>
                <Angka label="Total" nilai={ringkasan.total} />
                <Angka label="Valid" nilai={ringkasan.valid} warna={colors.success} />
                <Angka label="Invalid" nilai={ringkasan.invalid} warna={colors.danger} />
                <Angka label="Ditolak" nilai={ringkasan.ditolak} warna={colors.textSecondary} />
              </View>
            ) : null}
            <View style={gaya.aksiRow}>
              {adaInvalid ? (
                <PrimaryButton label="Tolak semua invalid" size="sm" variant="secondary" onPress={tolakSemuaInvalid} />
              ) : null}
              <PrimaryButton label="Tambah satu" size="sm" variant="secondary" onPress={() => setDiubah('baru')} />
              <PrimaryButton label="Mulai ulang" size="sm" variant="secondary" onPress={ulangDariAwal} />
            </View>
          </Kartu>
          <View style={gaya.chipRow}>
            {(['semua', 'valid', 'invalid', 'tolak'] as Filter[]).map((f) => (
              <Chip
                key={f}
                label={f === 'semua' ? 'Semua' : f === 'valid' ? 'Valid' : f === 'invalid' ? 'Invalid' : 'Ditolak'}
                aktif={filter === f}
                onPress={() => setFilter(f)}
              />
            ))}
          </View>
          {errorKirim ? (
            <Kartu error>
              <Text style={gaya.teksError}>{errorKirim}</Text>
            </Kartu>
          ) : null}
        </View>
      </View>
      <FlatList
        data={barisTampil}
        keyExtractor={(b) => b.id}
        style={[styles.daftar, tinggiKartu > 0 && barisTampil.length > 0 ? { maxHeight: tinggiDaftar } : null]}
        contentContainerStyle={styles.isiDaftar}
        nestedScrollEnabled
        initialNumToRender={20}
        ListEmptyComponent={
          <Text style={gaya.caption}>
            {baris.length === 0 ? 'Belum ada praktikan. Tekan “Tambah satu”.' : 'Tidak ada baris pada filter ini.'}
          </Text>
        }
        renderItem={({ item, index }) => (
          <View onLayout={index === 0 ? (e) => setTinggiKartu(e.nativeEvent.layout.height) : undefined}>
            <BarisReview baris={item} onUbah={() => setDiubah(item)} onKeputusan={(k) => setKeputusan(item.id, k)} />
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
          label={
            mengirim
              ? `Membuat akun ${progres?.selesai ?? 0}/${progres?.total ?? siapKirim.length}...`
              : errorKirim
                ? 'Kirim Ulang'
                : `Buat ${siapKirim.length} Akun`
          }
          icon="people-outline"
          onPress={() => setKonfirmasi(true)}
          loading={mengirim}
          disabled={mengirim || siapKirim.length === 0 || adaInvalid}
        />
        {adaInvalid ? (
          <Text style={gaya.caption}>Perbaiki atau tolak semua baris invalid sebelum membuat akun.</Text>
        ) : mengirim ? (
          <Text style={gaya.caption}>Jangan tutup layar ini sampai selesai.</Text>
        ) : null}
      </View>

      <ConfirmModal
        visible={konfirmasi}
        title="Buat akun praktikan?"
        message={
          `${siapKirim.length} akun praktikan akan dibuat untuk ${praktikum} dan ditempatkan sesuai kelasnya. ` +
          `${ringkasan?.ditolak ?? 0} baris ditolak tidak diproses.\n\n` +
          'Akun dibuat oleh server per 25 baris. Baris yang gagal bisa diulang dari layar hasil.'
        }
        confirmLabel="Buat Akun"
        onConfirm={kirim}
        onCancel={() => setKonfirmasi(false)}
      />

      {diubah ? (
        <ModalUbah
          awal={diubah === 'baru' ? { nama: '', nim: '', email: '', password: '', kelas: '' } : diubah.data}
          judul={diubah === 'baru' ? 'Tambah praktikan' : `Ubah ${labelBaris(diubah)}`}
          onBatal={() => setDiubah(null)}
          onSimpan={simpanUbahan}
        />
      ) : null}
    </View>
  );
}

function BarisReview({
  baris,
  onUbah,
  onKeputusan,
}: {
  baris: BarisImport;
  onUbah: () => void;
  onKeputusan: (k: BarisImport['keputusan']) => void;
}) {
  const s = statusBaris(baris);
  const d = baris.data;
  return (
    <View style={[gaya.baris, s === 'tolak' && gaya.barisDitolak]}>
      <View style={gaya.flex}>
        <Text style={gaya.nama} numberOfLines={1}>
          {baris.nomorBaris > 0 ? `${baris.nomorBaris}.` : 'Manual ·'} {d.nama || '(tanpa nama)'}
        </Text>
        <Text style={gaya.caption} numberOfLines={1}>
          NIM {d.nim || '-'} · Kelas {d.kelas || '-'}
        </Text>
        <Text style={gaya.caption} numberOfLines={1}>
          {d.email || '(tanpa email)'} · password {d.password ? '••••••' : '(kosong)'}
        </Text>
        {s === 'invalid' ? <Text style={gaya.teksError}>{baris.masalah.join(' · ')}</Text> : null}
        <View style={gaya.aksiRow}>
          <AksiKecil icon="create-outline" label="Ubah" onPress={onUbah} a11y={`Ubah ${labelBaris(baris)}`} />
          <AksiKecil
            icon={s === 'tolak' ? 'checkmark-circle-outline' : 'close-circle-outline'}
            label={s === 'tolak' ? 'Terima' : 'Tolak'}
            onPress={() => onKeputusan(s === 'tolak' ? 'terima' : 'tolak')}
            a11y={`${s === 'tolak' ? 'Terima' : 'Tolak'} ${labelBaris(baris)}`}
          />
        </View>
      </View>
      <Lencana jenis={s === 'valid' ? 'baik' : s === 'invalid' ? 'buruk' : 'netral'}>
        {s === 'valid' ? 'Valid' : s === 'invalid' ? 'Invalid' : 'Ditolak'}
      </Lencana>
    </View>
  );
}

function ModalUbah({
  awal,
  judul,
  onBatal,
  onSimpan,
}: {
  awal: DataBaris;
  judul: string;
  onBatal: () => void;
  onSimpan: (d: DataBaris) => void;
}) {
  const [d, setD] = useState<DataBaris>(awal);
  const [lihatPassword, setLihatPassword] = useState(false);
  const ubah = (k: keyof DataBaris, v: string) => setD((p) => ({ ...p, [k]: v }));

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onBatal} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={gaya.modalLatar}>
        <View style={gaya.modalKartu}>
          <Text style={gaya.judul}>{judul}</Text>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={gaya.modalIsi}>
            <Isian label="Nama" value={d.nama} onChange={(v) => ubah('nama', v)} />
            <Isian label="NIM" value={d.nim} onChange={(v) => ubah('nim', v.trim())} keyboardType="number-pad" />
            <Isian
              label="Email"
              value={d.email}
              onChange={(v) => ubah('email', v.trim().toLowerCase())}
              keyboardType="email-address"
            />
            <View>
              <Isian
                label="Password awal (opsional jika akun sudah ada)"
                value={d.password}
                onChange={(v) => ubah('password', v)}
                secure={!lihatPassword}
                placeholder="Kosongkan jika praktikan sudah punya akun"
              />
              <Pressable
                onPress={() => setLihatPassword((x) => !x)}
                hitSlop={8}
                style={styles.lihat}
                accessibilityRole="button"
                accessibilityLabel={lihatPassword ? 'Sembunyikan password' : 'Tampilkan password'}
              >
                <Text style={gaya.caption}>{lihatPassword ? 'Sembunyikan' : 'Tampilkan'} password</Text>
              </Pressable>
            </View>
            <Isian
              label="Kode Kelas (mis. A1–F2 atau A–E)"
              value={d.kelas}
              onChange={(v) => ubah('kelas', v.trim().toUpperCase().slice(0, 2))}
              placeholder="A1"
            />
            <View style={gaya.chipRow}>
              {KODE_KELAS_VALID.map((k) => (
                <Chip key={k} label={k} aktif={d.kelas === k} onPress={() => ubah('kelas', k)} />
              ))}
            </View>
          </ScrollView>
          <View style={gaya.aksiRow}>
            <PrimaryButton label="Batal" variant="secondary" onPress={onBatal} style={gaya.flex} />
            <PrimaryButton
              label="Simpan"
              onPress={() => onSimpan({ ...d, nama: d.nama.trim().replace(/\s+/g, ' ') })}
              style={gaya.flex}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const MAKS_KARTU_REVIEW = 4;
const JARAK_KARTU = 10;

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: layout.screenPadding, paddingTop: 8, gap: 10 },
  headerList: { gap: 12, marginBottom: 4 },
  lihat: { alignSelf: 'flex-end', marginTop: 6 },
  kepalaStatis: { paddingBottom: 10 },
  daftar: { flexGrow: 0, flexShrink: 1 },
  isiDaftar: { paddingHorizontal: layout.screenPadding, paddingBottom: 10, gap: JARAK_KARTU },
});
