// FILE AKMAL (feat/aslab-lab-management) — SRS-38/39.
// Semua kolom isian satu lab. Dipakai layar tambah/ubah lab dan editor baris bulk-import.
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, font, radius, text } from '../../constants/theme';
import { getFriendlyError, isTimeoutError, withTimeout } from '../../services/serviceUtils';
import { BATAS_LAB, type ErrorLab, type FieldLab, type LabFormInput } from '../../utils/labSchema';
import FieldInput from './FieldInput';

const GPS_TIMEOUT_MS = 30000;

type Props = {
  value: LabFormInput;
  onChange: (field: FieldLab, nilai: string) => void;
  errors?: ErrorLab;
  /** Kode tidak bisa diubah setelah lab dibuat. */
  kodeTerkunci?: boolean;
  /** Tampilkan tombol "Gunakan lokasi saat ini" (GPS perangkat). */
  tampilkanGps?: boolean;
  /** Sembunyikan isian mata kuliah (editor baris bulk: mata kuliah ditentukan per unggahan). */
  sembunyikanMataKuliah?: boolean;
};

export default function LabFormFields({
  value,
  onChange,
  errors = {},
  kodeTerkunci = false,
  tampilkanGps = true,
  sembunyikanMataKuliah = false,
}: Props) {
  const [gpsBusy, setGpsBusy] = useState(false);
  const [gpsPesan, setGpsPesan] = useState<{ teks: string; ok: boolean } | null>(null);

  const isiDariGps = async () => {
    setGpsBusy(true);
    setGpsPesan(null);
    try {
      const Location = await import('expo-location');
      if (!(await Location.hasServicesEnabledAsync())) {
        setGpsPesan({ teks: 'GPS perangkat mati. Aktifkan lokasi atau isi koordinat manual.', ok: false });
        return;
      }
      const izin = await Location.requestForegroundPermissionsAsync();
      if (!izin.granted) {
        setGpsPesan({ teks: 'Izin lokasi ditolak. Izinkan di pengaturan atau isi koordinat manual.', ok: false });
        return;
      }
      const posisi = await withTimeout(
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
        GPS_TIMEOUT_MS,
      );
      onChange('lat', String(posisi.coords.latitude));
      onChange('lng', String(posisi.coords.longitude));
      const akurasi = posisi.coords.accuracy;
      setGpsPesan({
        teks: `Koordinat terisi${typeof akurasi === 'number' ? ` (akurasi ±${akurasi.toFixed(1)} m)` : ''}. Periksa sebelum menyimpan.`,
        ok: true,
      });
    } catch (e) {
      setGpsPesan({
        teks: isTimeoutError(e)
          ? 'Pencarian GPS melewati 30 detik. Coba di area terbuka atau isi manual.'
          : getFriendlyError(e, 'Lokasi saat ini tidak tersedia. Isi koordinat secara manual.'),
        ok: false,
      });
    } finally {
      setGpsBusy(false);
    }
  };

  return (
    <View style={styles.wrap}>
      <FieldInput
        label="Kode lab"
        value={value.kode}
        onChangeText={(v) => onChange('kode', v)}
        error={errors.kode}
        hint={kodeTerkunci ? 'Kode tidak dapat diubah setelah lab dibuat.' : 'Contoh: B, C, AP, LAB1 (huruf besar/angka).'}
        autoCapitalize="characters"
        editable={!kodeTerkunci}
        maxLength={BATAS_LAB.kodeMaks}
      />
      <FieldInput
        label="Nama lab"
        value={value.nama}
        onChangeText={(v) => onChange('nama', v)}
        error={errors.nama}
        placeholder="Contoh: Lab Jaringan"
        autoCapitalize="words"
        maxLength={BATAS_LAB.namaMaks}
      />
      <FieldInput
        label="Lokasi (opsional)"
        value={value.lokasi}
        onChangeText={(v) => onChange('lokasi', v)}
        error={errors.lokasi}
        placeholder="Contoh: Gedung F lantai 2"
        autoCapitalize="sentences"
        maxLength={BATAS_LAB.lokasiMaks}
      />
      <FieldInput
        label="Kapasitas"
        value={value.kapasitas}
        onChangeText={(v) => onChange('kapasitas', v)}
        error={errors.kapasitas}
        placeholder={`${BATAS_LAB.kapasitasMin}–${BATAS_LAB.kapasitasMaks}`}
        keyboardType="number-pad"
      />

      <View style={styles.row}>
        <View style={styles.col}>
          <FieldInput
            label="Latitude"
            value={value.lat}
            onChangeText={(v) => onChange('lat', v)}
            error={errors.lat}
            placeholder="-90 s/d 90"
            keyboardType="numbers-and-punctuation"
          />
        </View>
        <View style={styles.col}>
          <FieldInput
            label="Longitude"
            value={value.lng}
            onChangeText={(v) => onChange('lng', v)}
            error={errors.lng}
            placeholder="-180 s/d 180"
            keyboardType="numbers-and-punctuation"
          />
        </View>
      </View>

      {tampilkanGps ? (
        <View style={styles.gpsWrap}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Gunakan lokasi saat ini untuk koordinat lab"
            disabled={gpsBusy}
            onPress={() => void isiDariGps()}
            style={({ pressed }) => [styles.gpsButton, pressed && styles.pressed, gpsBusy && styles.disabled]}
          >
            {gpsBusy ? <ActivityIndicator size="small" color={colors.primary} /> : null}
            <Text style={styles.gpsText}>{gpsBusy ? 'Mengambil lokasi...' : 'Gunakan Lokasi Saat Ini'}</Text>
          </Pressable>
          {gpsPesan ? (
            <Text style={[styles.gpsInfo, { color: gpsPesan.ok ? colors.success : colors.danger }]}>{gpsPesan.teks}</Text>
          ) : null}
        </View>
      ) : null}

      <FieldInput
        label="Radius presensi (meter)"
        value={value.radiusMeter}
        onChangeText={(v) => onChange('radiusMeter', v)}
        error={errors.radiusMeter}
        placeholder={`${BATAS_LAB.radiusMin}–${BATAS_LAB.radiusMaks}`}
        keyboardType="number-pad"
      />
      {sembunyikanMataKuliah ? null : (
        <FieldInput
          label="Mata kuliah"
          value={value.mataKuliah}
          onChangeText={(v) => onChange('mataKuliah', v)}
          error={errors.mataKuliah}
          hint="Satu lab boleh dipakai beberapa mata kuliah: pisahkan dengan titik koma. Contoh: Praktikum Jaringan; Pemrograman Web"
          autoCapitalize="words"
          multiline
        />
      )}
      <FieldInput
        label="Toleransi keterlambatan (menit, opsional)"
        value={value.graceMenit}
        onChangeText={(v) => onChange('graceMenit', v)}
        error={errors.graceMenit}
        hint="Kosongkan untuk memakai default global."
        keyboardType="number-pad"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 14 },
  row: { flexDirection: 'row', gap: 10 },
  col: { flex: 1 },
  gpsWrap: { gap: 6 },
  gpsButton: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.input,
    backgroundColor: colors.surface,
  },
  gpsText: { fontSize: 13, fontFamily: font.bold, color: colors.primary },
  gpsInfo: { ...text.caption },
  pressed: { opacity: 0.8 },
  disabled: { opacity: 0.55 },
});
