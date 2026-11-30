// SRS-40 — Layar bulk account import praktikan (Programmer 2, branch feat/aslab-distribution).
// Alur: pilih mata kuliah → unduh template / pilih file Excel → tinjau setiap baris (ubah, terima,
// tolak) → konfirmasi → backend membuat akun → hasil per baris.
// Password hanya disimpan di memori layar ini, tidak pernah ditampilkan utuh di daftar maupun di log.
import Ionicons from '@expo/vector-icons/Ionicons';
import { File } from 'expo-file-system';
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
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import ConfirmModal from '../components/ConfirmModal';
import PrimaryButton from '../components/PrimaryButton';
import SelectField from '../components/SelectField';
import { colors, font, layout, radius, text } from '../constants/theme';
import { getDaftarPraktikum } from '../services/classService';
import {
  MODE_SIMULASI,
  bagikanTemplate,
  buatImportJobId,
  kirimImportPraktikan,
  muatDocumentPicker,
  type HasilBaris,
  type HasilImport,
} from '../services/labDistributionService';
import {
  ExcelError,
  KODE_KELAS_VALID,
  MAKS_UKURAN_FILE,
  bacaSheetPertama,
  barisDariSheet,
  ringkasReview,
  validasiSemua,
  type BarisImport,
  type DataBaris,
} from '../utils/excelPraktikan';

type Filter = 'semua' | 'valid' | 'invalid' | 'tolak';

const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function statusBaris(b: BarisImport): 'valid' | 'invalid' | 'tolak' {
  if (b.keputusan === 'tolak') return 'tolak';
  return b.masalah.length ? 'invalid' : 'valid';
}

export default function LabDistributionScreen() {
  const insets = useSafeAreaInsets();
  const [daftarPraktikum, setDaftarPraktikum] = useState<string[] | null>(null);
  const [praktikum, setPraktikum] = useState<string | null>(null);
  const [namaFile, setNamaFile] = useState<string | null>(null);
  const [baris, setBaris] = useState<BarisImport[] | null>(null);
  const [memuatFile, setMemuatFile] = useState(false);
  const [filter, setFilter] = useState<Filter>('semua');
  const [diubah, setDiubah] = useState<BarisImport | null>(null);
  const [konfirmasi, setKonfirmasi] = useState(false);
  const [mengirim, setMengirim] = useState(false);
  const [importJobId, setImportJobId] = useState<string | null>(null);
  const [hasil, setHasil] = useState<HasilImport | null>(null);
  const [errorKirim, setErrorKirim] = useState<string | null>(null);

  useEffect(() => {
    getDaftarPraktikum()
      .then(setDaftarPraktikum)
      .catch(() => setDaftarPraktikum([]));
  }, []);

  const ringkasan = useMemo(() => (baris ? ringkasReview(baris) : null), [baris]);
  const barisTampil = useMemo(
    () => (baris ?? []).filter((b) => filter === 'semua' || statusBaris(b) === filter),
    [baris, filter],
  );
  const siapKirim = useMemo(() => (baris ?? []).filter((b) => statusBaris(b) === 'valid'), [baris]);

  // Setiap perubahan baris = data berubah, jadi job lama tidak berlaku lagi.
  const perbaruiBaris = (next: BarisImport[]) => {
    setBaris(validasiSemua(next));
    setImportJobId(null);
    setHasil(null);
    setErrorKirim(null);
  };

  const unduhTemplate = async () => {
    try {
      await bagikanTemplate();
    } catch (e) {
      Alert.alert('Gagal', (e as Error)?.message ?? 'Template tidak dapat dibuat.');
    }
  };

  const pilihFile = async () => {
    let DocumentPicker: ReturnType<typeof muatDocumentPicker>;
    try {
      DocumentPicker = muatDocumentPicker();
    } catch (e) {
      Alert.alert('Perlu versi terbaru', (e as Error).message);
      return;
    }
    const pilih = await DocumentPicker.getDocumentAsync({
      type: [MIME_XLSX, 'application/octet-stream'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (pilih.canceled || !pilih.assets?.[0]) return;
    const aset = pilih.assets[0];
    setMemuatFile(true);
    const salinan = new File(aset.uri);
    try {
      if (!aset.name.toLowerCase().endsWith('.xlsx')) {
        throw new ExcelError('Pilih file Excel berformat .xlsx (unduh template bila perlu).');
      }
      const ukuran = aset.size ?? salinan.size ?? 0;
      if (ukuran > MAKS_UKURAN_FILE) throw new ExcelError('Ukuran file maksimal 2 MB.');
      const bytes = await salinan.bytes();
      const hasilBaca = barisDariSheet(bacaSheetPertama(bytes));
      setNamaFile(aset.name);
      setFilter('semua');
      perbaruiBaris(hasilBaca);
    } catch (e) {
      Alert.alert(
        'File tidak dapat dibaca',
        e instanceof ExcelError ? e.message : 'Terjadi kesalahan saat membaca file. Pastikan file .xlsx tidak rusak.',
      );
    } finally {
      // Salinan di cache berisi password: hapus segera setelah dibaca.
      try {
        if (salinan.exists) salinan.delete();
      } catch {
        // abaikan: cache dibersihkan sistem
      }
      setMemuatFile(false);
    }
  };

  const ulangDariAwal = () => {
    setBaris(null);
    setNamaFile(null);
    setHasil(null);
    setImportJobId(null);
    setErrorKirim(null);
  };

  const setKeputusan = (id: string, keputusan: BarisImport['keputusan']) => {
    if (baris) perbaruiBaris(baris.map((b) => (b.id === id ? { ...b, keputusan } : b)));
  };

  const tolakSemuaInvalid = () => {
    if (baris) perbaruiBaris(baris.map((b) => (statusBaris(b) === 'invalid' ? { ...b, keputusan: 'tolak' } : b)));
  };

  const simpanUbahan = (id: string, data: DataBaris) => {
    if (baris) perbaruiBaris(baris.map((b) => (b.id === id ? { ...b, data } : b)));
    setDiubah(null);
  };

  const kirim = async () => {
    if (!praktikum) return;
    setKonfirmasi(false);
    setMengirim(true);
    setErrorKirim(null);
    const jobId = importJobId ?? buatImportJobId(); // sama saat kirim ulang
    setImportJobId(jobId);
    try {
      setHasil(await kirimImportPraktikan({ importJobId: jobId, praktikum, baris: siapKirim }));
    } catch (e) {
      setErrorKirim((e as Error)?.message ?? 'Import gagal. Coba kirim ulang.');
    } finally {
      setMengirim(false);
    }
  };

  const header = <Stack.Screen options={{ headerShown: true, title: 'Import Praktikan' }} />;

  // ── Langkah 1: pilih mata kuliah + file ──────────────────────────────────────
  if (!baris) {
    return (
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
      >
        {header}
        {MODE_SIMULASI ? <BannerSimulasi /> : null}
        <View style={styles.card}>
          <Text style={styles.judul}>1. Mata kuliah tujuan</Text>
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
          <Text style={styles.caption}>
            Praktikan ditempatkan ke kelas mata kuliah ini sesuai kolom kelas (A–E) di Excel.
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.judul}>2. File Excel</Text>
          <Text style={styles.caption}>
            Kolom wajib: nama, nim, email, password, kelas. Satu file maksimal 500 baris dan 2 MB.
          </Text>
          <PrimaryButton label="Unduh Template" icon="download-outline" variant="secondary" onPress={unduhTemplate} />
          <PrimaryButton
            label={memuatFile ? 'Membaca file...' : 'Pilih File Excel'}
            icon="document-attach-outline"
            onPress={pilihFile}
            loading={memuatFile}
            disabled={!praktikum || memuatFile}
          />
          {!praktikum ? <Text style={styles.caption}>Pilih mata kuliah terlebih dahulu.</Text> : null}
        </View>
      </ScrollView>
    );
  }

  // ── Langkah 3: hasil ─────────────────────────────────────────────────────────
  if (hasil) {
    // Baris gagal di atas supaya langsung terlihat.
    const urut = [
      ...hasil.results.filter((r) => r.status === 'failed'),
      ...hasil.results.filter((r) => r.status !== 'failed'),
    ];
    return (
      <View style={styles.screen}>
        {header}
        <FlatList
          data={urut}
          keyExtractor={(r, i) => `${r.nim}-${i}`}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
          ListHeaderComponent={
            <View style={styles.headerList}>
              {hasil.simulasi ? <BannerSimulasi /> : null}
              <View style={styles.card}>
                <Text style={styles.judul}>Hasil import · {praktikum}</Text>
                <View style={styles.ringkasRow}>
                  <Angka label="Dikirim" nilai={hasil.total} />
                  <Angka label="Berhasil" nilai={hasil.success} warna={colors.success} />
                  <Angka label="Gagal" nilai={hasil.failed} warna={colors.danger} />
                </View>
                {hasil.failed > 0 ? (
                  <Text style={styles.caption}>
                    Baris gagal tidak membuat akun. Perbaiki datanya lalu import ulang hanya baris tersebut.
                  </Text>
                ) : null}
              </View>
              <PrimaryButton label="Import File Lain" variant="secondary" onPress={ulangDariAwal} />
            </View>
          }
          renderItem={({ item }) => <BarisHasil hasil={item} />}
        />
      </View>
    );
  }

  // ── Langkah 2: review per baris ──────────────────────────────────────────────
  const adaInvalid = (ringkasan?.invalid ?? 0) > 0;
  return (
    <View style={styles.screen}>
      {header}
      <FlatList
        data={barisTampil}
        keyExtractor={(b) => b.id}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 120 }]}
        initialNumToRender={20}
        ListHeaderComponent={
          <View style={styles.headerList}>
            {MODE_SIMULASI ? <BannerSimulasi /> : null}
            <View style={styles.card}>
              <Text style={styles.judul} numberOfLines={1}>
                {namaFile}
              </Text>
              <Text style={styles.caption}>Mata kuliah: {praktikum}</Text>
              {ringkasan ? (
                <View style={styles.ringkasRow}>
                  <Angka label="Total" nilai={ringkasan.total} />
                  <Angka label="Valid" nilai={ringkasan.valid} warna={colors.success} />
                  <Angka label="Invalid" nilai={ringkasan.invalid} warna={colors.danger} />
                  <Angka label="Ditolak" nilai={ringkasan.ditolak} warna={colors.textSecondary} />
                </View>
              ) : null}
              <View style={styles.aksiRow}>
                {adaInvalid ? (
                  <PrimaryButton label="Tolak semua invalid" size="sm" variant="secondary" onPress={tolakSemuaInvalid} />
                ) : null}
                <PrimaryButton label="Ganti file" size="sm" variant="secondary" onPress={ulangDariAwal} />
              </View>
            </View>
            <View style={styles.filterRow}>
              {(['semua', 'valid', 'invalid', 'tolak'] as Filter[]).map((f) => (
                <Pressable
                  key={f}
                  onPress={() => setFilter(f)}
                  style={[styles.chip, filter === f && styles.chipAktif]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: filter === f }}
                >
                  <Text style={[styles.chipTeks, filter === f && styles.chipTeksAktif]}>
                    {f === 'semua' ? 'Semua' : f === 'valid' ? 'Valid' : f === 'invalid' ? 'Invalid' : 'Ditolak'}
                  </Text>
                </Pressable>
              ))}
            </View>
            {errorKirim ? (
              <View style={[styles.card, styles.cardError]}>
                <Text style={styles.teksError}>{errorKirim}</Text>
              </View>
            ) : null}
          </View>
        }
        ListEmptyComponent={<Text style={styles.caption}>Tidak ada baris pada filter ini.</Text>}
        renderItem={({ item }) => (
          <BarisReview baris={item} onUbah={() => setDiubah(item)} onKeputusan={(k) => setKeputusan(item.id, k)} />
        )}
      />

      <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
        <PrimaryButton
          label={mengirim ? 'Membuat akun...' : errorKirim ? 'Kirim Ulang' : `Buat ${siapKirim.length} Akun`}
          icon="people-outline"
          onPress={() => setKonfirmasi(true)}
          loading={mengirim}
          disabled={mengirim || siapKirim.length === 0 || adaInvalid}
        />
        {adaInvalid ? (
          <Text style={styles.caption}>Perbaiki atau tolak semua baris invalid sebelum membuat akun.</Text>
        ) : null}
      </View>

      <ConfirmModal
        visible={konfirmasi}
        title="Buat akun praktikan?"
        message={
          `${siapKirim.length} akun praktikan akan dibuat untuk ${praktikum} dan ditempatkan sesuai kelasnya. ` +
          `${ringkasan?.ditolak ?? 0} baris ditolak tidak diproses.` +
          (MODE_SIMULASI ? '\n\nMode simulasi: tidak ada akun yang benar-benar dibuat.' : '')
        }
        confirmLabel="Buat Akun"
        onConfirm={kirim}
        onCancel={() => setKonfirmasi(false)}
      />

      {diubah ? (
        <ModalUbah baris={diubah} onBatal={() => setDiubah(null)} onSimpan={(d) => simpanUbahan(diubah.id, d)} />
      ) : null}
    </View>
  );
}

// ── Komponen kecil ─────────────────────────────────────────────────────────────

function BannerSimulasi() {
  return (
    <View style={styles.banner}>
      <Ionicons name="flask-outline" size={18} color={colors.text} />
      <Text style={styles.bannerTeks}>
        Mode simulasi: backend import belum terhubung, akun tidak benar-benar dibuat.
      </Text>
    </View>
  );
}

function Angka({ label, nilai, warna }: { label: string; nilai: number; warna?: string }) {
  return (
    <View style={styles.angka}>
      <Text style={[styles.angkaNilai, warna ? { color: warna } : null]}>{nilai}</Text>
      <Text style={styles.caption}>{label}</Text>
    </View>
  );
}

function Lencana({ jenis, children }: { jenis: 'baik' | 'buruk' | 'netral'; children: string }) {
  const bg = jenis === 'baik' ? colors.successTint : jenis === 'buruk' ? colors.dangerTint : colors.surface;
  const fg = jenis === 'baik' ? colors.success : jenis === 'buruk' ? colors.danger : colors.textSecondary;
  return (
    <View style={[styles.lencana, { backgroundColor: bg }]}>
      <Text style={[styles.lencanaTeks, { color: fg }]}>{children}</Text>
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
    <View style={[styles.baris, s === 'tolak' && styles.barisDitolak]}>
      <View style={styles.flex}>
        <Text style={styles.nama} numberOfLines={1}>
          {baris.nomorBaris}. {d.nama || '(tanpa nama)'}
        </Text>
        <Text style={styles.caption} numberOfLines={1}>
          NIM {d.nim || '-'} · Kelas {d.kelas || '-'}
        </Text>
        <Text style={styles.caption} numberOfLines={1}>
          {d.email || '(tanpa email)'} · password {d.password ? '••••••' : '(kosong)'}
        </Text>
        {s === 'invalid' ? <Text style={styles.teksError}>{baris.masalah.join(' · ')}</Text> : null}
        <View style={styles.aksiRow}>
          <Pressable
            onPress={onUbah}
            style={styles.aksiKecil}
            accessibilityRole="button"
            accessibilityLabel={`Ubah baris ${baris.nomorBaris}`}
          >
            <Ionicons name="create-outline" size={15} color={colors.text} />
            <Text style={styles.aksiKecilTeks}>Ubah</Text>
          </Pressable>
          <Pressable
            onPress={() => onKeputusan(s === 'tolak' ? 'terima' : 'tolak')}
            style={styles.aksiKecil}
            accessibilityRole="button"
            accessibilityLabel={`${s === 'tolak' ? 'Terima' : 'Tolak'} baris ${baris.nomorBaris}`}
          >
            <Ionicons
              name={s === 'tolak' ? 'checkmark-circle-outline' : 'close-circle-outline'}
              size={15}
              color={colors.text}
            />
            <Text style={styles.aksiKecilTeks}>{s === 'tolak' ? 'Terima' : 'Tolak'}</Text>
          </Pressable>
        </View>
      </View>
      <Lencana jenis={s === 'valid' ? 'baik' : s === 'invalid' ? 'buruk' : 'netral'}>
        {s === 'valid' ? 'Valid' : s === 'invalid' ? 'Invalid' : 'Ditolak'}
      </Lencana>
    </View>
  );
}

function BarisHasil({ hasil }: { hasil: HasilBaris }) {
  const gagal = hasil.status === 'failed';
  return (
    <View style={styles.baris}>
      <View style={styles.flex}>
        <Text style={styles.nama}>NIM {hasil.nim}</Text>
        <Text style={styles.caption}>{hasil.email}</Text>
        {hasil.reason ? <Text style={gagal ? styles.teksError : styles.caption}>{hasil.reason}</Text> : null}
      </View>
      <Lencana jenis={hasil.status === 'success' ? 'baik' : gagal ? 'buruk' : 'netral'}>
        {hasil.status === 'success' ? 'Berhasil' : gagal ? 'Gagal' : 'Simulasi'}
      </Lencana>
    </View>
  );
}

function ModalUbah({
  baris,
  onBatal,
  onSimpan,
}: {
  baris: BarisImport;
  onBatal: () => void;
  onSimpan: (d: DataBaris) => void;
}) {
  const [d, setD] = useState<DataBaris>(baris.data);
  const [lihatPassword, setLihatPassword] = useState(false);
  const ubah = (k: keyof DataBaris, v: string) => setD((p) => ({ ...p, [k]: v }));

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onBatal} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.modalLatar}>
        <View style={styles.modalKartu}>
          <Text style={styles.judul}>Ubah baris {baris.nomorBaris}</Text>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalIsi}>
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
                label="Password awal"
                value={d.password}
                onChange={(v) => ubah('password', v)}
                secure={!lihatPassword}
              />
              <Pressable onPress={() => setLihatPassword((x) => !x)} hitSlop={8} style={styles.lihat}>
                <Text style={styles.caption}>{lihatPassword ? 'Sembunyikan' : 'Tampilkan'} password</Text>
              </Pressable>
            </View>
            <Text style={styles.label}>Kelas</Text>
            <View style={styles.filterRow}>
              {KODE_KELAS_VALID.map((k) => (
                <Pressable
                  key={k}
                  onPress={() => ubah('kelas', k)}
                  style={[styles.chip, d.kelas === k && styles.chipAktif]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: d.kelas === k }}
                >
                  <Text style={[styles.chipTeks, d.kelas === k && styles.chipTeksAktif]}>Kelas {k}</Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>
          <View style={styles.aksiRow}>
            <PrimaryButton label="Batal" variant="secondary" onPress={onBatal} style={styles.flex} />
            <PrimaryButton
              label="Simpan"
              onPress={() => onSimpan({ ...d, nama: d.nama.trim().replace(/\s+/g, ' ') })}
              style={styles.flex}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Isian({
  label,
  value,
  onChange,
  keyboardType,
  secure,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  keyboardType?: 'default' | 'number-pad' | 'email-address';
  secure?: boolean;
}) {
  return (
    <View style={styles.isian}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        style={styles.input}
        value={value}
        onChangeText={onChange}
        keyboardType={keyboardType ?? 'default'}
        secureTextEntry={secure}
        autoCapitalize={keyboardType || secure !== undefined ? 'none' : 'words'}
        autoCorrect={false}
        placeholderTextColor={colors.placeholder}
        accessibilityLabel={label}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: layout.screenPadding, paddingTop: 8, gap: 10 },
  headerList: { gap: 12, marginBottom: 4 },
  flex: { flex: 1 },
  card: {
    gap: 10,
    padding: 16,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  cardError: { borderColor: colors.danger, backgroundColor: colors.dangerTint },
  judul: { fontSize: 16, fontFamily: font.bold, color: colors.text },
  caption: { ...text.caption },
  label: { ...text.caption, fontFamily: font.semibold, color: colors.text },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: radius.input,
    backgroundColor: colors.warningTint,
  },
  bannerTeks: { ...text.caption, flex: 1, color: colors.text },
  ringkasRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  angka: { alignItems: 'center', flex: 1 },
  angkaNilai: { fontSize: 22, fontFamily: font.extraBold, color: colors.text },
  aksiRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  chipAktif: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipTeks: { fontSize: 13, fontFamily: font.semibold, color: colors.text },
  chipTeksAktif: { color: colors.onPrimary },
  baris: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 14,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  barisDitolak: { opacity: 0.6 },
  nama: { fontSize: 14, fontFamily: font.bold, color: colors.text },
  teksError: { ...text.caption, color: colors.danger },
  lencana: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill },
  lencanaTeks: { fontSize: 12, fontFamily: font.bold },
  aksiKecil: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  aksiKecilTeks: { fontSize: 12, fontFamily: font.semibold, color: colors.text },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    gap: 6,
    paddingHorizontal: layout.screenPadding,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.bg,
  },
  modalLatar: { flex: 1, justifyContent: 'center', padding: 20, backgroundColor: colors.overlay },
  modalKartu: { maxHeight: '90%', gap: 12, padding: 20, borderRadius: radius.card, backgroundColor: colors.card },
  modalIsi: { gap: 12 },
  isian: { gap: 6 },
  input: {
    minHeight: 48,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.input,
    backgroundColor: colors.surface,
    color: colors.text,
    fontFamily: font.medium,
    fontSize: 15,
  },
  lihat: { alignSelf: 'flex-end', marginTop: 6 },
});
