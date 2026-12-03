// Papan Penempatan Asprak (Programmer 2).
// Semua kelompok lab satu mata kuliah tampil sekaligus, dikelompokkan per kelas (A → A1, A2, ...).
// Tiap kelompok punya MAKS_ASISTEN_KELAS slot: ketuk [+] untuk memasang Asprak, ketuk nama untuk
// ganti / pindah / lepas. Semua lewat endpoint yang sudah ada (backend tidak diubah):
//   pasang → /api/distribusi/asprak · pindah → /api/distribusi/pindah · lepas → DELETE /api/distribusi/anggota
// Aturan backend: kelompok minimal punya 1 Asprak, jadi Asprak terakhir hanya bisa diganti/dipindah.
import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import PrimaryButton from '../components/PrimaryButton';
import SelectField from '../components/SelectField';
import { Kartu, gaya } from '../components/distribusi/DistribusiUI';
import { colors, font, layout, radius } from '../constants/theme';
import { useAuth } from '../context/AuthContext';
import { MAKS_ASISTEN_KELAS } from '../lib/constants';
import type { ClassDoc } from '../lib/types';
import { getDaftarPraktikum, slugPraktikum } from '../services/classService';
import {
  ambilKelasPraktikum,
  distribusiAsprak,
  hapusAnggotaKelas,
  pindahAnggota,
} from '../services/labDistributionService';
import { ambilDaftarPengguna, type Pengguna } from '../services/userManagementService';

const kodeDari = (k: ClassDoc) => (k.kode || k.namaKelas || '').trim().toUpperCase();
const isKelompok = (k: ClassDoc) => /^[A-Z][0-9]$/.test(kodeDari(k));

/** Aksi yang sedang dipilih: pasang ke slot kosong, atau ganti Asprak yang ada. */
type Pilihan = { mode: 'pasang'; kelas: ClassDoc } | { mode: 'ganti'; kelas: ClassDoc; lama: Pengguna };

export default function PapanAsprakScreen() {
  const { profile } = useAuth();
  const insets = useSafeAreaInsets();
  const [daftarPraktikum, setDaftarPraktikum] = useState<string[] | null>(null);
  const [praktikum, setPraktikum] = useState<string | null>(null);
  const [kelas, setKelas] = useState<ClassDoc[] | null>(null);
  const [asprak, setAsprak] = useState<Pengguna[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [memuat, setMemuat] = useState(false);
  const [sibuk, setSibuk] = useState<string | null>(null); // teks status saat menulis
  const [pilihan, setPilihan] = useState<Pilihan | null>(null);
  const [pindahDari, setPindahDari] = useState<{ kelas: ClassDoc; orang: Pengguna } | null>(null);

  useEffect(() => {
    const scope = profile?.praktikumIds ?? [];
    getDaftarPraktikum()
      .then((list) =>
        setDaftarPraktikum(
          scope.length > 0 && !scope.includes('*') ? list.filter((n) => scope.includes(slugPraktikum(n))) : list,
        ),
      )
      .catch(() => setDaftarPraktikum([]));
    ambilDaftarPengguna()
      .then((list) => setAsprak(list.filter((p) => p.role === 'asisten')))
      .catch((e) => setError((e as Error)?.message ?? 'Daftar Asprak gagal dimuat.'));
  }, [profile?.praktikumIds]);

  const muatKelas = useCallback(async (p: string) => {
    setMemuat(true);
    try {
      setKelas(await ambilKelasPraktikum(p));
      setError(null);
    } catch (e) {
      setError((e as Error)?.message ?? 'Kelas gagal dimuat.');
    } finally {
      setMemuat(false);
    }
  }, []);

  const pilihPraktikum = (p: string) => {
    setPraktikum(p);
    setKelas(null);
    void muatKelas(p);
  };

  const perUid = useMemo(() => new Map((asprak ?? []).map((p) => [p.uid, p])), [asprak]);

  // Kelompok per kelas induk: A → [A1, A2], B → [B1, B2], ...
  const grup = useMemo(() => {
    const map = new Map<string, ClassDoc[]>();
    (kelas ?? [])
      .filter(isKelompok)
      .sort((a, b) => kodeDari(a).localeCompare(kodeDari(b)))
      .forEach((k) => {
        const h = kodeDari(k).charAt(0);
        map.set(h, [...(map.get(h) ?? []), k]);
      });
    return [...map.entries()];
  }, [kelas]);

  const kelompokSemua = useMemo(() => grup.flatMap(([, ks]) => ks), [grup]);
  const terisi = kelompokSemua.reduce((n, k) => n + Math.min(k.asistenIds.length, MAKS_ASISTEN_KELAS), 0);
  const kosong = kelompokSemua.filter((k) => k.asistenIds.length === 0).length;

  /** Jalankan satu aksi tulis, tampilkan alasan gagal dari server, lalu muat ulang papan. */
  const jalankan = async (status: string, aksi: () => Promise<string | null>) => {
    if (!praktikum) return;
    setSibuk(status);
    try {
      const alasan = await aksi();
      if (alasan) Alert.alert('Gagal', alasan);
    } catch (e) {
      Alert.alert('Gagal', (e as Error)?.message ?? 'Perubahan tidak tersimpan.');
    } finally {
      setSibuk(null);
      await muatKelas(praktikum);
    }
  };

  const pasang = (k: ClassDoc, orang: Pengguna) =>
    distribusiAsprak({
      praktikum: praktikum as string,
      baris: [
        {
          id: 'papan',
          nomorBaris: 0,
          data: { email: orang.email, kelas: kodeDari(k) },
          keputusan: 'terima',
          masalah: [],
        },
      ],
    }).then((r) => (r.failed > 0 ? (r.results[0]?.reason ?? 'Asprak gagal dipasang.') : null));

  const pilihAsprak = (orang: Pengguna) => {
    const p = pilihan;
    setPilihan(null);
    if (!p) return;
    if (p.mode === 'pasang') {
      void jalankan(`Memasang ${orang.nama} ke ${kodeDari(p.kelas)}...`, () => pasang(p.kelas, orang));
    } else {
      // Ganti: bila kelompok penuh, lepas yang lama dulu (masih tersisa 1) lalu pasang yang baru;
      // bila belum penuh, pasang yang baru dulu supaya kelompok tidak pernah kosong.
      const penuh = p.kelas.asistenIds.length >= MAKS_ASISTEN_KELAS;
      void jalankan(`Mengganti ${p.lama.nama} dengan ${orang.nama}...`, async () => {
        if (penuh) {
          await hapusAnggotaKelas({ kelasId: p.kelas.id, uid: p.lama.uid, jenis: 'asprak' });
          return pasang(p.kelas, orang);
        }
        const gagal = await pasang(p.kelas, orang);
        if (gagal) return gagal;
        await hapusAnggotaKelas({ kelasId: p.kelas.id, uid: p.lama.uid, jenis: 'asprak' });
        return null;
      });
    }
  };

  const pindahKe = (tujuan: ClassDoc) => {
    const d = pindahDari;
    setPindahDari(null);
    if (!d) return;
    void jalankan(`Memindahkan ${d.orang.nama} ke ${kodeDari(tujuan)}...`, async () => {
      const r = await pindahAnggota({ jenis: 'asprak', asal: d.kelas, tujuan, uids: [d.orang.uid] });
      return r.failed > 0 ? (r.results[0]?.reason ?? 'Asprak gagal dipindah.') : null;
    });
  };

  const aksiOrang = (k: ClassDoc, orang: Pengguna) => {
    const terakhir = k.asistenIds.length <= 1;
    Alert.alert(
      orang.nama,
      `Asprak kelompok ${kodeDari(k)}${terakhir ? ' (satu-satunya, jadi hanya bisa diganti)' : ''}.`,
      [
        { text: 'Batal', style: 'cancel' },
        { text: 'Ganti', onPress: () => setPilihan({ mode: 'ganti', kelas: k, lama: orang }) },
        ...(terakhir
          ? []
          : [
              {
                text: 'Lepas',
                style: 'destructive' as const,
                onPress: () =>
                  void jalankan(`Melepas ${orang.nama} dari ${kodeDari(k)}...`, async () => {
                    await hapusAnggotaKelas({ kelasId: k.id, uid: orang.uid, jenis: 'asprak' });
                    return null;
                  }),
              },
              { text: 'Pindah', onPress: () => setPindahDari({ kelas: k, orang }) },
            ]),
      ],
    );
  };

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ headerShown: true, title: 'Papan Asprak' }} />

      {/* Kepala tetap diam; papan kelompok di bawahnya yang di-scroll. */}
      <View style={gaya.kepalaTetap}>
        <Kartu>
          {daftarPraktikum === null ? (
            <ActivityIndicator color={colors.primaryText} />
          ) : (
            <SelectField
              label="Mata kuliah"
              value={praktikum}
              options={daftarPraktikum.map((p) => ({ value: p, label: p }))}
              onChange={pilihPraktikum}
              placeholder="Pilih mata kuliah"
              emptyText="Belum ada mata kuliah."
            />
          )}
          {kelas && kelompokSemua.length > 0 ? (
            <Text style={gaya.caption}>
              {kelompokSemua.length} kelompok · {terisi}/{kelompokSemua.length * MAKS_ASISTEN_KELAS} slot terisi
              {kosong > 0 ? ` · ${kosong} kelompok belum punya Asprak` : ''}
            </Text>
          ) : null}
          {error ? <Text style={gaya.teksError}>{error}</Text> : null}
        </Kartu>
        {sibuk ? (
          <View style={styles.status}>
            <ActivityIndicator size="small" color={colors.primaryText} />
            <Text style={[gaya.caption, gaya.flex]}>{sibuk}</Text>
          </View>
        ) : null}
      </View>

      <ScrollView
        style={gaya.flex}
        contentContainerStyle={[styles.isi, { paddingBottom: insets.bottom + 24 }]}
        refreshControl={
          <RefreshControl
            refreshing={memuat}
            onRefresh={() => {
              if (praktikum) void muatKelas(praktikum);
            }}
          />
        }
      >
        {!praktikum ? <Text style={gaya.caption}>Pilih mata kuliah untuk melihat papan penempatan.</Text> : null}
        {praktikum && kelas === null ? <ActivityIndicator color={colors.primaryText} /> : null}
        {kelas && kelompokSemua.length === 0 ? (
          <Text style={gaya.caption}>
            Belum ada kelompok (A1, A2, ...) untuk mata kuliah ini. Buat di tab Kelas atau lewat Distribusi Praktikan.
          </Text>
        ) : null}

        {grup.map(([huruf, ks]) => {
          const gabungan = [...new Set(ks.flatMap((k) => k.asistenIds))].map((u) => perUid.get(u)?.nama ?? 'Asprak');
          return (
            <View key={huruf} style={styles.grup}>
              <View style={styles.grupKepala}>
                <View style={styles.huruf}>
                  <Text style={styles.hurufTeks}>{huruf}</Text>
                </View>
                <View style={gaya.flex}>
                  <Text style={gaya.judul}>Kelas {huruf}</Text>
                  <Text style={gaya.caption} numberOfLines={2}>
                    Asprak: {gabungan.length ? gabungan.join(', ') : 'belum ada'}
                  </Text>
                </View>
              </View>

              {ks.map((k) => {
                const slotKosong = Math.max(0, MAKS_ASISTEN_KELAS - k.asistenIds.length);
                return (
                  <View key={k.id} style={styles.kelompok}>
                    <View style={styles.kelompokKiri}>
                      <Text style={styles.kode}>{kodeDari(k)}</Text>
                      <Text style={[gaya.caption, k.asistenIds.length === 0 && styles.teksKosong]}>
                        {k.asistenIds.length}/{MAKS_ASISTEN_KELAS}
                      </Text>
                    </View>
                    <View style={styles.slotRow}>
                      {k.asistenIds.map((uid) => {
                        const orang = perUid.get(uid);
                        return (
                          <Pressable
                            key={uid}
                            onPress={() => {
                              if (orang) aksiOrang(k, orang);
                            }}
                            disabled={!!sibuk || !orang}
                            style={({ pressed }) => [styles.slot, styles.slotIsi, pressed && styles.tekan]}
                            accessibilityRole="button"
                            accessibilityLabel={`${orang?.nama ?? 'Asprak'} di ${kodeDari(k)}, ketuk untuk ganti, pindah, atau lepas`}
                          >
                            <Text style={styles.slotNama} numberOfLines={1}>
                              {orang?.nama ?? 'Asprak'}
                            </Text>
                          </Pressable>
                        );
                      })}
                      {Array.from({ length: slotKosong }, (_, i) => (
                        <Pressable
                          key={`kosong-${i}`}
                          onPress={() => setPilihan({ mode: 'pasang', kelas: k })}
                          disabled={!!sibuk}
                          style={({ pressed }) => [styles.slot, styles.slotKosong, pressed && styles.tekan]}
                          accessibilityRole="button"
                          accessibilityLabel={`Tambah Asprak ke ${kodeDari(k)}`}
                        >
                          <Ionicons name="add" size={18} color={colors.primaryText} />
                        </Pressable>
                      ))}
                    </View>
                  </View>
                );
              })}
            </View>
          );
        })}
      </ScrollView>

      {pilihan ? (
        <ModalPilihAsprak
          judul={
            pilihan.mode === 'pasang'
              ? `Tambah Asprak ke ${kodeDari(pilihan.kelas)}`
              : `Ganti ${pilihan.lama.nama} di ${kodeDari(pilihan.kelas)}`
          }
          asprak={asprak ?? []}
          kecuali={pilihan.kelas.asistenIds}
          kelompokPerUid={(uid) => kelompokSemua.filter((k) => k.asistenIds.includes(uid)).map(kodeDari)}
          onPilih={pilihAsprak}
          onTutup={() => setPilihan(null)}
        />
      ) : null}

      {pindahDari ? (
        <ModalPilihKelompok
          judul={`Pindahkan ${pindahDari.orang.nama} dari ${kodeDari(pindahDari.kelas)}`}
          kelompok={kelompokSemua.filter(
            (k) => k.id !== pindahDari.kelas.id && !k.asistenIds.includes(pindahDari.orang.uid),
          )}
          onPilih={pindahKe}
          onTutup={() => setPindahDari(null)}
        />
      ) : null}
    </View>
  );
}

function ModalPilihAsprak({
  judul,
  asprak,
  kecuali,
  kelompokPerUid,
  onPilih,
  onTutup,
}: {
  judul: string;
  asprak: Pengguna[];
  kecuali: string[];
  kelompokPerUid: (uid: string) => string[];
  onPilih: (p: Pengguna) => void;
  onTutup: () => void;
}) {
  const [cari, setCari] = useState('');
  const hasil = useMemo(() => {
    const q = cari.trim().toLowerCase();
    return asprak
      .filter((p) => !p.suspended && !kecuali.includes(p.uid))
      .filter((p) => !q || p.nama.toLowerCase().includes(q) || p.email.toLowerCase().includes(q))
      .sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
  }, [asprak, kecuali, cari]);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onTutup} statusBarTranslucent>
      <View style={gaya.modalLatar}>
        <View style={gaya.modalKartu}>
          <Text style={gaya.judul}>{judul}</Text>
          <TextInput
            style={gaya.input}
            value={cari}
            onChangeText={setCari}
            placeholder="Cari nama atau email Asprak"
            placeholderTextColor={colors.placeholder}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <ScrollView style={styles.daftarModal} keyboardShouldPersistTaps="handled">
            {hasil.length === 0 ? <Text style={gaya.caption}>Tidak ada Asprak yang cocok.</Text> : null}
            {hasil.map((p) => {
              const sudah = kelompokPerUid(p.uid);
              return (
                <Pressable
                  key={p.uid}
                  onPress={() => onPilih(p)}
                  style={({ pressed }) => [styles.opsi, pressed && styles.opsiTekan]}
                  accessibilityRole="button"
                  accessibilityLabel={`Pilih ${p.nama}`}
                >
                  <View style={styles.avatar}>
                    <Text style={styles.avatarTeks}>{p.nama.trim().charAt(0).toUpperCase() || '?'}</Text>
                  </View>
                  <View style={gaya.flex}>
                    <Text style={gaya.nama} numberOfLines={1}>
                      {p.nama}
                    </Text>
                    <Text style={gaya.caption} numberOfLines={1}>
                      {sudah.length ? `Mengajar: ${sudah.join(', ')}` : 'Belum mengajar di mata kuliah ini'}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
          <PrimaryButton label="Batal" variant="secondary" onPress={onTutup} />
        </View>
      </View>
    </Modal>
  );
}

function ModalPilihKelompok({
  judul,
  kelompok,
  onPilih,
  onTutup,
}: {
  judul: string;
  kelompok: ClassDoc[];
  onPilih: (k: ClassDoc) => void;
  onTutup: () => void;
}) {
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onTutup} statusBarTranslucent>
      <View style={gaya.modalLatar}>
        <View style={gaya.modalKartu}>
          <Text style={gaya.judul}>{judul}</Text>
          <Text style={gaya.caption}>Pilih kelompok tujuan. Kelompok yang penuh tidak bisa dipilih.</Text>
          <ScrollView style={styles.daftarModal}>
            <View style={gaya.chipRow}>
              {kelompok.map((k) => {
                const penuh = k.asistenIds.length >= MAKS_ASISTEN_KELAS;
                return (
                  <Pressable
                    key={k.id}
                    onPress={() => onPilih(k)}
                    disabled={penuh}
                    style={[gaya.chip, penuh && gaya.redup]}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: penuh }}
                  >
                    <Text style={gaya.chipTeks}>
                      {kodeDari(k)} · {k.asistenIds.length}/{MAKS_ASISTEN_KELAS}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>
          <PrimaryButton label="Batal" variant="secondary" onPress={onTutup} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  isi: { paddingHorizontal: layout.screenPadding, paddingTop: 4, gap: 12 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  grup: {
    gap: 8,
    padding: 14,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  grupKepala: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 2 },
  huruf: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  hurufTeks: { fontSize: 17, fontFamily: font.extraBold, color: colors.onPrimary },
  kelompok: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  kelompokKiri: { width: 46, alignItems: 'center' },
  kode: { fontSize: 15, fontFamily: font.extraBold, color: colors.text },
  teksKosong: { color: colors.danger },
  slotRow: { flex: 1, flexDirection: 'row', gap: 8 },
  slot: {
    flex: 1,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    borderRadius: radius.pill,
  },
  slotIsi: { backgroundColor: colors.tint, borderWidth: 1, borderColor: colors.primary },
  slotKosong: { borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border, backgroundColor: colors.surface },
  slotNama: { fontSize: 12, fontFamily: font.semibold, color: colors.primaryText },
  tekan: { opacity: 0.7 },
  daftarModal: { maxHeight: 340 },
  opsi: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: radius.input,
  },
  opsiTekan: { backgroundColor: colors.tint },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  avatarTeks: { fontSize: 14, fontFamily: font.bold, color: colors.text },
});
