// Pemilih kode kelas yang bisa di-geser: sentuh satu chip lalu seret melewati chip lain untuk memilih
// (atau membatalkan) banyak kode sekaligus. Chip pertama menentukan arah: bila belum terpilih, semua
// chip yang dilewati ikut dipilih; bila sudah terpilih, semua yang dilewati dibatalkan. Tap biasa tetap
// berfungsi sebagai toggle satu chip.
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { PanResponder, StyleSheet, Text, View, type GestureResponderEvent, type LayoutRectangle } from 'react-native';

import { colors, font, radius } from '../constants/theme';

type Props = {
  kode: readonly string[];
  dipilih: string[];
  onChange: (next: string[]) => void;
};

export default function PilihKodeGeser({ kode, dipilih, onChange }: Props) {
  const wadahRef = useRef<ComponentRef<typeof View>>(null);
  const kotak = useRef(new Map<string, LayoutRectangle>());
  const asal = useRef({ x: 0, y: 0 });
  const geser = useRef<{ pilih: boolean; dilewati: Set<string>; hasil: Set<string> } | null>(null);

  // Ref supaya PanResponder (dibuat sekali) selalu membaca nilai terbaru.
  const terkini = useRef({ dipilih, onChange, kode });
  useEffect(() => {
    terkini.current = { dipilih, onChange, kode };
  });

  // Ref hanya dibaca di dalam handler sentuhan (bukan saat render); aturan lint tidak bisa melihat itu.
  // eslint-disable-next-line react-hooks/refs
  const [responder] = useState(() =>
    (() => {
      const kodeDi = (pageX: number, pageY: number): string | null => {
        const x = pageX - asal.current.x;
        const y = pageY - asal.current.y;
        for (const [k, r] of kotak.current) {
          if (x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) return k;
        }
        return null;
      };

      const terapkan = (pageX: number, pageY: number) => {
        const g = geser.current;
        if (!g) return;
        const k = kodeDi(pageX, pageY);
        if (!k || g.dilewati.has(k)) return;
        if (g.dilewati.size === 0) g.pilih = !g.hasil.has(k);
        g.dilewati.add(k);
        if (g.pilih) g.hasil.add(k);
        else g.hasil.delete(k);
        // Urutan mengikuti daftar kode supaya ringkasan "Dipilih" rapi (A1, A2, B1, ...).
        const { kode: daftar, onChange: ubah } = terkini.current;
        const urut = daftar.filter((x) => g.hasil.has(x));
        const ekstra = [...g.hasil].filter((x) => !daftar.includes(x));
        ubah([...urut, ...ekstra]);
      };

      const selesai = () => {
        geser.current = null;
      };

      return PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        // Jangan biarkan ScrollView modal mengambil alih saat sedang menyeret.
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e: GestureResponderEvent) => {
          const { pageX, pageY } = e.nativeEvent;
          geser.current = { pilih: true, dilewati: new Set(), hasil: new Set(terkini.current.dipilih) };
          // Ukur ulang posisi wadah (modal bisa sudah di-scroll), lalu proses titik sentuh pertama.
          wadahRef.current?.measureInWindow((x: number, y: number) => {
            asal.current = { x, y };
            terapkan(pageX, pageY);
          });
        },
        onPanResponderMove: (e: GestureResponderEvent) => terapkan(e.nativeEvent.pageX, e.nativeEvent.pageY),
        onPanResponderRelease: selesai,
        onPanResponderTerminate: selesai,
      });
    })(),
  );

  return (
    <View ref={wadahRef} style={styles.wadah} {...responder.panHandlers}>
      {kode.map((k) => {
        const aktif = dipilih.includes(k);
        return (
          <View
            key={k}
            onLayout={(e) => kotak.current.set(k, e.nativeEvent.layout)}
            style={[styles.chip, aktif && styles.chipAktif]}
            accessible
            accessibilityRole="checkbox"
            accessibilityLabel={`Kode ${k}`}
            accessibilityState={{ checked: aktif }}
            accessibilityActions={[{ name: 'activate' }]}
            onAccessibilityAction={() => onChange(aktif ? dipilih.filter((x) => x !== k) : [...dipilih, k])}
          >
            <Text style={[styles.teks, aktif && styles.teksAktif]}>{k}</Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wadah: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    minWidth: 44,
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipAktif: { borderColor: colors.primary, backgroundColor: colors.primary },
  teks: { fontSize: 12, fontFamily: font.semibold, color: colors.text },
  teksAktif: { color: colors.onPrimary },
});
