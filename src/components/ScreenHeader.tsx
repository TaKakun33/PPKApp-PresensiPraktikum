import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, text } from '../constants/theme';
import LogoutButton from '../navigation/LogoutButton';
import NotificationButton from '../navigation/NotificationButton';
import TemaButton from '../navigation/TemaButton';

/** Tinggi isi header (tanpa area aman & padding). Header profil di layar Home memakai nilai yang sama. */
export const TINGGI_ISI_HEADER = 46;

type Props = {
  title: string;
  /** Teks kecil di bawah judul (mis. ringkasan jumlah). */
  subtitle?: string;
  right?: ReactNode;
  /** Sembunyikan tombol notifikasi/tema/keluar (mis. tab Aslab selain Dashboard). */
  tanpaAksi?: boolean;
};

/**
 * Header tab yang seragam untuk semua peran: latar kartu + garis bawah, judul di kiri, aksi di kanan.
 * Ikut area aman atas (status bar), jadi layar tidak perlu menambah paddingTop sendiri.
 */
export default function ScreenHeader({ title, subtitle, right, tanpaAksi }: Props) {
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.container, { paddingTop: insets.top + 10, minHeight: insets.top + 10 + TINGGI_ISI_HEADER + 12 }]}>
      <View style={styles.judulWrap}>
        <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.subtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      <View style={styles.actions}>
        {right}
        {tanpaAksi ? null : (
          <>
            <NotificationButton />
            <TemaButton />
            <LogoutButton />
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 20,
    paddingBottom: 12,
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  judulWrap: { flexShrink: 1, gap: 2 },
  title: { ...text.screenTitle, flexShrink: 1 },
  subtitle: { ...text.caption },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
