// SRS-40 & SRS-41 — Menu Distribusi (Programmer 2). Pintu masuk TERPISAH: import akun praktikan (ke kelas
// induk A–D), distribusi praktikan ke kelompok lab (A1/A2, ...), distribusi Asprak, dan pindah anggota.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, type Href } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import ScreenHeader from '../components/ScreenHeader';
import { gaya } from '../components/distribusi/DistribusiUI';
import { colors, layout, text } from '../constants/theme';

const MENU: { href: Href; icon: keyof typeof Ionicons.glyphMap; judul: string; isi: string }[] = [
  {
    href: '/distribusi/praktikan',
    icon: 'people-outline',
    judul: 'Import Praktikan',
    isi: 'Buat akun praktikan dari Excel (nama, NIM, email, password, kelas) lalu tempatkan ke kelasnya.',
  },
  {
    href: '/distribusi/kelompok',
    icon: 'shuffle-outline',
    judul: 'Distribusi Praktikan',
    isi: 'Acak praktikan kelas induk (A–D) lalu bagi rata ke kelompok lab A1/A2, B1/B2, dan seterusnya.',
  },
  {
    href: '/distribusi/papan-asprak',
    icon: 'grid-outline',
    judul: 'Papan Asprak',
    isi: 'Lihat semua kelompok sekaligus lalu pasang, ganti, pindah, atau lepas Asprak di tiap kelompok.',
  },
  {
    href: '/distribusi/asprak',
    icon: 'id-card-outline',
    judul: 'Distribusi Asprak (Excel)',
    isi: 'Tempatkan banyak Asprak sekaligus lewat Excel (email, kelas) atau satu per satu.',
  },
  {
    href: '/distribusi/pindah',
    icon: 'swap-horizontal-outline',
    judul: 'Pindah Anggota',
    isi: 'Pindahkan praktikan atau Asprak antar kelas tanpa mengubah jadwal maupun riwayat presensi.',
  },
];

export default function LabDistributionScreen() {
  return (
    <View style={styles.screen}>
      <ScreenHeader title="Distribusi" />
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[styles.content, { paddingTop: 16, paddingBottom: layout.tabBarSpace }]}
      >
        <Text style={styles.subtitle}>Kelola praktikan dan Asprak di setiap kelas praktikum.</Text>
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
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: layout.screenPadding, gap: 12 },
  header: { gap: 6, marginBottom: 4 },
  title: { ...text.screenTitle, fontSize: 22 },
  subtitle: { ...text.caption },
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
