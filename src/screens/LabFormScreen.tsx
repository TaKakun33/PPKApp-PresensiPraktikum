// FILE AKMAL (feat/aslab-lab-management) — SRS-38, SRS-39 (input satu lab).
// Satu layar untuk TAMBAH (tanpa param) dan UBAH (param `kode`). Input satu lab adalah alur tersendiri,
// terpisah dari bulk (LabBulkImportScreen). Validasi: utils/labSchema.validasiLab.
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAutoScrollKeInput } from '../hooks/useAutoScrollKeInput';

import LabFormFields from '../components/lab/LabFormFields';
import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import LoadingState from '../components/LoadingState';
import PrimaryButton from '../components/PrimaryButton';
import { colors, layout, radius, text } from '../constants/theme';
import { useAuth } from '../context/AuthContext';
import {
  createLab,
  konteksDuplikat,
  sudahTersimpanOlehSaya,
  subscribeLabAdmin,
  updateLab,
  type LabAdmin,
} from '../services/labManagementService';
import { getFriendlyError, isTimeoutError } from '../services/serviceUtils';
import {
  FORM_LAB_KOSONG,
  formDariLab,
  validasiLab,
  type ErrorLab,
  type FieldLab,
  type LabFormInput,
} from '../utils/labSchema';

type Pesan = { teks: string; status: 'success' | 'pending' | 'error' };

export default function LabFormScreen() {
  const scrollKeyboard = useAutoScrollKeInput();
  const { kode: kodeParam } = useLocalSearchParams<{ kode?: string }>();
  const kodeUbah = typeof kodeParam === 'string' && kodeParam ? kodeParam : null;
  const mode = kodeUbah ? 'ubah' : 'tambah';

  const { role, loading: authLoading } = useAuth();
  const [labs, setLabs] = useState<LabAdmin[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  // Isian yang sudah diubah pengguna; null = belum diubah (formulir memakai nilai dasar dari lab/kosong).
  const [formEdit, setFormEdit] = useState<LabFormInput | null>(null);
  // Nilai formulir terbaru hasil ketikan. Tombol GPS memanggil onChange('lat') lalu onChange('lng') berturut-turut
  // dalam satu tick; tanpa ref, panggilan kedua memakai `form` lama dan menimpa latitude.
  const formRef = useRef<LabFormInput | null>(null);
  const [errors, setErrors] = useState<ErrorLab>({});
  const [dicoba, setDicoba] = useState(false);
  const [menyimpan, setMenyimpan] = useState(false);
  const [pesan, setPesan] = useState<Pesan | null>(null);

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

  const labUbah = useMemo(() => labs?.find((l) => l.kode === kodeUbah) ?? null, [labs, kodeUbah]);

  // Nilai dasar formulir: mode ubah memakai data lab, mode tambah kosong. Diturunkan saat render (bukan lewat
  // effect) dan tidak menimpa ketikan pengguna karena formEdit yang terisi diprioritaskan.
  const formDasar = useMemo(
    () => (mode === 'ubah' && labUbah ? formDariLab(labUbah) : FORM_LAB_KOSONG),
    [mode, labUbah],
  );
  const form = formEdit ?? formDasar;

  const ubahField = (field: FieldLab, nilai: string) => {
    const baru = { ...(formRef.current ?? form), [field]: nilai };
    formRef.current = baru;
    setFormEdit(baru);
    setPesan(null);
    if (dicoba) setErrors(validasiLab(baru, mode).errors);
  };

  const simpan = async () => {
    setDicoba(true);
    setPesan(null);
    const hasil = validasiLab(formRef.current ?? form, mode);
    setErrors(hasil.errors);
    if (!hasil.data) {
      setPesan({ teks: 'Periksa kembali isian yang bertanda merah.', status: 'error' });
      return;
    }

    const semua = labs ?? [];
    setMenyimpan(true);
    try {
      if (mode === 'ubah' && kodeUbah) {
        const lain = konteksDuplikat(semua.filter((l) => l.kode !== kodeUbah)).namaAda;
        await updateLab(kodeUbah, hasil.data, lain, { namaKey: labUbah?.namaKey ?? null });
        setPesan({ teks: `Lab ${kodeUbah} berhasil diperbarui.`, status: 'success' });
      } else {
        const konteks = konteksDuplikat(semua);
        // Percobaan ulang setelah "gagal" yang ternyata sudah tersimpan (lab identik, dibuat akun ini): anggap sukses.
        const sudahTersimpan = sudahTersimpanOlehSaya(semua, hasil.data);
        if (!sudahTersimpan && konteks.kodeAda.has(hasil.data.kode)) {
          setErrors({ kode: `Kode ${hasil.data.kode} sudah terdaftar.` });
          setPesan({ teks: 'Kode lab sudah dipakai. Gunakan kode lain.', status: 'error' });
          return;
        }
        if (!sudahTersimpan) await createLab(hasil.data, konteks.namaAda);
        setPesan({ teks: `Lab ${hasil.data.kode} berhasil ditambahkan. Kamu bisa menambah lab lain.`, status: 'success' });
        formRef.current = FORM_LAB_KOSONG;
        setFormEdit(FORM_LAB_KOSONG);
        setErrors({});
        setDicoba(false);
      }
    } catch (e) {
      if (mode === 'ubah' && isTimeoutError(e)) {
        setPesan({
          teks: 'Tersimpan di perangkat; sinkronisasi dilanjutkan saat online. Periksa kembali setelah koneksi pulih.',
          status: 'pending',
        });
      } else {
        setPesan({
          teks: getFriendlyError(e, 'Lab gagal disimpan. Periksa koneksi internet lalu coba lagi.'),
          status: 'error',
        });
      }
    } finally {
      setMenyimpan(false);
    }
  };

  if (authLoading) return <LoadingState message="Memeriksa akun..." />;
  if (role !== 'aslab') {
    return <EmptyState title="Fitur khusus Aslab" message="Hanya akun Aslab yang dapat mengelola data lab." />;
  }
  if (loadError && !labs) return <ErrorState message={loadError} onRetry={() => setRetryKey((k) => k + 1)} />;
  if (!labs) return <LoadingState message="Memuat data lab..." />;
  if (mode === 'ubah' && !labUbah) {
    return <ErrorState message={`Lab ${kodeUbah} tidak ditemukan.`} onRetry={() => router.back()} />;
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior="padding">
      <ScrollView
        {...scrollKeyboard}
        style={styles.container}
        contentContainerStyle={styles.content}
      >
        <View style={styles.heading}>
          <Text style={styles.title}>{mode === 'ubah' ? `Ubah Lab ${kodeUbah}` : 'Tambah Lab'}</Text>
          <Text style={styles.subtitle}>
            {mode === 'ubah'
              ? 'Perbarui data lab. Kode tidak dapat diubah.'
              : 'Isi data satu lab. Untuk banyak lab sekaligus, gunakan Bulk Lab.'}
          </Text>
        </View>

        <View style={styles.card}>
          <LabFormFields
            value={form}
            onChange={ubahField}
            errors={dicoba ? errors : {}}
            kodeTerkunci={mode === 'ubah'}
          />
        </View>

        {pesan ? (
          <View
            style={[
              styles.feedback,
              pesan.status === 'success'
                ? { borderColor: colors.success, backgroundColor: colors.successTint }
                : pesan.status === 'pending'
                  ? { borderColor: colors.warning, backgroundColor: colors.warningTint }
                  : { borderColor: colors.danger, backgroundColor: colors.dangerTint },
            ]}
          >
            <Text accessibilityLiveRegion="polite" style={text.bodyStrong}>{pesan.teks}</Text>
          </View>
        ) : null}

        <PrimaryButton
          label={menyimpan ? 'Menyimpan...' : mode === 'ubah' ? 'Simpan Perubahan' : 'Simpan Lab'}
          onPress={() => void simpan()}
          loading={menyimpan}
          icon="save-outline"
        />
        <PrimaryButton label="Kembali ke Daftar Lab" variant="secondary" onPress={() => router.back()} disabled={menyimpan} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: layout.screenPadding, paddingTop: 16, paddingBottom: 40, gap: 14 },
  heading: { gap: 6 },
  title: { ...text.screenTitle, fontSize: 22 },
  subtitle: { ...text.body, lineHeight: 20 },
  card: {
    padding: 18,
    backgroundColor: colors.card,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  feedback: { padding: 11, borderWidth: 1, borderRadius: radius.input },
});
