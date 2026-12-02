// FILE AKMAL (feat/aslab-lab-management) — layar sementara untuk tab Aslab yang fiturnya milik anggota lain
// (Dashboard SRS-42 → Damar, Distribusi SRS-40/41 → Yuda). Ganti isi file route-nya saat fitur sudah masuk.
import type { ComponentProps } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import EmptyState from '../components/EmptyState';
import { colors, layout, text } from '../constants/theme';
import LogoutButton from '../navigation/LogoutButton';
import TemaButton from '../navigation/TemaButton';

type Props = { judul: string; pesan: string; icon?: ComponentProps<typeof EmptyState>['icon'] };

export default function AslabSementaraScreen({ judul, pesan, icon }: Props) {
  const insets = useSafeAreaInsets();
  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <Text style={styles.title} accessibilityRole="header">{judul}</Text>
        <View style={styles.aksi}>
          <TemaButton />
          <LogoutButton />
        </View>
      </View>
      <View style={styles.body}>
        <EmptyState icon={icon} title="Belum tersedia" message={pesan} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: layout.screenPadding,
    paddingBottom: 12,
  },
  title: { ...text.screenTitle, fontSize: 22 },
  aksi: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  body: { flex: 1, paddingBottom: layout.tabBarSpace },
});
