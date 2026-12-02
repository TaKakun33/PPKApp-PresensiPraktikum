// FILE AKMAL (feat/aslab-lab-management) — SRS-39 (bulk lab).
// Alur: unduh template → isi → unggah (.xlsx/.xls/.csv) → PREVIEW SEMUA baris (FlatList) dengan status
// valid/tidak valid + alasan → Aslab edit/lengkapi, terima atau tolak tiap baris → konfirmasi → simpan
// → hasil per baris. Bulk lab sengaja TERPISAH dari bulk praktikan/Asprak (SRS-40/41, milik Yuda).
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useAutoScrollKeInput } from '../hooks/useAutoScrollKeInput';

import FieldInput from '../components/lab/FieldInput';
import LabFormFields from '../components/lab/LabFormFields';
import ConfirmModal from '../components/ConfirmModal';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import LoadingState from '../components/LoadingState';
import PrimaryButton from '../components/PrimaryButton';
import { colors, font, layout, radius, text } from '../constants/theme';
import { useAuth } from '../context/AuthContext';
import {
  createLabsBulk,
  konteksDuplikat,
  subscribeLabAdmin,
  type LabAdmin,
} from '../services/labManagementService';
import { bagikanTemplateLab, pilihDanBacaFileLab } from '../services/labTemplateService';
import { getFriendlyError } from '../services/serviceUtils';
import {
  BATAS_LAB,
  LABEL_FIELD_LAB,
  normalisasiKode,
  periksaBarisImport,
  periksaMataKuliahBulk,
  parseDaftarMataKuliah,
  ringkasImport,
  type BarisImportLab,
  type FieldLab,
  type LabFormInput,
  type PenilaianBaris,
} from '../utils/labSchema';

type Pesan = { teks: string; ok: boolean } | null;
type IconName = ComponentProps<typeof Ionicons>['name'];

/** Kelompok status satu baris pada tahap tinjau (juga dipakai sebagai filter daftar). */
type KelompokBaris = 'menunggu' | 'diterima' | 'tidakValid' | 'ditolak' | 'tersimpan' | 'gagal';
type FilterBaris = 'semua' | KelompokBaris;

const URUTAN_FILTER: FilterBaris[] = ['semua', 'menunggu', 'diterima', 'tidakValid', 'ditolak', 'tersimpan', 'gagal'];

const TAMPIL_KELOMPOK: Record<KelompokBaris, { label: string; fg: string; bg: string; icon: IconName }> = {
  menunggu: { label: 'Menunggu', fg: colors.primaryText, bg: colors.primaryTint, icon: 'time-outline' },
  diterima: { label: 'Diterima', fg: colors.success, bg: colors.successTint, icon: 'checkmark-circle' },
  tidakValid: { label: 'Tidak valid', fg: colors.danger, bg: colors.dangerTint, icon: 'alert-circle' },
  ditolak: { label: 'Ditolak', fg: colors.textSecondary, bg: colors.surface, icon: 'close-circle' },
  tersimpan: { label: 'Tersimpan', fg: colors.success, bg: colors.successTint, icon: 'cloud-done' },
  gagal: { label: 'Gagal disimpan', fg: colors.danger, bg: colors.dangerTint, icon: 'cloud-offline' },
};

function kelompokBaris(b: BarisImportLab, p: PenilaianBaris | undefined): KelompokBaris {
  if (b.hasil?.status === 'sukses') return 'tersimpan';
  if (b.hasil?.status === 'gagal') return 'gagal';
  if (b.keputusan === 'ditolak') return 'ditolak';
  if (!p?.valid) return 'tidakValid';
  return b.keputusan === 'diterima' ? 'diterima' : 'menunggu';
}

export default function LabBulkImportScreen() {
  // Dua instance: satu untuk tahap unggah, satu untuk modal edit baris (ScrollView berbeda).
  const scrollKeyboardUnggah = useAutoScrollKeInput();
  const scrollKeyboardModal = useAutoScrollKeInput();
  const { role, loading: authLoading } = useAuth();
  const [labs, setLabs] = useState<LabAdmin[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  const [baris, setBaris] = useState<BarisImportLab[] | null>(null);
  // Satu unggahan = satu mata kuliah, berlaku untuk semua baris (brief Sprint 4).
  const [mataKuliah, setMataKuliah] = useState('');
  const [mkDicoba, setMkDicoba] = useState(false);
  const [namaFile, setNamaFile] = useState('');
  const [kosongDilewati, setKosongDilewati] = useState(0);
  const [pesan, setPesan] = useState<Pesan>(null);
  const [membaca, setMembaca] = useState(false);
  const [mengunduh, setMengunduh] = useState(false);

  const [mengedit, setMengedit] = useState<BarisImportLab | null>(null);
  const [draft, setDraft] = useState<LabFormInput | null>(null);
  const [konfirmasiSimpan, setKonfirmasiSimpan] = useState(false);
  const [konfirmasiGanti, setKonfirmasiGanti] = useState(false);
  const [menyimpan, setMenyimpan] = useState(false);
  const [progres, setProgres] = useState<{ selesai: number; total: number } | null>(null);

  useEffect(() => {
    if (authLoading || role !== 'aslab') return;
    return subscribeLabAdmin(
      (data) => {
        setLoadError(null);
        setLabs(data);
      },
      (e) => setLoadError(getFriendlyError(e, 'Gagal memuat data lab.')),
    );
  }, [authLoading, role, retryKey]);

  const mkNama = useMemo(() => parseDaftarMataKuliah(mataKuliah).nama[0] ?? '', [mataKuliah]);
  const mkError = periksaMataKuliahBulk(mataKuliah);
  const konteks = useMemo(() => ({ ...konteksDuplikat(labs ?? []), mataKuliah: mkNama }), [labs, mkNama]);
  const penilaian = useMemo(
    () => (baris ? periksaBarisImport(baris, konteks) : new Map<string, PenilaianBaris>()),
    [baris, konteks],
  );
  const ringkas = useMemo(() => (baris ? ringkasImport(baris, penilaian) : null), [baris, penilaian]);

  // Penilaian "andai" untuk editor: ikut mendeteksi duplikat terhadap baris lain secara langsung.
  const penilaianEditor = useMemo(() => {
    if (!baris || !mengedit || !draft) return null;
    const daftar = baris.map((b) => (b.id === mengedit.id ? { ...b, input: draft } : b));
    return periksaBarisImport(daftar, konteks).get(mengedit.id) ?? null;
  }, [baris, mengedit, draft, konteks]);

  const siapSimpan = useMemo(
    () =>
      (baris ?? []).filter(
        (b) => b.keputusan === 'diterima' && b.hasil?.status !== 'sukses' && penilaian.get(b.id)?.valid,
      ),
    [baris, penilaian],
  );

  const [filter, setFilter] = useState<FilterBaris>('semua');
  const hitung = useMemo(() => {
    const h: Record<KelompokBaris, number> = { menunggu: 0, diterima: 0, tidakValid: 0, ditolak: 0, tersimpan: 0, gagal: 0 };
    (baris ?? []).forEach((b) => {
      h[kelompokBaris(b, penilaian.get(b.id))] += 1;
    });
    return h;
  }, [baris, penilaian]);
  // Filter yang jumlahnya sudah jadi 0 (mis. semua baris sudah diterima) otomatis kembali ke "Semua".
  const filterAktif: FilterBaris = filter !== 'semua' && hitung[filter] === 0 ? 'semua' : filter;
  const tampil = useMemo(
    () =>
      filterAktif === 'semua'
        ? (baris ?? [])
        : (baris ?? []).filter((b) => kelompokBaris(b, penilaian.get(b.id)) === filterAktif),
    [baris, penilaian, filterAktif],
  );

  const ubahBaris = (id: string, perubahan: Partial<BarisImportLab>) =>
    setBaris((cur) => cur?.map((b) => (b.id === id ? { ...b, ...perubahan } : b)) ?? null);

  const unduhTemplate = async () => {
    setMengunduh(true);
    setPesan(null);
    try {
      const hasil = await bagikanTemplateLab();
      if (hasil === 'folder') {
        setPesan({ teks: 'Template tersimpan di folder yang kamu pilih (template-lab.xlsx).', ok: true });
      }
    } catch (e) {
      setPesan({ teks: getFriendlyError(e, 'Template gagal dibuat. Coba lagi.'), ok: false });
    } finally {
      setMengunduh(false);
    }
  };

  const unggah = async () => {
    setMkDicoba(true);
    if (mkError) {
      setPesan({ teks: mkError, ok: false });
      return;
    }
    setMembaca(true);
    setPesan(null);
    try {
      const hasil = await pilihDanBacaFileLab();
      if (!hasil) return;
      setBaris(hasil.baris);
      setNamaFile(hasil.namaFile);
      setKosongDilewati(hasil.kosongDilewati);
    } catch (e) {
      setPesan({ teks: getFriendlyError(e, 'File tidak dapat diproses. Coba lagi.'), ok: false });
    } finally {
      setMembaca(false);
    }
  };

  const mulaiEdit = (b: BarisImportLab) => {
    setMengedit(b);
    setDraft({ ...b.input });
  };

  const simpanEdit = () => {
    if (!mengedit || !draft) return;
    // Baris yang sebelumnya gagal disimpan boleh dicoba lagi setelah diedit.
    ubahBaris(mengedit.id, { input: draft, hasil: undefined });
    setMengedit(null);
    setDraft(null);
  };

  const terimaSemuaValid = () => {
    setBaris(
      (cur) =>
        cur?.map((b) =>
          b.hasil?.status !== 'sukses' && b.keputusan === 'menunggu' && penilaian.get(b.id)?.valid
            ? { ...b, keputusan: 'diterima' }
            : b,
        ) ?? null,
    );
  };

  const simpanSemua = async () => {
    setKonfirmasiSimpan(false);
    const target = siapSimpan.flatMap((b) => {
      const data = penilaian.get(b.id)?.data;
      return data ? [{ id: b.id, data }] : [];
    });
    if (target.length === 0) return;

    setMenyimpan(true);
    setPesan(null);
    setProgres({ selesai: 0, total: target.length });
    try {
      const hasil = await createLabsBulk(target, konteks.namaAda, (selesai, total) =>
        setProgres({ selesai, total }),
      );
      setBaris((cur) => cur?.map((b) => (hasil.has(b.id) ? { ...b, hasil: hasil.get(b.id) } : b)) ?? null);
      const sukses = [...hasil.values()].filter((h) => h.status === 'sukses').length;
      const gagal = hasil.size - sukses;
      setPesan({
        teks:
          gagal === 0
            ? `${sukses} lab berhasil disimpan.`
            : `${sukses} lab berhasil disimpan, ${gagal} gagal. Lihat alasan pada baris yang gagal, perbaiki, lalu simpan lagi.`,
        ok: gagal === 0,
      });
    } catch (e) {
      setPesan({ teks: getFriendlyError(e, 'Penyimpanan terhenti. Periksa koneksi lalu coba lagi.'), ok: false });
    } finally {
      setMenyimpan(false);
      setProgres(null);
    }
  };

  const resetUnggahan = () => {
    setKonfirmasiGanti(false);
    setBaris(null);
    setNamaFile('');
    setKosongDilewati(0);
    setFilter('semua');
    setPesan(null);
  };

  if (authLoading) return <LoadingState message="Memeriksa akun..." />;
  if (role !== 'aslab') {
    return <EmptyState title="Fitur khusus Aslab" message="Hanya akun Aslab yang dapat mengelola data lab." />;
  }
  if (loadError && !labs) return <ErrorState message={loadError} onRetry={() => setRetryKey((k) => k + 1)} />;
  if (!labs) return <LoadingState message="Memuat data lab..." />;

  const banner = pesan ? (
    <View
      style={[
        styles.banner,
        pesan.ok
          ? { borderColor: colors.success, backgroundColor: colors.successTint }
          : { borderColor: colors.danger, backgroundColor: colors.dangerTint },
      ]}
    >
      <Text accessibilityLiveRegion="polite" style={text.bodyStrong}>{pesan.teks}</Text>
    </View>
  ) : null;

  // ── Tahap awal: template + unggah ──────────────────────────────────────────
  if (!baris || !ringkas) {
    return (
      <KeyboardAvoidingView style={styles.container} behavior="padding">
      <ScrollView {...scrollKeyboardUnggah} style={styles.container} contentContainerStyle={styles.content}>
        <View style={styles.heading}>
          <Text style={styles.title}>Bulk Lab</Text>
          <Text style={styles.subtitle}>
            Tambahkan banyak lab sekaligus dari file Excel. Setiap baris ditinjau dulu sebelum disimpan.
          </Text>
        </View>

        {banner}

        <View style={styles.card}>
          <Langkah nomor={1} judul="Unduh template" isi="Template berisi judul kolom, dua contoh baris fiktif, dan lembar petunjuk." />
          <PrimaryButton
            label={mengunduh ? 'Menyiapkan...' : 'Unduh Template'}
            icon="download-outline"
            variant="secondary"
            onPress={() => void unduhTemplate()}
            loading={mengunduh}
          />
          <Langkah
            nomor={2}
            judul="Isi data lab"
            isi={`Hapus baris contoh. Maksimal ${BATAS_LAB.barisImportMaks} baris, ukuran file maksimal 1 MB. Kolom wajib: kode, nama, kapasitas, latitude, longitude, radius.`}
          />
          <Langkah nomor={3} judul="Pilih mata kuliah" isi="Satu unggahan untuk satu mata kuliah. Semua lab dalam file otomatis berelasi dengan mata kuliah ini." />
          <FieldInput
            label="Mata kuliah"
            value={mataKuliah}
            onChangeText={(v) => {
              setMataKuliah(v);
              setPesan(null);
            }}
            error={mkDicoba ? (mkError ?? undefined) : undefined}
            placeholder="Contoh: Praktikum Jaringan"
            autoCapitalize="words"
          />
          <Langkah nomor={4} judul="Unggah file" isi="Format .xlsx (disarankan), .xls, atau .csv. Hasil baca ditampilkan sebagai preview." />
          <PrimaryButton
            label={membaca ? 'Membaca file...' : 'Pilih File'}
            icon="cloud-upload-outline"
            onPress={() => void unggah()}
            loading={membaca}
          />
        </View>
      </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  // ── Tahap review ───────────────────────────────────────────────────────────
  const semuaSelesai = ringkas.sukses > 0 && ringkas.sukses === ringkas.total - ringkas.ditolak;

  return (
    <View style={styles.container}>
      <FlatList
        data={tampil}
        keyExtractor={(b) => b.id}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={10}
        ListHeaderComponent={
          <View style={styles.heading}>
            <View style={styles.headingTeks}>
              <Text style={styles.title}>Tinjau Baris</Text>
              <Text style={styles.subtitle}>Periksa tiap lab, lalu terima atau tolak sebelum disimpan.</Text>
            </View>

            <View style={styles.fileCard}>
              <View style={styles.fileIcon}>
                <Ionicons name="document-text-outline" size={22} color={colors.primaryText} />
              </View>
              <View style={styles.fileInfo}>
                <Text style={styles.fileNama} numberOfLines={1}>{namaFile}</Text>
                <Text style={styles.fileMeta}>
                  {ringkas.total} baris data
                  {kosongDilewati > 0 ? ` · ${kosongDilewati} baris kosong dilewati` : ''}
                </Text>
                <View style={styles.mkChip}>
                  <Ionicons name="book-outline" size={12} color={colors.primaryText} />
                  <Text style={styles.mkChipText} numberOfLines={1}>{mkNama}</Text>
                </View>
              </View>
              <Pressable
                onPress={() => setKonfirmasiGanti(true)}
                disabled={menyimpan}
                accessibilityRole="button"
                accessibilityLabel="Ganti file"
                style={({ pressed }) => [styles.gantiBtn, (pressed || menyimpan) && styles.dipencet]}
              >
                <Ionicons name="swap-horizontal-outline" size={18} color={colors.primaryText} />
                <Text style={styles.gantiText}>Ganti</Text>
              </Pressable>
            </View>

            {banner}

            <View style={styles.progressCard}>
              <View style={styles.progressTop}>
                <Text style={styles.progressJudul}>
                  {siapSimpan.length} dari {ringkas.total} siap disimpan
                </Text>
                {hitung.tidakValid > 0 ? (
                  <Text style={styles.progressPeringatan}>{hitung.tidakValid} perlu diperbaiki</Text>
                ) : null}
              </View>

              <View style={styles.bar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                {[
                  { n: hitung.diterima + hitung.tersimpan, warna: colors.success },
                  { n: hitung.menunggu, warna: colors.primary },
                  { n: hitung.tidakValid + hitung.gagal, warna: colors.danger },
                  { n: hitung.ditolak, warna: colors.border },
                ]
                  .filter((seg) => seg.n > 0)
                  .map((seg) => (
                    <View key={seg.warna} style={{ flex: seg.n, backgroundColor: seg.warna }} />
                  ))}
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filters}
                keyboardShouldPersistTaps="handled"
              >
                {URUTAN_FILTER.filter((f) => f === 'semua' || hitung[f] > 0).map((f) => {
                  const aktif = filterAktif === f;
                  const jumlah = f === 'semua' ? ringkas.total : hitung[f];
                  const label = f === 'semua' ? 'Semua' : TAMPIL_KELOMPOK[f].label;
                  return (
                    <Pressable
                      key={f}
                      onPress={() => setFilter(f)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: aktif }}
                      accessibilityLabel={`Tampilkan ${label}, ${jumlah} baris`}
                      style={[styles.chip, aktif && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, aktif && styles.chipTextActive]}>
                        {label} ({jumlah})
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {hitung.menunggu > 0 ? (
                <PrimaryButton
                  label={`Terima ${hitung.menunggu} Baris Valid`}
                  size="sm"
                  icon="checkmark-done-outline"
                  onPress={terimaSemuaValid}
                  disabled={menyimpan}
                />
              ) : null}
            </View>
          </View>
        }
        renderItem={({ item }) => (
          <BarisKartu
            baris={item}
            penilaian={penilaian.get(item.id)}
            terkunci={menyimpan}
            onEdit={() => mulaiEdit(item)}
            onTerima={() => ubahBaris(item.id, { keputusan: 'diterima' })}
            onTolak={() => ubahBaris(item.id, { keputusan: 'ditolak' })}
            onBatal={() => ubahBaris(item.id, { keputusan: 'menunggu' })}
          />
        )}
      />

      <View style={styles.footer}>
        {menyimpan && progres ? (
          <Text style={styles.progress}>Menyimpan {progres.selesai} dari {progres.total}...</Text>
        ) : null}
        {semuaSelesai ? (
          <PrimaryButton label="Selesai — ke Daftar Lab" icon="checkmark-circle-outline" onPress={() => router.replace('/aslab/labs' as never)} />
        ) : (
          <PrimaryButton
            label={siapSimpan.length > 0 ? `Simpan ${siapSimpan.length} Lab Diterima` : 'Belum Ada Baris Siap Simpan'}
            icon="save-outline"
            onPress={() => setKonfirmasiSimpan(true)}
            disabled={siapSimpan.length === 0 || menyimpan}
            loading={menyimpan}
          />
        )}
      </View>

      {/* Editor satu baris */}
      <Modal visible={mengedit !== null} animationType="slide" onRequestClose={() => setMengedit(null)}>
        <KeyboardAvoidingView
          style={[styles.container, styles.modal]}
          behavior="padding"
        >
          <ScrollView {...scrollKeyboardModal} contentContainerStyle={styles.content}>
            <Text style={styles.title}>Edit Baris {mengedit?.nomorBaris}</Text>
            <Text style={styles.subtitle}>Perbaiki atau lengkapi data. Kesalahan diperbarui langsung.</Text>
            {draft ? (
              <View style={styles.card}>
                <LabFormFields
                  value={draft}
                  onChange={(field: FieldLab, nilai: string) => setDraft((d) => (d ? { ...d, [field]: nilai } : d))}
                  errors={penilaianEditor?.errors ?? {}}
                  sembunyikanMataKuliah
                />
              </View>
            ) : null}
            <View style={styles.rowButtons}>
              <PrimaryButton label="Batal" variant="secondary" onPress={() => setMengedit(null)} style={styles.flex1} />
              <PrimaryButton label="Simpan Baris" onPress={simpanEdit} style={styles.flex1} />
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>

      <ConfirmModal
        visible={konfirmasiSimpan}
        title={`Simpan ${siapSimpan.length} lab?`}
        message="Hanya baris yang diterima dan valid yang disimpan. Baris ditolak atau menunggu tidak disimpan. Hasil tiap baris akan ditampilkan setelah selesai."
        confirmLabel="Simpan"
        onConfirm={() => void simpanSemua()}
        onCancel={() => setKonfirmasiSimpan(false)}
      />
      <ConfirmModal
        visible={konfirmasiGanti}
        title="Ganti file?"
        message="Hasil tinjauan (edit, terima, tolak) pada file ini akan dibuang. Lab yang sudah tersimpan tidak ikut terhapus."
        confirmLabel="Ganti File"
        onConfirm={resetUnggahan}
        onCancel={() => setKonfirmasiGanti(false)}
      />
    </View>
  );
}

// ─── Bagian kecil ─────────────────────────────────────────────────────────────

function Langkah({ nomor, judul, isi }: { nomor: number; judul: string; isi: string }) {
  return (
    <View style={styles.langkah}>
      <View style={styles.langkahNo}>
        <Text style={styles.langkahNoText}>{nomor}</Text>
      </View>
      <View style={styles.flex1}>
        <Text style={styles.langkahJudul}>{judul}</Text>
        <Text style={styles.langkahIsi}>{isi}</Text>
      </View>
    </View>
  );
}

type VarianAksi = 'netral' | 'utama' | 'sukses';

function AksiBaris({
  label,
  icon,
  onPress,
  disabled,
  varian = 'netral',
  lebar = 1,
  accessibilityLabel,
}: {
  label: string;
  icon: IconName;
  onPress: () => void;
  disabled?: boolean;
  varian?: VarianAksi;
  lebar?: number;
  accessibilityLabel?: string;
}) {
  const fg = disabled
    ? colors.textSecondary
    : varian === 'utama'
      ? colors.onPrimary
      : varian === 'sukses'
        ? colors.success
        : colors.text;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => [
        styles.aksi,
        { flex: lebar },
        varian === 'utama' && styles.aksiUtama,
        varian === 'sukses' && styles.aksiSukses,
        disabled && styles.aksiNonaktif,
        pressed && !disabled && styles.dipencet,
      ]}
    >
      <Ionicons name={icon} size={16} color={fg} />
      <Text style={[styles.aksiText, { color: fg }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

function BarisKartu({
  baris,
  penilaian,
  terkunci,
  onEdit,
  onTerima,
  onTolak,
  onBatal,
}: {
  baris: BarisImportLab;
  penilaian: PenilaianBaris | undefined;
  terkunci: boolean;
  onEdit: () => void;
  onTerima: () => void;
  onTolak: () => void;
  onBatal: () => void;
}) {
  const kelompok = kelompokBaris(baris, penilaian);
  const tampil = TAMPIL_KELOMPOK[kelompok];
  const tersimpan = kelompok === 'tersimpan';
  const ditolak = kelompok === 'ditolak';
  const diterima = baris.keputusan === 'diterima';
  const valid = penilaian?.valid ?? false;
  const { input } = baris;

  const kode = normalisasiKode(input.kode);
  const nama = input.nama.trim();
  const meta = [
    input.kapasitas && { icon: 'people-outline' as IconName, teks: `${input.kapasitas} orang` },
    input.radiusMeter && { icon: 'locate-outline' as IconName, teks: `Radius ${input.radiusMeter} m` },
    input.lat && input.lng && { icon: 'navigate-outline' as IconName, teks: `${input.lat}, ${input.lng}` },
    input.graceMenit && { icon: 'timer-outline' as IconName, teks: `Toleransi ${input.graceMenit} mnt` },
  ].filter((m): m is { icon: IconName; teks: string } => !!m);

  const pesanError = penilaian
    ? (Object.entries(penilaian.errors) as [FieldLab, string][]).map(
        ([field, pesan]) => `${LABEL_FIELD_LAB[field]}: ${pesan}`,
      )
    : [];
  const daftarError = [
    ...(!tersimpan && !ditolak ? pesanError : []),
    ...(kelompok === 'gagal' && baris.hasil?.pesan ? [baris.hasil.pesan] : []),
  ];

  const warnaBorder =
    kelompok === 'diterima' || tersimpan
      ? colors.success
      : kelompok === 'tidakValid' || kelompok === 'gagal'
        ? colors.dangerBorder
        : colors.border;

  return (
    <View style={[styles.baris, { borderColor: warnaBorder }, (ditolak || tersimpan) && styles.barisPudar]}>
      <View style={styles.barisTop}>
        <View style={[styles.kodeBadge, !kode && styles.kodeBadgeKosong]}>
          <Text style={styles.kodeText} numberOfLines={1}>{kode || '?'}</Text>
        </View>
        <View style={styles.flex1}>
          <Text style={styles.barisJudul} numberOfLines={2}>{nama || '(nama kosong)'}</Text>
          <Text style={styles.barisSub} numberOfLines={1}>
            Baris {baris.nomorBaris}
            {input.lokasi.trim() ? ` · ${input.lokasi.trim()}` : ''}
          </Text>
        </View>
        <View style={[styles.badge, { backgroundColor: tampil.bg }]}>
          <Ionicons name={tampil.icon} size={13} color={tampil.fg} />
          <Text style={[styles.badgeText, { color: tampil.fg }]}>{tampil.label}</Text>
        </View>
      </View>

      {meta.length > 0 ? (
        <View style={styles.meta}>
          {meta.map((m) => (
            <View key={m.icon} style={styles.metaItem}>
              <Ionicons name={m.icon} size={13} color={colors.textSecondary} />
              <Text style={styles.metaText}>{m.teks}</Text>
            </View>
          ))}
        </View>
      ) : (
        <Text style={styles.metaText}>Data belum diisi</Text>
      )}

      {daftarError.length > 0 ? (
        <View style={styles.errorBox}>
          {daftarError.map((p) => (
            <View key={p} style={styles.errorRow}>
              <Ionicons name="alert-circle" size={14} color={colors.danger} />
              <Text style={styles.errorText}>{p}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {!tersimpan ? (
        <View style={styles.barisActions}>
          <AksiBaris label="Edit" icon="create-outline" onPress={onEdit} disabled={terkunci} />
          {ditolak ? (
            <AksiBaris label="Batalkan Tolak" icon="arrow-undo-outline" onPress={onBatal} disabled={terkunci} lebar={1.4} />
          ) : (
            <>
              <AksiBaris label="Tolak" icon="close" onPress={onTolak} disabled={terkunci} />
              <AksiBaris
                label={diterima ? 'Diterima' : 'Terima'}
                icon="checkmark"
                varian={diterima ? 'sukses' : 'utama'}
                lebar={1.2}
                onPress={diterima ? onBatal : onTerima}
                disabled={terkunci || (!valid && !diterima)}
                accessibilityLabel={`${diterima ? 'Batalkan terima' : 'Terima'} baris ${baris.nomorBaris}`}
              />
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex1: { flex: 1 },
  container: { flex: 1, backgroundColor: colors.bg },
  modal: { paddingTop: 12 },
  content: { paddingHorizontal: layout.screenPadding, paddingTop: 16, paddingBottom: 40, gap: 14 },
  listContent: { paddingHorizontal: layout.screenPadding, paddingTop: 16, paddingBottom: 24, gap: 12 },
  heading: { gap: 8, marginBottom: 4 },
  title: { ...text.screenTitle, fontSize: 22 },
  subtitle: { ...text.body, lineHeight: 20 },
  banner: { padding: 11, borderWidth: 1, borderRadius: radius.input },
  card: {
    gap: 14,
    padding: 18,
    backgroundColor: colors.card,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  langkah: { flexDirection: 'row', gap: 12 },
  langkahNo: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.tint,
  },
  langkahNoText: { fontSize: 13, fontFamily: font.extraBold, color: colors.primaryText },
  langkahJudul: { fontSize: 14, fontFamily: font.bold, color: colors.text },
  langkahIsi: { ...text.body, marginTop: 2 },
  headingTeks: { gap: 4 },
  fileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    backgroundColor: colors.card,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  fileIcon: {
    width: 46,
    height: 46,
    borderRadius: radius.icon,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primaryTint,
  },
  fileInfo: { flex: 1, gap: 3 },
  fileNama: { fontSize: 14, fontFamily: font.bold, color: colors.text },
  fileMeta: text.caption,
  mkChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    marginTop: 2,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.primaryTint,
  },
  mkChipText: { fontSize: 11, fontFamily: font.semibold, color: colors.primaryText, maxWidth: 160 },
  gantiBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  gantiText: { fontSize: 11, fontFamily: font.semibold, color: colors.primaryText },
  dipencet: { opacity: 0.6 },
  progressCard: {
    gap: 12,
    padding: 14,
    backgroundColor: colors.card,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  progressTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  progressJudul: { fontSize: 15, fontFamily: font.bold, color: colors.text, flexShrink: 1 },
  progressPeringatan: { fontSize: 12, fontFamily: font.semibold, color: colors.danger },
  bar: {
    flexDirection: 'row',
    height: 8,
    borderRadius: radius.pill,
    overflow: 'hidden',
    backgroundColor: colors.surface,
    gap: 2,
  },
  filters: { gap: 8, paddingRight: 4 },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 12, fontFamily: font.semibold, color: colors.textSecondary },
  chipTextActive: { color: colors.onPrimary },
  baris: {
    gap: 10,
    padding: 14,
    backgroundColor: colors.card,
    borderRadius: radius.card,
    borderWidth: 1.5,
  },
  barisPudar: { opacity: 0.7 },
  barisTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  kodeBadge: {
    minWidth: 46,
    maxWidth: 76,
    height: 46,
    paddingHorizontal: 8,
    borderRadius: radius.icon,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.tint,
  },
  kodeBadgeKosong: { backgroundColor: colors.dangerTint },
  kodeText: { fontSize: 13, fontFamily: font.extraBold, color: colors.primaryText },
  barisJudul: { fontSize: 15, fontFamily: font.bold, color: colors.text },
  barisSub: text.caption,
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill,
    alignSelf: 'flex-start',
  },
  badgeText: { fontSize: 11, fontFamily: font.bold },
  meta: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 6 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  metaText: text.caption,
  errorBox: { gap: 5, padding: 10, borderRadius: radius.icon, backgroundColor: colors.dangerTint },
  errorRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  errorText: { ...text.caption, flex: 1, color: colors.danger },
  barisActions: { flexDirection: 'row', gap: 8, marginTop: 2 },
  aksi: {
    minHeight: 40,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  aksiUtama: { backgroundColor: colors.primary, borderColor: colors.primary },
  aksiSukses: { backgroundColor: colors.successTint, borderColor: colors.success },
  aksiNonaktif: { backgroundColor: colors.surface, borderColor: colors.border },
  aksiText: { fontSize: 13, fontFamily: font.bold },
  footer: {
    gap: 8,
    paddingHorizontal: layout.screenPadding,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.card,
  },
  progress: { ...text.caption, textAlign: 'center' },
  rowButtons: { flexDirection: 'row', gap: 10 },
});
