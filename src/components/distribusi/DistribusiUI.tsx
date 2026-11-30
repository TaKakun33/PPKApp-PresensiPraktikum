// Komponen tampilan bersama layar distribusi (SRS-40 & SRS-41, Programmer 2).
import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { colors, font, radius, text } from '../../constants/theme';
import type { HasilBaris } from '../../services/labDistributionService';

export function BannerSimulasi() {
  return (
    <View style={gaya.banner}>
      <Ionicons name="flask-outline" size={18} color={colors.text} />
      <Text style={gaya.bannerTeks}>Mode simulasi: backend belum terhubung, tidak ada data yang benar-benar diubah.</Text>
    </View>
  );
}

export function Angka({ label, nilai, warna }: { label: string; nilai: number; warna?: string }) {
  return (
    <View style={gaya.angka}>
      <Text style={[gaya.angkaNilai, warna ? { color: warna } : null]}>{nilai}</Text>
      <Text style={gaya.caption}>{label}</Text>
    </View>
  );
}

export type JenisLencana = 'baik' | 'buruk' | 'netral';

export function Lencana({ jenis, children }: { jenis: JenisLencana; children: string }) {
  const bg = jenis === 'baik' ? colors.successTint : jenis === 'buruk' ? colors.dangerTint : colors.surface;
  const fg = jenis === 'baik' ? colors.success : jenis === 'buruk' ? colors.danger : colors.textSecondary;
  return (
    <View style={[gaya.lencana, { backgroundColor: bg }]}>
      <Text style={[gaya.lencanaTeks, { color: fg }]}>{children}</Text>
    </View>
  );
}

export function Chip({
  label,
  aktif,
  onPress,
  disabled,
}: {
  label: string;
  aktif: boolean;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[gaya.chip, aktif && gaya.chipAktif, disabled && gaya.redup]}
      accessibilityRole="button"
      accessibilityState={{ selected: aktif, disabled }}
    >
      <Text style={[gaya.chipTeks, aktif && gaya.chipTeksAktif]}>{label}</Text>
    </Pressable>
  );
}

export function AksiKecil({
  icon,
  label,
  onPress,
  a11y,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  a11y: string;
}) {
  return (
    <Pressable onPress={onPress} style={gaya.aksiKecil} accessibilityRole="button" accessibilityLabel={a11y}>
      <Ionicons name={icon} size={15} color={colors.text} />
      <Text style={gaya.aksiKecilTeks}>{label}</Text>
    </Pressable>
  );
}

export function Isian({
  label,
  value,
  onChange,
  keyboardType,
  secure,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  keyboardType?: 'default' | 'number-pad' | 'email-address';
  secure?: boolean;
  placeholder?: string;
}) {
  return (
    <View style={gaya.isian}>
      <Text style={gaya.label}>{label}</Text>
      <TextInput
        style={gaya.input}
        value={value}
        onChangeText={onChange}
        keyboardType={keyboardType ?? 'default'}
        secureTextEntry={secure}
        autoCapitalize={keyboardType || secure !== undefined ? 'none' : 'words'}
        autoCorrect={false}
        placeholder={placeholder}
        placeholderTextColor={colors.placeholder}
        accessibilityLabel={label}
      />
    </View>
  );
}

/** Kartu hasil per baris dari backend. `judul` = label yang mudah dibaca (nama/NIM/email). */
export function BarisHasil({ hasil, judul, sub }: { hasil: HasilBaris; judul: string; sub?: string }) {
  const gagal = hasil.status === 'failed';
  return (
    <View style={gaya.baris}>
      <View style={gaya.flex}>
        <Text style={gaya.nama}>{judul}</Text>
        {sub ? <Text style={gaya.caption}>{sub}</Text> : null}
        {hasil.reason ? <Text style={gagal ? gaya.teksError : gaya.caption}>{hasil.reason}</Text> : null}
      </View>
      <Lencana jenis={hasil.status === 'success' ? 'baik' : gagal ? 'buruk' : 'netral'}>
        {hasil.status === 'success' ? 'Berhasil' : gagal ? 'Gagal' : 'Simulasi'}
      </Lencana>
    </View>
  );
}

export function Kartu({ children, error }: { children: ReactNode; error?: boolean }) {
  return <View style={[gaya.card, error && gaya.cardError]}>{children}</View>;
}

/** Gaya bersama yang juga dipakai langsung oleh layar distribusi. */
export const gaya = StyleSheet.create({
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
  teksError: { ...text.caption, color: colors.danger },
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
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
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
  redup: { opacity: 0.45 },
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
  modalLatar: { flex: 1, justifyContent: 'center', padding: 20, backgroundColor: colors.overlay },
  modalKartu: { maxHeight: '90%', gap: 12, padding: 20, borderRadius: radius.card, backgroundColor: colors.card },
  modalIsi: { gap: 12 },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    gap: 6,
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.bg,
  },
});
