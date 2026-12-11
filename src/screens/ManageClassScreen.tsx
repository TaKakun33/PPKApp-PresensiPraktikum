// Layar Kelas Saya untuk Asprak (hanya baca):
// - Asprak hanya dapat MELIHAT kelas yang diampunya dan MELIHAT daftar pesertanya.
// - Tambah/hapus kelas, distribusi praktikan & penugasan partner Asprak dikelola oleh Aslab (SRS-40/41).
import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';

import EmptyState from '../components/EmptyState';
import ErrorState from '../components/ErrorState';
import LoadingState from '../components/LoadingState';
import { colors, font, layout, radius, text } from '../constants/theme';
import { useAuth } from '../context/AuthContext';
import { MAKS_ASISTEN_KELAS } from '../lib/constants';
import type { ClassDoc, Profile } from '../lib/types';
import {
  getNamaPengguna,
  labelKelas,
  pesanFirestore,
  subscribeClassesForAsisten,
  subscribePesertaKelas,
} from '../services/classService';

const urutNama = <T,>(items: T[], nama: (item: T) => string) =>
  [...items].sort((a, b) => nama(a).localeCompare(nama(b), 'id'));

const MAKS_BARIS_TAMPIL = 5;

function useBatasLimaBaris(jarakAntarBaris = 0) {
  const [tinggiBaris, setTinggiBaris] = useState<number | null>(null);
  const ukurBaris = (e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height;
    if (h > 0 && h !== tinggiBaris) setTinggiBaris(h);
  };
  const maxHeight =
    tinggiBaris === null
      ? undefined
      : tinggiBaris * MAKS_BARIS_TAMPIL + jarakAntarBaris * (MAKS_BARIS_TAMPIL - 1);
  return { maxHeight, ukurBaris };
}

function PesertaPanel({ cls }: { cls: ClassDoc }) {
  const [peserta, setPeserta] = useState<Profile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const batasPeserta = useBatasLimaBaris();

  useEffect(
    () =>
      subscribePesertaKelas(
        cls.id,
        (data) => {
          setPeserta(urutNama(data, (p) => p.nama ?? ''));
          setError(null);
        },
        (e) => setError(pesanFirestore(e, 'Gagal memuat daftar peserta.')),
      ),
    [cls.id],
  );

  return (
    <View style={styles.panel}>
      {error ? <Text style={[styles.info, { color: colors.danger }]}>{error}</Text> : null}
      {peserta === null ? (
        <View style={styles.panelLoading}>
          <ActivityIndicator size="small" color={colors.primary} />
        </View>
      ) : peserta.length === 0 ? (
        <Text style={styles.emptyText}>Belum ada peserta di kelas ini.</Text>
      ) : (
        <ScrollView
          style={batasPeserta.maxHeight ? { maxHeight: batasPeserta.maxHeight } : undefined}
          contentContainerStyle={styles.daftarGulir}
          nestedScrollEnabled
          showsVerticalScrollIndicator
        >
          {peserta.map((p, index) => (
            <View
              key={p.id}
              style={styles.pesertaRow}
              onLayout={index === 0 ? batasPeserta.ukurBaris : undefined}
            >
              <View style={styles.pesertaAvatar}>
                <Text style={styles.pesertaInitial}>
                  {(p.nama || '?').trim().charAt(0).toUpperCase() || '?'}
                </Text>
              </View>
              <View style={styles.flex}>
                <Text style={styles.pesertaNama} numberOfLines={1}>
                  {p.nama || 'Tanpa nama'}
                </Text>
                <Text style={styles.pesertaNim} numberOfLines={1}>
                  NIM {p.nim ?? '-'}
                </Text>
              </View>
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

function useNamaPengampu(classes: ClassDoc[] | null): Record<string, string> {
  const [nama, setNama] = useState<Record<string, string>>({});
  const key = [...new Set((classes ?? []).flatMap((c) => c.asistenIds))].sort().join('|');
  useEffect(() => {
    const ids = key ? key.split('|') : [];
    let aktif = true;
    Promise.all(ids.map(async (id) => [id, (await getNamaPengguna(id)) ?? 'Asisten'] as const)).then(
      (pasangan) => aktif && setNama(Object.fromEntries(pasangan)),
    );
    return () => {
      aktif = false;
    };
  }, [key]);
  return nama;
}

export default function ManageClassScreen() {
  const { profile } = useAuth();
  const asistenId = profile?.role === 'asisten' ? profile.id : null;

  const [classes, setClasses] = useState<ClassDoc[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const namaPengampu = useNamaPengampu(classes);

  useEffect(() => {
    if (!asistenId) return;
    return subscribeClassesForAsisten(
      asistenId,
      (data) => {
        setClasses(urutNama(data, (c) => `${c.praktikum} ${c.namaKelas}`));
        setError(null);
      },
      (e) => setError(pesanFirestore(e, 'Gagal memuat daftar kelas.')),
    );
  }, [asistenId, retryKey]);

  const header = <Stack.Screen options={{ headerShown: true, title: 'Kelas Saya' }} />;

  if (!asistenId) {
    return (
      <View style={styles.container}>
        {header}
        <EmptyState title="Khusus asisten" message="Hanya asisten yang dapat melihat daftar kelas yang diampu." />
      </View>
    );
  }
  if (error) {
    return (
      <View style={styles.container}>
        {header}
        <ErrorState
          message={error}
          onRetry={() => {
            setError(null);
            setClasses(null);
            setRetryKey((k) => k + 1);
          }}
        />
      </View>
    );
  }
  if (classes === null) {
    return (
      <View style={styles.container}>
        {header}
        <LoadingState message="Memuat daftar kelas..." />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {header}
      <FlatList
        style={styles.flex}
        contentContainerStyle={styles.content}
        data={classes}
        keyExtractor={(item) => item.id}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListHeaderComponent={
          <View style={styles.headerBlock}>
            <View style={styles.header}>
              <View style={styles.flex}>
                <Text style={styles.title}>Kelas yang Kamu Ampu</Text>
                <Text style={styles.subtitle}>{classes.length} kelas aktif</Text>
              </View>
            </View>
            <View style={styles.infoBanner}>
              <Ionicons name="information-circle-outline" size={16} color={colors.secondaryText} />
              <Text style={styles.infoBannerText}>
                Kamu hanya dapat melihat kelas yang diampu beserta pesertanya. Tambah/hapus kelas, distribusi peserta &amp; Asprak dikelola Aslab.
              </Text>
            </View>
          </View>
        }
        ListEmptyComponent={
          <EmptyState
            icon="people-outline"
            title="Belum ada kelas"
            message="Kamu belum ditugaskan ke kelas mana pun. Hubungi Aslab untuk penugasan kelas."
          />
        }
        renderItem={({ item }) => {
          const open = openId === item.id;
          return (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>{labelKelas(item)}</Text>
              <Text style={styles.cardMeta}>
                {item.praktikum} · {item.pesertaIds.length} peserta
              </Text>
              <Text style={styles.cardMeta}>
                Asisten ({item.asistenIds.length}/{MAKS_ASISTEN_KELAS}):{' '}
                {item.asistenIds.map((id) => namaPengampu[id] ?? '…').join(' & ')}
              </Text>
              <View style={styles.actions}>
                <Pressable
                  style={({ pressed }) => [
                    styles.action,
                    styles.actionPrimary,
                    pressed && styles.actionPressed,
                  ]}
                  onPress={() => setOpenId(open ? null : item.id)}
                  accessibilityRole="button"
                  accessibilityLabel={open ? 'Tutup daftar peserta' : 'Lihat daftar peserta'}
                >
                  <Ionicons
                    name={open ? 'chevron-up' : 'people-outline'}
                    size={15}
                    color={colors.primaryText}
                  />
                  <Text style={[styles.actionText, { color: colors.primaryText }]}>
                    {open ? 'Sembunyikan Peserta' : 'Lihat Peserta'}
                  </Text>
                </Pressable>
              </View>
              {open ? <PesertaPanel cls={item} /> : null}
            </View>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  content: { flexGrow: 1, padding: layout.screenPadding, paddingTop: 8, paddingBottom: 32 },
  headerBlock: { gap: 10, marginBottom: 16 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { fontSize: 19, fontFamily: font.extraBold, color: colors.text },
  subtitle: { ...text.caption },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: colors.tint,
  },
  infoBannerText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    fontFamily: font.medium,
    color: colors.secondaryText,
  },
  separator: { height: 12 },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    gap: 4,
  },
  cardTitle: { fontSize: 16, fontFamily: font.bold, color: colors.text },
  cardMeta: { ...text.caption },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  actionPrimary: { backgroundColor: colors.tint, borderColor: colors.tint },
  actionPressed: { opacity: 0.75 },
  actionText: { fontSize: 12, fontFamily: font.semibold },
  panel: { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border, gap: 8 },
  panelLoading: { paddingVertical: 12 },
  daftarGulir: { gap: 2 },
  info: { fontSize: 12, lineHeight: 18, fontFamily: font.medium },
  emptyText: { ...text.caption, paddingVertical: 6 },
  pesertaRow: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 8 },
  pesertaAvatar: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.tint,
  },
  pesertaInitial: { fontSize: 13, fontFamily: font.extraBold, color: colors.secondaryText },
  pesertaNama: { fontSize: 14, fontFamily: font.semibold, color: colors.text },
  pesertaNim: { ...text.caption },
});
