// SRS-40 & SRS-41 — Menu Distribusi (Programmer 2). Tiga pintu masuk TERPISAH sesuai dokumen Sprint 4:
// import akun praktikan, distribusi Asprak (akun yang sudah ada), dan pemindahan anggota antar kelas.
import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, router, type Href } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BannerSimulasi, gaya } from '../components/distribusi/DistribusiUI';
import { colors, layout } from '../constants/theme';
import { MODE_SIMULASI } from '../services/labDistributionService';

const MENU: { href: Href; icon: keyof typeof Ionicons.glyphMap; judul: string; isi: string }[] = [
  {
    href: '/distribusi/praktikan',
    icon: 'people-outline',
    judul: 'Import Praktikan',
    isi: 'Buat akun praktikan dari Excel (nama, NIM, email, password, kelas) lalu tempatkan ke kelasnya.',
  },
  {
    href: '/distribusi/asprak',
    icon: 'id-card-outline',
    judul: 'Distribusi Asprak',
    isi: 'Tempatkan akun Asprak yang sudah terdaftar ke kelas, lewat Excel atau satu per satu.',
  },
  {
    href: '/distribusi/pindah',
    icon: 'swap-horizontal-outline',
    judul: 'Pindah Anggota',
    isi: 'Pindahkan praktikan atau Asprak antar kelas tanpa mengubah jadwal maupun riwayat presensi.',
  },
];

export default function LabDistributionScreen() {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
      <Stack.Screen options={{ headerShown: true, title: 'Distribusi' }} />
      {MODE_SIMULASI ? <BannerSimulasi /> : null}
      {MENU.map((m) => (
        <Pressable
          key={m.judul}
          onPress={() => router.push(m.href)}
          style={({ pressed }) => [gaya.card, styles.menu, pressed && styles.ditekan]}
          accessibilityRole="button"
          accessibilityLabel={m.judul}
        >
          <View style={styles.ikon}>
            <Ionicons name={m.icon} size={22} color={colors.secondaryText} />
          </View>
          <View style={gaya.flex}>
            <Text style={gaya.judul}>{m.judul}</Text>
            <Text style={gaya.caption}>{m.isi}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: layout.screenPadding, paddingTop: 8, gap: 12 },
  menu: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  ikon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.tint,
  },
  ditekan: { opacity: 0.85 },
});
