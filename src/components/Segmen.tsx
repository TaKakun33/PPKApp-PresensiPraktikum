// Pilihan/filter sejajar satu baris yang SELALU muat: tiap opsi berbagi lebar rata (tanpa geser, tanpa turun baris).
// `sub` opsional tampil kecil di baris kedua (mis. jumlah). Dipakai filter Distribusi, Kelola Pengguna, Master Kelas.
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, font, isDark, radius } from '../constants/theme';

// Garis tepi opsi tidak aktif diturunkan dari warna teks sekunder tema (alpha ~45%) supaya tetap tegas di
// SEMUA tema & mode: token `border` bawaan hanya ±1,3:1 terhadap kartu (terlalu pucat), ini ±2:1.
const GARIS_TEPI = `${colors.textSecondary}73`;

export type OpsiSegmen = { key: string; label: string; sub?: string };

export default function Segmen({
  opsi,
  aktif,
  onPilih,
}: {
  opsi: OpsiSegmen[];
  aktif: string | null;
  onPilih: (key: string) => void;
}) {
  return (
    <View style={styles.baris}>
      {opsi.map((o) => {
        const on = aktif === o.key;
        return (
          <Pressable
            key={o.key}
            onPress={() => onPilih(o.key)}
            style={({ pressed }) => [styles.item, on && styles.aktif, pressed && !on && styles.tekan]}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={o.sub ? `${o.label}, ${o.sub}` : o.label}
          >
            <Text
              style={[styles.label, on && styles.teksAktif]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              {o.label}
            </Text>
            {o.sub ? (
              <Text style={[styles.sub, on && styles.teksAktif]} numberOfLines={1}>
                {o.sub}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  baris: { flexDirection: 'row', gap: 6 },
  item: {
    flex: 1,
    minWidth: 0,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: radius.input,
    // Opsi tidak aktif: latar kartu + garis tepi tegas + bayangan tipis supaya tidak "menempel" di latar layar.
    borderWidth: 1.5,
    borderColor: GARIS_TEPI,
    backgroundColor: colors.card,
    shadowColor: '#000',
    shadowOpacity: isDark ? 0 : 0.06,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  aktif: { backgroundColor: colors.primary, borderColor: colors.primary, elevation: 2, shadowOpacity: 0.12 },
  tekan: { opacity: 0.75 },
  label: { fontSize: 13, fontFamily: font.bold, color: colors.text },
  sub: { fontSize: 11, fontFamily: font.medium, color: colors.textSecondary },
  teksAktif: { color: colors.onPrimary },
});
